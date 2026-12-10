import type { Client } from "./client";
import { POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from "./config";
import { ApiError } from "./errors";
import type { JobProgress, ModelItem, Tier } from "./types";

export type GenerateOptions = {
  prompt: string;
  tier: Tier;
  signal?: AbortSignal;
  onProgress?: (progress: JobProgress) => void;
  pollIntervalMs?: number;
  timeoutMs?: number;
  /** Injected so tests do not wait in real time. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
};

export function sleepWithSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError("cancelled", "Cancelled."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ApiError("cancelled", "Cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Submits a Forge job and polls it until the GLB is ready, the job fails, or the timeout passes. */
export async function generateModel(
  client: Client,
  options: GenerateOptions,
): Promise<ModelItem> {
  const sleep = options.sleep ?? sleepWithSignal;
  const now = options.now ?? Date.now;
  const interval = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const timeout = options.timeoutMs ?? POLL_TIMEOUT_MS;
  const prompt = options.prompt.trim();

  const job = await client.submit(prompt, options.tier, options.signal);
  options.onProgress?.({
    status: "queued",
    elapsedSeconds: 0,
    etaRemainingSeconds: job.etaSeconds,
    previewImageUrl: job.previewImageUrl,
  });

  const deadline = now() + timeout;
  let previewImageUrl = job.previewImageUrl;

  for (;;) {
    await sleep(interval, options.signal);
    const result = await client.poll(job.jobId, options.signal);

    if (result.status === "done") {
      return {
        id: job.jobId,
        title: titleFromPrompt(prompt),
        prompt,
        previewImageUrl: result.previewImageUrl ?? previewImageUrl,
        glbUrl: result.glbUrl,
      };
    }
    if (result.status === "failed") {
      throw new ApiError("job_failed", result.message);
    }

    previewImageUrl = result.previewImageUrl ?? previewImageUrl;
    options.onProgress?.({
      status: result.status,
      elapsedSeconds: result.elapsedSeconds,
      etaRemainingSeconds: result.etaRemainingSeconds,
      previewImageUrl,
    });

    if (now() >= deadline) {
      throw new ApiError("timeout", "The model did not finish in time.");
    }
  }
}

export function titleFromPrompt(prompt: string): string {
  const text = prompt.trim().replace(/\s+/g, " ");
  const capitalised = text.charAt(0).toUpperCase() + text.slice(1);
  return capitalised.length > 60
    ? `${capitalised.slice(0, 57)}...`
    : capitalised;
}
