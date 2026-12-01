// End-to-end tests through the real EmDash sandbox: the plugin runs in a
// Worker Loader isolate and every storage, settings, media and HTTP call
// crosses the production bridge. Only three.ws itself is answered by the
// test host, with the response shapes the live Forge API returns.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPluginRuntimeTestHost, type PluginRuntimeTestHost } from "@emdash-cms/plugin-test";

const FORGE = "https://three.ws/api/forge";
const KEY = "sk_live_testkey_0123456789abcdef";
const JOB = "job_7f3a9c";
const PREVIEW = "https://three.ws/cdn/forge/abc123/preview.png";
const GLB = "https://three.ws/cdn/forge/abc123/creation-1.glb";
const ENCRYPTION_KEY = "emdash_enc_v1_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
// A real 1x1 PNG, so the media library accepts the import.
const PNG = Uint8Array.from(
	atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),
	(c) => c.charCodeAt(0),
);

interface StoredModel {
	prompt: string;
	tier: string;
	status: string;
	attempts: number;
	jobId?: string;
	glbUrl?: string;
	durable?: boolean;
	nextAttemptAt?: string;
	notice?: string;
	mediaId?: string;
	mediaUrl?: string;
	previewNote?: string;
	error?: { code: string; message: string };
	createdBy?: string;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

const queued = () =>
	json(202, {
		job_id: JOB,
		creation_id: "creation-1",
		status: "queued",
		backend: "trellis_selfhost",
		preview_image_url: PREVIEW,
		eta_seconds: 80,
	});
const finished = (durable = true) =>
	json(200, {
		job_id: JOB,
		status: "done",
		glb_url: durable ? GLB : "https://three.ws/api/forge/provider-tmp.glb",
		durable,
		backend: "trellis_selfhost",
		preview_image_url: PREVIEW,
		tier: "draft",
	});
const previewPng = () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });

let host: PluginRuntimeTestHost | undefined;

beforeEach(() => {
	vi.stubEnv("EMDASH_ENCRYPTION_KEY", ENCRYPTION_KEY);
});

afterEach(async () => {
	await host?.dispose();
	host = undefined;
	vi.unstubAllEnvs();
});

async function start(withKey = true): Promise<PluginRuntimeTestHost> {
	host = await createPluginRuntimeTestHost();
	if (withKey) await host.actions.plugin.updateSettings({ apiKey: KEY });
	return host;
}

async function onlyModel(h: PluginRuntimeTestHost): Promise<{ id: string; data: StoredModel }> {
	const models = await h.inspect.storage.list<StoredModel>("models");
	expect(models).toHaveLength(1);
	return models[0]!;
}

async function tick(h: PluginRuntimeTestHost, at: number): Promise<void> {
	await h.transport.invokeHook("cron", { name: "poll-forge", scheduledAt: new Date(at).toISOString() });
}

function forgeRequests(h: PluginRuntimeTestHost) {
	return h.http.requests().filter((request) => request.url.startsWith(FORGE));
}

function texts(blocks: unknown): string {
	return JSON.stringify(blocks);
}

describe("activation", () => {
	it("schedules the recurring Forge poll", async () => {
		const h = await start(false);
		await expect(h.inspect.scheduledTasks()).resolves.toContainEqual(
			expect.objectContaining({ name: "poll-forge", schedule: "* * * * *" }),
		);
	});
});

describe("admin page", () => {
	it("asks for an API key first and stores it encrypted", async () => {
		const h = await start(false);
		const page = await h.admin.loadPage("/models");
		expect(texts(page.blocks)).toContain("Connect your three.ws account");
		expect(texts(page.blocks)).toContain("https://three.ws/dashboard/api-keys");
		expect(texts(page.blocks)).not.toContain('"block_id":"generate"');

		const rejected = await h.admin.submit("/models", "save_key", { apiKey: "hello" }, { blockId: "connect" });
		expect(rejected.toast).toMatchObject({ type: "error" });
		expect(await h.inspect.settings.raw("apiKey")).toBeNull();

		const saved = await h.admin.submit("/models", "save_key", { apiKey: KEY }, { blockId: "connect" });
		expect(saved.toast).toMatchObject({ type: "success" });
		expect(texts(saved.blocks)).toContain('"block_id":"generate"');
		const envelope = await h.inspect.settings.raw("apiKey");
		expect(envelope).toMatchObject({ v: 1 });
		expect(JSON.stringify(envelope)).not.toContain(KEY);
	});

	it("shows a helpful empty state before the first model", async () => {
		const h = await start();
		const page = await h.admin.loadPage("/models");
		expect(texts(page.blocks)).toContain("No 3D models yet");
		expect(texts(page.blocks)).toContain('"action_id":"generate"');
	});

	it("generates a model, finishes it on the cron, and imports the preview into media", async () => {
		const h = await start();
		await h.http.respond(FORGE, queued());

		const submitted = await h.admin.submit(
			"/models",
			"generate",
			{ prompt: "A weathered bronze compass", tier: "standard" },
			{ blockId: "generate" },
		);
		expect(submitted.toast).toMatchObject({ type: "info" });
		expect(texts(submitted.blocks)).toContain("Generating");

		const first = await onlyModel(h);
		expect(first.data).toMatchObject({ status: "generating", jobId: JOB, tier: "standard", attempts: 0 });

		const [submit] = forgeRequests(h);
		expect(submit).toMatchObject({ method: "POST" });
		expect(submit!.headers).toMatchObject({
			authorization: `Bearer ${KEY}`,
			"x-forge-client": "emdash",
			"idempotency-key": `emdash-${first.id}`,
		});
		expect(JSON.parse(new TextDecoder().decode(submit!.body))).toEqual({
			prompt: "A weathered bronze compass",
			tier: "standard",
			path: "image",
			aspect_ratio: "1:1",
		});

		await h.http.respond(`${FORGE}?job=${JOB}`, finished());
		await h.http.respond(PREVIEW, previewPng());
		h.scheduled.setTime(new Date(Date.now() + 120_000));
		await h.scheduled.run();

		const done = await onlyModel(h);
		expect(done.data).toMatchObject({ status: "done", glbUrl: GLB, durable: true });
		const poll = forgeRequests(h).find((request) => request.method === "GET");
		// The poll must carry the same client header, or three.ws cannot find
		// the stored creation and answers with a short-lived provider link.
		expect(poll!.headers).toMatchObject({ authorization: `Bearer ${KEY}`, "x-forge-client": "emdash" });

		expect(done.data.mediaId).toEqual(expect.any(String));
		expect(done.data.previewNote).toBeUndefined();
		await expect(h.inspect.mediaBytes(done.data.mediaId!)).resolves.toEqual(PNG);
		await expect(h.inspect.media(done.data.mediaId!)).resolves.toMatchObject({
			success: true,
			data: { item: expect.objectContaining({ mimeType: "image/png" }) },
		});

		const detail = await h.admin.act("/models", "model", { value: `focus:${done.id}` });
		const rendered = texts(detail.blocks);
		expect(rendered).toContain("<iframe");
		expect(rendered).toContain(encodeURIComponent(GLB));
		expect(rendered).toContain("Download GLB");

		const widget = await h.admin.loadWidget("recent");
		expect(texts(widget.blocks)).toContain("A weathered bronze compass");
	});

	it("removes a model from the list without touching its media", async () => {
		const h = await start();
		await h.http.respond(FORGE, finished());
		await h.http.respond(PREVIEW, previewPng());
		await h.admin.submit("/models", "generate", { prompt: "A ceramic teapot" }, { blockId: "generate" });
		const model = await onlyModel(h);
		expect(model.data.status).toBe("done");
		const removed = await h.admin.act("/models", "model", { value: `remove:${model.id}` });
		expect(removed.toast?.message).toContain("preview image stays in your media library");
		await expect(h.inspect.storage.list("models")).resolves.toEqual([]);
		await expect(h.inspect.mediaBytes(model.data.mediaId!)).resolves.toEqual(PNG);
	});

	it("rejects a prompt that is too short", async () => {
		const h = await start();
		const response = await h.admin.submit("/models", "generate", { prompt: "a" }, { blockId: "generate" });
		expect(response.toast).toMatchObject({ type: "error" });
		expect(response.toast?.message).toContain("at least 3 characters");
		await expect(h.inspect.storage.list("models")).resolves.toEqual([]);
		expect(forgeRequests(h)).toEqual([]);
	});
});

describe("background lifecycle", () => {
	it("retries a busy lane later with the same idempotency key, never early", async () => {
		const h = await start();
		await h.http.respond(FORGE, json(503, { error: "lane_busy", message: "Every lane is busy.", retry_after: 45 }));
		const created = Date.now();
		await h.admin.submit("/models", "generate", { prompt: "A vintage camera" }, { blockId: "generate" });

		const waiting = await onlyModel(h);
		expect(waiting.data).toMatchObject({ status: "submitting", attempts: 1, notice: "Every lane is busy." });
		expect(Date.parse(waiting.data.nextAttemptAt!)).toBeGreaterThanOrEqual(created + 45_000);

		await tick(h, created + 10_000);
		expect(forgeRequests(h)).toHaveLength(1);

		await h.http.respond(FORGE, queued());
		await tick(h, created + 60_000);
		const requests = forgeRequests(h);
		expect(requests).toHaveLength(2);
		expect(requests[1]!.headers["idempotency-key"]).toBe(requests[0]!.headers["idempotency-key"]);
		await expect(onlyModel(h)).resolves.toMatchObject({ data: { status: "generating", jobId: JOB } });
	});

	it("fails a model when three.ws rejects the key", async () => {
		const h = await start();
		await h.http.respond(FORGE, json(401, { error: "sign_in_required", message: "Sign in to forge." }));
		const response = await h.admin.submit("/models", "generate", { prompt: "A brass lantern" }, { blockId: "generate" });
		expect(response.toast).toMatchObject({ type: "error" });
		const model = await onlyModel(h);
		expect(model.data).toMatchObject({ status: "failed", error: { code: "sign_in_required" } });
		expect(model.data.error!.message).toContain("dashboard/api-keys");
		expect(texts(response.blocks)).toContain("Generate again");
	});

	it("re-polls a temporary download link until three.ws stores the model", async () => {
		const h = await start();
		await h.http.respond(FORGE, queued());
		const created = Date.now();
		await h.admin.submit("/models", "generate", { prompt: "A carved wooden owl" }, { blockId: "generate" });

		await h.http.respond(`${FORGE}?job=${JOB}`, finished(false));
		await tick(h, created + 60_000);
		const moving = await onlyModel(h);
		expect(moving.data).toMatchObject({ status: "generating" });
		expect(moving.data.glbUrl).toBeUndefined();

		await h.http.respond(`${FORGE}?job=${JOB}`, finished(true));
		await h.http.respond(PREVIEW, previewPng());
		await tick(h, created + 120_000);
		await expect(onlyModel(h)).resolves.toMatchObject({ data: { status: "done", glbUrl: GLB, durable: true } });
	});

	it("keeps the model ready when the preview cannot be imported", async () => {
		const h = await start();
		await h.http.respond(FORGE, finished());
		await h.http.respond(PREVIEW, new Response("gone", { status: 404, headers: { "content-type": "text/plain" } }));
		await h.admin.submit("/models", "generate", { prompt: "A glass terrarium" }, { blockId: "generate" });
		const model = await onlyModel(h);
		expect(model.data).toMatchObject({ status: "done", previewNote: "Downloading the preview answered HTTP 404." });
		expect(model.data.mediaId).toBeUndefined();
	});
});

describe("JSON routes and MCP tools", () => {
	const csrf = { "X-EmDash-Request": "1" };

	it("lets a contributor generate and read models, and blocks subscribers", async () => {
		const h = await start();
		const contributor = await h.fixtures.user({ email: "writer@example.com", role: "contributor" });
		const subscriber = await h.fixtures.user({ email: "reader@example.com", role: "subscriber" });

		const forbidden = await h.actions.routes.request("models/create", {
			user: subscriber,
			headers: csrf,
			body: { prompt: "A paper lantern" },
		});
		expect(forbidden.status).toBe(403);

		await h.http.respond(FORGE, queued());
		const created = await h.actions.routes.request("models/create", {
			user: contributor,
			headers: csrf,
			body: { prompt: "A paper lantern", tier: "draft" },
		});
		expect(created.status).toBe(200);
		const { data: createdBody } = (await created.json()) as {
			data: { ok: true; model: { id: string; status: string; viewerUrl?: string } };
		};
		expect(createdBody).toMatchObject({ ok: true, model: { status: "generating" } });
		expect(createdBody.model.viewerUrl).toBeUndefined();
		await expect(onlyModel(h)).resolves.toMatchObject({ data: { createdBy: contributor.id } });

		await h.http.respond(`${FORGE}?job=${JOB}`, finished());
		await h.http.respond(PREVIEW, previewPng());
		const read = await h.actions.routes.request("models/get", {
			user: subscriber,
			headers: csrf,
			body: { id: createdBody.model.id },
		});
		const { data: readBody } = (await read.json()) as {
			data: { ok: true; model: { status: string; glbUrl: string; embedHtml: string } };
		};
		expect(readBody.model).toMatchObject({ status: "done", glbUrl: GLB });
		expect(readBody.model.embedHtml).toContain("<iframe");

		const list = await h.actions.routes.request("models/list", {
			user: subscriber,
			headers: csrf,
			body: { status: "done" },
		});
		const { data: listBody } = (await list.json()) as { data: { ok: true; models: Array<{ id: string }> } };
		expect(listBody.models.map((model) => model.id)).toEqual([createdBody.model.id]);

		const empty = await h.actions.routes.request("models/list", {
			user: subscriber,
			headers: csrf,
			body: { status: "failed" },
		});
		await expect(empty.json()).resolves.toMatchObject({ data: { ok: true, models: [] } });
	});

	it("returns stable errors for bad input, unknown ids and a missing key", async () => {
		const h = await start(false);
		const admin = await h.fixtures.user({ email: "admin@example.com", role: "admin" });
		const call = async (name: string, body: unknown) => {
			const response = await h.actions.routes.request(name, { user: admin, headers: csrf, body });
			return ((await response.json()) as { data: unknown }).data;
		};
		await expect(call("models/create", { prompt: "A paper lantern" })).resolves.toMatchObject({
			ok: false,
			error: "not_connected",
		});
		await expect(call("models/create", { prompt: "" })).resolves.toMatchObject({ ok: false, error: "invalid_input" });
		await expect(call("models/get", { id: "6f1c1f0e-2a8b-4c1e-9a55-3b2f7e9d1c00" })).resolves.toMatchObject({
			ok: false,
			error: "not_found",
		});
		await expect(call("models/list", { limit: 500 })).resolves.toMatchObject({ ok: false, error: "invalid_input" });
		expect(forgeRequests(h)).toEqual([]);
	});

	it("declares the MCP tools against the private routes", async () => {
		const h = await start(false);
		const tools = (h.manifest as unknown as { mcp?: { tools?: Array<{ name: string; route: string; destructive?: boolean }> } })
			.mcp?.tools;
		expect(tools).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "generate_3d_model", route: "models/create", destructive: true }),
				expect.objectContaining({ name: "get_3d_model", route: "models/get" }),
				expect.objectContaining({ name: "list_3d_models", route: "models/list" }),
			]),
		);
	});
});
