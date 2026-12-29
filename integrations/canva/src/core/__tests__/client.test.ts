import { createClient } from "src/core/client";
import { ApiError, describeError, parseErrorBody } from "src/core/errors";
import fixture from "./live-run.json";
import { jsonResponse, sequenceFetch } from "./helpers";

describe("client against recorded production responses", () => {
  it("reads the account and the generate scope from /api/v1/me", async () => {
    const { fetchImpl, calls } = sequenceFetch([jsonResponse(fixture.me)]);
    const account = await createClient({ apiKey: "sk_live_x", fetchImpl }).me();
    expect(account.canGenerate).toBe(true);
    expect(account.freeRemaining).toBe(98);
    expect(calls[0]?.url).toBe("https://three.ws/api/v1/me");
    expect(calls[0]?.init?.headers).toMatchObject({
      authorization: "Bearer sk_live_x",
    });
  });

  it("flags a key without the generate scope", async () => {
    const me = JSON.parse(JSON.stringify(fixture.me)) as typeof fixture.me;
    me.data.auth.scopes = ["read"];
    const { fetchImpl } = sequenceFetch([jsonResponse(me)]);
    const account = await createClient({ apiKey: "k", fetchImpl }).me();
    expect(account.canGenerate).toBe(false);
  });

  it("submits the Forge request the API expects", async () => {
    const { fetchImpl, calls } = sequenceFetch([jsonResponse(fixture.submit)]);
    const job = await createClient({ apiKey: "k", fetchImpl }).submit(
      "a small marble chair with red accents",
      "draft",
    );
    expect(job.jobId).toBe(fixture.submit.job_id);
    expect(job.etaSeconds).toBe(36);
    expect(calls[0]?.url).toBe("https://three.ws/api/forge");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      prompt: "a small marble chair with red accents",
      tier: "draft",
      path: "image",
      aspect_ratio: "1:1",
    });
  });

  it("polls without sending the key and maps running and done", async () => {
    const { fetchImpl, calls } = sequenceFetch([
      jsonResponse(fixture.running),
      jsonResponse(fixture.done),
    ]);
    const client = createClient({ apiKey: "k", fetchImpl });
    const running = await client.poll("f1.abc");
    expect(running).toMatchObject({
      status: "running",
      elapsedSeconds: 3,
      etaRemainingSeconds: 33,
    });
    const done = await client.poll("f1.abc");
    expect(done).toMatchObject({
      status: "done",
      glbUrl: fixture.done.glb_url,
    });
    expect(new Headers(calls[0]?.init?.headers).has("authorization")).toBe(
      false,
    );
    expect(calls[0]?.url).toBe("https://three.ws/api/forge?job=f1.abc");
  });

  it("maps a failed job", async () => {
    const { fetchImpl } = sequenceFetch([
      jsonResponse({ status: "failed", error: "bad geometry" }),
    ]);
    const result = await createClient({ apiKey: "k", fetchImpl }).poll("f1.x");
    expect(result).toEqual({ status: "failed", message: "bad geometry" });
  });

  it("lists the user's models and drops entries with no GLB", async () => {
    const mine = {
      models: [
        ...fixture.mine.models,
        { id: "x", title: "no file", glbUrl: null },
      ],
    };
    const { fetchImpl, calls } = sequenceFetch([jsonResponse(mine)]);
    const models = await createClient({ apiKey: "k", fetchImpl }).mine(24);
    expect(models).toHaveLength(fixture.mine.models.length);
    expect(models[0]).toMatchObject({
      id: fixture.mine.models[0]?.id,
      glbUrl: fixture.mine.models[0]?.glbUrl,
    });
    expect(calls[0]?.url).toBe("https://three.ws/api/forge/mine?limit=24");
  });
});

describe("error handling", () => {
  it("parses both error body shapes", () => {
    expect(parseErrorBody(fixture.invalidJob)).toEqual({
      code: "invalid_job",
      message: "Malformed job id.",
    });
    expect(
      parseErrorBody({ error: { code: "forbidden", message: "no scope" } }),
    ).toEqual({ code: "forbidden", message: "no scope" });
    expect(parseErrorBody(null).code).toBe("request_failed");
  });

  it("turns a 401 into guidance about the key", async () => {
    const { fetchImpl } = sequenceFetch([
      jsonResponse({ error: "sign_in_required", message: "Sign in" }, 401),
    ]);
    const error = await createClient({ apiKey: "k", fetchImpl })
      .submit("x", "draft")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("sign_in_required");
    expect(describeError(error)).toMatch(/API key/);
  });

  it("carries Retry-After on a 429", async () => {
    const { fetchImpl } = sequenceFetch([
      jsonResponse({ error: "rate_limited" }, 429, { "retry-after": "30" }),
    ]);
    const error = await createClient({ apiKey: "k", fetchImpl })
      .mine()
      .catch((e: unknown) => e);
    expect(describeError(error)).toBe(
      "Too many requests. Try again in 30 seconds.",
    );
  });

  it("reports a network failure as its own code", async () => {
    const { fetchImpl } = sequenceFetch([new TypeError("Failed to fetch")]);
    const error = await createClient({ apiKey: "k", fetchImpl })
      .me()
      .catch((e: unknown) => e);
    expect((error as ApiError).code).toBe("network");
    expect(describeError(error)).toMatch(/Could not reach three\.ws/);
  });
});
