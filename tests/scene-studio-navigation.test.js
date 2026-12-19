/**
 * Scene Studio navigation (src/scene-studio/navigation.js, play-runtime.js and
 * the Agent tab tools bake_navmesh / walk_to) on a real vendored Editor and
 * real Recast bakes.
 *
 * The scene: a 20 m floor with a wall at x in [-0.25, 0.25], z in [-6, 6], and
 * a glTF-shaped avatar (model root with armature and skinned body) at x = -4.
 * Walking to x = +4 has to go around the wall's end.
 *
 * Browser globals are stubbed the way tests/scene-studio-agent-restore.test.js
 * does, plus requestAnimationFrame as a fast clock (each frame is 100 ms of
 * walk time) so an editor walk finishes in milliseconds.
 */
import { describe, expect, it, beforeEach } from 'vitest';

class StubSignal {
	constructor() {
		this._listeners = [];
		this.active = true;
	}
	add(fn) {
		this._listeners.push(fn);
	}
	dispatch(...args) {
		if (!this.active) return;
		for (const fn of this._listeners) fn(...args);
	}
}

globalThis.window ??= {};
globalThis.window.localStorage ??= {};
globalThis.navigator ??= { language: 'en-US' };
globalThis.signals = { Signal: StubSignal };
globalThis.document ??= { createElement: () => ({ style: {}, setAttribute() {}, click() {} }) };
let clock = 0;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb((clock += 100)), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

const THREE = await import('three');
const { Editor } = await import('../src/scene-studio/vendor/js/Editor.js');
const { AddObjectCommand } = await import('../src/scene-studio/vendor/js/commands/AddObjectCommand.js');
const { SetPositionCommand } = await import('../src/scene-studio/vendor/js/commands/SetPositionCommand.js');
const { SceneAgent } = await import('../src/scene-studio/agent-tab.js');
const nav = await import('../src/scene-studio/navigation.js');
const { createStudioPlayRuntime, clipStateMachine } = await import('../src/scene-studio/play-runtime.js');

const mat = new THREE.MeshBasicMaterial();

function floor() {
	const m = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), mat);
	m.rotation.x = -Math.PI / 2;
	m.name = 'Floor';
	return m;
}

function wall() {
	const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 2, 12), mat);
	m.position.set(0, 1, 0);
	m.name = 'Wall';
	return m;
}

function avatarModel(name = 'Robot') {
	const model = new THREE.Group();
	model.name = name;
	const armature = new THREE.Object3D();
	const hips = new THREE.Bone();
	armature.add(hips);
	const body = new THREE.SkinnedMesh(new THREE.BoxGeometry(0.4, 1.7, 0.3), mat);
	body.bind(new THREE.Skeleton([hips]));
	model.add(armature, body);
	model.position.set(-4, 0, 0);
	return model;
}

function makeEditor() {
	const editor = new Editor();
	for (const o of [floor(), wall(), avatarModel()]) editor.execute(new AddObjectCommand(editor, o));
	return editor;
}

const insideWall = (p) => Math.abs(p.x) < 0.25 && Math.abs(p.z) < 6;

describe('Scene Studio navigation', () => {
	let editor;
	beforeEach(() => {
		editor = makeEditor();
	});

	it('finds the imported model as the avatar, and an agent component first', () => {
		expect(nav.findAvatar(editor.scene).name).toBe('Robot');
		const npc = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.5), mat);
		npc.name = 'Guide';
		npc.userData.components = { agent: { behavior: 'idle' } };
		editor.execute(new AddObjectCommand(editor, npc));
		expect(nav.findAvatar(editor.scene).name).toBe('Guide');
	});

	it('bake_navmesh bakes, saves the navmesh with the scene, and undoes', async () => {
		const agent = new SceneAgent(editor);
		const out = await agent.runTool('bake_navmesh', JSON.stringify({ agent_radius: 0.3 }));
		expect(out).toMatch(/^Baked a navmesh: \d+ walkable triangles from 2 static mesh\(es\) and 0 obstacle/);
		const saved = editor.scene.userData.navmesh;
		expect(saved.v).toBe(1);
		expect(saved.bytes.length).toBeGreaterThan(100);
		expect(editor.scene.userData.navmeshParams.agentRadius).toBe(0.3);
		expect(editor.scene.toJSON().object.userData.navmesh.bytes).toBe(saved.bytes);
		editor.undo();
		expect(editor.scene.userData.navmesh).toBeUndefined();
	}, 60_000);

	it('marks the bake stale when scenery changes, not when the avatar moves', async () => {
		await nav.bakeStudioNavmesh(editor, {});
		const st = nav.navState(editor);
		expect(st.stale).toBe(false);
		const robot = editor.scene.getObjectByName('Robot');
		editor.execute(new SetPositionCommand(editor, robot, new THREE.Vector3(-5, 0, 1)));
		expect(st.stale).toBe(false);
		editor.execute(new SetPositionCommand(editor, editor.scene.getObjectByName('Wall'), new THREE.Vector3(1, 1, 0)));
		expect(st.stale).toBe(true);
	}, 60_000);

	it('walk_to walks the avatar around the wall and commits one undoable edit', async () => {
		const agent = new SceneAgent(editor);
		const robot = editor.scene.getObjectByName('Robot');
		const trail = [];
		editor.signals.objectChanged.add((o) => {
			if (o === robot) trail.push({ x: robot.position.x, z: robot.position.z });
		});
		const out = await agent.runTool('walk_to', JSON.stringify({ x: 4, z: 0 }));
		expect(out).toMatch(/^Robot walked [\d.]+ m to \(4, 0\) and arrived\.$/);
		expect(Math.hypot(robot.position.x - 4, robot.position.z)).toBeLessThan(0.3);
		expect(trail.length).toBeGreaterThan(20);
		for (const p of trail) expect(insideWall(p)).toBe(false);
		expect(Number(out.match(/walked ([\d.]+) m/)[1])).toBeGreaterThan(12);
		editor.undo();
		expect(robot.position.x).toBeCloseTo(-4, 5);
		expect(robot.position.z).toBeCloseTo(0, 5);
	}, 60_000);

	it('walk_to walks up to a named object and reports unreachable goals', async () => {
		const agent = new SceneAgent(editor);
		const crate = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
		crate.name = 'Crate';
		crate.position.set(4, 0.5, 3);
		editor.execute(new AddObjectCommand(editor, crate));
		const out = await agent.runTool('walk_to', JSON.stringify({ object: 'robot', target: 'Crate' }));
		expect(out).toMatch(/walked [\d.]+ m to Crate and arrived/);
		const robot = editor.scene.getObjectByName('Robot');
		expect(Math.hypot(robot.position.x - 4, robot.position.z - 3)).toBeLessThan(1.4);

		const box = new THREE.Group();
		box.name = 'Vault';
		for (const [x, z, sx, sz] of [[6, 6, 4, 0.3], [6, 8, 4, 0.3], [4, 7, 0.3, 2.3], [8, 7, 0.3, 2.3]]) {
			const w = new THREE.Mesh(new THREE.BoxGeometry(sx, 2, sz), mat);
			w.position.set(x, 1, z);
			box.add(w);
		}
		editor.execute(new AddObjectCommand(editor, box));
		const sealed = await agent.runTool('walk_to', JSON.stringify({ x: 6, z: 7 }));
		expect(sealed).toMatch(/^Error: there is no way for Robot to walk to \(6, 7\)/);
		expect(await agent.runTool('walk_to', JSON.stringify({ target: 'Nothing here' }))).toBe('Error: no object called "Nothing here".');
		expect(await agent.runTool('walk_to', '{}')).toBe('Error: give a target object or x and z.');
	}, 60_000);
});

describe('Play runtime', () => {
	it('clicking the floor walks the avatar there on the saved navmesh', async () => {
		const editor = makeEditor();
		await nav.bakeStudioNavmesh(editor, {});
		// What APP.Player does: parse the editor JSON into a fresh scene.
		const scene = new THREE.ObjectLoader().parse(editor.scene.toJSON());
		const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
		camera.position.set(4, 12, 0.01);
		camera.lookAt(4, 0, 0);
		camera.updateMatrixWorld();
		const listeners = {};
		const domElement = {
			parentElement: null,
			addEventListener: (t, fn) => (listeners[t] = fn),
			removeEventListener: (t) => delete listeners[t],
			getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
		};
		const runtime = createStudioPlayRuntime({ scene, camera, renderer: null, domElement });
		const play = runtime.services.get('studio-play');
		expect(play.avatar.name).toBe('Robot');
		await runtime.start();
		await runtime.services.get('navigation').ready();
		expect(runtime.services.get('navigation').navmesh).not.toBeNull();

		listeners.pointerdown({ button: 0, clientX: 200, clientY: 200 });
		listeners.pointerup({ button: 0, clientX: 200, clientY: 200 });
		await new Promise((r) => setTimeout(r, 0));
		expect(play.marker.visible).toBe(true);
		expect(play.marker.position.x).toBeCloseTo(4, 0);
		for (let i = 0; i < 2000 && play.marker.visible; i++) {
			runtime.update(1 / 30);
			await Promise.resolve();
		}
		await new Promise((r) => setTimeout(r, 0));
		expect(play.marker.visible).toBe(false);
		expect(Math.hypot(play.avatar.position.x - 4, play.avatar.position.z)).toBeLessThan(0.4);

		// Stop puts the scene back the way it was loaded.
		runtime.stop();
		expect(play.avatar.position.x).toBeCloseTo(-4, 5);
		runtime.dispose();
		expect(listeners.pointerup).toBeUndefined();
	}, 60_000);

	it('bakes on Play when a scene with an avatar was never baked', async () => {
		const editor = makeEditor();
		// toJSON writes object.matrix, which the viewport's render keeps current.
		editor.scene.updateMatrixWorld(true);
		const scene = new THREE.ObjectLoader().parse(editor.scene.toJSON());
		expect(scene.userData.navmesh).toBeUndefined();
		const runtime = createStudioPlayRuntime({ scene, camera: null, renderer: null, domElement: null });
		expect(runtime.services.has('studio-play')).toBe(true);
		await runtime.start();
		await runtime.services.get('navigation').ready();
		expect(runtime.services.get('navigation').error?.message ?? null).toBeNull();
		expect(runtime.services.get('navigation').navmesh).not.toBeNull();
		runtime.dispose();
	}, 60_000);

	it('has no click-to-walk when the scene has no avatar', () => {
		const scene = new THREE.Scene();
		scene.add(floor());
		scene.userData.navmeshParams = {};
		const runtime = createStudioPlayRuntime({ scene, camera: null, renderer: null, domElement: null });
		expect(runtime.services.has('studio-play')).toBe(false);
	});

	it('crossfades the model idle and walk clips on walk / walk-end', () => {
		const model = avatarModel();
		const track = (name) => new THREE.AnimationClip(name, 1, [new THREE.NumberKeyframeTrack('.position[x]', [0, 1], [0, 0])]);
		model.animations = [track('Idle'), track('Walking')];
		const sm = clipStateMachine(model);
		const idle = sm.mixer.existingAction(model.animations[0]);
		const walk = sm.mixer.existingAction(model.animations[1]);
		expect(idle.isRunning()).toBe(true);
		sm.fire('walk');
		expect(walk.isRunning()).toBe(true);
		sm.fire('walk-end');
		sm.update(0.5);
		expect(idle.isRunning()).toBe(true);
		expect(clipStateMachine(avatarModel())).toBeNull();
	});
});
