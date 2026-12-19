// Scene Studio navigation: bake a navmesh from the open scene, save it with
// the scene, draw it as an overlay, find the scene's avatar, and walk an
// object to a point in the editor as one undoable edit.
//
// Shared by the Navigation tab (navigation-tab.js), the Agent tab tools
// bake_navmesh / walk_to (agent-tab.js) and Play (play-runtime.js). The bake
// itself is src/shared/navmesh/, lazy-imported so the Recast WASM only loads
// when someone bakes or walks.
//
// Persistence: a bake is written to scene.userData.navmesh ({ v: 1, bytes,
// params, stats }, see Navmesh.toJSON) and its parameters to
// scene.userData.navmeshParams, through a SetValueCommand, so autosave, the
// project JSON, the publish zip and Play all carry it, and Edit > Undo takes
// it back. The per-object setting is userData.components.navigable.mode.

import * as THREE from 'three';
import { SetValueCommand } from './vendor/js/commands/SetValueCommand.js';
import { SetPositionCommand } from './vendor/js/commands/SetPositionCommand.js';
import { SetRotationCommand } from './vendor/js/commands/SetRotationCommand.js';
import { MultiCmdsCommand } from './vendor/js/commands/MultiCmdsCommand.js';
import { BAKE_DEFAULTS, normalizeBakeParams } from '../shared/navmesh/bake-core.js';
import { actorRoots, isActor } from '../shared/navmesh/geometry.js';

export const NAV_PARAM_FIELDS = [
	{ key: 'agentRadius', label: 'Agent radius', unit: 'm', step: 0.05 },
	{ key: 'agentHeight', label: 'Agent height', unit: 'm', step: 0.1 },
	{ key: 'maxClimb', label: 'Max step', unit: 'm', step: 0.05 },
	{ key: 'maxSlope', label: 'Max slope', unit: '°', step: 1 },
	{ key: 'cellSize', label: 'Cell size', unit: 'm', step: 0.01 },
];

const OVERLAY_NAME = 'tws-navmesh-overlay';
const states = new WeakMap();

function loadNav() {
	return import('../shared/navmesh/index.js');
}

/** Per-editor bake state: the live Navmesh, whether the scene changed since, the overlay. */
export function navState(editor) {
	let st = states.get(editor);
	if (!st) {
		st = { navmesh: null, stats: null, stale: false, overlay: null, overlayOn: false, walking: new WeakSet(), baking: null, listeners: new Set() };
		states.set(editor, st);
		const s = editor.signals;
		const touched = (object) => {
			if (!object || object === editor.scene || st.walking.has(object)) return;
			// Only meshes that are not avatars go into a bake: moving an avatar,
			// a light or an empty group leaves the bake current.
			if (!affectsBake(object, actorRoots(editor.scene))) return;
			if (savedNavmesh(editor.scene) || st.navmesh) markStale(editor);
		};
		s.objectAdded.add(touched);
		s.objectRemoved.add(touched);
		s.objectChanged.add(touched);
		s.geometryChanged.add(touched);
		s.editorCleared.add(() => {
			st.navmesh?.dispose();
			st.navmesh = null;
			st.stats = null;
			st.stale = false;
			removeOverlay(editor);
			notify(editor);
		});
	}
	return st;
}

function affectsBake(object, roots) {
	let found = false;
	object.traverse((o) => {
		if (!found && o.isMesh && !isActor(o, roots)) found = true;
	});
	return found;
}

function markStale(editor) {
	const st = navState(editor);
	if (st.stale) return;
	st.stale = true;
	notify(editor);
}

function notify(editor) {
	for (const fn of navState(editor).listeners) fn();
}

/** Subscribe to bake / stale / overlay changes; returns an unsubscribe. */
export function onNavChange(editor, fn) {
	const st = navState(editor);
	st.listeners.add(fn);
	return () => st.listeners.delete(fn);
}

export function savedNavmesh(scene) {
	const saved = scene?.userData?.navmesh;
	return saved && saved.v === 1 && typeof saved.bytes === 'string' ? saved : null;
}

export function navParams(scene) {
	return normalizeBakeParams({ ...BAKE_DEFAULTS, ...(scene?.userData?.navmeshParams || {}) });
}

/** Stats of the current bake (live, or the one saved with the scene). */
export function currentStats(editor) {
	const st = navState(editor);
	return st.stats || savedNavmesh(editor.scene)?.stats || null;
}

/**
 * Bake the open scene. Writes the result into the scene as one undoable
 * edit and returns the bake stats. Throws NavmeshBakeError (code
 * empty_scene, no_walkable_area, bake_failed) with a message for people.
 */
export async function bakeStudioNavmesh(editor, params = {}) {
	const st = navState(editor);
	if (st.baking) return st.baking;
	st.baking = (async () => {
		const { bakeNavmesh } = await loadNav();
		const normalized = normalizeBakeParams({ ...navParams(editor.scene), ...params });
		const result = await bakeNavmesh(editor.scene, normalized);
		st.navmesh?.dispose();
		st.navmesh = result.navmesh;
		st.stats = result.stats;
		st.stale = false;
		const userData = { ...editor.scene.userData, navmeshParams: normalized, navmesh: result.navmesh.toJSON() };
		editor.execute(new SetValueCommand(editor, editor.scene, 'userData', userData), 'Bake navmesh');
		if (st.overlayOn) showOverlay(editor);
		notify(editor);
		return result.stats;
	})();
	try {
		return await st.baking;
	} finally {
		st.baking = null;
	}
}

/** The navmesh to walk on: the live bake, else the saved one, else a fresh bake. */
export async function ensureNavmesh(editor) {
	const st = navState(editor);
	if (st.navmesh && !st.stale) return st.navmesh;
	const saved = savedNavmesh(editor.scene);
	if (saved && !st.stale && !st.navmesh) {
		const { loadNavmeshJSON } = await loadNav();
		try {
			st.navmesh = await loadNavmeshJSON(saved);
			st.stats = saved.stats || null;
			return st.navmesh;
		} catch {
			// A damaged save falls through to a fresh bake.
		}
	}
	await bakeStudioNavmesh(editor);
	return st.navmesh;
}

function overlayMesh(geometry) {
	const group = new THREE.Group();
	group.name = OVERLAY_NAME;
	const fill = new THREE.Mesh(
		geometry,
		new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }),
	);
	const edges = new THREE.LineSegments(
		new THREE.WireframeGeometry(geometry),
		new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.7 }),
	);
	group.add(fill, edges);
	// Lift it off the floor so it never z-fights the surface it was baked from.
	group.position.y = 0.03;
	group.renderOrder = 10;
	return group;
}

function removeOverlay(editor) {
	const st = navState(editor);
	if (!st.overlay) return;
	editor.sceneHelpers.remove(st.overlay);
	st.overlay.traverse((o) => {
		if (o.isLineSegments) o.geometry.dispose();
		o.material?.dispose?.();
	});
	st.overlay = null;
}

function showOverlay(editor) {
	const st = navState(editor);
	removeOverlay(editor);
	if (!st.navmesh) return;
	st.overlay = overlayMesh(st.navmesh.debugGeometry);
	editor.sceneHelpers.add(st.overlay);
}

/** Show or hide the navmesh overlay (editor helpers, never saved with the scene). */
export async function setOverlay(editor, on) {
	const st = navState(editor);
	st.overlayOn = !!on;
	if (on) {
		if (!st.navmesh && savedNavmesh(editor.scene)) await ensureNavmesh(editor);
		showOverlay(editor);
	} else {
		removeOverlay(editor);
	}
	editor.signals.sceneGraphChanged.dispatch();
	notify(editor);
	return !!st.overlay;
}

/** The object Play walks: one with userData.components.agent, else the first skinned model. */
export function findAvatar(scene) {
	let agent = null;
	scene.traverse((o) => {
		if (!agent && o !== scene && o.userData?.components?.agent) agent = o;
	});
	const pick = agent || actorRoots(scene).values().next().value || null;
	return pick ? topLevel(scene, pick) : null;
}

// Walks move the object in its parent's space, so walk the ancestor that sits
// directly in the scene: that is the model as it was imported.
function topLevel(scene, object) {
	let o = object;
	while (o.parent && o.parent !== scene) o = o.parent;
	return o.parent === scene ? o : object;
}

/** Name or uuid lookup over the open scene. */
export function findSceneObject(editor, nameOrUuid) {
	if (!nameOrUuid) return null;
	const byUuid = editor.objectByUuid(nameOrUuid);
	if (byUuid) return byUuid;
	const want = String(nameOrUuid).trim().toLowerCase();
	let exact = null;
	let loose = null;
	editor.scene.traverse((o) => {
		if (o === editor.scene || !o.name) return;
		const n = o.name.toLowerCase();
		if (!exact && n === want) exact = o;
		if (!loose && n.includes(want)) loose = o;
	});
	return exact || loose;
}

/** Ground point in front of an object and how far off the navmesh it may sit. */
export function approachPoint(object) {
	const box = new THREE.Box3().setFromObject(object);
	if (box.isEmpty()) {
		const p = object.getWorldPosition(new THREE.Vector3());
		return { point: { x: p.x, y: p.y, z: p.z }, maxSnap: 1 };
	}
	const center = box.getCenter(new THREE.Vector3());
	const size = box.getSize(new THREE.Vector3());
	return { point: { x: center.x, y: box.min.y, z: center.z }, maxSnap: Math.max(1, Math.hypot(size.x, size.z) / 2 + 0.6) };
}

/**
 * Walk `object` to `target` ({ x, y?, z }) in the editor viewport. The object
 * moves frame by frame; when the walk ends its final position and heading are
 * committed as one undoable "Walk to" edit. Resolves the walkTo result;
 * rejects WalkError (unreachable, cancelled, stuck, no_navmesh).
 */
export async function editorWalkTo(editor, object, target, { speed = 1.4, maxSnap, signal } = {}) {
	const navmesh = await ensureNavmesh(editor);
	const { walkTo } = await loadNav();
	const st = navState(editor);
	const startPos = object.position.clone();
	const startRot = object.rotation.clone();
	st.walking.add(object);
	const commit = () => {
		const endPos = object.position.clone();
		const endRot = object.rotation.clone();
		object.position.copy(startPos);
		object.rotation.copy(startRot);
		if (endPos.distanceTo(startPos) < 1e-4) {
			editor.signals.objectChanged.dispatch(object);
		} else {
			editor.execute(
				new MultiCmdsCommand(editor, [new SetPositionCommand(editor, object, endPos, startPos), new SetRotationCommand(editor, object, endRot, startRot)]),
				`Walk ${object.name || 'object'}`,
			);
		}
		st.walking.delete(object);
	};
	try {
		const result = await walkTo(object, target, {
			navmesh,
			speed,
			signal,
			...(maxSnap ? { maxSnap } : {}),
			onStep: () => editor.signals.objectChanged.dispatch(object),
		});
		commit();
		return result;
	} catch (err) {
		commit();
		throw err;
	}
}
