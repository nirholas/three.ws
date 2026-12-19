<!-- Title: response.reasoning_summary_part.added/.done arrive as "unknown", and stream.on() throws for them -->

### Confirmations
- [x] This issue is caused by the TypeScript SDK rather than model output or an account/server-side problem.
- [x] I removed credentials, confidential data, and unredacted request bodies.

### Description

The [Streaming guide](https://docs.grok.com/developers/model-capabilities/text/streaming) lists
`response.reasoning_summary_part.added` / `.done` among the events "a full run emits" for a reasoning model
("A reasoning summary part starts or finishes"). `KNOWN_STREAM_EVENT_TYPES` in `src/constants.ts` doesn't include
them, so with `@grok/sdk` 0.2.17:

1. Iterating the stream yields them as `{ type: "unknown", raw }`, so code can't narrow on
   `event.type === "response.reasoning_summary_part.added"` with the typed union.
2. `stream.on("response.reasoning_summary_part.added", fn)` throws
   `TypeError: Unsupported stream event: response.reasoning_summary_part.added`. The
   [TypeScript SDK docs](https://docs.grok.com/developers/sdk/typescript/responses) say "`on()` also accepts any
   server-sent event type", so a caller following the docs gets an exception.

Expected: both events are typed members of `ResponseStreamEvent` and accepted by `on()`, like their siblings
`response.reasoning_summary_text.delta` / `.done`.

Smaller related gap: the guide's example frames carry `summary_index` on `response.reasoning_summary_text.delta`, but
the typed event has no `summary_index` field.

### Minimal reproduction

No API key needed; `fetch` is stubbed with the event order from the Streaming guide.

```js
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
```

Output:

```
TypeError: Unsupported stream event: response.reasoning_summary_part.added
response.created
unknown
response.reasoning_summary_text.delta
unknown
response.completed
```

### Proposed patch

```diff
--- a/src/constants.ts
+++ b/src/constants.ts
@@ export const KNOWN_STREAM_EVENT_TYPES = [
   "response.reasoning_text.delta",
   "response.reasoning_text.done",
+  "response.reasoning_summary_part.added",
+  "response.reasoning_summary_part.done",
   "response.reasoning_summary_text.delta",
   "response.reasoning_summary_text.done",
--- a/src/types.ts
+++ b/src/types.ts
@@ type StreamEvent =
+  | {
+      type: "response.reasoning_summary_part.added" | "response.reasoning_summary_part.done";
+      item_id?: string;
+      output_index?: number;
+      summary_index?: number;
+      part?: { type: "summary_text"; text: string };
+      sequence_number?: number;
+    }
   | {
       type: "response.reasoning_summary_text.delta";
       item_id?: string;
       output_index?: number;
+      summary_index?: number;
       delta: string;
       sequence_number?: number;
     }
   | {
       type: "response.reasoning_summary_text.done";
       item_id?: string;
       output_index?: number;
+      summary_index?: number;
       text?: string;
       sequence_number?: number;
     }
```

With the `constants.ts` hunk applied to the published build (`dist/constants.js`), the repro prints
`response.reasoning_summary_part.added` / `.done` in place of `unknown` and `on()` no longer throws.

Plus a case in `test/stream.test.ts` that feeds the two events and asserts their `type` and that `on()` accepts them.
The field shapes follow the OpenAI Responses events of the same names; adjust if SpaceXSI's payload differs.

A possible follow-up, separate from this fix: since `on()` throws for any type outside the known list, the next new
server event will break callers the same way. Accepting any string in `on()` (and delivering it for `unknown` events
whose `raw.type` matches) would match what the docs say.

### SDK version
0.2.17 (also `main` at 7f31aa4)

### Node.js version
v26.14.0 (same code path on 22.13+)

### Package manager and operating system
npm, Linux

### Sanitized logs
N/A
