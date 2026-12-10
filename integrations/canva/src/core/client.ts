import { API_BASE } from "./config";
import { ApiError, errorFromResponse } from "./errors";
import type { Account, ModelItem, Tier } from "./types";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type ClientOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
};

export type SubmitResult = {
  jobId: string;
  previewImageUrl: string | null;
  etaSeconds: number | null;
};

export type PollResult =
  | {
      status: "queued" | "running";
      elapsedSeconds: number;
      etaRemainingSeconds: number | null;
      previewImageUrl: string | null;
    }
  | { status: "done"; glbUrl: string; previewImageUrl: string | null }
  | { status: "failed"; message: string };

export type Client = ReturnType<typeof createClient>;

export function createClient(options: ClientOptions) {
  const baseUrl = options.baseUrl ?? API_BASE;
  const doFetch: FetchLike =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function request(
    path: string,
    init: RequestInit = {},
    authenticated = true,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
    };
    if (authenticated) headers.authorization = `Bearer ${options.apiKey}`;
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}`, { ...init, headers });
    } catch (cause) {
      if (init.signal?.aborted) {
        throw new ApiError("cancelled", "Cancelled.");
      }
      throw new ApiError(
        "network",
        cause instanceof Error ? cause.message : "Network request failed.",
      );
    }
    if (!res.ok) throw await errorFromResponse(res);
    return res;
  }

  async function me(signal?: AbortSignal): Promise<Account> {
    const res = await request("/api/v1/me", { signal });
    const body = (await res.json()) as {
      data?: {
        userId?: string;
        auth?: { scopes?: string[] };
        freeTier?: { remaining?: number };
      };
    };
    const data = body.data ?? {};
    return {
      userId: data.userId ?? "",
      canGenerate: (data.auth?.scopes ?? []).includes("generate"),
      freeRemaining: data.freeTier?.remaining ?? null,
    };
  }

  async function submit(
    prompt: string,
    tier: Tier,
    signal?: AbortSignal,
  ): Promise<SubmitResult> {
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
    const body = (await res.json()) as {
      job_id?: string;
      preview_image_url?: string | null;
      eta_seconds?: number | null;
    };
    if (!body.job_id) {
      throw new ApiError("bad_response", "three.ws did not return a job id.");
    }
    return {
      jobId: body.job_id,
      previewImageUrl: body.preview_image_url ?? null,
      etaSeconds: body.eta_seconds ?? null,
    };
  }

  async function poll(
    jobId: string,
    signal?: AbortSignal,
  ): Promise<PollResult> {
    const res = await request(
      `/api/forge?job=${encodeURIComponent(jobId)}`,
      { signal },
      false,
    );
    const body = (await res.json()) as {
      status?: string;
      glb_url?: string;
      error?: string;
      preview_image_url?: string | null;
      elapsed_seconds?: number;
      eta_remaining_seconds?: number | null;
    };
    if (body.status === "done") {
      if (!body.glb_url) {
        throw new ApiError(
          "bad_response",
          "The finished job has no model file.",
        );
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

  async function mine(limit = 24, signal?: AbortSignal): Promise<ModelItem[]> {
    const res = await request(`/api/forge/mine?limit=${limit}`, { signal });
    const body = (await res.json()) as {
      models?: {
        id: string;
        title?: string;
        prompt?: string;
        previewImageUrl?: string | null;
        glbUrl?: string | null;
      }[];
    };
    return (body.models ?? [])
      .filter((m) => typeof m.glbUrl === "string" && m.glbUrl.length > 0)
      .map((m) => ({
        id: m.id,
        title: m.title || m.prompt || "Untitled model",
        prompt: m.prompt ?? "",
        previewImageUrl: m.previewImageUrl ?? null,
        glbUrl: m.glbUrl as string,
      }));
  }

  /** Fetches a rendered PNG (public endpoint, so no key is sent). */
  async function fetchBlob(url: string, signal?: AbortSignal): Promise<Blob> {
    let res: Response;
    try {
      res = await doFetch(url, { signal });
    } catch (cause) {
      if (signal?.aborted) throw new ApiError("cancelled", "Cancelled.");
      throw new ApiError(
        "network",
        cause instanceof Error ? cause.message : "Network request failed.",
      );
    }
    if (!res.ok) throw await errorFromResponse(res);
    return res.blob();
  }

  return { me, submit, poll, mine, fetchBlob };
}
