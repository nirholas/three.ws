import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createClient } from "../src/core/client.js";
import { ApiError, describeError, parseErrorBody } from "../src/core/errors.js";
import { generateModel, progressPercent, titleFromPrompt } from "../src/core/forge.js";
import { insertStill, insertTurntable } from "../src/core/insert.js";
import { ANGLES, stillUrl, turntableUrl } from "../src/core/render.js";
import { createStore } from "../src/core/storage.js";
import { fakeResponse, loadRecording, sequenceFetch } from "./helpers.js";

const fixture = loadRecording();
const noSleep = () => Promise.resolve();
const ok = (body, extra = {}) => fakeResponse({ body, ...extra });

describe("client against recorded production responses", () => {
  it("reads the account and the generate scope from /api/v1/me", async () => {
    const fetchImpl = sequenceFetch([ok(fixture.me)]);
    const account = await createClient({ apiKey: "sk_live_x", fetchImpl }).me();
    assert.equal(account.canGenerate, true);
    assert.equal(account.freeRemaining, 98);
    assert.equal(fetchImpl.calls[0].url, "https://three.ws/api/v1/me");
    assert.equal(fetchImpl.calls[0].init.headers.authorization, "Bearer sk_live_x");
  });

  it("flags a key without the generate scope", async () => {
    const me = JSON.parse(JSON.stringify(fixture.me));
    me.data.auth.scopes = ["read"];
    const account = await createClient({ apiKey: "k", fetchImpl: sequenceFetch([ok(me)]) }).me();
    assert.equal(account.canGenerate, false);
  });

  it("submits the Forge request the API expects", async () => {
    const fetchImpl = sequenceFetch([ok(fixture.submit)]);
    const job = await createClient({ apiKey: "k", fetchImpl }).submit(
      "a small marble chair with red accents",
      "draft",
    );
    assert.equal(job.jobId, fixture.submit.job_id);
    assert.equal(job.etaSeconds, 36);
    assert.equal(fetchImpl.calls[0].url, "https://three.ws/api/forge");
    assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), fixture.submitBody);
  });

  it("polls without sending the key and maps running and done", async () => {
    const fetchImpl = sequenceFetch([ok(fixture.running), ok(fixture.done)]);
    const client = createClient({ apiKey: "k", fetchImpl });
    const running = await client.poll("f1.abc");
    assert.equal(running.status, "running");
    assert.equal(running.etaRemainingSeconds, 33);
    const done = await client.poll("f1.abc");
    assert.equal(done.status, "done");
    assert.equal(done.glbUrl, fixture.done.glb_url);
    assert.equal(fetchImpl.calls[0].init.headers.authorization, undefined);
    assert.equal(fetchImpl.calls[0].url, "https://three.ws/api/forge?job=f1.abc");
  });

  it("maps a failed job", async () => {
    const fetchImpl = sequenceFetch([ok({ status: "failed", error: "bad geometry" })]);
    const result = await createClient({ apiKey: "k", fetchImpl }).poll("f1.x");
    assert.deepEqual(result, { status: "failed", message: "bad geometry" });
  });

  it("lists the user's models and drops entries with no GLB", async () => {
    const mine = { models: [...fixture.mine.models, { id: "x", title: "no file", glbUrl: null }] };
    const fetchImpl = sequenceFetch([ok(mine)]);
    const models = await createClient({ apiKey: "k", fetchImpl }).mine(24);
    assert.equal(models.length, fixture.mine.models.length);
    assert.equal(models[0].glbUrl, fixture.mine.models[0].glbUrl);
    assert.equal(fetchImpl.calls[0].url, "https://three.ws/api/forge/mine?limit=24");
  });
});

describe("errors", () => {
  it("parses both error body shapes", () => {
    assert.deepEqual(parseErrorBody(fixture.invalidJob), {
      code: "invalid_job",
      message: "Malformed job id.",
    });
    assert.deepEqual(parseErrorBody({ error: { code: "forbidden", message: "no scope" } }), {
      code: "forbidden",
      message: "no scope",
    });
    assert.equal(parseErrorBody(null).code, "request_failed");
  });

  it("turns a 401 into guidance about the key", async () => {
    const fetchImpl = sequenceFetch([
      ok({ error: "sign_in_required", message: "Sign in" }, { status: 401 }),
    ]);
    const error = await createClient({ apiKey: "k", fetchImpl })
      .submit("x", "draft")
      .catch((e) => e);
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, "sign_in_required");
    assert.match(describeError(error), /API key/);
  });

  it("carries Retry-After on a 429", async () => {
    const fetchImpl = sequenceFetch([
      ok({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "30" } }),
    ]);
    const error = await createClient({ apiKey: "k", fetchImpl }).me().catch((e) => e);
    assert.equal(error.retryAfterSeconds, 30);
    assert.match(describeError(error), /30 seconds/);
  });

  it("reports a network failure as a network error", async () => {
    const fetchImpl = sequenceFetch([new TypeError("Failed to fetch")]);
    const error = await createClient({ apiKey: "k", fetchImpl }).me().catch((e) => e);
    assert.equal(error.code, "network");
    assert.match(describeError(error), /Could not reach three.ws/);
  });

  it("maps 402 and 5xx to actionable text", () => {
    assert.match(describeError(new ApiError("x", "m", 402)), /credits/);
    assert.match(describeError(new ApiError("x", "m", 503)), /Try again in a minute/);
    assert.match(describeError(new Error("boom")), /Something went wrong/);
  });
});

describe("generateModel", () => {
  it("submits, reports progress while running and returns the finished model", async () => {
    const fetchImpl = sequenceFetch([ok(fixture.submit), ok(fixture.running), ok(fixture.done)]);
    const progress = [];
    const model = await generateModel(createClient({ apiKey: "k", fetchImpl }), {
      prompt: "  a small marble chair with red accents ",
      tier: "draft",
      sleep: noSleep,
      onProgress: (p) => progress.push(p),
    });
    assert.equal(model.glbUrl, fixture.done.glb_url);
    assert.equal(model.title, "A small marble chair with red accents");
    assert.deepEqual(progress.map((p) => p.status), ["queued", "running"]);
    assert.equal(progress[1].etaRemainingSeconds, 33);
  });

  it("throws job_failed with the server's reason", async () => {
    const fetchImpl = sequenceFetch([ok(fixture.submit), ok({ status: "failed", error: "no geometry produced" })]);
    const error = await generateModel(createClient({ apiKey: "k", fetchImpl }), {
      prompt: "chair",
      tier: "draft",
      sleep: noSleep,
    }).catch((e) => e);
    assert.equal(error.code, "job_failed");
    assert.equal(error.message, "no geometry produced");
  });

  it("times out when the job never finishes", async () => {
    let clock = 0;
    const fetchImpl = sequenceFetch([ok(fixture.submit), ...Array.from({ length: 5 }, () => ok(fixture.running))]);
    const error = await generateModel(createClient({ apiKey: "k", fetchImpl }), {
      prompt: "chair",
      tier: "draft",
      sleep: noSleep,
      now: () => (clock += 1000),
      timeoutMs: 3500,
    }).catch((e) => e);
    assert.equal(error.code, "timeout");
  });

  it("stops when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = sequenceFetch([ok(fixture.submit)]);
    const error = await generateModel(createClient({ apiKey: "k", fetchImpl }), {
      prompt: "chair",
      tier: "draft",
      signal: controller.signal,
    }).catch((e) => e);
    assert.equal(error.code, "cancelled");
  });

  it("titles and bounds progress", () => {
    assert.equal(titleFromPrompt("  brass   helmet "), "Brass helmet");
    assert.equal(titleFromPrompt("x".repeat(100)).length, 60);
    assert.equal(progressPercent({ elapsedSeconds: 3, etaRemainingSeconds: 33 }), 8);
    assert.equal(progressPercent({ elapsedSeconds: 100, etaRemainingSeconds: 0 }), 95);
    assert.equal(progressPercent({ elapsedSeconds: 3, etaRemainingSeconds: null }), 10);
  });
});

describe("render urls", () => {
  const glbUrl = "https://three.ws/cdn/forge/a b.glb";

  it("builds a still render URL with the chosen angle and background", () => {
    const url = new URL(stillUrl({ glbUrl, angle: "side", background: "dark" }));
    assert.equal(url.pathname, "/api/render/glb");
    assert.equal(url.searchParams.get("glbUrl"), glbUrl);
    assert.equal(url.searchParams.get("azimuth"), String(ANGLES.side.azimuth));
    assert.equal(url.searchParams.get("background"), "#14161a");
    assert.equal(url.searchParams.get("width"), "1536");
  });

  it("builds a GIF turntable URL", () => {
    const url = new URL(turntableUrl({ glbUrl, background: "transparent" }));
    assert.equal(url.pathname, "/api/render/animate");
    assert.equal(url.searchParams.get("format"), "gif");
    assert.equal(url.searchParams.get("src"), glbUrl);
    assert.equal(url.searchParams.get("spin"), "360");
    assert.equal(url.searchParams.get("bg"), "transparent");
  });
});

describe("insert", () => {
  const model = { title: "Marble chair", glbUrl: "https://three.ws/cdn/forge/x.glb" };
  const png = { type: "image/png" };
  const gif = { type: "image/gif" };

  function fakeDocument() {
    const calls = [];
    return {
      calls,
      addImage: async (blob, attrs) => calls.push(["addImage", blob, attrs]),
      addAnimatedImage: async (blob, attrs) => calls.push(["addAnimatedImage", blob, attrs]),
    };
  }

  it("adds a rendered PNG with a descriptive title", async () => {
    const fetchImpl = sequenceFetch([fakeResponse({ blob: png })]);
    const document = fakeDocument();
    await insertStill({
      client: createClient({ apiKey: "k", fetchImpl }),
      document,
      model,
      angle: "front",
      background: "white",
    });
    assert.equal(document.calls[0][0], "addImage");
    assert.equal(document.calls[0][1], png);
    assert.equal(document.calls[0][2].title, "Marble chair (render)");
    assert.match(fetchImpl.calls[0].url, /\/api\/render\/glb\?/);
    assert.equal(fetchImpl.calls[0].init.headers, undefined);
  });

  it("adds the GIF turntable as an animated image", async () => {
    const fetchImpl = sequenceFetch([fakeResponse({ blob: gif })]);
    const document = fakeDocument();
    await insertTurntable({
      client: createClient({ apiKey: "k", fetchImpl }),
      document,
      model,
      background: "transparent",
    });
    assert.equal(document.calls[0][0], "addAnimatedImage");
    assert.equal(document.calls[0][2].title, "Marble chair (turntable)");
  });

  it("refuses to insert a response that is not the expected image type", async () => {
    const fetchImpl = sequenceFetch([fakeResponse({ blob: { type: "text/html" } })]);
    const document = fakeDocument();
    const error = await insertTurntable({
      client: createClient({ apiKey: "k", fetchImpl }),
      document,
      model,
      background: "white",
    }).catch((e) => e);
    assert.equal(error.code, "bad_response");
    assert.equal(document.calls.length, 0);
  });

  it("surfaces a render rate limit from the server", async () => {
    const fetchImpl = sequenceFetch([
      fakeResponse({ status: 429, body: { error: "rate_limited" }, headers: { "retry-after": "45" } }),
    ]);
    const error = await insertStill({
      client: createClient({ apiKey: "k", fetchImpl }),
      document: fakeDocument(),
      model,
      angle: "front",
      background: "white",
    }).catch((e) => e);
    assert.equal(error.status, 429);
    assert.match(describeError(error), /45 seconds/);
  });
});

describe("storage", () => {
  it("round-trips through clientStorage", async () => {
    const data = new Map();
    const store = createStore({
      getItem: async (k) => data.get(k),
      setItem: async (k, v) => void data.set(k, v),
      removeItem: async (k) => void data.delete(k),
    });
    await store.set("a", "1");
    assert.equal(await store.get("a"), "1");
    assert.equal(data.get("a"), "1");
    await store.remove("a");
    assert.equal(await store.get("a"), null);
  });

  it("falls back to memory when clientStorage throws", async () => {
    const boom = async () => {
      throw new Error("unavailable");
    };
    const store = createStore({ getItem: boom, setItem: boom, removeItem: boom });
    await store.set("a", "1");
    assert.equal(await store.get("a"), "1");
    await store.remove("a");
    assert.equal(await store.get("a"), null);
  });

  it("works with no storage at all", async () => {
    const store = createStore(undefined);
    await store.set("k", "v");
    assert.equal(await store.get("k"), "v");
  });
});
