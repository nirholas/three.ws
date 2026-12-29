/**
 * StageWalker (src/world/stage-walker.js): "walk it" on /voice/grok/world.
 * A real three.js scene with a real PropStage: the "avatar" is a 1.75 m box
 * on the floor (offset from its root, so turning must pivot on the body),
 * props are real meshes, and the walker is stepped frame by frame the way the
 * viewer's per-frame hook steps it.
 */
import { describe, it, expect, vi } from 'vitest';
import { BoxGeometry, Box3, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, Vector3 } from 'three';
import { PropStage, disposeProp } from '../src/world/prop-stage.js';
import { StageWalker } from '../src/world/stage-walker.js';
import { boxDistance } from '../src/world/walk-nav.js';

const H = 1.75;
const DT = 1 / 60;

function avatarViewer() {
	const scene = new Scene();
	const content = new Group();
	const body = new Mesh(new BoxGeometry(0.45, H, 0.25), new MeshStandardMaterial());
	// The body stands off its root's origin: a turn must spin it on the spot.
	body.position.set(0.3, H / 2, -0.2);
	content.add(body);
	scene.add(content);
	const camera = new PerspectiveCamera(40, 16 / 9, 0.05, 100);
	camera.position.set(0.3, 1.1, 4.2);
	const target = new Vector3(0.3, 0.9, -0.2);
	camera.lookAt(target);
	camera.updateMatrixWorld(true);
	return {
		scene,
		content,
		body,
		activeCamera: camera,
		controls: { target, enabled: true, update: vi.fn() },
		renderer: null,
		invalidate: vi.fn(),
		dollyBy(f) {
			const d = camera.position.clone().sub(target).multiplyScalar(f);
			camera.position.copy(target).add(d);
		},
	};
}

function model({ w = 1, h = 0.8, d = 0.6 } = {}) {
	const root = new Group();
	const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial());
	mesh.position.y = h / 2;
	root.add(mesh);
	return { scene: root };
}

function setup({ loads = {}, reduced = false } = {}) {
	const viewer = avatarViewer();
	let clock = 0;
	const now = () => clock;
	const played = [];
	const anim = { current: null };
	const emit = vi.fn();
	let walker = null;
	const props = new PropStage({
		getViewer: () => viewer,
		loadGltf: async (url) => model(loads[url] || {}),
		dispose: disposeProp,
		raf: null,
		now,
		getLayout: () => walker?.layout() || null,
		canFrame: () => !walker?.ownsCamera,
	});
	walker = new StageWalker({
		getViewer: () => viewer,
		props,
		anim: {
			walk: () => 'walk',
			idle: () => 'idle',
			run: () => 'jog',
			current: () => anim.current,
			play: (name) => {
				played.push(name);
				anim.current = name;
			},
		},
		emit,
		reducedMotion: () => reduced,
		now,
		raf: null,
	});
	const step = (seconds, before = () => {}) => {
		const n = Math.round(seconds / DT);
		for (let i = 0; i < n; i++) {
			before(i);
			clock += DT * 1000;
			walker.update(DT);
		}
	};
	const bodyCentre = () => {
		viewer.content.updateMatrixWorld(true);
		return new Box3().setFromObject(viewer.body).getCenter(new Vector3());
	};
	return { viewer, props, walker, step, played, anim, emit, bodyCentre };
}

const TABLE = 'https://cdn.example.org/table.glb';
const SOFA = 'https://cdn.example.org/sofa.glb';
const LAMP = 'https://cdn.example.org/lamp.glb';
const RUG = 'https://cdn.example.org/rug.glb';

describe('walk mode', () => {
	it('takes the camera, walks away from it with W, and hands the camera back on exit', () => {
		const { viewer, walker, step, played, emit, bodyCentre } = setup();
		const start = bodyCentre();
		const orbitPos = viewer.activeCamera.position.clone();
		expect(walker.enter()).toBe(true);
		expect(walker.walking).toBe(true);
		expect(viewer.controls.enabled).toBe(false);
		expect(emit).toHaveBeenCalledWith('agent:walk-mode', { active: true });
		// The camera starts on +Z, so "forward" is towards -Z.
		walker.setInput(0, -1);
		step(1);
		const moved = bodyCentre();
		expect(start.z - moved.z).toBeGreaterThan(0.8 * H * 0.9);
		expect(Math.abs(moved.x - start.x)).toBeLessThan(0.05);
		expect(played).toEqual(['walk']);
		// The follow camera stays behind it, looking at it.
		const cam = viewer.activeCamera.position;
		expect(cam.z).toBeGreaterThan(moved.z + 1);
		walker.setInput(0, 0);
		step(0.1);
		expect(played).toEqual(['walk', 'idle']);
		walker.exit();
		expect(walker.walking).toBe(false);
		expect(emit).toHaveBeenLastCalledWith('agent:walk-mode', { active: false });
		step(1);
		expect(walker.ownsCamera).toBe(false);
		expect(viewer.controls.enabled).toBe(true);
		expect(viewer.activeCamera.position.distanceTo(orbitPos)).toBeLessThan(1e-6);
	});

	it('turns the body on the spot to face where it walks', () => {
		const { walker, step, bodyCentre } = setup();
		walker.enter();
		const before = bodyCentre();
		walker.setInput(1, 0);
		step(0.05);
		walker.setInput(0, 0);
		step(0.5);
		const after = bodyCentre();
		// A few centimetres of walking, not the 0.36 m swing an off-centre turn would make.
		expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.1);
		expect(walker.state().heading).toBeCloseTo(Math.PI / 2, 1);
	});

	it('never walks into a prop and slides along it', async () => {
		const { walker, props, step } = setup({ loads: { [SOFA]: { w: 1.8, h: 0.8, d: 0.8 } } });
		await props.add(SOFA, { title: 'Sofa', slot: 'behind' });
		walker.enter();
		const sofa = walker.state().obstacles[0];
		let closest = Infinity;
		walker.setInput(0, -1);
		step(3, () => {
			closest = Math.min(closest, boxDistance(walker.state().position, sofa));
		});
		const r = walker.state().radius;
		expect(closest).toBeGreaterThan(r - 1e-6);
		expect(closest).toBeLessThan(r + 0.02);
	});

	it('walks over a rug instead of around it', async () => {
		const { walker, props, step } = setup({ loads: { [RUG]: { w: 1.6, h: 0.02, d: 1.2 } } });
		await props.add(RUG, { title: 'Rug', slot: 'front' });
		walker.enter();
		expect(walker.state().obstacles).toEqual([]);
		walker.setInput(0, 1);
		step(1.5);
		expect(walker.state().offset_m.z).toBeGreaterThan(1.5);
	});

	it('stays inside the stage however long it walks', () => {
		const { walker, step } = setup();
		walker.enter();
		walker.setInput(1, 0, { run: true });
		step(8);
		const s = walker.state();
		const fromHome = Math.hypot(s.position.x - s.home.x, s.position.z - s.home.z);
		expect(fromHome).toBeCloseTo(s.stageRadius - s.radius, 3);
	});

	it('runs with the jog clip while Shift is held', () => {
		const { walker, step, played } = setup();
		walker.enter();
		walker.setInput(0, -1, { run: true });
		step(0.2);
		expect(played).toEqual(['jog']);
	});

	it('keeps laying props out around where the avatar started', async () => {
		const { walker, props, step } = setup({ loads: { [TABLE]: { w: 1, h: 0.75, d: 0.6 } } });
		const before = await props.add(TABLE, { title: 'Table', slot: 'left' });
		const leftOfHome = props.footprints().find((f) => f.id === before.id);
		props.remove(before.id);
		walker.enter();
		walker.setInput(1, 0);
		step(2);
		walker.setInput(0, 0);
		const again = await props.add(TABLE, { title: 'Table', slot: 'left' });
		const fp = props.footprints().find((f) => f.id === again.id);
		expect(fp.minX).toBeCloseTo(leftOfHome.minX, 6);
		expect(fp.minZ).toBeCloseTo(leftOfHome.minZ, 6);
	});
});

describe('walkTo', () => {
	it('walks up to a prop, around what is in the way, and turns to face it', async () => {
		const { walker, props, step, played, emit } = setup({
			loads: { [SOFA]: { w: 1.8, h: 0.8, d: 0.4 }, [TABLE]: { w: 0.9, h: 0.75, d: 0.6 }, [LAMP]: { w: 0.25, h: 0.5, d: 0.25 } },
		});
		await props.add(SOFA, { title: 'Sofa', slot: 'behind' });
		const table = await props.add(TABLE, { title: 'Table', slot: 'behind' });
		const lamp = await props.add(LAMP, { title: 'Lamp', onTopOf: table.id });
		const done = walker.walkTo(lamp.id);
		let closestToSofa = Infinity;
		const sofaBox = walker.state().obstacles.find((o) => o.title === 'Sofa');
		step(8, () => {
			closestToSofa = Math.min(closestToSofa, boxDistance(walker.state().position, sofaBox));
		});
		const result = await done;
		expect(result.status).toBe('arrived');
		expect(result.distance_m).toBeGreaterThan(1);
		const s = walker.state();
		const tableBox = s.obstacles.find((o) => o.id === table.id);
		// Standing at the table that holds the lamp, never through the sofa.
		expect(boxDistance(s.position, tableBox)).toBeLessThan(s.radius + 0.12 * s.height + 0.1 * s.height + 1e-6);
		expect(closestToSofa).toBeGreaterThan(s.radius - 1e-6);
		// Facing the lamp.
		const lampFp = props.footprints().find((f) => f.id === lamp.id);
		const want = Math.atan2((lampFp.minX + lampFp.maxX) / 2 - s.position.x, (lampFp.minZ + lampFp.maxZ) / 2 - s.position.z);
		expect(Math.abs(Math.atan2(Math.sin(want - s.heading), Math.cos(want - s.heading)))).toBeLessThan(0.08);
		expect(played).toEqual(['walk', 'idle']);
		expect(emit).toHaveBeenCalledWith('agent:walk', { status: 'walking', target: 'Lamp' });
		expect(emit).toHaveBeenCalledWith('agent:walk', { status: 'arrived', reason: null, target: 'Lamp' });
		// And back to where it started.
		const back = walker.walkTo('start');
		step(8);
		expect((await back).status).toBe('arrived');
		expect(Math.hypot(walker.state().offset_m.x, walker.state().offset_m.z)).toBeLessThan(0.15);
	});

	it('leaves the orbit camera alone outside walk mode', async () => {
		const { viewer, walker, props, step } = setup({ loads: { [TABLE]: {} } });
		const t = await props.add(TABLE, { title: 'Table', slot: 'right' });
		const cam = viewer.activeCamera.position.clone();
		const done = walker.walkTo(t.id);
		step(5);
		expect((await done).status).toBe('arrived');
		expect(viewer.activeCamera.position.equals(cam)).toBe(true);
	});

	it('hands over to the visitor the moment they move', async () => {
		const { walker, props, step } = setup({ loads: { [TABLE]: {} } });
		const t = await props.add(TABLE, { title: 'Table', slot: 'front_right' });
		walker.enter();
		const done = walker.walkTo(t.id);
		step(0.2);
		walker.setInput(-1, 0);
		step(0.1);
		expect(await done).toMatchObject({ status: 'cancelled', reason: 'took_over' });
		expect(walker.routing).toBe(false);
	});

	it('says there is no way when the prop is walled in, and not found when it is gone', async () => {
		const viewer = avatarViewer();
		const box = (id, cx, cz, w, d) => ({ id, title: id, onTopOf: null, minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, floor: 0, top: 0.9 });
		// A gem inside a closed pen of four walls, beside the avatar.
		const footprints = [box('n', 2.3, 0, 1.4, 0.15), box('s', 2.3, 1.4, 1.4, 0.15), box('w', 1.6, 0.7, 0.15, 1.4), box('e', 3, 0.7, 0.15, 1.4), box('gem', 2.3, 0.7, 0.2, 0.2)];
		const walker = new StageWalker({
			getViewer: () => viewer,
			props: { footprints: () => footprints },
			anim: { walk: () => 'walk', idle: () => 'idle', current: () => null, play: () => {} },
			raf: null,
		});
		expect(await walker.walkTo('gem')).toEqual({ status: 'no_path' });
		expect(await walker.walkTo('p404')).toEqual({ status: 'not_found' });
		expect(walker.routing).toBe(false);
	});
});
