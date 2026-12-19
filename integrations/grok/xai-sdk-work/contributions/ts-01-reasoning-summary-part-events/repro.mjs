// repro.mjs  (node repro.mjs, with @grok/sdk@0.2.17 installed)
import { Grok } from "@grok/sdk";

const events = [
  { type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
  { type: "response.reasoning_summary_part.added", item_id: "rs_1", output_index: 0, summary_index: 0, part: { type: "summary_text", text: "" } },
  { type: "response.reasoning_summary_text.delta", item_id: "rs_1", output_index: 0, summary_index: 0, delta: "Thinking" },
  { type: "response.reasoning_summary_part.done", item_id: "rs_1", output_index: 0, summary_index: 0, part: { type: "summary_text", text: "Thinking" } },
  { type: "response.completed", response: { id: "resp_1", status: "completed", output: [], usage: null } },
];
const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const fetch = async () => new Response(body, { headers: { "content-type": "text/event-stream" } });

const client = new Grok({ apiKey: "test", fetch });
const stream = await client.responses.create({ model: "grok-4.7", input: "hi", stream: true });
try {
  stream.on("response.reasoning_summary_part.added", () => {});
} catch (e) {
  console.log(`${e.constructor.name}: ${e.message}`);
}
for await (const event of stream) console.log(event.type);
