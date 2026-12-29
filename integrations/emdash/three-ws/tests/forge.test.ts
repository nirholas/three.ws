import { describe, expect, it } from "vitest";

import { classify, embedHtml, isForgeUrl, viewerUrl, withDeadline, TimeoutError } from "../src/forge.js";
import { applyOutcome, isDue, newRecord, toView } from "../src/models.js";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const GLB = "https://three.ws/cdn/forge/abc123/creation-1.glb";

describe("classify", () => {
	it("reads a queued submit as pending with the job id, ETA and preview", () => {
		const outcome = classify(202, {
			job_id: "job-1",
			status: "queued",
			backend: "trellis_selfhost",
			preview_image_url: "/cdn/forge/abc123/preview.jpg",
			eta_seconds: 90,
		});
		expect(outcome).toEqual({
			kind: "pending",
			jobId: "job-1",
			status: "queued",
			backend: "trellis_selfhost",
			previewImageUrl: "https://three.ws/cdn/forge/abc123/preview.jpg",
			etaSeconds: 90,
		});
	});

	it("reads a finished poll as done and keeps the durable flag", () => {
		expect(classify(200, { status: "done", glb_url: GLB, durable: true, backend: "trellis_selfhost" })).toMatchObject({
			kind: "done",
			glbUrl: GLB,
			durable: true,
		});
		expect(classify(200, { status: "done", glb_url: "https://provider.example/tmp.glb", durable: false })).toMatchObject({
			kind: "done",
			durable: false,
		});
		// Cached answers omit the flag; only an explicit false means short-lived.
		expect(classify(200, { glb_url: GLB })).toMatchObject({ kind: "done", durable: true });
	});

	it("fails a 200 whose status is failed with the reason as the message", () => {
		expect(classify(200, { status: "failed", error: "The mesh had no faces." })).toEqual({
			kind: "fatal",
			code: "generation_failed",
			message: "The mesh had no faces.",
		});
	});

	it("treats a rejected key as fatal and points at the API key page", () => {
		const outcome = classify(401, { error: "sign_in_required", message: "Sign in" });
		expect(outcome.kind).toBe("fatal");
		if (outcome.kind !== "fatal") throw new Error("expected fatal");
		expect(outcome.code).toBe("sign_in_required");
		expect(outcome.message).toContain("https://three.ws/dashboard/api-keys");
	});

	it("waits until the daily quota resets", () => {
		const outcome = classify(
			429,
			{ error: "rate_limited", limit: "generation_daily", reset_at: "2026-11-29T00:00:00.000Z" },
			undefined,
			NOW,
		);
		expect(outcome).toMatchObject({ kind: "retry", quota: true, retryAfterS: 12 * 3600 });
	});

	it("retries a burst rate limit after the Retry-After header", () => {
		const outcome = classify(429, { error: "rate_limited" }, new Headers({ "retry-after": "17" }), NOW);
		expect(outcome).toMatchObject({ kind: "retry", quota: false, retryAfterS: 17 });
	});

	it("retries an idempotent replay that is still running", () => {
		expect(classify(409, { error: "idempotency_in_progress", retry_after: 2 })).toMatchObject({
			kind: "retry",
			code: "idempotency_in_progress",
			retryAfterS: 2,
		});
	});

	it("retries busy lanes and gateway errors, and fails other client errors", () => {
		expect(classify(503, { error: "lane_busy" })).toMatchObject({ kind: "retry", code: "lane_busy", retryAfterS: 30 });
		expect(classify(502, {})).toMatchObject({ kind: "retry", code: "http_502" });
		expect(classify(422, { error: "idempotency_key_reused", message: "Different body" })).toEqual({
			kind: "fatal",
			code: "idempotency_key_reused",
			message: "Different body",
		});
	});

	it("retries a 2xx with no job id instead of losing the model", () => {
		expect(classify(200, { status: "queued" })).toMatchObject({ kind: "retry", code: "no_job" });
	});
});

describe("withDeadline", () => {
	it("rejects with a TimeoutError when the call outlives the deadline", async () => {
		const never = new Promise<never>(() => undefined);
		await expect(withDeadline(never, 20)).rejects.toBeInstanceOf(TimeoutError);
	});

	it("passes the value through when the call is in time", async () => {
		await expect(withDeadline(Promise.resolve(7), 1_000)).resolves.toBe(7);
	});
});

describe("embed helpers", () => {
	it("builds an escaped iframe for the hosted viewer", () => {
		const html = embedHtml(GLB, 'A "quoted" <title>');
		expect(html).toContain(`src="${viewerUrl(GLB).replace(/&/g, "&amp;")}"`);
		expect(html).toContain('title="A &quot;quoted&quot; &lt;title&gt;"');
		expect(viewerUrl(GLB)).toBe(`https://three.ws/viewer?src=${encodeURIComponent(GLB)}`);
	});

	it("only treats HTTPS three.ws URLs as fetchable", () => {
		expect(isForgeUrl("https://three.ws/cdn/x.png")).toBe(true);
		expect(isForgeUrl("http://three.ws/cdn/x.png")).toBe(false);
		expect(isForgeUrl("https://three.ws.evil.example/x.png")).toBe(false);
		expect(isForgeUrl("not a url")).toBe(false);
	});
});

describe("applyOutcome", () => {
	const base = newRecord("A bronze compass", "draft", NOW, "user-1");

	it("moves a submitted model to generating with its job id", () => {
		const next = applyOutcome(base, { kind: "pending", jobId: "job-1", status: "queued", etaSeconds: 80 }, NOW);
		expect(next).toMatchObject({ status: "generating", jobId: "job-1", forgeStatus: "queued", etaSeconds: 80 });
		expect(isDue(next, NOW)).toBe(true);
	});

	it("schedules a retry and counts the attempt", () => {
		const next = applyOutcome(
			base,
			{ kind: "retry", code: "lane_busy", message: "Busy", retryAfterS: 30 },
			NOW,
		);
		expect(next).toMatchObject({ status: "submitting", attempts: 1, notice: "Busy" });
		expect(next.nextAttemptAt).toBe(new Date(NOW + 30_000).toISOString());
		expect(isDue(next, NOW + 29_000)).toBe(false);
		expect(isDue(next, NOW + 30_000)).toBe(true);
	});

	it("explains a quota pause in plain words", () => {
		const next = applyOutcome(
			base,
			{ kind: "retry", code: "rate_limited", message: "x", retryAfterS: 60, quota: true, until: "2026-11-29T00:00:00Z" },
			NOW,
		);
		expect(next.notice).toBe("Daily generation limit reached on this three.ws account. Resumes 2026-11-29T00:00:00Z.");
	});

	it("re-polls a non-durable result before accepting it", () => {
		const generating = { ...base, status: "generating" as const, jobId: "job-1" };
		const first = applyOutcome(generating, { kind: "done", glbUrl: "https://p.example/t.glb", durable: false }, NOW);
		expect(first).toMatchObject({ status: "generating", durableChecks: 1 });
		expect(first.glbUrl).toBeUndefined();
		const second = applyOutcome(first, { kind: "done", glbUrl: "https://p.example/t.glb", durable: false }, NOW);
		expect(second.status).toBe("generating");
		const third = applyOutcome(second, { kind: "done", glbUrl: "https://p.example/t.glb", durable: false }, NOW);
		expect(third).toMatchObject({ status: "done", durable: false, glbUrl: "https://p.example/t.glb" });
	});

	it("finishes a durable result and exposes the embed in the view", () => {
		const generating = { ...base, status: "generating" as const, jobId: "job-1", notice: "old" };
		const done = applyOutcome(generating, { kind: "done", glbUrl: GLB, durable: true, backend: "trellis_selfhost" }, NOW);
		expect(done).toMatchObject({ status: "done", glbUrl: GLB, durable: true, completedAt: new Date(NOW).toISOString() });
		expect(done.notice).toBeUndefined();
		const view = toView("id-1", done);
		expect(view.viewerUrl).toBe(viewerUrl(GLB));
		expect(view.embedHtml).toContain("<iframe");
	});

	it("fails on a fatal outcome and keeps the reason", () => {
		const next = applyOutcome(base, { kind: "fatal", code: "sign_in_required", message: "Bad key" }, NOW);
		expect(next).toMatchObject({ status: "failed", error: { code: "sign_in_required", message: "Bad key" } });
		expect(isDue(next, NOW)).toBe(false);
	});
});
