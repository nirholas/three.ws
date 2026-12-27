/**
 * Scene from a photo on the free lane (api/_lib/scene-from-crops.js,
 * api/_providers/hf-scene.js): crop each object, rebuild it on TRELLIS, lay the
 * objects out like the photo in one GLB with the SAM 3D worker's node names and
 * manifest. Offline: the Spaces are mocked or replaced by a fake object maker.
 *
 * LIVE_HF=1 additionally runs Florence-2 detection and one TRELLIS object for
 * real (about a minute, spends ZeroGPU quota).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import {
	composeScene,
	cropObject,
	parseFlorenceDetections,
	placeInBox,
	PLANE_DISTANCE,
	PLANE_HEIGHT,
} from '../../api/_lib/scene-from-crops.js';
import { checkSceneResult, normalizeDetectedBoxes } from '../../api/_lib/forge-objects.js';
import { runScene, trellisObject, detectWithFlorence } from '../../api/_providers/hf-scene.js';
import { SpaceError, resetSpaceConfigCache } from '../../api/_lib/gradio-space.js';

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

beforeEach(() => resetSpaceConfigCache());
afterEach(() => {
	globalThis.fetch = realFetch;
	process.env = { ...savedEnv };
});

// A unit cube GLB (corners at 0 and `size`), standing in for a TRELLIS object.
async function cubeGlb(size = 1) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const p = [0, 0, 0, size, 0, 0, size, size, 0, 0, size, 0, 0, 0, size, size, 0, size, size, size, size, 0, size, size];
	const idx = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2];
	const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(p)).setBuffer(buffer);
	const ind = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer);
	const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos).setIndices(ind));
	doc.createScene().addChild(doc.createNode('trellis_root').setMesh(mesh));
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

async function photoPng(width = 400, height = 200) {
	return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } }).png().toBuffer();
}

describe('reading Florence-2', () => {
	it('turns its printed dict into boxes the vision-chain cleaner accepts, dropping the room', () => {
		const text = "{'<OD>': {'bboxes': [[40.0, 20.0, 200.0, 180.0], [0.0, 0.0, 400.0, 60.0], [220.5, 50.0, 380.0, 190.0]], 'labels': ['chair', 'wall', 'potted plant']}}";
		const found = parseFlorenceDetections(text, 400, 200);
		expect(found.map((f) => f.label)).toEqual(['chair', 'potted plant']);
		expect(found[0].box_2d).toEqual([100, 100, 900, 500]);
		const boxes = normalizeDetectedBoxes({ objects: found }, 4);
		expect(boxes[0]).toEqual({ label: 'chair', box: [0.1, 0.1, 0.5, 0.9] });
		expect(boxes).toHaveLength(2);
	});

	it('answers nothing for an answer it cannot read', () => {
		expect(parseFlorenceDetections('no boxes here', 400, 200)).toEqual([]);
		expect(parseFlorenceDetections("{'<OD>': {'bboxes': [[1, 2", 400, 200)).toEqual([]);
	});
});

describe('the layout', () => {
	it('fits an object into its box on the picture plane and stands it on the box bottom', () => {
		// A 1 x 2 x 1 object in the left half of a 2:1 photo, lower half.
		const { scale, translation } = placeInBox({ min: [0, 0, 0], max: [1, 2, 1] }, [0, 0.5, 0.5, 1], 2);
		const planeW = PLANE_HEIGHT * 2;
		expect(scale).toBeCloseTo(Math.min((0.5 * planeW) / 1, (0.5 * PLANE_HEIGHT) / 2)); // height-limited: 0.5
		// Centre x at the box centre, bottom at the frame bottom, centre at the plane.
		expect(scale * 0.5 + translation[0]).toBeCloseTo((0.25 - 0.5) * planeW);
		expect(translation[1]).toBeCloseTo(-PLANE_HEIGHT / 2);
		expect(scale * 0.5 + translation[2]).toBeCloseTo(-PLANE_DISTANCE);
	});
});

describe('cropping', () => {
	it('cuts the box out with a margin, inside the frame', async () => {
		const png = await cropObject(await photoPng(400, 200), [0.25, 0.25, 0.75, 0.75], { width: 400, height: 200 });
		const meta = await sharp(png).metadata();
		expect(meta.width).toBe(232); // a 200 px box + 8% (16 px) each side
		expect(meta.height).toBe(116); // a 100 px box + 8 px each side
		const edge = await cropObject(await photoPng(400, 200), [0, 0, 0.5, 1], { width: 400, height: 200 });
		expect((await sharp(edge).metadata()).height).toBe(200);
	});
});

describe('composeScene', () => {
	it('makes one GLB with object_NN nodes and a manifest that passes the scene check', async () => {
		const items = [
			{ glb: await cubeGlb(1), box: [0.1, 0.2, 0.4, 0.9], label: 'chair', inputIndex: 0 },
			{ glb: Buffer.from('not a glb'), box: [0.5, 0.5, 0.6, 0.6], label: 'broken', inputIndex: 1 },
			{ glb: await cubeGlb(3), box: [0.6, 0.3, 0.9, 0.8], label: 'lamp', inputIndex: 2 },
		];
		const { glb, objects, skipped } = await composeScene(items, { aspect: 2 });
		expect(objects.map((o) => [o.name, o.label, o.input_index])).toEqual([['object_01', 'chair', 0], ['object_02', 'lamp', 2]]);
		expect(skipped).toEqual([expect.objectContaining({ index: 1 })]);
		expect(objects[0].face_count).toBe(12);
		const checked = checkSceneResult({ resultGlbUrl: 'https://cdn.example/scene.glb', objects, objectCount: objects.length });
		expect(checked.status).toBe('done');
		expect(checked.objects).toHaveLength(2);

		const doc = await new NodeIO().readBinary(new Uint8Array(glb));
		const top = doc.getRoot().getDefaultScene().listChildren().map((n) => n.getName());
		expect(top).toEqual(['object_01', 'object_02']);
		// Both objects stand on the plane, the lamp to the right of the chair.
		expect(objects[1].centroid[0]).toBeGreaterThan(objects[0].centroid[0]);
		for (const o of objects) expect((o.bbox.min[2] + o.bbox.max[2]) / 2).toBeCloseTo(-PLANE_DISTANCE, 3);
	});
});

describe('runScene', () => {
	it('keeps the objects already made when the free GPU time runs out part way', async () => {
		const cube = await cubeGlb(1);
		let n = 0;
		const makeObject = vi.fn(async () => {
			n += 1;
			if (n === 1) return cube;
			throw new SpaceError('You have exceeded your ZeroGPU quota', { quota: true });
		});
		const out = await runScene({
			photoBytes: await photoPng(),
			boxes: [[0.1, 0.1, 0.4, 0.9], [0.5, 0.1, 0.9, 0.9], [0.4, 0.4, 0.6, 0.6]],
			labels: ['a', 'b', 'c'],
			token: 'hf_test',
			makeObject,
		});
		expect(out.objects.map((o) => o.label)).toEqual(['a']);
		expect(out.skipped.map((s) => s.index)).toEqual([1, 2]);
		expect(out.skipped[1].reason).toMatch(/ran out before this object/);
		// The second object was tried on the account, then anonymously; the third not at all.
		expect(makeObject.mock.calls.map((c) => c[1].token)).toEqual(['hf_test', 'hf_test', null]);
	});

	it('throws the quota error when nothing could be made, so the lane cools down', async () => {
		const makeObject = async () => {
			throw new SpaceError('runs limit', { quota: true });
		};
		await expect(runScene({ photoBytes: await photoPng(), boxes: [[0.1, 0.1, 0.5, 0.5]], makeObject })).rejects.toMatchObject({ quota: true });
	});

	it('fails in the words the scene classifier reads when every object fails', async () => {
		const makeObject = async () => {
			throw new Error('TRELLIS finished without a GLB');
		};
		await expect(runScene({ photoBytes: await photoPng(), boxes: [[0.1, 0.1, 0.5, 0.5]], makeObject })).rejects.toThrow(
			/^no object could be reconstructed \(TRELLIS finished without a GLB\)$/,
		);
	});

	it('makes at most HF_SCENE_MAX_OBJECTS objects', async () => {
		process.env.HF_SCENE_MAX_OBJECTS = '2';
		const cube = await cubeGlb(1);
		const out = await runScene({
			photoBytes: await photoPng(),
			boxes: [[0.0, 0.1, 0.3, 0.9], [0.35, 0.1, 0.65, 0.9], [0.7, 0.1, 1, 0.9]],
			makeObject: async () => cube,
		});
		expect(out.objects).toHaveLength(2);
		expect(out.skipped).toEqual([{ index: 2, reason: 'the free lane makes at most 2 objects per scene' }]);
	});
});

describe('trellisObject over the Gradio queue', () => {
	it('runs start_session, background removal and generation in one session, and downloads the GLB', async () => {
		const sessions = [];
		const sse = (data) =>
			new Response(new Blob([`data: ${JSON.stringify({ msg: 'process_completed', event_id: 'e', success: true, output: { data } })}\n\n`]).stream());
		let pending = [];
		globalThis.fetch = vi.fn(async (url, init = {}) => {
			const u = String(url);
			if (u.endsWith('/config')) {
				return Response.json({
					api_prefix: '/gradio_api',
					protocol: 'sse_v3',
					components: [{ id: 1, type: 'image' }, { id: 2, type: 'state' }, { id: 3, type: 'litmodel3d' }],
					dependencies: [
						{ id: 4, api_name: 'start_session', inputs: [], outputs: [] },
						{ id: 8, api_name: 'preprocess_image', inputs: [1], outputs: [1] },
						{ id: 11, api_name: 'generate_and_extract_glb', inputs: [1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1], outputs: [2, 1, 3, 3] },
					],
				});
			}
			if (u.endsWith('/upload')) return Response.json(['/tmp/gradio/u/object.png']);
			if (u.endsWith('/queue/join')) {
				const body = JSON.parse(init.body);
				sessions.push([body.fn_index, body.session_hash, body.data.length]);
				pending = body.fn_index === 8 ? [{ path: '/tmp/gradio/p/pre.png' }] : body.fn_index === 11 ? [{}, { path: 'v.mp4' }, { path: '/tmp/x/sample.glb' }, { path: '/tmp/x/sample.glb' }] : [];
				return Response.json({ event_id: 'e' });
			}
			if (u.includes('/queue/data')) return sse(pending);
			if (u.includes('/file=')) return new Response(Buffer.from('glTF-bytes'));
			return new Response('nope', { status: 404 });
		});
		const bytes = await trellisObject(Buffer.from('png'), { token: 'hf_test' });
		expect(bytes.toString()).toBe('glTF-bytes');
		expect(sessions.map((s) => s[0])).toEqual([4, 8, 11]);
		expect(new Set(sessions.map((s) => s[1])).size).toBe(1); // one session for all three
		expect(sessions[2][2]).toBe(11); // the state input filled in as null
	});
});

describe.runIf(process.env.LIVE_HF === '1')('live: Florence-2 and TRELLIS on ZeroGPU', () => {
	it('boxes the objects in a photo and rebuilds one', async () => {
		globalThis.fetch = realFetch;
		const url = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/ChairDamaskPurplegold/screenshot/screenshot.jpg';
		const raw = Buffer.from(await (await realFetch(url)).arrayBuffer());
		const { uprightPhoto } = await import('../../api/_providers/hf-scene.js');
		const photo = await uprightPhoto(raw);
		const boxes = await detectWithFlorence(photo, 2, { token: process.env.HF_TOKEN || null });
		console.log('florence boxes', JSON.stringify(boxes));
		expect(boxes.length).toBeGreaterThan(0);
		const t = Date.now();
		const out = await runScene({ photoBytes: raw, boxes: boxes.slice(0, 1).map((b) => b.box), labels: [boxes[0].label], token: process.env.HF_TOKEN || null });
		console.log('scene', out.objects.length, 'objects,', out.glb.length, 'bytes in', (Date.now() - t) / 1000, 's', JSON.stringify(out.objects[0]));
		expect(out.objects[0].face_count).toBeGreaterThan(100);
	}, 600_000);
});
