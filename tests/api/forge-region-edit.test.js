/**
 * Tests for "Edit a part" (api/forge-region-edit.js and the job it runs,
 * api/_lib/region-edit-job.js).
 *
 * Only the edges are stubbed: the renderer, xAI, the text-to-image ladder (the
 * drawer used without a Grok key), /api/forge, object storage and the GLB
 * download. The region resolution, the step machine, the lease, the lineage
 * and the geometry itself (api/_lib/glb-region-replace.js) all run for real,
 * so the finished GLB is checked byte for byte.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import { Document, NodeIO } from '@gltf-transform/core';
import { validateBytes } from 'gltf-validator';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'region-edit-test-secret-region-edit-test-secret';

let currentUser = { id: 'user-a' };
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => currentUser,
}));

vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const mod = await importOriginal();
	return {
		...mod,
		assertPublicHttpsUrl: vi.fn(async (url) => {
			const parsed = new URL(url);
			if (parsed.protocol !== 'https:') throw new mod.SsrfError('https required');
			return url;
		}),
	};
});

const generateRefund = vi.fn(async () => {});
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateRefund: (...a) => generateRefund(...a),
			mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
	};
});

// ── storage: job state with etags, stored objects, persisted images ──────────
const jsonStore = new Map(); // key -> { data, etag }
let etagSeq = 0;
vi.mock('../../api/_lib/pano-scene-job.js', () => ({
	readJsonObject: vi.fn(async (key) => {
		const hit = jsonStore.get(key);
		return hit ? { data: structuredClone(hit.data), etag: hit.etag } : null;
	}),
	writeJsonObject: vi.fn(async (key, data, { ifNoneMatch = false, ifMatch = null } = {}) => {
		const hit = jsonStore.get(key);
		if (ifNoneMatch && hit) return null;
		if (ifMatch && (!hit || hit.etag !== ifMatch)) return null;
		const etag = `"e${++etagSeq}"`;
		jsonStore.set(key, { data: structuredClone(data), etag });
		return etag;
	}),
}));

const objects = new Map(); // url -> bytes (stored GLBs, persisted images, and the source models)
vi.mock('../../api/_lib/r2.js', async (importOriginal) => ({
	...(await importOriginal()),
	putObject: vi.fn(async ({ key, body }) => {
		objects.set(`https://cdn.test/${key}`, Buffer.from(body));
	}),
	cdnUrl: (key) => `https://cdn.test/${key}`,
}));

let imageSeq = 0;
const persistImageBytes = vi.fn(async (bytes) => {
	const url = `https://cdn.test/forge/refs/${++imageSeq}.png`;
	objects.set(url, Buffer.from(bytes));
	return url;
});
vi.mock('../../api/_lib/image-persist.js', async (importOriginal) => ({
	...(await importOriginal()),
	persistImageBytes: (...a) => persistImageBytes(...a),
}));

// The GLB download goes through the pinned SSRF fetch.
vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => ({
	...(await importOriginal()),
	fetchSafePublicUrlPinned: vi.fn(async (url) => {
		const bytes = objects.get(url);
		if (!bytes) return new Response('missing', { status: 404 });
		return new Response(bytes, { status: 200 });
	}),
}));

// ── renderer, xAI, the ladder ───────────────────────────────────────────────
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const renderGlbToPng = vi.fn(async () => PNG);
vi.mock('../../api/_lib/render-glb.js', async (importOriginal) => ({
	...(await importOriginal()),
	renderGlbToPng: (...a) => renderGlbToPng(...a),
}));

let grokConfigured = false;
// Grok runs on a caller's own saved key, or on the platform key for admins.
let savedGrokKey = null;
let adminCaller = false;
vi.mock('../../api/_lib/agent-grok-key.js', () => ({ loadOwnerGrokKey: async () => savedGrokKey }));
vi.mock('../../api/_lib/admin.js', () => ({ isAdminUser: async (user) => Boolean(user) && adminCaller }));
vi.mock('../../api/_lib/db.js', async (importOriginal) => ({
	...(await importOriginal()),
	sql: async () => [{ id: currentUser.id, wallet_address: null, is_admin: adminCaller }],
}));
// The real shared rule (api/_lib/xai-access.js) decides; only the users table
// and the saved-key store above stand in for the database.
const editXaiImage = vi.fn(async () => ({ bytes: PNG, b64: PNG.toString('base64'), mime: 'image/png' }));
vi.mock('../../api/_lib/xai-image.js', async (importOriginal) => ({
	...(await importOriginal()),
	xaiImageConfigured: () => grokConfigured,
	editXaiImage: (...a) => editXaiImage(...a),
}));

const textToImage = vi.fn(async () => ({ imageUrl: 'https://cdn.test/forge/refs/ladder.png', model: 'pollinations/flux' }));
vi.mock('../../api/_mcp3d/text-to-image.js', () => ({ textToImage: (...a) => textToImage(...a) }));

const { default: handler } = await import('../../api/forge-region-edit.js');
const { decodeRegionJobToken } = await import('../../api/_lib/region-edit-job.js');

// ── models built in code ────────────────────────────────────────────────────

function boxPrimitive(doc, buffer, { half = [0.5, 0.5, 0.5] } = {}) {
	const pos = [];
	for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pos.push(sx * half[0], sy * half[1], sz * half[2]);
	const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
	return doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer));
}

async function modelBytes() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene('scene');
	doc.getRoot().setDefaultScene(scene);
	const seat = doc.createNode('seat').setMesh(doc.createMesh('seat').addPrimitive(boxPrimitive(doc, buffer, { half: [1, 0.1, 1] })));
	const leg = doc
		.createNode('leg')
		.setTranslation([0.8, -0.6, 0.8])
		.setMesh(doc.createMesh('leg').addPrimitive(boxPrimitive(doc, buffer, { half: [0.1, 0.5, 0.1] })));
	scene.addChild(seat).addChild(leg);
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

async function partBytes() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene();
	doc.getRoot().setDefaultScene(scene);
	scene.addChild(doc.createNode('generated').setMesh(doc.createMesh().addPrimitive(boxPrimitive(doc, buffer, { half: [1, 2, 1] }))));
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

const SOURCE = 'https://cdn.test/models/chair.glb';
const PART = 'https://cdn.test/forge/part.glb';

// ── /api/forge ──────────────────────────────────────────────────────────────
let forgeCalls = [];
let forgeAnswers = {};
function installForge() {
	forgeCalls = [];
	forgeAnswers = {
		submit: () => new Response(JSON.stringify({ job_id: 'f1.partjob', status: 'queued', backend: 'trellis_nvcf', creation_id: 'c-part' }), { status: 202 }),
		poll: [() => new Response(JSON.stringify({ status: 'running', progress: 40 }), { status: 200 }), () => new Response(JSON.stringify({ status: 'done', glb_url: PART, creation_id: 'c-part' }), { status: 200 })],
	};
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			const u = String(url);
			if (!/\/api\/forge(\?|$)/.test(u)) throw new Error(`unexpected fetch ${u}`);
			forgeCalls.push({ url: u, init });
			if ((init.method || 'GET') === 'POST') return forgeAnswers.submit();
			const next = forgeAnswers.poll.length > 1 ? forgeAnswers.poll.shift() : forgeAnswers.poll[0];
			return next();
		}),
	);
}

// ── request helpers ─────────────────────────────────────────────────────────
function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		getHeader(n) {
			return this.headers[String(n).toLowerCase()];
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}

function makeReq({ method = 'POST', url = '/api/forge-region-edit', body = null, headers = {} } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', cookie: 'session=abc', ...headers };
	return stream;
}

async function call(opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const start = (body) => call({ body: { glb_url: SOURCE, instruction: 'make the leg a curved wooden leg', ...body } });
const poll = (jobId) => call({ method: 'GET', url: `/api/forge-region-edit?job=${encodeURIComponent(jobId)}` });

beforeEach(async () => {
	jsonStore.clear();
	objects.clear();
	objects.set(SOURCE, await modelBytes());
	objects.set(PART, await partBytes());
	currentUser = { id: 'user-a' };
	grokConfigured = false;
	savedGrokKey = null;
	adminCaller = false;
	for (const f of [generateRefund, persistImageBytes, renderGlbToPng, editXaiImage, textToImage]) f.mockClear();
	editXaiImage.mockImplementation(async () => ({ bytes: PNG, b64: PNG.toString('base64'), mime: 'image/png' }));
	installForge();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('POST /api/forge-region-edit', () => {
	it('checks the region against the model and queues the job', async () => {
		const { status, body } = await start({ part_name: 'leg' });
		expect(status).toBe(202);
		expect(body.status).toBe('queued');
		expect(body.stage).toBe('reference');
		expect(body.region).toEqual({ kind: 'part', part_name: 'leg', faces: 12 });
		expect(body.stages.map((s) => s.id)).toEqual(['reference', 'generating', 'fitting']);
		expect(decodeRegionJobToken(body.job_id)).toMatchObject({ owner: 'user-a' });
	});

	it('accepts brushed faces as node/primitive ranges', async () => {
		const { status, body } = await start({ face_ids: [{ node: 1, primitive: 0, faces: [[0, 5]] }] });
		expect(status).toBe(202);
		expect(body.region).toEqual({ kind: 'faces', faces: 6 });
	});

	it.each([
		[{ part_name: 'wheel' }, 400, 'unknown_part', /Parts it has: seat, leg/],
		[{ face_ids: [{ node: 1, primitive: 0, faces: [99] }] }, 400, 'invalid_region', /face 99/],
		[{ face_ids: [{ node: 0, primitive: 0, faces: [[0, 11]] }, { node: 1, primitive: 0, faces: [[0, 11]] }] }, 400, 'whole_model', /whole model/],
		[{ part_name: 'leg', bbox: { min: [0, 0, 0], max: [1, 1, 1] } }, 400, 'invalid_region', /one way/],
		[{ part_name: 'leg', instruction: 'x' }, 400, 'missing_instruction', /Describe the change/],
		[{ part_name: 'leg', glb_url: 'http://cdn.test/models/chair.glb' }, 400, 'invalid_glb_url', /glb_url/],
		[{ part_name: 'leg', glb_url: 'https://cdn.test/models/missing.glb' }, 404, 'fetch_failed', /404/],
	])('refuses %j with %i %s', async (extra, code, error, message) => {
		const { status, body } = await start(extra);
		expect(status).toBe(code);
		expect(body.error).toBe(error);
		expect(body.message).toMatch(message);
		expect(jsonStore.size).toBe(0);
	});

	it('needs an account', async () => {
		currentUser = null;
		const { status, body } = await start({ part_name: 'leg' });
		expect(status).toBe(401);
		expect(body.error).toBe('sign_in_required');
	});
});

describe('GET /api/forge-region-edit?job=', () => {
	it('runs every step and saves a new version that keeps the rest byte for byte', async () => {
		const { body: started } = await start({ part_name: 'leg', parent_prompt: 'a wooden chair' });
		const id = started.job_id;

		let view = (await poll(id)).body;
		expect(view.stage).toBe('generating');
		expect(view.stages.map((s) => s.state)).toEqual(['done', 'active', 'pending']);
		expect(textToImage).toHaveBeenCalledTimes(1);
		expect(textToImage.mock.calls[0][0]).toMatch(/make the leg a curved wooden leg.*single leg on its own/);
		expect(view.reference_url).toBe('https://cdn.test/forge/refs/ladder.png');
		expect(view.reference_source).toBe('pollinations/flux');
		expect(renderGlbToPng).not.toHaveBeenCalled();

		view = (await poll(id)).body;
		expect(forgeCalls).toHaveLength(1);
		const submit = forgeCalls[0];
		expect(JSON.parse(submit.init.body).image_urls).toEqual(['https://cdn.test/forge/refs/ladder.png']);
		expect(submit.init.headers['idempotency-key']).toMatch(/^region:/);
		expect(submit.init.headers.cookie).toBe('session=abc');
		expect(view.forge).toEqual({ job_id: 'f1.partjob', status: 'queued', progress: null });

		view = (await poll(id)).body;
		expect(view.forge.progress).toBe(40);
		expect(view.stage).toBe('generating');

		view = (await poll(id)).body;
		expect(view.stage).toBe('fitting');

		view = (await poll(id)).body;
		expect(view.status).toBe('done');
		expect(view.stages.every((s) => s.state === 'done')).toBe(true);
		expect(view.poll_after).toBeNull();
		const { result } = view;
		expect(result.node_name).toBe('edited_1');
		expect(result.glb_url).toMatch(/^https:\/\/cdn\.test\/forge\/region-edit\/user-a\/.+\/edited\.glb$/);
		expect(result.active_index).toBe(1);
		expect(result.lineage).toHaveLength(2);
		expect(result.lineage[0]).toMatchObject({ index: 0, glbUrl: SOURCE, refKind: 'origin' });
		expect(result.lineage[1]).toMatchObject({
			index: 1,
			parentIndex: 0,
			glbUrl: result.glb_url,
			instruction: 'make the leg a curved wooden leg',
			refKind: 'region',
			prompt: 'a wooden chair',
		});
		expect(result.lineage[1].inputs).toMatchObject({ mode: 'region', replacedFaces: 12, node: 'edited_1', creationId: 'c-part', backend: 'trellis_nvcf' });

		const edited = objects.get(result.glb_url);
		const report = await validateBytes(new Uint8Array(edited));
		expect(report.issues.numErrors).toBe(0);
		const io = new NodeIO();
		const before = await io.readBinary(new Uint8Array(objects.get(SOURCE)));
		const after = await io.readBinary(new Uint8Array(edited));
		const seatBefore = before.getRoot().listNodes().find((n) => n.getName() === 'seat').getMesh().listPrimitives()[0];
		const seatAfter = after.getRoot().listNodes().find((n) => n.getName() === 'seat').getMesh().listPrimitives()[0];
		const raw = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
		expect(raw(seatAfter.getAttribute('POSITION').getArray()).equals(raw(seatBefore.getAttribute('POSITION').getArray()))).toBe(true);
		expect(raw(seatAfter.getIndices().getArray()).equals(raw(seatBefore.getIndices().getArray()))).toBe(true);
		expect(after.getRoot().listNodes().find((n) => n.getName() === 'leg').getMesh()).toBeNull();
		expect(after.getRoot().listNodes().some((n) => n.getName() === 'edited_1')).toBe(true);

		// Finished: further polls answer the same result and do no work.
		const again = (await poll(id)).body;
		expect(again.result.glb_url).toBe(result.glb_url);
		expect(forgeCalls).toHaveLength(3);
		expect(generateRefund).not.toHaveBeenCalled();
	});

	it('extends the history the page sends, from the version it starts on', async () => {
		const lineage = [
			{ index: 0, parentIndex: null, glbUrl: 'https://cdn.test/models/v0.glb', prompt: 'a chair', refKind: 'origin' },
			{ index: 1, parentIndex: 0, glbUrl: SOURCE, prompt: 'a chair, red', instruction: 'make it red', refKind: 'restyle' },
		];
		const { body: started } = await start({ part_name: 'leg', parent_lineage: lineage, parent_index: 1 });
		let view;
		for (let i = 0; i < 5; i++) view = (await poll(started.job_id)).body;
		expect(view.status).toBe('done');
		expect(view.result.lineage).toHaveLength(3);
		expect(view.result.lineage[2]).toMatchObject({ index: 2, parentIndex: 1, refKind: 'region', prompt: 'a chair, red' });
		expect(view.result.active_index).toBe(2);
	});

	it('with Grok, renders the region from the front and its two best sides and has Grok redraw it', async () => {
		grokConfigured = true;
		adminCaller = true;
		const { body: started } = await start({ part_name: 'leg' });
		const view = (await poll(started.job_id)).body;
		expect(view.stage).toBe('generating');
		expect(renderGlbToPng).toHaveBeenCalledTimes(3);
		expect(renderGlbToPng.mock.calls.map((c) => c[0].yaw)[0]).toBe(0);
		for (const [opts] of renderGlbToPng.mock.calls) {
			expect(opts.glbBytes).toBeInstanceOf(Uint8Array);
			expect(opts.background).toBe('#ffffff');
		}
		expect(editXaiImage).toHaveBeenCalledTimes(1);
		const [prompt, sources] = editXaiImage.mock.calls[0];
		expect(prompt).toMatch(/Redraw only the leg.*make the leg a curved wooden leg.*isolated on a plain white background/);
		expect(sources).toEqual(view.crops);
		expect(view.crops).toHaveLength(3);
		expect(view.reference_source).toBe('grok');
		expect(editXaiImage.mock.calls[0][2].apiKey).toBeUndefined();
		expect(textToImage).not.toHaveBeenCalled();
	});

	it('never spends the platform Grok key on a caller who is not an admin', async () => {
		grokConfigured = true;
		const { body: started } = await start({ part_name: 'leg' });
		const view = (await poll(started.job_id)).body;
		expect(editXaiImage).not.toHaveBeenCalled();
		expect(renderGlbToPng).not.toHaveBeenCalled();
		expect(view.reference_source).toBe('pollinations/flux');
	});

	it("draws with the caller's own saved Grok key, even with no platform key", async () => {
		savedGrokKey = 'xai-user-own-key';
		const { body: started } = await start({ part_name: 'leg' });
		const view = (await poll(started.job_id)).body;
		expect(editXaiImage).toHaveBeenCalledTimes(1);
		expect(editXaiImage.mock.calls[0][2]).toMatchObject({ apiKey: 'xai-user-own-key', track: { tool: 'forge-region-edit', userId: 'user-a' } });
		expect(view.reference_source).toBe('grok-byok');
		expect(textToImage).not.toHaveBeenCalled();
	});

	it('draws from the words, and says why, when the saved key was removed before the job drew', async () => {
		savedGrokKey = 'xai-user-own-key';
		const { body: started } = await start({ part_name: 'leg' });
		savedGrokKey = null;
		const view = (await poll(started.job_id)).body;
		expect(editXaiImage).not.toHaveBeenCalled();
		expect(view.reference_source).toBe('pollinations/flux');
		expect(view.notes[0]).toMatch(/saved Grok key is no longer on your account/);
	});

	it('falls back to drawing from the words when Grok answers an outage, and says so', async () => {
		grokConfigured = true;
		adminCaller = true;
		editXaiImage.mockImplementation(async () => {
			throw Object.assign(new Error('xAI 503'), { kind: 'provider_error' });
		});
		const { body: started } = await start({ part_name: 'leg' });
		const view = (await poll(started.job_id)).body;
		expect(view.stage).toBe('generating');
		expect(view.reference_source).toBe('pollinations/flux');
		expect(view.notes[0]).toMatch(/drawn from your words/);
	});

	it('fails a change Grok refuses, with a hint, and hands back the tool use', async () => {
		grokConfigured = true;
		adminCaller = true;
		editXaiImage.mockImplementation(async () => {
			throw Object.assign(new Error('moderation'), { kind: 'refused' });
		});
		const { body: started } = await start({ part_name: 'leg' });
		const view = (await poll(started.job_id)).body;
		expect(view.status).toBe('failed');
		expect(view.error).toMatchObject({ code: 'refused', stage: 'reference' });
		expect(view.error.hint).toMatch(/safety filter/);
		expect(view.stages[0].state).toBe('failed');
		expect(textToImage).not.toHaveBeenCalled();
		expect(generateRefund).toHaveBeenCalledTimes(1);
		expect(generateRefund).toHaveBeenCalledWith('user:user-a');
	});

	it('fails when the generator fails the part, and refunds once however often it is polled', async () => {
		forgeAnswers.poll = [() => new Response(JSON.stringify({ status: 'failed', error: 'lane crashed' }), { status: 200 })];
		const { body: started } = await start({ part_name: 'leg' });
		await poll(started.job_id);
		await poll(started.job_id);
		const view = (await poll(started.job_id)).body;
		expect(view.status).toBe('failed');
		expect(view.error).toMatchObject({ code: 'generation_failed', stage: 'generating' });
		expect(view.error.message).toMatch(/lane crashed/);
		await poll(started.job_id);
		expect(generateRefund).toHaveBeenCalledTimes(1);
	});

	it('waits out a busy generator instead of failing, and does not resubmit before the wait ends', async () => {
		forgeAnswers.submit = () => new Response(JSON.stringify({ error: 'busy', retry_after: 30 }), { status: 429 });
		const { body: started } = await start({ part_name: 'leg' });
		await poll(started.job_id);
		const busy = (await poll(started.job_id)).body;
		expect(busy.status).toBe('running');
		expect(busy.retry_after).toBeGreaterThanOrEqual(29);
		expect(busy.poll_after).toBeGreaterThanOrEqual(29);
		const still = (await poll(started.job_id)).body;
		expect(still.stage).toBe('generating');
		expect(forgeCalls).toHaveLength(1);
	});

	it('runs a step once when two polls arrive together', async () => {
		const { body: started } = await start({ part_name: 'leg' });
		await Promise.all([poll(started.job_id), poll(started.job_id), poll(started.job_id)]);
		expect(textToImage).toHaveBeenCalledTimes(1);
	});

	it('does not show one person a job that belongs to someone else', async () => {
		const { body: started } = await start({ part_name: 'leg' });
		currentUser = { id: 'user-b' };
		const { status, body } = await poll(started.job_id);
		expect(status).toBe(404);
		expect(body.error).toBe('unknown_job');
		expect(textToImage).not.toHaveBeenCalled();
	});

	it('refuses a forged job id', async () => {
		const { body: started } = await start({ part_name: 'leg' });
		const [p, payload] = started.job_id.split('.');
		const forged = `${p}.${payload}.AAAA`;
		const { status, body } = await poll(forged);
		expect(status).toBe(400);
		expect(body.error).toBe('invalid_job');
	});
});

describe('GET /api/forge-region-edit?health=1', () => {
	it("says how this caller's part will be drawn", async () => {
		const health = async () => (await call({ method: 'GET', url: '/api/forge-region-edit?health=1' })).body;
		expect(await health()).toMatchObject({ available: true, drawer: 'text-to-image' });
		grokConfigured = true;
		expect((await health()).drawer).toBe('text-to-image');
		adminCaller = true;
		expect((await health()).drawer).toBe('grok');
		adminCaller = false;
		savedGrokKey = 'xai-user-own-key';
		const own = await health();
		expect(own.drawer).toBe('grok-byok');
		expect(own.message).toMatch(/your own xAI key/);
	});
});
