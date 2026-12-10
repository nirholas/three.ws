import { readFileSync } from "node:fs";

export function fakeResponse({ status = 200, body = {}, headers = {}, blob = null }) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => h[name.toLowerCase()] ?? null },
    json: async () => JSON.parse(JSON.stringify(body)),
    blob: async () => blob,
  };
}

/** Returns a fetch that answers with each queued response in order and records every call. */
export function sequenceFetch(responses) {
  const queue = [...responses];
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

export function loadRecording() {
  return JSON.parse(readFileSync(new URL("./live-run.json", import.meta.url), "utf8"));
}
