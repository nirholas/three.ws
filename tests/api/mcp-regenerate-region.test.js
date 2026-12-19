/**
 * regenerate_region, the MCP face of "Edit a part" (api/_mcp3d/region-edit.js),
 * driven through generation_status to a finished GLB.
 *
 * The same edges are stubbed as in tests/api/forge-region-edit.test.js: the
 * text-to-image ladder, xAI, /api/forge, object storage and the GLB download.
 * The job, the geometry and the studio tool wrappers run for real.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';

process.env.JWT_SECRET ||= 'x'.repeat(40);
process.env.CRON_SECRET ||= 'platform-seed-secret-for-tests';

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 60_000 }),
			mcp3dGenerateRefund: async () => {},
			mcp3dStatus: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 60_000 }),
		},
	};
});

const jsonStore = new Map();
let etagSeq = 0;
vi.mock('../../api/_lib/pano-scene-job.js', () => ({
	readJsonObject: async (key) => {
		const hit = jsonStore.get(key);
		return hit ? { data: structuredClone(hit.data), etag: hit.etag } : null;
	},
	writeJsonObject: async (key, data, { ifNoneMatch = false, ifMatch = null } = {}) => {
		const hit = jsonStore.get(key);
		if ((ifNoneMatch && hit) || (ifMatch && (!hit || hit.etag !== ifMatch))) return null;
		const etag = `"e${++etagSeq}"`;
		jsonStore.set(key, { data: structuredClone(data), etag });
		return etag;
	},
}));

const objects = new Map();
vi.mock('../../api/_lib/r2.js', async (importOriginal) => ({
	...(await importOriginal()),
	putObject: async ({ key, body }) => {
		objects.set(`https://cdn.test/${key}`, Buffer.from(body));
	},
	cdnUrl: (key) => `https://cdn.test/${key}`,
}));

vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => {
	const mod = await importOriginal();
	return {
		...mod,
		assertSafePublicUrl: async (url) => new URL(url),
		fetchSafePublicUrlPinned: async (url) => {
			const bytes = objects.get(url);
			return bytes ? new Response(bytes, { status: 200 }) : new Response('missing', { status: 404 });
		},
	};
});

vi.mock('../../api/_lib/xai-image.js', async (importOriginal) => ({
	...(await importOriginal()),
	xaiImageConfigured: () => false,
}));

const textToImage = vi.fn(async () => ({ imageUrl: 'https://cdn.test/forge/refs/ladder.png', model: 'pollinations/flux' }));
vi.mock('../../api/_mcp3d/text-to-image.js', () => ({ textToImage: (...a) => textToImage(...a) }));

const { toolDefs } = await import('../../api/_mcp3d/tools/studio.js');
const tool = (name) => toolDefs.find((t) => t.name === name);

function box(doc, buffer, half) {
	const pos = [];
	for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pos.push(sx * half[0], sy * half[1], sz * half[2]);
	const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
	return doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer));
}

async function glb(nodes) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene();
	doc.getRoot().setDefaultScene(scene);
	for (const { name, half, at = [0, 0, 0] } of nodes) {
		scene.addChild(doc.createNode(name).setTranslation(at).setMesh(doc.createMesh(name).addPrimitive(box(doc, buffer, half))));
	}
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

const SOURCE = 'https://cdn.test/models/mug.glb';
const PART = 'https://cdn.test/forge/handle.glb';
const AUTH = { userId: 'user-a', rateKey: 'user-a' };
const REQ = { headers: { host: 'localhost:5022' } };

let forgeCalls = [];
let pollAnswer;

beforeEach(async () => {
	jsonStore.clear();
	objects.clear();
	objects.set(SOURCE, await glb([{ name: 'body', half: [1, 1, 1] }, { name: 'handle', half: [0.1, 0.5, 0.3], at: [1.2, 0, 0] }]));
	objects.set(PART, await glb([{ name: 'generated', half: [1, 1, 1] }]));
	forgeCalls = [];
	pollAnswer = () => ({ status: 'done', glb_url: PART, creation_id: 'c-handle' });
	textToImage.mockClear();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			forgeCalls.push({ url: String(url), init });
			if ((init.method || 'GET') === 'POST') return new Response(JSON.stringify({ job_id: 'f1.handle', status: 'queued' }), { status: 202 });
			return new Response(JSON.stringify(pollAnswer()), { status: 200 });
		}),
	);
});

afterEach(() => vi.unstubAllGlobals());

describe('regenerate_region', () => {
	it('is in the studio catalog with its schema', () => {
		const t = tool('regenerate_region');
		expect(t).toBeTruthy();
		expect(t.inputSchema.required).toEqual(['mesh_url', 'instruction']);
		expect(Object.keys(t.inputSchema.properties)).toEqual(['mesh_url', 'instruction', 'part_name', 'bbox']);
		expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
		expect(t.description).toMatch(/Poll generation_status with it\.$/);
		expect(tool('generation_status').description).toMatch(/regenerate_region/);
	});

	it('starts a job and generation_status walks it to a finished GLB', async () => {
		const started = await tool('regenerate_region').handler({ mesh_url: SOURCE, part_name: 'handle', instruction: 'a curved wooden grip' }, AUTH, REQ);
		expect(started.isError).toBeFalsy();
		const { job_id: jobId, region } = started.structuredContent;
		expect(region).toEqual({ kind: 'part', part_name: 'handle', faces: 12 });
		expect(started.content[0].text).toMatch(/Rebuilding part "handle" \(12 faces\)/);

		let out;
		for (let i = 0; i < 6; i++) {
			out = await tool('generation_status').handler({ job_id: jobId }, AUTH, REQ);
			if (out.structuredContent.status === 'done') break;
			expect(out.content[0].text).toMatch(/Still working: .+ Call generation_status again in \d+ s/);
		}
		expect(out.structuredContent).toMatchObject({ status: 'done', node_name: 'edited_1', replaced_faces: 12, active_index: 1 });
		expect(out.structuredContent.glb_url).toMatch(/\/edited\.glb$/);
		expect(out.content[1].type).toBe('resource');
		expect(objects.has(out.structuredContent.glb_url)).toBe(true);

		// The part was a platform job on this caller's behalf, on its own key.
		const submit = forgeCalls.find((c) => c.init.method === 'POST');
		expect(submit.url).toBe('http://localhost:5022/api/forge');
		expect(submit.init.headers['x-forge-seed']).toBe(process.env.CRON_SECRET);
		expect(submit.init.headers['x-forge-on-behalf-user']).toBe('user-a');
	});

	it('answers a bad pick as invalid input before any job exists', async () => {
		const out = await tool('regenerate_region').handler({ mesh_url: SOURCE, part_name: 'lid', instruction: 'a flat lid' }, AUTH, REQ);
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ code: 'invalid_input', reason: 'unknown_part' });
		expect(out.structuredContent.message).toMatch(/Parts it has: body, handle/);
		expect(jsonStore.size).toBe(0);
	});

	it('reports a failed part as generation_failed and says the source is unchanged', async () => {
		pollAnswer = () => ({ status: 'failed', error: 'lane crashed' });
		const started = await tool('regenerate_region').handler({ mesh_url: SOURCE, part_name: 'handle', instruction: 'a curved wooden grip' }, AUTH, REQ);
		let out;
		for (let i = 0; i < 4; i++) out = await tool('generation_status').handler({ job_id: started.structuredContent.job_id }, AUTH, REQ);
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ code: 'generation_failed', status: 'failed', stage: 'generating' });
		expect(out.structuredContent.message).toMatch(/lane crashed.*source model is unchanged/);
	});

	it('does not let another caller poll the job', async () => {
		const started = await tool('regenerate_region').handler({ mesh_url: SOURCE, part_name: 'handle', instruction: 'a curved wooden grip' }, AUTH, REQ);
		const out = await tool('generation_status').handler({ job_id: started.structuredContent.job_id }, { userId: 'user-b', rateKey: 'user-b' }, REQ);
		expect(out.structuredContent).toMatchObject({ code: 'unknown_job', status: 'unknown' });
		expect(textToImage).not.toHaveBeenCalled();
	});
});
