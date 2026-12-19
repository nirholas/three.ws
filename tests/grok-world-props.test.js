/**
 * PropStage (src/world/prop-stage.js): the extra models <agent-3d>.addProp()
 * places around an avatar for the Grok Voice world builder. Real three.js
 * scene graphs throughout: the "avatar" is a 1.75 m box standing on the
 * floor, every prop is a real Mesh with real geometry, material and texture,
 * and disposal is checked through three.js's own `dispose` events, which is
 * what frees the GPU copies in WebGLRenderer.
 */
import { describe, it, expect, vi } from 'vitest';
import { BoxGeometry, DataTexture, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3, Box3 } from 'three';
import { MAX_PROPS, PROP_SLOTS, PropError, PropStage, disposeProp } from '../src/world/prop-stage.js';

function avatarViewer() {
	const scene = new Scene();
	const content = new Group();
	const body = new Mesh(new BoxGeometry(0.5, 1.75, 0.3), new MeshStandardMaterial());
	body.position.y = 0.875;
	content.add(body);
	scene.add(content);
	const camera = new PerspectiveCamera(40, 16 / 9, 0.05, 100);
	camera.position.set(0, 1.1, 4.2);
	const target = new Vector3(0, 0.9, 0);
	camera.lookAt(target);
	camera.updateMatrixWorld(true);
	const viewer = {
		scene,
		content,
		activeCamera: camera,
		controls: { target },
		renderer: null,
		invalidate: vi.fn(),
		dollyBy(f) {
			const d = camera.position.clone().sub(target).multiplyScalar(f);
			camera.position.copy(target).add(d);
			camera.updateMatrixWorld(true);
		},
	};
	return viewer;
}

// A model the way a GLB arrives: a scene with one mesh, authored in metres.
function model({ w = 1, h = 0.8, d = 0.6, offset = [0, 0, 0] } = {}) {
	const root = new Group();
	const tex = new DataTexture(new Uint8Array(4), 1, 1);
	const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial({ map: tex }));
	mesh.position.set(offset[0], offset[1] + h / 2, offset[2]);
	root.add(mesh);
	return { scene: root, mesh, tex };
}

function stageFor(viewer, { loads = {}, emit = vi.fn(), glance = vi.fn(), raf = null } = {}) {
	const made = [];
	const stage = new PropStage({
		getViewer: () => viewer,
		loadGltf: async (url) => {
			if (loads[url] instanceof Error) throw loads[url];
			const m = model(loads[url] || {});
			made.push(m);
			return { scene: m.scene };
		},
		dispose: disposeProp,
		emit,
		glance,
		raf,
		// A clock that moves 50 ms per read, so animations run to their end.
		now: (() => {
			let t = 0;
			return () => (t += 50);
		})(),
	});
	return { stage, made, emit, glance };
}

function worldBox(stage, viewer, id) {
	const root = viewer.scene.getObjectByName(`prop:${id}`);
	root.updateMatrixWorld(true);
	return new Box3().setFromObject(root);
}

const URL_A = 'https://cdn.example.org/a.glb';
const URL_B = 'https://cdn.example.org/b.glb';

describe('PropStage.add', () => {
	it('puts a loaded model on the avatar floor beside it, in metres, and fires prop-added', async () => {
		const viewer = avatarViewer();
		const { stage, emit, glance } = stageFor(viewer, { loads: { [URL_A]: { w: 1.2, h: 0.75, d: 0.7, offset: [3, 2, -1] } } });
		const rec = await stage.add(URL_A, { title: 'Wooden table', license: 'CC0', source: 'catalog' });
		expect(rec).toMatchObject({ id: 'p1', title: 'Wooden table', slot: 'right', ring: 0, onTopOf: null, license: 'CC0', source: 'catalog' });
		const box = worldBox(stage, viewer, rec.id);
		// Sits on the floor whatever the model's own origin was.
		expect(box.min.y).toBeCloseTo(0, 5);
		// Real size kept: a 0.75 m table next to a 1.75 m avatar.
		expect(box.max.y - box.min.y).toBeCloseTo(0.75, 3);
		// Clear of the avatar's footprint (avatar spans x -0.25..0.25).
		expect(box.min.x).toBeGreaterThan(0.25);
		expect(emit).toHaveBeenCalledWith('agent:prop-added', expect.objectContaining({ id: 'p1', title: 'Wooden table', slot: 'right' }));
		expect(glance).toHaveBeenCalledTimes(1);
	});

	it('scales a model with no plausible real size to a size class', async () => {
		const viewer = avatarViewer();
		// A generated model 80 m tall is not authored in metres.
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 40, h: 80, d: 40 } } });
		const rec = await stage.add(URL_A, { title: 'dragon' });
		const box = worldBox(stage, viewer, rec.id);
		expect(box.max.y - box.min.y).toBeCloseTo(0.5 * 1.75, 2);
		const other = avatarViewer();
		const { stage: s2 } = stageFor(other, { loads: { [URL_B]: { w: 1, h: 1, d: 1 } } });
		const big = await s2.add(URL_B, { title: 'box', size: 'large' });
		const bigBox = worldBox(s2, other, big.id);
		expect(bigBox.max.y - bigBox.min.y).toBeCloseTo(0.95 * 1.75, 2);
	});

	it('takes the named slot, and the same direction one ring out when it is taken', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer);
		const a = await stage.add(URL_A, { slot: 'left' });
		const b = await stage.add(URL_B, { slot: 'left' });
		expect([a.slot, a.ring]).toEqual(['left', 0]);
		expect([b.slot, b.ring]).toEqual(['left', 1]);
		expect(worldBox(stage, viewer, b.id).max.x).toBeLessThan(worldBox(stage, viewer, a.id).min.x + 0.01);
	});

	it('never lets two floor props overlap, whatever their size', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 1.6, h: 0.8, d: 1.4 }, [URL_B]: { w: 0.9, h: 1.2, d: 0.9 } } });
		const ids = [];
		for (let i = 0; i < 10; i++) ids.push((await stage.add(i % 2 ? URL_B : URL_A)).id);
		const boxes = ids.map((id) => worldBox(stage, viewer, id));
		for (let i = 0; i < boxes.length; i++) {
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i];
				const b = boxes[j];
				const apart = a.max.x <= b.min.x || b.max.x <= a.min.x || a.max.z <= b.min.z || b.max.z <= a.min.z;
				expect(apart, `${ids[i]} and ${ids[j]} overlap`).toBe(true);
			}
			// And none stands inside the avatar (x -0.25..0.25, z -0.15..0.15).
			const b = boxes[i];
			expect(b.max.x <= -0.25 || b.min.x >= 0.25 || b.max.z <= -0.15 || b.min.z >= 0.15).toBe(true);
		}
	});

	it('fills free slots in order when none is named', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 0.3, h: 0.3, d: 0.3 } } });
		const slots = [];
		for (let i = 0; i < PROP_SLOTS.length; i++) slots.push((await stage.add(URL_A)).slot);
		expect(slots).toEqual([...PROP_SLOTS]);
	});

	it('stacks a prop on top of another, centred and shrunk to fit its top', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 1.2, h: 0.75, d: 0.7 }, [URL_B]: { w: 2, h: 1, d: 2 } } });
		const table = await stage.add(URL_A, { title: 'table' });
		const lamp = await stage.add(URL_B, { title: 'lamp', onTopOf: table.id });
		expect(lamp).toMatchObject({ onTopOf: table.id, slot: null });
		const t = worldBox(stage, viewer, table.id);
		const l = worldBox(stage, viewer, lamp.id);
		expect(l.min.y).toBeCloseTo(t.max.y, 4);
		expect(l.max.x - l.min.x).toBeLessThanOrEqual((t.max.z - t.min.z) * 0.8 + 1e-6);
		expect((l.min.x + l.max.x) / 2).toBeCloseTo((t.min.x + t.max.x) / 2, 4);
	});

	it('refuses the thirteenth prop with a limit error', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 0.2, h: 0.2, d: 0.2 } } });
		for (let i = 0; i < MAX_PROPS; i++) await stage.add(URL_A);
		await expect(stage.add(URL_A)).rejects.toMatchObject({ code: 'limit' });
		expect(stage.size).toBe(MAX_PROPS);
	});

	it('counts props still loading against the cap', async () => {
		const viewer = avatarViewer();
		let release;
		const gate = new Promise((r) => (release = r));
		const stage = new PropStage({
			getViewer: () => viewer,
			loadGltf: async () => {
				await gate;
				return { scene: model().scene };
			},
			dispose: disposeProp,
			maxProps: 2,
			raf: null,
		});
		const p1 = stage.add(URL_A);
		const p2 = stage.add(URL_B);
		await expect(stage.add(URL_A)).rejects.toMatchObject({ code: 'limit' });
		release();
		await Promise.all([p1, p2]);
		expect(stage.size).toBe(2);
	});

	it('names the host when a model cannot be fetched cross-origin', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: new TypeError('Failed to fetch') } });
		const err = await stage.add(URL_A).catch((e) => e);
		expect(err).toBeInstanceOf(PropError);
		expect(err.code).toBe('load_failed');
		expect(err.message).toContain('cdn.example.org');
		expect(err.message).toContain('cross-origin');
	});

	it('refuses a non-https link and a missing support prop', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer);
		await expect(stage.add('http://insecure.example/a.glb')).rejects.toMatchObject({ code: 'bad_url' });
		await expect(stage.add(URL_A, { onTopOf: 'p9' })).rejects.toMatchObject({ code: 'bad_target' });
		expect(stage.size).toBe(0);
	});

	it('never puts a prop in the scene that was removed while its shaders compiled', async () => {
		// Regression (review 2026-12-19): remove or clear during compileAsync left
		// a model on screen that no tool could reach.
		const viewer = avatarViewer();
		let compiled;
		viewer.renderer = { compileAsync: () => new Promise((r) => (compiled = r)) };
		const { stage } = stageFor(viewer);
		const adding = stage.add(URL_A, { title: 'table' }).then(() => 'added', (e) => e.code);
		await vi.waitFor(() => expect(compiled).toBeTypeOf('function'));
		expect(stage.clear()).toBe(1);
		compiled();
		expect(await adding).toBe('removed');
		expect(stage.size).toBe(0);
		expect(viewer.scene.getObjectByName('agent-3d:props')?.children.length ?? 0).toBe(0);
	});

	it('says the avatar is still loading before the viewer exists', async () => {
		const { stage } = stageFor(null);
		await expect(stage.add(URL_A)).rejects.toMatchObject({ code: 'not_ready' });
	});
});

describe('PropStage.move / remove / clear', () => {
	it('moves a prop by name and carries what rests on it', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 1.2, h: 0.75, d: 0.7 }, [URL_B]: { w: 0.2, h: 0.3, d: 0.2 } } });
		const table = await stage.add(URL_A, { title: 'Wooden table' });
		const cup = await stage.add(URL_B, { title: 'cup', onTopOf: table.id });
		const moved = stage.move('wooden table', { slot: 'left' });
		expect(moved.slot).toBe('left');
		const t = worldBox(stage, viewer, table.id);
		const c = worldBox(stage, viewer, cup.id);
		expect(t.max.x).toBeLessThan(-0.25);
		expect((c.min.x + c.max.x) / 2).toBeCloseTo((t.min.x + t.max.x) / 2, 4);
		expect(c.min.y).toBeCloseTo(t.max.y, 4);
	});

	it('refuses to stack a prop on itself or on something resting on it', async () => {
		const viewer = avatarViewer();
		const { stage } = stageFor(viewer);
		const a = await stage.add(URL_A, { title: 'a' });
		const b = await stage.add(URL_B, { title: 'b', onTopOf: a.id });
		expect(() => stage.move(a.id, { onTopOf: a.id })).toThrow(PropError);
		expect(() => stage.move(a.id, { onTopOf: b.id })).toThrow(/cannot sit on itself/);
	});

	it('removes a prop with everything stacked on it and fires prop-removed for each', async () => {
		const viewer = avatarViewer();
		const { stage, emit } = stageFor(viewer);
		const a = await stage.add(URL_A, { title: 'table' });
		const b = await stage.add(URL_B, { title: 'lamp', onTopOf: a.id });
		await stage.add(URL_B, { title: 'chair' });
		const removed = stage.remove('table');
		expect(removed.sort()).toEqual([a.id, b.id].sort());
		expect(stage.list().map((p) => p.title)).toEqual(['chair']);
		expect(emit.mock.calls.filter(([t]) => t === 'agent:prop-removed')).toHaveLength(2);
		expect(stage.remove('nothing here')).toEqual([]);
		expect(stage.clear()).toBe(1);
		expect(stage.size).toBe(0);
	});

	it('frees every geometry, material and texture across 30 add and remove cycles', async () => {
		const viewer = avatarViewer();
		const { stage, made } = stageFor(viewer);
		const live = { geometry: 0, material: 0, texture: 0 };
		const track = (m) => {
			live.geometry++;
			live.material++;
			live.texture++;
			m.mesh.geometry.addEventListener('dispose', () => live.geometry--);
			m.mesh.material.addEventListener('dispose', () => live.material--);
			m.tex.addEventListener('dispose', () => live.texture--);
		};
		for (let i = 0; i < 30; i++) {
			const a = await stage.add(URL_A);
			const b = await stage.add(URL_B, { onTopOf: a.id });
			track(made.at(-2));
			track(made.at(-1));
			if (i % 2) stage.remove(a.id);
			else stage.clear();
			expect(b.onTopOf).toBe(a.id);
		}
		expect(live).toEqual({ geometry: 0, material: 0, texture: 0 });
		const group = viewer.scene.getObjectByName('agent-3d:props');
		expect(group.children).toHaveLength(0);
	});
});

describe('PropStage with the browser requestAnimationFrame', () => {
	it('calls requestAnimationFrame unbound, as the browser requires (it throws "Illegal invocation" on any other this)', async () => {
		const viewer = avatarViewer();
		const frames = [];
		// window.requestAnimationFrame refuses any receiver other than the window.
		function browserRaf(cb) {
			if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
			frames.push(cb);
			return frames.length;
		}
		const { stage } = stageFor(viewer, { raf: browserRaf });
		const rec = await stage.add(URL_A, { title: 'table' });
		while (frames.length) frames.shift()();
		expect(stage.list().map((p) => p.id)).toEqual([rec.id]);
		expect(viewer.scene.getObjectByName(`prop:${rec.id}`).scale.x).toBe(1);
	});
});

describe('PropStage framing on a slow device', () => {
	it('finishes easing the camera in about 600 ms of wall time, however few frames the device draws', async () => {
		const viewer = avatarViewer();
		const frames = [];
		let clock = 0;
		const stage = new PropStage({
			getViewer: () => viewer,
			loadGltf: async () => ({ scene: model({ w: 0.4, h: 0.4, d: 0.4 }).scene }),
			dispose: disposeProp,
			raf: (cb) => frames.push(cb),
			now: () => clock,
		});
		const start = viewer.activeCamera.position.distanceTo(viewer.controls.target);
		for (let i = 0; i < 10; i++) await stage.add(URL_A);
		// A device drawing one frame every 400 ms (headless software GL, an old phone).
		for (let f = 0; f < 3 && frames.length; f++) {
			clock += 400;
			const batch = frames.splice(0);
			for (const cb of batch) cb();
		}
		const after = viewer.activeCamera.position.distanceTo(viewer.controls.target);
		expect(after).toBeGreaterThan(start * 1.05);
		// Settled: running every queued frame changes nothing more.
		clock += 400;
		for (const cb of frames.splice(0)) cb();
		expect(viewer.activeCamera.position.distanceTo(viewer.controls.target)).toBeCloseTo(after, 6);
	});
});

describe('PropStage framing', () => {
	it('eases the camera out so a far prop fits, and back in when the props go', async () => {
		const viewer = avatarViewer();
		const frames = [];
		const raf = (cb) => frames.push(cb);
		const { stage } = stageFor(viewer, { loads: { [URL_A]: { w: 0.4, h: 0.4, d: 0.4 } }, raf });
		const start = viewer.activeCamera.position.distanceTo(viewer.controls.target);
		for (let i = 0; i < 10; i++) await stage.add(URL_A);
		while (frames.length) frames.shift()();
		const out = viewer.activeCamera.position.distanceTo(viewer.controls.target);
		expect(out).toBeGreaterThan(start * 1.05);
		stage.clear();
		while (frames.length) frames.shift()();
		expect(viewer.activeCamera.position.distanceTo(viewer.controls.target)).toBeCloseTo(start, 2);
	});
});
