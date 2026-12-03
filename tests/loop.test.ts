import assert from "node:assert/strict";
import { test } from "node:test";

import { ClaudeBrain } from "../src/assistant.ts";
import { Index, loadChunks } from "../src/knowledge.ts";

const index = new Index(loadChunks("knowledge"));

/** A stand-in for the Anthropic client that replays scripted responses and records the requests. */
function fakeClient(responses: object[]) {
  const requests: any[] = [];
  const client = {
    beta: {
      messages: {
        create: async (req: any) => {
          requests.push(structuredClone(req));
          return responses.shift();
        },
      },
    },
  };
  return { client: client as any, requests };
}

const toolUse = (id: string, name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }] });
const say = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });

test("search results go back to the model and its answer comes out", async () => {
  const { client, requests } = fakeClient([toolUse("t1", "search_docs", { query: "preț germană" }), say("Germana costă 1 500 lei pe lună.")]);
  const turn = await new ClaudeBrain(index, {}, { client }).reply("s", "Cât costă germana?", "site");
  assert.equal(turn.text, "Germana costă 1 500 lei pe lună.");
  const result = requests[1].messages.at(-1).content[0];
  assert.equal(result.type, "tool_result");
  assert.match(result.content, /1 500 lei/);
  assert.equal(requests[0].system[0].cache_control.type, "ephemeral");
});

test("a bad phone number is sent back as an error, not saved", async () => {
  let saved = 0;
  const { client, requests } = fakeClient([
    toolUse("t1", "book_trial_lesson", { name: "Ana", phone: "abc", course: "Engleză", preferred_time: "joi 18:30", notes: "" }),
    say("Poți să-mi scrii din nou numărul?"),
  ]);
  const turn = await new ClaudeBrain(index, { onLead: async () => void saved++ }, { client }).reply("s", "...", "site");
  assert.equal(saved, 0);
  assert.equal(turn.lead, undefined);
  assert.equal(requests[1].messages.at(-1).content[0].is_error, true);
});

test("a refusal gets a polite fallback text", async () => {
  const { client } = fakeClient([{ stop_reason: "refusal", content: [] }]);
  const turn = await new ClaudeBrain(index, {}, { client }).reply("s", "...", "site");
  assert.match(turn.text, /vorbim/i);
});
