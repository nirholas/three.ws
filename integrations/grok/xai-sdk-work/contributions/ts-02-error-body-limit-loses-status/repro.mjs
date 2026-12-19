// An error response whose body is larger than maxResponseBodyBytes: is the HTTP status kept, and is a 429 retried?
import { Grok } from "@grok/sdk";

let calls = 0;
const big = JSON.stringify({ code: "rate_limited", error: "Too many requests. " + "x".repeat(300) });
const fetch = async () => {
  calls++;
  return new Response(big, { status: 429, headers: { "content-type": "application/json", "retry-after": "0" } });
};
const client = new Grok({ apiKey: "test", fetch, maxResponseBodyBytes: 256, maxRetries: 2 });
try {
  await client.models.list();
} catch (e) {
  console.log(`observed: ${e.constructor.name} status=${e.status} message=${JSON.stringify(e.message)} attempts=${calls}`);
}
const small = new Grok({ apiKey: "test", fetch, maxRetries: 2 });
calls = 0;
try {
  await small.models.list();
} catch (e) {
  console.log(`default limit: ${e.constructor.name} status=${e.status} attempts=${calls}`);
}
