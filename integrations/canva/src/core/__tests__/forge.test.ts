import { createClient } from "src/core/client";
import { ApiError } from "src/core/errors";
import { generateModel, titleFromPrompt } from "src/core/forge";
import type { JobProgress } from "src/core/types";
import fixture from "./live-run.json";
import { jsonResponse, sequenceFetch } from "./helpers";

const noSleep = () => Promise.resolve();

describe("generateModel", () => {
  it("submits, reports progress while running and returns the finished model", async () => {
    const { fetchImpl } = sequenceFetch([
      jsonResponse(fixture.submit),
      jsonResponse(fixture.running),
      jsonResponse(fixture.done),
    ]);
    const progress: JobProgress[] = [];
    const model = await generateModel(
      createClient({ apiKey: "k", fetchImpl }),
      {
        prompt: "  a small marble chair with red accents ",
        tier: "draft",
        sleep: noSleep,
        onProgress: (p) => progress.push(p),
      },
    );
    expect(model.glbUrl).toBe(fixture.done.glb_url);
    expect(model.title).toBe("A small marble chair with red accents");
    expect(model.previewImageUrl).toBe(fixture.done.preview_image_url);
    expect(progress.map((p) => p.status)).toEqual(["queued", "running"]);
    expect(progress[1]?.etaRemainingSeconds).toBe(33);
  });

  it("throws job_failed with the server's reason", async () => {
    const { fetchImpl } = sequenceFetch([
      jsonResponse(fixture.submit),
      jsonResponse({ status: "failed", error: "no geometry produced" }),
    ]);
    const error = await generateModel(
      createClient({ apiKey: "k", fetchImpl }),
      {
        prompt: "chair",
        tier: "draft",
        sleep: noSleep,
      },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: "job_failed",
      message: "no geometry produced",
    });
  });

  it("times out when the job never finishes", async () => {
    let clock = 0;
    const responses = [
      jsonResponse(fixture.submit),
      ...Array.from({ length: 5 }, () => jsonResponse(fixture.running)),
    ];
    const { fetchImpl } = sequenceFetch(responses);
    const error = await generateModel(
      createClient({ apiKey: "k", fetchImpl }),
      {
        prompt: "chair",
        tier: "draft",
        timeoutMs: 3000,
        sleep: async () => {
          clock += 1000;
        },
        now: () => clock,
      },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "timeout" });
  });

  it("stops with cancelled when the signal aborts during the wait", async () => {
    const { fetchImpl } = sequenceFetch([jsonResponse(fixture.submit)]);
    const controller = new AbortController();
    const error = await generateModel(
      createClient({ apiKey: "k", fetchImpl }),
      {
        prompt: "chair",
        tier: "draft",
        signal: controller.signal,
        pollIntervalMs: 60_000,
        onProgress: () => controller.abort(),
      },
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "cancelled" });
  });
});

describe("titleFromPrompt", () => {
  it("collapses whitespace, capitalises and truncates", () => {
    expect(titleFromPrompt("a   red\nfox")).toBe("A red fox");
    const long = titleFromPrompt("x".repeat(100));
    expect(long).toHaveLength(60);
    expect(long.endsWith("...")).toBe(true);
  });
});
