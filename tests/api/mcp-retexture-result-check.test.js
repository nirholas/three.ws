/**
 * retexture_model and retexture_region (the MCP texture tools) through
 * generation_status. A texture worker's "done" is not trusted on its word: the
 * finished GLB is downloaded with the source and run through
 * checkTextureResult (api/_lib/texture-result-checks.js), exactly as the Magic
 * Brush gateway does. A result that changed the mesh, dropped the rig or wrote
 * a wrong-size atlas is reported as failed with the source left as it was.
 *
 * The real gcp provider runs. Only the HTTP hop to the worker, the limiter and
 * the SSRF guard's DNS probe are replaced; the GLBs are real files written with
 * glTF-Transform and real PNGs encoded by sharp.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { fakeRedisLists } from '../helpers/fake-redis-lists.js';

vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		mcp3dGenerate: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 60_000 }),
		mcp3dStatus: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 60_000 }),
	},
	clientIp: () => '203.0.113.9',
}));
vi.mock('../../api/_lib/db.js', () => ({
	sql: async () => [],
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
	isStoragePressured: async () => ({ pressured: false }),
}));

// The measured-wait store (api/_lib/texture-timing.js); in memory here.
let redis = null;
vi.mock('../../api/_lib/redis.js', async (importOriginal) => ({
	...(await importOriginal()),
	getRedis: () => redis,
}));

// Files the checks download: the source mesh and the worker's result.
const served = new Map();
vi.mock('../../api/_lib/ssrf-guard.js', () => ({
	assertSafePublicUrl: async (raw) => {
		const u = new URL(raw);
		if (u.protocol !== 'https:') throw new Error('https required');
		return u;
	},
	fetchSafePublicUrlPinned: async (raw) => {
		const bytes = served.get(String(raw));
		if (!bytes) return new Response('not found', { status: 404 });
		return new Response(bytes, { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
	},
	MaxBytesExceededError: class extends Error {},
}));

const calls = [];
let answer = null;
vi.mock('../../api/_lib/upstream-fetch.js', () => ({
	fetchUpstream: async (url, init) => {
		calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });
		const data = typeof answer === 'function' ? answer(url) : answer;
		return { status: 200, ok: true, json: async () => data };
	},
}));

const WORKER = 'https://texture.example.test';
const AUTH = { userId: null, rateKey: 'test-caller' };
const REQ = { method: 'POST', url: '/', headers: { 'content-type': 'application/json' } };
const ENV_KEYS = ['GCP_RECONSTRUCTION_KEY', 'GCP_TEXTURE_URL', 'GCP_RECONSTRUCTION_URL', 'JWT_SECRET', 'FORGE_TEXTURE_ULTRATEX'];
const prior = {};

async function glb({ atlas = null, rgb = [120, 120, 120], extraTri = false, rigged = false } = {}) {
	const doc = new Document();
	const buf = doc.createBuffer();
	const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', acc('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])))
		.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])))
		.setIndices(acc('SCALAR', new Uint16Array(extraTri ? [0, 1, 2, 0, 2, 3, 0, 1, 3] : [0, 1, 2, 0, 2, 3])));
	const mat = doc.createMaterial('surface');
	if (atlas) {
		const image = new Uint8Array(
			await sharp({ create: { width: atlas, height: atlas, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
				.png()
				.toBuffer(),
		);
		mat.setBaseColorTexture(doc.createTexture('base').setImage(image).setMimeType('image/png'));
	}
	prim.setMaterial(mat);
	const node = doc.createNode('body').setMesh(doc.createMesh('body').addPrimitive(prim));
	const scene = doc.createScene().addChild(node);
	if (rigged) {
		const hip = doc.createNode('hips');
		scene.addChild(hip);
		node.setSkin(doc.createSkin('rig').addJoint(hip));
	}
	return new NodeIO().writeBinary(doc);
}

const SOURCE = 'https://three.ws/cdn/models/chair.glb';
const RIGGED_SOURCE = 'https://three.ws/cdn/models/knight.glb';
const RESULTS = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/textured';
served.set(SOURCE, await glb());
served.set(RIGGED_SOURCE, await glb({ atlas: 1024, rigged: true }));
served.set(`${RESULTS}/good.glb`, await glb({ atlas: 1024, rgb: [140, 90, 40] }));
served.set(`${RESULTS}/extra-triangle.glb`, await glb({ atlas: 1024, extraTri: true }));
served.set(`${RESULTS}/wrong-size.glb`, await glb({ atlas: 512 }));
served.set(`${RESULTS}/rig-kept.glb`, await glb({ atlas: 1024, rgb: [200, 30, 30], rigged: true }));
served.set(`${RESULTS}/rig-dropped.glb`, await glb({ atlas: 1024, rgb: [200, 30, 30] }));

async function tool(name) {
	const { toolDefs } = await import('../../api/_mcp3d/tools/studio.js');
	return toolDefs.find((t) => t.name === name);
}

async function startRetexture(args = {}) {
	answer = { task_id: 'tex-task-1', status: 'queued' };
	return (await tool('retexture_model')).handler(
		{ mesh_url: SOURCE, prompt: 'weathered oak, dark grain', texture_size: 1024, ...args },
		AUTH,
		REQ,
	);
}

async function finishWith(started, resultUrl) {
	answer = { task_id: 'tex-task-1', status: 'done', result_url: resultUrl };
	return (await tool('generation_status')).handler({ job_id: started.structuredContent.job_id }, AUTH, REQ);
}

beforeEach(() => {
	for (const k of ENV_KEYS) prior[k] = process.env[k];
	process.env.GCP_RECONSTRUCTION_KEY = 'test-shared-worker-key';
	process.env.GCP_TEXTURE_URL = WORKER;
	delete process.env.GCP_RECONSTRUCTION_URL;
	delete process.env.FORGE_TEXTURE_ULTRATEX;
	process.env.JWT_SECRET ||= 'test-jwt-secret-for-job-tokens-0123456789';
	calls.length = 0;
	answer = null;
	redis = fakeRedisLists();
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (prior[k] === undefined) delete process.env[k];
		else process.env[k] = prior[k];
	}
});

describe('retexture_model: a finished result is checked before it is handed over', () => {
	it('submits to the texture worker /texture with the requested size', async () => {
		const started = await startRetexture();
		expect(started.isError).toBeFalsy();
		expect(calls[0].url).toBe(`${WORKER}/texture`);
		expect(calls[0].body.texture_size).toBe(1024);
		expect(started.structuredContent.job_id).toMatch(/^f1\./);
	});

	it('hands over a result that kept every triangle and wrote the requested power-of-two atlas', async () => {
		const out = await finishWith(await startRetexture(), `${RESULTS}/good.glb`);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent.status).toBe('done');
		expect(out.structuredContent.glb_url).toBe(`${RESULTS}/good.glb`);
	});

	it('rejects a result that changed the mesh, and says the source is unchanged', async () => {
		const out = await finishWith(await startRetexture(), `${RESULTS}/extra-triangle.glb`);
		expect(out.isError).toBe(true);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.glb_url).toBeUndefined();
		expect(out.structuredContent.error).toMatch(/triangles/);
		expect(out.structuredContent.error).toMatch(/unchanged/i);
		expect(out.structuredContent.checks.map((c) => c.code)).toContain('mesh_changed');
	});

	it('rejects an atlas that is not the size that was requested', async () => {
		const out = await finishWith(await startRetexture(), `${RESULTS}/wrong-size.glb`);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.checks.map((c) => c.code)).toContain('texture_size');
	});

	it('rejects a result that dropped the rig of a rigged source', async () => {
		const started = await startRetexture({ mesh_url: RIGGED_SOURCE });
		const out = await finishWith(started, `${RESULTS}/rig-dropped.glb`);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.checks.map((c) => c.code)).toContain('rig_changed');
	});

	it('fails honestly when the result cannot be downloaded to check it', async () => {
		const out = await finishWith(await startRetexture(), `${RESULTS}/missing.glb`);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.error).toMatch(/could not be downloaded/);
		expect(out.structuredContent.error).toMatch(/unchanged/i);
	});

	it('a worker failure is reported as failed with the source left as it was', async () => {
		const started = await startRetexture();
		answer = { task_id: 'tex-task-1', status: 'failed', error: 'CUDA out of memory' };
		const out = await (await tool('generation_status')).handler({ job_id: started.structuredContent.job_id }, AUTH, REQ);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.error).toMatch(/unchanged/i);
	});
});

describe('retexture_region: the MCP Magic Brush is checked like the page one', () => {
	async function startRegion() {
		answer = { task_id: 'tex-task-1', status: 'queued' };
		return (await tool('retexture_region')).handler(
			{
				mesh_url: RIGGED_SOURCE,
				mask_url: 'https://three.ws/cdn/masks/sleeve.png',
				color: '#c81e1e',
				texture_size: 1024,
			},
			AUTH,
			REQ,
		);
	}

	it('hands over a region edit that kept the mesh, UVs and rig', async () => {
		const out = await finishWith(await startRegion(), `${RESULTS}/rig-kept.glb`);
		expect(out.structuredContent.status).toBe('done');
		expect(out.structuredContent.glb_url).toBe(`${RESULTS}/rig-kept.glb`);
	});

	it('rejects a region edit that dropped the rig', async () => {
		const out = await finishWith(await startRegion(), `${RESULTS}/rig-dropped.glb`);
		expect(out.structuredContent.status).toBe('failed');
		expect(out.structuredContent.checks.map((c) => c.code)).toContain('rig_changed');
	});
});

describe('the wait is stated before the job starts, from measured jobs', () => {
	it('says no retexture has been timed yet when there is nothing to go on', async () => {
		const started = await startRetexture();
		expect(started.content[0].text).toMatch(/No retexture has been timed on this server yet/);
		expect(started.structuredContent.measured_wait).toBeNull();
	});

	it('gives the measured median and slow end once jobs have been timed', async () => {
		redis.lists.set('texture:durations:retex', [150, 210, 180, 600]);
		const started = await startRetexture();
		expect(started.content[0].text).toMatch(/Usually about 3 minutes, up to about 8 minutes \(the last 4 on this server/);
		expect(started.structuredContent.measured_wait).toEqual({ samples: 4, median_s: 195, p90_s: 483 });
		expect(started.structuredContent.eta_seconds).toBe(195);
	});

	it('times a verified result once and never a rejected one', async () => {
		const at = 1_765_000_000_000;
		const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
		const good = await startRetexture();
		const bad = await startRetexture();
		clock.mockReturnValue(at + 182_000);
		await finishWith(good, `${RESULTS}/good.glb`);
		await finishWith(good, `${RESULTS}/good.glb`);
		await finishWith(bad, `${RESULTS}/extra-triangle.glb`);
		clock.mockRestore();
		expect(redis.lists.get('texture:durations:retex')).toEqual([182]);
	});
});
