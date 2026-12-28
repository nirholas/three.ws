// The Forge save step colours a bare shape from the picture it was built from
// (api/_lib/forge-paint.js, called by materializeCreation in forge-store.js).
// The painter, the geometry passes and the quality scorer are the real ones; only
// the database, object storage and the network are stubbed.

import { Buffer } from 'node:buffer';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

beforeAll(() => {
	Object.assign(process.env, {
		DATABASE_URL: 'postgres://test:test@localhost:5432/test',
		S3_ENDPOINT: 'https://s3.example.com',
		S3_BUCKET: 'test-bucket',
		S3_PUBLIC_DOMAIN: 'https://cdn.example.com',
		S3_ACCESS_KEY_ID: 'test-key',
		S3_SECRET_ACCESS_KEY: 'test-secret',
	});
});

const PICTURE = 'https://provider.example/reference.png';
let row;
vi.mock('../api/_lib/db.js', () => ({
	sql: async (strings) => {
		const text = strings.join(' ');
		if (text.includes("set status = 'done'")) return [{ id: 'flipped' }];
		return text.includes('select') ? [row] : [];
	},
	isDbUnavailableError: () => false,
}));
const stored = [];
vi.mock('../api/_lib/r2.js', () => ({
	putObject: async (o) => void stored.push(o),
	objectStorageConfigured: () => true,
	publicUrl: (key) => `https://cdn.example.com/${key}`,
	cdnUrl: (key) => `https://app.example.com/cdn/${key}`,
	keyFromPublicUrl: () => null,
}));
vi.mock('../api/_lib/forge-events.js', () => ({ recordGenerationEvent: async () => {} }));
vi.mock('../api/_lib/ssrf-guard.js', () => ({
	assertSafePublicUrl: async () => {},
	SsrfBlockedError: class SsrfBlockedError extends Error {},
}));

const { materializeCreation } = await import('../api/_lib/forge-store.js');
const { paintFromPicture, looksBare } = await import('../api/_lib/forge-paint.js');

/** A 1 x 2 x 0.6 block, seen square on it is a 1:2 rectangle. */
async function block({ texture = null } = {}) {
	const n = 10;
	const size = [1, 2, 0.6];
	const positions = [];
	const indices = [];
	for (let d = 0; d < 3; d++) {
		const u = (d + 1) % 3;
		const v = (d + 2) % 3;
		for (const side of [0, 1]) {
			const base = positions.length / 3;
			for (let i = 0; i <= n; i++)
				for (let j = 0; j <= n; j++) {
					const p = [0, 0, 0];
					p[d] = (side - 0.5) * size[d];
					p[u] = (i / n - 0.5) * size[u];
					p[v] = (j / n - 0.5) * size[v];
					positions.push(...p);
				}
			for (let i = 0; i < n; i++)
				for (let j = 0; j < n; j++) {
					const a = base + i * (n + 1) + j;
					const q = [a, a + n + 1, a + n + 2, a + 1];
					if (side) indices.push(q[0], q[1], q[2], q[0], q[2], q[3]);
					else indices.push(q[0], q[2], q[1], q[0], q[3], q[2]);
				}
		}
	}
	const doc = new Document();
	const buffer = doc.createBuffer();
	const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
		.setIndices(accessor('SCALAR', new Uint16Array(indices)));
	if (texture) {
		prim.setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array((positions.length / 3) * 2)));
		prim.setMaterial(doc.createMaterial().setBaseColorTexture(doc.createTexture().setImage(new Uint8Array(texture)).setMimeType('image/png')));
	}
	doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh('block').addPrimitive(prim)));
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

/** The block's front as a cutout: red over blue on transparency. */
const picture = () =>
	sharp({ create: { width: 320, height: 320, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
		.composite([
			{ input: { create: { width: 130, height: 130, channels: 4, background: { r: 200, g: 40, b: 30, alpha: 1 } } }, left: 95, top: 30 },
			{ input: { create: { width: 130, height: 130, channels: 4, background: { r: 30, g: 60, b: 200, alpha: 1 } } }, left: 95, top: 160 },
		])
		.png()
		.toBuffer();

let bare;
let image;
beforeAll(async () => {
	[bare, image] = await Promise.all([block(), picture()]);
});

function serve(glb, { pictureStatus = 200 } = {}) {
	global.fetch = vi.fn(async (url) => {
		const isPicture = String(url).startsWith(PICTURE);
		const status = isPicture ? pictureStatus : 200;
		const body = isPicture ? image : glb;
		return {
			ok: status < 400,
			status,
			headers: { get: (h) => (/content-type/i.test(h) ? (isPicture ? 'image/png' : 'model/gltf-binary') : null) },
			arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
			text: async () => '',
			body: null,
		};
	});
}
const pictureReads = () => global.fetch.mock.calls.filter(([u]) => String(u).startsWith(PICTURE)).length;
const storedModel = () => stored.find((o) => o.key.endsWith('.glb') && !o.key.endsWith('.web.glb')).body;
const finish = (opts = {}) =>
	materializeCreation({ replicateJobId: 'job', clientKey: 'client-1', glbUrl: 'https://provider.example/m.glb', quality: true, ...opts });

beforeEach(() => {
	row = {
		id: 'creation-paint',
		status: 'generating',
		glb_url: null,
		prompt: 'a painted block',
		preview_image_url: PICTURE,
		backend: 'huggingface',
		tier: 'standard',
		path: 'image',
		created_at: new Date().toISOString(),
	};
	stored.length = 0;
});
afterEach(() => delete global.fetch);

describe('materializeCreation colours a bare shape', () => {
	it('stores a textured model, and scores the coloured one', async () => {
		serve(bare);
		const out = await finish();
		expect(out.painted).toMatchObject({ overlap: expect.any(Number) });
		expect(out.quality.reasons).not.toContain('no_textures');
		const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(new Uint8Array(storedModel()));
		const texture = doc.getRoot().listMaterials()[0].getBaseColorTexture();
		const { data, info } = await sharp(Buffer.from(texture.getImage())).raw().toBuffer({ resolveWithObject: true });
		let red = 0;
		let blue = 0;
		for (let i = 0; i < data.length; i += info.channels) {
			if (data[i] > 150 && data[i + 2] < 90) red++;
			if (data[i + 2] > 150 && data[i] < 90) blue++;
		}
		const pixels = info.width * info.height;
		expect(red / pixels).toBeGreaterThan(0.1);
		expect(blue / pixels).toBeGreaterThan(0.1);
	}, 60_000);

	it('delivers the plain shape when the picture is gone', async () => {
		serve(bare, { pictureStatus: 404 });
		const out = await finish();
		expect(out.glbUrl).toContain('creation-paint.glb');
		expect(out.painted).toBeNull();
		expect(looksBare(storedModel())).toBe(true);
	}, 30_000);

	it.each([
		['a sketch row', { path: 'sketch' }, {}],
		['a caller that said no', {}, { paint: false }],
	])('leaves %s alone', async (_name, rowPatch, opts) => {
		Object.assign(row, rowPatch);
		serve(bare);
		expect((await finish(opts)).painted).toBeNull();
		expect(looksBare(storedModel())).toBe(true);
	}, 30_000);
});

describe('paintFromPicture', () => {
	it('never fetches the picture for a model that has a texture', async () => {
		serve(bare);
		const glb = await block({ texture: image });
		const r = await paintFromPicture(glb, { pictureUrl: PICTURE });
		expect(r).toMatchObject({ painted: false, reason: 'has_color' });
		expect(r.buffer).toBe(glb);
		expect(global.fetch).not.toHaveBeenCalled();
	});

	it('shares one paint between two writers finishing the same model', async () => {
		serve(bare);
		const go = () => paintFromPicture(bare, { pictureUrl: PICTURE, creationId: 'same' });
		const [a, b] = await Promise.all([go(), go()]);
		expect(a.painted).toBe(true);
		expect(b).toBe(a);
		expect(pictureReads()).toBe(1);
	}, 60_000);

	it('reads an inline picture', async () => {
		const pictureUrl = `data:image/png;base64,${image.toString('base64')}`;
		expect((await paintFromPicture(bare, { pictureUrl })).painted).toBe(true);
	}, 60_000);
});
