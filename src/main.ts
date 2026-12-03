import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Bot } from "grammy";
import { Hono } from "hono";

import { ClaudeBrain, DemoBrain, type Brain, type Hooks } from "./assistant.ts";
import { Index, loadChunks } from "./knowledge.ts";

const env = process.env;
const index = new Index(loadChunks("knowledge"));
const bot = env.BOT_TOKEN ? new Bot(env.BOT_TOKEN) : null;

async function toStaff(text: string) {
  console.log(`[staff] ${text.replace(/\n/g, " | ")}`);
  if (bot && env.STAFF_CHAT_ID) await bot.api.sendMessage(env.STAFF_CHAT_ID, text).catch((e) => console.error("staff chat:", e.message));
}

const hooks: Hooks = {
  onLead: (l, where) => toStaff(`📝 Lecție de probă (${l.channel}, salvat în ${where})\n${l.name}, ${l.phone}\n${l.course}, ${l.preferredTime}${l.notes ? `\n${l.notes}` : ""}`),
  onHandoff: (id, reason, channel) => toStaff(`🙋 Cere un om (${channel}, ${id}): ${reason}`),
};

const brain: Brain = env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? new ClaudeBrain(index, hooks) : new DemoBrain(index, hooks);
console.log(`${index.chunks.length} document sections loaded; brain: ${brain.constructor.name}`);

// ---- website chat ----
const app = new Hono();
const hits = new Map<string, number[]>();

app.post("/api/chat", async (c) => {
  const ip = c.req.header("x-forwarded-for")?.split(",")[0] ?? "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 12) return c.json({ error: "Prea multe mesaje, încearcă peste un minut." }, 429);
  hits.set(ip, [...recent, now]);

  const body = (await c.req.json().catch(() => ({}))) as { sessionId?: string; message?: string };
  const message = (body.message ?? "").trim();
  if (!message || !/^[\w-]{8,64}$/.test(body.sessionId ?? "")) return c.json({ error: "bad request" }, 400);
  try {
    const turn = await brain.reply(`web:${body.sessionId}`, message, "site");
    return c.json({ reply: turn.text, booked: Boolean(turn.lead) });
  } catch (e) {
    console.error("chat:", e);
    return c.json({ reply: "Ceva nu a mers. Sună-ne la +373 22 000 000, te ajutăm imediat." }, 500);
  }
});

app.use("/*", serveStatic({ root: "./public" }));
const port = Number(env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => console.log(`site + chat on http://localhost:${port}`));

// ---- Telegram ----
if (bot) {
  bot.command("start", (ctx) =>
    ctx.reply(/^(ro|ru|uk)/.test(ctx.from?.language_code ?? "")
      ? "Bună! Sunt asistentul școlii Vorbim. Întreabă-mă de cursuri, prețuri sau lecția de probă gratuită."
      : "Hi! I'm the assistant of Vorbim language school. Ask me about courses, prices or the free trial lesson."));
  bot.on("message:text", async (ctx) => {
    await ctx.replyWithChatAction("typing");
    const turn = await brain.reply(`tg:${ctx.chat.id}`, ctx.message.text, "telegram");
    await ctx.reply(turn.text || "…");
  });
  bot.catch((e) => console.error("telegram:", e.error));
  bot.start({ onStart: (me) => console.log(`telegram bot @${me.username}`) });
}
