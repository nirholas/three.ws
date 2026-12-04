/**
 * generate_tileable_texture → gcp provider `tile` mode → workers/texture POST /tile,
 * and back through generation_status. The real provider runs; only the HTTP hop
 * to the worker is replaced, so the request body the worker sees and the way a
 * finished tile is reported are both pinned.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
const ENV_KEYS = ['GCP_RECONSTRUCTION_KEY', 'GCP_TEXTURE_URL', 'GCP_RECONSTRUCTION_URL', 'JWT_SECRET'];
const prior = {};

async function tool(name) {
	const { toolDefs } = await import('../../api/_mcp3d/tools/studio.js');
	return toolDefs.find((t) => t.name === name);
}

beforeEach(() => {
	for (const k of ENV_KEYS) prior[k] = process.env[k];
	process.env.GCP_RECONSTRUCTION_KEY = 'test-shared-worker-key';
	process.env.GCP_TEXTURE_URL = WORKER;
	delete process.env.GCP_RECONSTRUCTION_URL;
	process.env.JWT_SECRET ||= 'test-jwt-secret-for-job-tokens-0123456789';
	calls.length = 0;
	answer = null;
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (prior[k] === undefined) delete process.env[k];
		else process.env[k] = prior[k];
	}
});

describe('generate_tileable_texture', () => {
	it('is registered with a prompt-only required input and the repeat axes', async () => {
		const t = await tool('generate_tileable_texture');
		expect(t).toBeTruthy();
		expect(t.inputSchema.required).toEqual(['prompt']);
		expect(t.inputSchema.properties.axes.enum).toEqual(['both', 'x', 'y']);
		expect(t.inputSchema.properties.size.enum).toEqual([512, 1024, 2048]);
	});

	it('submits to the texture worker /tile with only the fields given, and hands back a signed gcp job token', async () => {
		answer = { task_id: 'tile-task-1', status: 'queued' };
		const out = await (await tool('generate_tileable_texture')).handler(
			{ prompt: 'mossy cobblestone path', axes: 'x', seed: 42, material_class: 'wood' },
			AUTH,
			REQ,
		);
		expect(out.isError).toBeFalsy();
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(`${WORKER}/tile`);
		expect(calls[0].method).toBe('POST');
		expect(calls[0].body).toEqual({
			prompt: 'mossy cobblestone path',
			size: 1024,
			axes: 'x',
			seed: 42,
			material_class: 'wood',
		});
		expect(out.structuredContent.job_id).toMatch(/^f1\./);
		expect(out.structuredContent.axes).toBe('x');
		expect(out.structuredContent.eta_seconds).toBe(45);
	});

	it('fails with the env it needs when the texture worker is not configured', async () => {
		delete process.env.GCP_TEXTURE_URL;
		const t = await tool('generate_tileable_texture');
		await expect(t.handler({ prompt: 'red brick wall' }, AUTH, REQ)).rejects.toThrow(/GCP_TEXTURE_URL/);
		expect(calls).toHaveLength(0);
	});

	it('reports a finished tile through generation_status as maps, seam check and factors', async () => {
		answer = { task_id: 'tile-task-2', status: 'queued' };
		const started = await (await tool('generate_tileable_texture')).handler({ prompt: 'herringbone oak parquet' }, AUTH, REQ);
		const base = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/tiles/tile-task-2';
		answer = {
			task_id: 'tile-task-2',
			status: 'done',
			result_url: `${base}/basecolor.png`,
			normal_url: `${base}/normal.png`,
			preview_url: `${base}/preview.png`,
			seam: { x: 1.02, y: 0.97, limit: 1.6, seamless: true },
			size: 1024,
			axes: 'both',
			seed: 7,
			roughness: 0.72,
			metallic: 0,
			bytes: 3_100_000,
		};
		const out = await (await tool('generation_status')).handler({ job_id: started.structuredContent.job_id }, AUTH, REQ);
		expect(calls.at(-1).url).toBe(`${WORKER}/tasks/tile-task-2`);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent).toMatchObject({
			status: 'done',
			basecolor_url: `${base}/basecolor.png`,
			normal_url: `${base}/normal.png`,
			preview_url: `${base}/preview.png`,
			seam: { seamless: true, x: 1.02, y: 0.97 },
			size: 1024,
			axes: 'both',
			seed: 7,
			roughness: 0.72,
			metallic: 0,
		});
		expect(out.structuredContent.glb_url).toBeUndefined();
		const text = out.content[0].text;
		expect(text).toContain(`${base}/basecolor.png`);
		expect(text).toMatch(/seamless/);
		expect(text).toMatch(/RepeatWrapping/);
	});

	it('says plainly when the worker measured a visible seam', async () => {
		answer = { task_id: 'tile-task-3', status: 'queued' };
		const started = await (await tool('generate_tileable_texture')).handler({ prompt: 'rusted corrugated steel', axes: 'y' }, AUTH, REQ);
		answer = {
			status: 'done',
			result_url: 'https://storage.googleapis.com/b/tiles/t3/basecolor.png',
			seam: { x: 3.4, y: 2.1, limit: 1.6, seamless: false },
			size: 512,
			axes: 'y',
		};
		const out = await (await tool('generation_status')).handler({ job_id: started.structuredContent.job_id }, AUTH, REQ);
		expect(out.structuredContent.seam.seamless).toBe(false);
		expect(out.content[0].text).toMatch(/visible seam/);
		expect(out.content[0].text).toMatch(/repeats on y only/);
	});
});
