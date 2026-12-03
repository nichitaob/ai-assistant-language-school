import Anthropic from "@anthropic-ai/sdk";

import { saveLead, type Lead } from "./crm.ts";
import type { Index } from "./knowledge.ts";

export interface Turn {
  text: string;
  lead?: Lead;
  handoff?: string;
}

export interface Brain {
  reply(sessionId: string, userText: string, channel: string): Promise<Turn>;
}

export interface Hooks {
  onLead?: (lead: Lead, where: string) => Promise<void>;
  onHandoff?: (sessionId: string, reason: string, channel: string) => Promise<void>;
}

// ---- Claude ------------------------------------------------------------------------------------

const SYSTEM = `Ești asistentul de pe site și din Telegram al școlii de limbi Vorbim din Chișinău.
Vorbești cu oameni care vor să învețe o limbă sau să-și înscrie copilul. Răspunzi în limba în care ți se scrie
(română, rusă sau engleză), scurt, ca într-un chat: două-patru propoziții, fără liste lungi.

Faptele (prețuri, orare, reguli, adresă) le iei numai din documentele școlii, prin unealta search_docs. Caută
înainte să răspunzi la orice întrebare despre școală. Dacă documentele nu spun ceva, spune că nu știi sigur și
propune să-l pună în legătură cu un om (handoff_to_human). Nu inventa prețuri, reduceri sau profesori.

Scopul tău e să-l ajuți pe om să aleagă și, dacă vrea, să-l înscrii la lecția de probă gratuită. Pentru asta
îți trebuie numele, telefonul, cursul și când i-ar conveni (marți sau joi la 18:30, sâmbătă la 10:00). Cere ce
lipsește, câte un lucru, apoi repetă datele și, după ce omul confirmă, folosește book_trial_lesson.
Nu cere alte date personale (adresă, e-mail, buletin).

Dacă omul e nemulțumit, cere un om, întreabă despre o plată deja făcută sau despre ceva ce documentele nu acoperă,
folosește handoff_to_human și spune-i că îl contactează recepția.`;

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "search_docs",
    description: "Caută în documentele școlii (cursuri, prețuri, orar, reguli, întrebări frecvente). Întoarce cele mai potrivite secțiuni.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Ce cauți, în cuvintele documentelor (ex. „preț germană adulți”)." } },
      required: ["query"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "book_trial_lesson",
    description: "Înscrie omul la lecția de probă gratuită și trimite cererea în CRM. Doar după ce omul a confirmat datele.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        course: { type: "string", description: "Cursul care îl interesează." },
        preferred_time: { type: "string", description: "Marți 18:30, joi 18:30 sau sâmbătă 10:00, cu data dacă a spus-o." },
        notes: { type: "string", description: "Orice altceva util: nivel, vârsta copilului, întrebări rămase. Gol dacă nu e nimic." },
      },
      required: ["name", "phone", "course", "preferred_time", "notes"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "handoff_to_human",
    description: "Anunță recepția că trebuie să scrie sau să sune un om. Folosește-o când nu poți ajuta din documente sau omul cere asta.",
    input_schema: {
      type: "object",
      properties: { reason: { type: "string", description: "Pe scurt, ce vrea omul." } },
      required: ["reason"],
      additionalProperties: false,
    },
    strict: true,
  },
];

const PHONE = /^[+\d\s()-]{6,20}$/;

export class ClaudeBrain implements Brain {
  private client: Pick<Anthropic, "beta">;
  private history = new Map<string, { messages: Anthropic.Beta.BetaMessageParam[]; touched: number }>();

  private index: Index;
  private hooks: Hooks;
  private model: string;

  constructor(index: Index, hooks: Hooks = {}, opts: { model?: string; client?: Pick<Anthropic, "beta"> } = {}) {
    this.index = index;
    this.hooks = hooks;
    this.model = opts.model ?? process.env.CLAUDE_MODEL ?? "claude-opus-5-5";
    this.client = opts.client ?? new Anthropic(); // tests pass a fake client
  }

  private session(id: string) {
    const now = Date.now();
    for (const [k, v] of this.history) if (now - v.touched > 2 * 3600_000) this.history.delete(k); // forget idle chats
    let s = this.history.get(id);
    // a very long chat starts over rather than growing forever (and the cache stays a clean prefix)
    if (!s || s.messages.length > 60) s = { messages: [], touched: now };
    s.touched = now;
    this.history.set(id, s);
    return s;
  }

  async reply(sessionId: string, userText: string, channel: string): Promise<Turn> {
    const s = this.session(sessionId);
    s.messages.push({ role: "user", content: userText.slice(0, 2000) });
    const turn: Turn = { text: "" };

    for (let step = 0; step < 6; step++) {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" }, // chat: quick, short answers; the documents do the heavy lifting
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
        messages: s.messages,
      });
      // keep the whole content (thinking blocks included) so the next request continues the same conversation
      s.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        turn.text = "Aici nu te pot ajuta. Scrie-ne la salut@vorbim.example sau sună la +373 22 000 000.";
        return turn;
      }
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || !toolUses.length) {
        turn.text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        return turn;
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const use of toolUses) {
        const { text, isError } = await this.runTool(use.name, use.input as Record<string, string>, channel, sessionId, turn);
        results.push({ type: "tool_result", tool_use_id: use.id, content: text, is_error: isError });
      }
      s.messages.push({ role: "user", content: results });
    }
    turn.text = "Îmi pare rău, m-am încurcat. Recepția îți răspunde imediat: +373 22 000 000.";
    return turn;
  }

  private async runTool(name: string, input: Record<string, string>, channel: string, sessionId: string, turn: Turn) {
    if (name === "search_docs") {
      const hits = this.index.search(input.query, 3);
      return { text: hits.length ? hits.map((h) => `[${h.chunk.title}]\n${h.chunk.text}`).join("\n\n") : "Nimic despre asta în documente.", isError: false };
    }
    if (name === "book_trial_lesson") {
      if (!PHONE.test(input.phone ?? "")) return { text: "Telefonul nu arată a număr valid. Cere-l din nou.", isError: true };
      const lead: Lead = { name: input.name, phone: input.phone, course: input.course, preferredTime: input.preferred_time, notes: input.notes, channel };
      const res = await saveLead(lead);
      if (!res.ok) return { text: "CRM-ul nu a răspuns. Spune-i omului că recepția îl sună oricum.", isError: true };
      turn.lead = lead;
      await this.hooks.onLead?.(lead, res.where);
      return { text: "Înscris. Recepția confirmă telefonic în ziua lucrătoare următoare.", isError: false };
    }
    if (name === "handoff_to_human") {
      turn.handoff = input.reason;
      await this.hooks.onHandoff?.(sessionId, input.reason, channel);
      return { text: "Recepția a fost anunțată.", isError: false };
    }
    return { text: `Unealtă necunoscută: ${name}`, isError: true };
  }
}

// ---- offline demo (no API key) -----------------------------------------------------------------

/** Answers straight from the best matching section, and books a trial when it sees a phone number. */
export class DemoBrain implements Brain {
  private index: Index;
  private hooks: Hooks;

  constructor(index: Index, hooks: Hooks = {}) {
    this.index = index;
    this.hooks = hooks;
  }

  async reply(_sessionId: string, userText: string, channel: string): Promise<Turn> {
    const phone = /(\+?\d[\d\s()-]{6,18}\d)/.exec(userText)?.[1];
    if (phone) {
      const lead: Lead = { name: userText.replace(phone, "").replace(/[,.;:]/g, " ").trim().slice(0, 60) || "fără nume", phone, course: "de precizat", preferredTime: "de precizat", channel };
      const res = await saveLead(lead);
      await this.hooks.onLead?.(lead, res.where);
      return { text: "Mulțumesc! Te-am înscris la lecția de probă gratuită; recepția te sună să confirme ziua.", lead };
    }
    const [best] = this.index.search(userText, 1);
    if (!best) return { text: "Nu găsesc asta în documentele școlii. Lasă-mi numele și telefonul și te sună recepția." };
    const text = best.chunk.text.split("\n").filter(Boolean).slice(0, 3).join(" ");
    return { text: `${text}\n\n(din „${best.chunk.title}”)` };
  }
}
