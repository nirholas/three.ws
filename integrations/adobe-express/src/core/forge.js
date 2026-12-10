import { POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from "./config.js";
import { ApiError } from "./errors.js";

export function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError("cancelled", "Cancelled."));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ApiError("cancelled", "Cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function titleFromPrompt(prompt) {
  const text = prompt.trim().replace(/\s+/g, " ");
  const capitalised = text.charAt(0).toUpperCase() + text.slice(1);
  return capitalised.length > 60 ? `${capitalised.slice(0, 57)}...` : capitalised;
}

/**
 * Submits a Forge job and polls it until the GLB is ready, the job fails, or the timeout passes.
 * `sleep` and `now` are injectable so tests do not wait in real time.
 */
export async function generateModel(client, options) {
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

/** Elapsed against the estimated total, held below 95 so the bar never claims to be done early. */
export function progressPercent(progress) {
  const remaining = progress.etaRemainingSeconds;
  if (remaining == null) return 10;
  const total = progress.elapsedSeconds + remaining;
  if (total <= 0) return 10;
  return Math.max(5, Math.min(95, Math.round((progress.elapsedSeconds / total) * 100)));
}
