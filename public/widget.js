// Chat widget: one <script src="/widget.js" defer></script> on any page of the site.
// Draws its own button and panel inside a shadow root, so the host site's CSS can't break it.
(() => {
  const API = new URL("api/chat", document.currentScript?.src ?? location.href).href;
  // the widget speaks the host page's language (<html lang="en">), Romanian otherwise
  const T = {
    ro: {
      suggest: ["Cât costă engleza?", "Vreau la lecția de probă", "Aveți germană seara?", "Unde vă aflați?"],
      open: "Întreabă-ne", close: "Închide", sub: "Asistent: răspunde din documentele școlii", panel: "Chat cu școala Vorbim",
      hello: "Bună! Te ajut să alegi un curs și te pot înscrie la lecția de probă gratuită. Ce limbă te interesează?",
      placeholder: "Scrie o întrebare…", input: "Mesaj", send: "Trimite", typing: "scrie…", offline: "Nu am legătură acum. Sună-ne la +373 22 000 000.",
    },
    en: {
      suggest: ["How much is English?", "Book a free trial lesson", "Do you teach German in the evening?", "Where are you?"],
      open: "Ask us", close: "Close", sub: "Assistant: answers from the school's own documents", panel: "Chat with Vorbim school",
      hello: "Hi! I can help you choose a course and book a free trial lesson. Which language are you interested in?",
      placeholder: "Type a question…", input: "Message", send: "Send", typing: "typing…", offline: "No connection right now. Please call +373 22 000 000.",
    },
  };
  const t = T[(document.documentElement.lang || "").slice(0, 2) === "en" ? "en" : "ro"];

  let sessionId;
  try {
    sessionId = localStorage.getItem("vorbim-chat") || crypto.randomUUID();
    localStorage.setItem("vorbim-chat", sessionId);
  } catch {
    sessionId = crypto.randomUUID();
  }

  const host = document.createElement("div");
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
  <style>
    :host { all: initial; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #18211d; }
    .fab { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; border: 0; border-radius: 999px; padding: 14px 20px;
      background: #18211d; color: #fff; font: 600 15px system-ui, sans-serif; cursor: pointer; box-shadow: 0 6px 20px rgb(0 0 0 / .18); }
    .fab:hover { background: #2d4a3e; }
    .panel { position: fixed; right: 20px; bottom: 84px; z-index: 2147483000; width: min(380px, calc(100vw - 24px)); height: min(560px, calc(100vh - 120px));
      background: #fff; border-radius: 16px; box-shadow: 0 16px 48px rgb(0 0 0 / .22); display: grid; grid-template-rows: auto 1fr auto auto; overflow: hidden; }
    .panel[hidden] { display: none; }
    header { padding: 14px 16px; background: #18211d; color: #fff; }
    header b { display: block; font-size: 16px; } header span { font-size: 13px; opacity: .75; }
    .log { overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px; background: #f5f3ee; }
    .msg { max-width: 85%; padding: 9px 12px; border-radius: 14px; white-space: pre-wrap; word-wrap: break-word; }
    .bot { background: #fff; align-self: flex-start; border-bottom-left-radius: 4px; }
    .me { background: #2d4a3e; color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }
    .typing { color: #6b6f6a; font-style: italic; }
    .chips[hidden] { display: none; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; padding: 8px 12px 0; background: #fff; }
    .chips button { border: 1px solid #d5d2ca; background: #fff; border-radius: 999px; padding: 5px 10px; font: 13px system-ui, sans-serif; cursor: pointer; }
    form { display: flex; gap: 8px; padding: 10px 12px 12px; background: #fff; }
    input { flex: 1; border: 1px solid #d5d2ca; border-radius: 10px; padding: 10px; font: inherit; }
    form button { border: 0; border-radius: 10px; padding: 0 14px; background: #18211d; color: #fff; font: 600 14px system-ui, sans-serif; cursor: pointer; }
    form button:disabled { opacity: .5; }
  </style>
  <button class="fab" aria-expanded="false" aria-controls="p">${t.open}</button>
  <section class="panel" id="p" hidden aria-label="${t.panel}">
    <header><b>Vorbim</b><span>${t.sub}</span></header>
    <div class="log" role="log" aria-live="polite"></div>
    <div class="chips"></div>
    <form><input name="m" autocomplete="off" placeholder="${t.placeholder}" aria-label="${t.input}" maxlength="2000"><button>${t.send}</button></form>
  </section>`;

  const $ = (s) => root.querySelector(s);
  const log = $(".log");
  const form = $("form");
  const input = $("input");
  const fab = $(".fab");

  const add = (text, who, cls = "") => {
    const el = document.createElement("div");
    el.className = `msg ${who} ${cls}`;
    el.textContent = text;
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  };

  add(t.hello, "bot");
  for (const s of t.suggest) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = s;
    b.onclick = () => send(s);
    $(".chips").append(b);
  }

  fab.onclick = () => {
    const open = $(".panel").hidden;
    $(".panel").hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    fab.textContent = open ? t.close : t.open;
    if (open) input.focus();
  };

  async function send(text) {
    if (!text.trim()) return;
    $(".chips").hidden = true;
    add(text, "me");
    input.value = "";
    form.querySelector("button").disabled = true;
    const wait = add(t.typing, "bot", "typing");
    try {
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, message: text }) });
      const data = await r.json();
      wait.remove();
      add(data.reply || data.error || "…", "bot");
    } catch {
      wait.remove();
      add(t.offline, "bot");
    } finally {
      form.querySelector("button").disabled = false;
      input.focus();
    }
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    send(input.value);
  };
})();
