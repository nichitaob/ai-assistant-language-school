import assert from "node:assert/strict";
import { test } from "node:test";

import { DemoBrain } from "../src/assistant.ts";
import { Index, loadChunks, tokenize } from "../src/knowledge.ts";

const index = new Index(loadChunks("knowledge"));

test("diacritics and word endings don't matter", () => {
  assert.deepEqual(tokenize("Lecțiile"), tokenize("lectia"));
});

test("price questions find the right course", () => {
  assert.match(index.search("cât costă germana pentru adulți")[0].chunk.title, /Germană/);
  assert.match(index.search("pret IELTS")[0].chunk.text, /7 500 lei/);
});

test("trial lesson and refund questions land in the right place", () => {
  assert.match(index.search("prima lecție gratuită?")[0].chunk.title, /probă/);
  assert.match(index.search("dacă renunț îmi dați banii înapoi")[0].chunk.text, /Rambursare/);
});

test("nothing matching returns nothing instead of a random section", () => {
  assert.equal(index.search("qwerty zzz").length, 0);
});

test("the offline demo books a trial when it sees a phone number", async () => {
  const leads: string[] = [];
  const brain = new DemoBrain(index, { onLead: async (l) => void leads.push(l.phone) });
  process.chdir(await import("node:os").then((os) => os.tmpdir())); // leads.jsonl goes to a temp folder
  const turn = await brain.reply("s1", "Ana Rusu, 069 123 456", "site");
  assert.equal(turn.lead?.phone, "069 123 456");
  assert.deepEqual(leads, ["069 123 456"]);
});
