import { API_BASE } from "./config.js";
import { ApiError, errorFromResponse } from "./errors.js";

/**
 * @typedef {(input: string, init?: RequestInit) => Promise<Response>} FetchLike
 * @typedef {{ apiKey: string, baseUrl?: string, fetchImpl?: FetchLike }} ClientOptions
 */

/** @param {ClientOptions} options */
export function createClient(options) {
  const baseUrl = options.baseUrl ?? API_BASE;
  /** @type {FetchLike} */
  const doFetch = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function send(url, init) {
    try {
      return await doFetch(url, init);
    } catch (cause) {
      if (init?.signal?.aborted) throw new ApiError("cancelled", "Cancelled.");
      throw new ApiError(
        "network",
        cause instanceof Error ? cause.message : "Network request failed.",
      );
    }
  }

  async function request(path, init = {}, authenticated = true) {
    const headers = { ...(init.headers ?? {}) };
    if (authenticated) headers.authorization = `Bearer ${options.apiKey}`;
    const res = await send(`${baseUrl}${path}`, { ...init, headers });
    if (!res.ok) throw await errorFromResponse(res);
    return res;
  }

  /** Validates the key and reports whether it may generate models. */
  async function me(signal) {
    const res = await request("/api/v1/me", { signal });
    const data = (await res.json()).data ?? {};
    return {
      userId: data.userId ?? "",
      canGenerate: (data.auth?.scopes ?? []).includes("generate"),
      freeRemaining: data.freeTier?.remaining ?? null,
    };
  }

  /** @param {string} prompt @param {"draft"|"standard"|"high"} tier */
  async function submit(prompt, tier, signal) {
    const res = await request("/api/forge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt,
        tier,
        path: "image",
        aspect_ratio: "1:1",
      }),
      signal,
    });
    const body = await res.json();
    if (!body.job_id) {
      throw new ApiError("bad_response", "three.ws did not return a job id.");
    }
    return {
      jobId: body.job_id,
      previewImageUrl: body.preview_image_url ?? null,
      etaSeconds: body.eta_seconds ?? null,
    };
  }

  /** Polling a job is open, so the key is not sent. */
  async function poll(jobId, signal) {
    const res = await request(
      `/api/forge?job=${encodeURIComponent(jobId)}`,
      { signal },
      false,
    );
    const body = await res.json();
    if (body.status === "done") {
      if (!body.glb_url) {
        throw new ApiError("bad_response", "The finished job has no model file.");
      }
      return {
        status: "done",
        glbUrl: body.glb_url,
        previewImageUrl: body.preview_image_url ?? null,
      };
    }
    if (body.status === "failed") {
      return {
        status: "failed",
        message: body.error || "The model could not be generated.",
      };
    }
    return {
      status: body.status === "queued" ? "queued" : "running",
      elapsedSeconds: body.elapsed_seconds ?? 0,
      etaRemainingSeconds: body.eta_remaining_seconds ?? null,
      previewImageUrl: body.preview_image_url ?? null,
    };
  }

  async function mine(limit = 24, signal) {
    const res = await request(`/api/forge/mine?limit=${limit}`, { signal });
    const body = await res.json();
    return (body.models ?? [])
      .filter((m) => typeof m.glbUrl === "string" && m.glbUrl.length > 0)
      .map((m) => ({
        id: m.id,
        title: m.title || m.prompt || "Untitled model",
        prompt: m.prompt ?? "",
        previewImageUrl: m.previewImageUrl ?? null,
        glbUrl: m.glbUrl,
      }));
  }

  /** Fetches a public render. No key is sent. */
  async function fetchBlob(url, signal) {
    const res = await send(url, { signal });
    if (!res.ok) throw await errorFromResponse(res);
    return res.blob();
  }

  return { me, submit, poll, mine, fetchBlob };
}
