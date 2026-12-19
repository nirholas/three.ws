<!-- Title: An error response larger than maxResponseBodyBytes becomes APIProtocolError: the status is lost and a 429 isn't retried -->

### Confirmations
- [x] This issue is caused by the TypeScript SDK rather than model output or an account/server-side problem.
- [x] I removed credentials, confidential data, and unredacted request bodies.

### Description

For a non-2xx response, `sendWithRetries` reads the error body with
`readBodyWithIdle(..., Math.min(maxResponseBodyBytes, DEFAULT_MAX_ERROR_BODY_BYTES))`. When the body is larger than
that limit, `readBodyWithIdle` throws `APIProtocolError("Response body exceeds N bytes")` before `errorFromResponse`
runs. That error has no `status`, so the `catch` block rethrows it as is:

- the caller gets `APIProtocolError` with `status === undefined` in place of `RateLimitError` / `APIStatusError`,
  so `err.status` checks and `instanceof RateLimitError` handling don't fire;
- a 429 (or a 5xx on a GET) is not retried, because the retry decision is never reached.

The limit is documented as the "maximum size of a buffered JSON response or individual stream event", so it reads as a
cap on successful payloads. Users lower it to bound memory (`maxResponseBodyBytes` is per request too), and then any
error body above that size, such as an HTML error page from a proxy or gateway in front of the API, loses its status.
With the default (1 MiB for error bodies) it needs a large error body, so this mostly bites people who set the option.

Expected: the HTTP status wins, as the code comment next to the `onResponse` hook says ("The HTTP status is
authoritative"). The error body can be truncated to the limit.

### Minimal reproduction

```js
// repro.mjs  (node repro.mjs, with @grok/sdk@0.2.17 installed)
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
```

Output with 0.2.17:

```
observed: APIProtocolError status=undefined message="Response body exceeds 256 bytes" attempts=1
default limit: RateLimitError status=429 attempts=3
```

### Proposed patch

Truncate the error body at the limit instead of throwing:

```diff
--- a/src/http.ts
+++ b/src/http.ts
@@ async function readBodyWithIdle(
   requestId: string | null,
   maxBytes: number,
+  /** Return the first `maxBytes` bytes instead of throwing, for error bodies whose status must win. */
+  truncate = false,
 ): Promise<string> {
@@
       bytesRead += result.value.byteLength;
       if (maxBytes > 0 && bytesRead > maxBytes) {
+        if (truncate) {
+          out += decoder.decode(result.value.subarray(0, result.value.byteLength - (bytesRead - maxBytes)));
+          await reader.cancel().catch(() => {});
+          return out;
+        }
         throw new APIProtocolError(`Response body exceeds ${maxBytes} bytes`, {
@@ async function sendWithRetries(
         const text = await readBodyWithIdle(
           response,
           idleTimeout,
           signal,
           lastRequestId,
           Math.min(maxResponseBodyBytes, DEFAULT_MAX_ERROR_BODY_BYTES),
+          true,
         );
```

Applied to the published `dist/http.js`, the repro prints `RateLimitError status=429` for the small limit too, and the
request is retried. A truncated JSON body no longer parses, so `errorFromResponse` uses the truncated text as the
message; using `statusText` there instead would also be reasonable. A test in `test/http.test.ts` or
`test/retries.test.ts` could assert the status, class and retry count for a 429 whose body is larger than
`maxResponseBodyBytes`.

### SDK version
0.2.17 (also `main` at 7f31aa4)

### Node.js version
v26.14.0

### Package manager and operating system
npm, Linux

### Sanitized logs
N/A
