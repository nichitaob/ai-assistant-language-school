# AI assistant for a language school

A chat assistant that answers questions from the school's own documents, on the website and in Telegram,
and books trial lessons straight into the CRM. When it can't help, it hands the conversation to a person.

![Widget on the demo site](docs/widget.png)

## How it works

- **Answers only from the documents.** The school's Markdown files are split into sections and indexed
  (BM25, no embedding service needed). Claude calls a `search_docs` tool before answering anything
  factual and says so when the documents don't cover a question, instead of inventing a price.
- **Books the trial lesson.** It collects name, phone, course and a slot one question at a time, reads them
  back, and after the person confirms calls `book_trial_lesson`: a contact plus a note in **HubSpot** (free
  CRM, private-app token), or a local `data/leads.jsonl` without a token. The phone is validated on the
  server, not trusted from the model.
- **Hands off to a person** (`handoff_to_human`) on complaints, payments already made, or anything outside
  the documents; the staff chat in Telegram gets the reason.
- **Any language the visitor writes in** (English, Romanian, Russian), even though the documents are in Romanian;
  the widget and the demo page come in English (`/en.html`) and Romanian.
- **Two channels, one brain:** an embeddable widget (`<script src="/widget.js">`, shadow DOM so the host
  site's CSS can't break it) and a Telegram bot. Each conversation keeps its own history.
- **Claude API details:** Messages API with a manual tool loop, strict tool schemas, the system prompt cached
  (`cache_control`), low effort for quick chat replies, server-side fallback on refusals, and full assistant
  content kept between turns. Model in `CLAUDE_MODEL` (default `claude-opus-5-5`).
- **Runs without a key.** With no `ANTHROPIC_API_KEY` it starts in an offline demo mode that answers with the
  best matching section and books a lesson when it sees a phone number, so the widget can be shown anywhere.
- Rate limit per IP on the chat endpoint; idle conversations are forgotten after two hours.

The model sits behind a small `Brain` interface, so a client who needs another provider (a different LLM, or
one hosted on their own server) gets a new class implementing `reply()`; the widget, Telegram, CRM and
search stay as they are.

## Run

Node 24+.

```
npm install
cp .env.example .env     # ANTHROPIC_API_KEY, optional BOT_TOKEN / STAFF_CHAT_ID / HUBSPOT_TOKEN
npm start                # http://localhost:3000
```

To change what it knows, edit the Markdown files in `knowledge/` and restart.

Tests (`npm test`) cover the search and the tool loop with a scripted fake client: search results reach
the model, a bad phone number comes back as a tool error instead of a saved lead, refusals get a polite
answer. Type check: `npm run typecheck`.
