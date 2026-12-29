import type { FetchLike } from "src/core/client";

export type Route = {
  match: (url: string, init?: RequestInit) => boolean;
  respond: () => Response;
};

/** The slice of Response the client reads. jsdom ships no fetch types, so a plain object stands in for one. */
export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
    json: async () => body,
    blob: async () => new Blob([JSON.stringify(body)]),
  } as unknown as Response;
}

/** A fetch that serves queued responses in order and records every call. */
export function sequenceFetch(responses: (Response | Error)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let index = 0;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = responses[index++];
    if (!next) throw new Error(`Unexpected request: ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchImpl, calls };
}
