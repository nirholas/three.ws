// Scene Studio: Assets tab.
//
// Sibling to the vendored r184 editor (never edits vendor/**): browse a team
// workspace's asset library (/api/workspaces, docs/asset-store.md), place assets
// in the scene, and keep them current.
//
// A placed asset records where it came from on the object itself:
//
//   object.userData.asset = { workspace_id, asset_id, name, policy, pinned_version, applied_version }
//
// userData travels through the saved scene, the Yjs shared document and undo, so
// the reference survives everything the scene does. The server also keeps a
// registry of which scene uses which asset (POST .../references/sync) so a new
// version can find every scene that holds the asset.
//
// Policy "latest" follows the asset: when someone publishes a newer version the
// tab offers it and applies it on request. Policy "pinned" stays on its version
// and only reports that a newer one exists. Applying an update replaces the
// model in place, keeping the object's uuid, name and transform, as one undoable
// edit. Nothing ever changes by itself.

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Command } from './vendor/js/Command.js';
import { UIElement } from './vendor/js/libs/ui.js';
import { AddObjectCommand } from './vendor/js/commands/AddObjectCommand.js';
import { SetValueCommand } from './vendor/js/commands/SetValueCommand.js';
import { parseGltfBuffer } from './loader.js';
import * as api from '../workspace/client.js';
import { h, errText } from '../workspace/dom.js';
import { thumbnailFor } from '../workspace/thumbnail.js';
import { applyUpdate, setPolicy } from '../../api/_lib/asset-store/policy.js';
import { toast, toastError } from '../shared/toast.js';

const STYLE_ID = 'tws-studio-assets-styles';
const WS_KEY = 'tws-assets-workspace';
const SCENE_KEY = 'tws-assets-scene-key';
const POLL_MS = 45_000;

/** Swap one model for another at the same place in the graph, as a single undo step. */
class ReplaceObjectCommand extends Command {
	constructor(editor, oldObject, newObject) {
		super(editor);
		this.type = 'ReplaceObjectCommand';
		this.name = `Update asset: ${oldObject.name}`;
		this.oldObject = oldObject;
		this.newObject = newObject;
		this.parent = oldObject.parent;
		this.index = this.parent.children.indexOf(oldObject);
	}

	execute() {
		this.editor.removeObject(this.oldObject);
		this.editor.addObject(this.newObject, this.parent, this.index);
		this.editor.select(this.newObject);
	}

	undo() {
		this.editor.removeObject(this.newObject);
		this.editor.addObject(this.oldObject, this.parent, this.index);
		this.editor.select(this.oldObject);
	}
}

function readLocal(key) {
	try {
		return localStorage.getItem(key) || '';
	} catch {
		return '';
	}
}
function writeLocal(key, value) {
	try {
		localStorage.setItem(key, value);
	} catch {
		/* private mode: the choice just resets on reload */
	}
}

/** One key per scene: the room when co-editing, otherwise one stored per browser. */
function sceneKey() {
	const room = new URLSearchParams(location.search).get('room');
	if (room) return `room:${room}`;
	let key = readLocal(SCENE_KEY);
	if (!key) {
		key = crypto.randomUUID();
		writeLocal(SCENE_KEY, key);
	}
	return `local:${key}`;
}

async function download(url) {
	const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
	if (!res.ok) throw new Error(`The model could not be downloaded (${res.status}).`);
	return res.arrayBuffer();
}

function exportGlb(object) {
	return new Promise((resolve, reject) => {
		new GLTFExporter().parse(object, (out) => resolve(out), (err) => reject(err instanceof Error ? err : new Error('The model could not be exported.')), { binary: true });
	});
}

const STATE_TEXT = {
	current: 'Up to date',
	update_available: 'Update available',
	repin_needed: 'Not on its pinned version',
	newer_exists: 'Pinned, newer version exists',
	missing: 'Unavailable',
};

/**
 * @param {object} editor the vendored editor
 * @returns {{ panel: UIElement, refresh: () => Promise<void> }}
 */
export function createAssetsPanel(editor) {
	ensureStyles();
	const state = { workspaces: null, wsId: '', results: [], statuses: new Map(), signature: '', busy: false, loadSeq: 0, error: '' };

	const root = h('div', { class: 'tws-as-panel' });
	const wsSelect = h('select', { class: 'tws-as-input', 'aria-label': 'Workspace', onchange: () => { state.wsId = wsSelect.value; writeLocal(WS_KEY, state.wsId); loadResults(); } });
	const search = h('input', { class: 'tws-as-input', type: 'search', placeholder: 'Search the library', 'aria-label': 'Search the library', autocomplete: 'off' });
	const results = h('div', { class: 'tws-as-results', 'aria-live': 'polite' });
	const banner = h('div', { class: 'tws-as-banner', role: 'status', hidden: true });
	const used = h('ul', { class: 'tws-as-list' });
	const status = h('p', { class: 'tws-as-status', role: 'status', 'aria-live': 'polite' });
	const exportBtn = h('button', { type: 'button', class: 'tws-as-btn', onclick: () => exportScene() }, 'Export OpenUSD');
	const saveBtn = h('button', { type: 'button', class: 'tws-as-btn', onclick: () => saveSelection() }, 'Save selection to library');

	root.append(
		h('p', { class: 'tws-as-intro' }, 'Place models from your team library. When someone publishes a new version, this scene offers it here.'),
		h('div', { class: 'tws-as-row' }, wsSelect, h('a', { class: 'tws-as-link', href: '/workspace', target: '_blank', rel: 'noopener' }, 'Library')),
		search,
		results,
		h('h4', { class: 'tws-as-h' }, 'In this scene'),
		banner,
		used,
		h('div', { class: 'tws-as-row tws-as-actions' }, exportBtn, saveBtn),
		status,
	);

	const say = (text, kind = '') => { status.textContent = text || ''; status.className = `tws-as-status${kind ? ` is-${kind}` : ''}`; };
	const ws = () => state.workspaces?.find((w) => w.id === state.wsId) || null;
	const canWrite = () => ws() && ws().role !== 'viewer';

	// ---- Scene references ------------------------------------------------------

	function sceneEntries() {
		const out = [];
		editor.scene.traverse((o) => {
			const a = o.userData?.asset;
			if (a && typeof a === 'object' && a.asset_id && a.workspace_id) out.push({ obj: o, ref: a });
		});
		return out;
	}

	const toResolve = (r) => ({ workspace_id: r.workspace_id, asset_id: r.asset_id, policy: r.policy, pinned_version: r.pinned_version ?? null, applied_version: r.applied_version });

	async function resolve() {
		const entries = sceneEntries();
		const signature = JSON.stringify(entries.map((e) => [e.obj.uuid, toResolve(e.ref)]));
		if (!entries.length) {
			state.statuses.clear();
			state.signature = signature;
			renderUsed();
			return;
		}
		try {
			const out = await api.resolveRefs(entries.map((e) => toResolve(e.ref)));
			state.statuses = new Map(entries.map((e, i) => [e.obj.uuid, out[i]]));
			state.error = '';
		} catch (err) {
			state.error = errText(err);
		}
		renderUsed();
		if (signature !== state.signature) {
			state.signature = signature;
			syncRegistry(entries);
		}
	}

	/** Tell the server which assets this scene uses, one call per workspace. */
	async function syncRegistry(entries) {
		const byWs = new Map();
		for (const e of entries) {
			if (!byWs.has(e.ref.workspace_id)) byWs.set(e.ref.workspace_id, []);
			byWs.get(e.ref.workspace_id).push({ object_key: e.obj.uuid, asset_id: e.ref.asset_id, policy: e.ref.policy, pinned_version: e.ref.pinned_version ?? null, applied_version: e.ref.applied_version });
		}
		for (const [workspace_id, refs] of byWs) {
			try {
				await api.syncRefs(workspace_id, { surface: 'scene-studio', scene_key: sceneKey(), scene_label: editor.scene.name || 'Scene Studio scene', refs });
			} catch {
				/* the registry is advisory: the scene keeps the authoritative reference, and the next change retries */
			}
		}
	}

	// ---- Rendering -------------------------------------------------------------

	function renderUsed() {
		const entries = sceneEntries();
		const pending = entries.filter((e) => state.statuses.get(e.obj.uuid)?.needs_update);
		banner.hidden = !pending.length;
		banner.replaceChildren(...(pending.length
			? [h('span', {}, `${pending.length} ${pending.length === 1 ? 'model has' : 'models have'} a version waiting.`), h('button', { type: 'button', class: 'tws-as-btn tws-as-small', disabled: state.busy, onclick: () => applyAll(pending) }, 'Update all')]
			: []));
		exportBtn.disabled = !entries.length || state.busy;
		saveBtn.disabled = state.busy || !canWrite();
		if (!entries.length) {
			used.replaceChildren(h('li', { class: 'tws-as-empty' }, 'Nothing from the library is in this scene yet. Add a model above.'));
			return;
		}
		used.replaceChildren(...entries.map(usedRow));
		if (state.error) say(state.error, 'error');
	}

	function usedRow({ obj, ref }) {
		const st = state.statuses.get(obj.uuid);
		const missing = st?.state === 'missing';
		const label = missing ? st.reason : STATE_TEXT[st?.state] || 'Checking';
		const tone = st?.needs_update ? 'is-update' : st?.state === 'current' ? 'is-current' : missing ? 'is-missing' : '';
		const policyBtn = h('button', { type: 'button', class: 'tws-as-btn tws-as-small', disabled: state.busy || missing || !st, title: ref.policy === 'latest' ? 'Hold this version until you move the pin' : 'Offer new versions as they are published', onclick: () => togglePolicy(obj, ref, st) }, ref.policy === 'latest' ? 'Pin' : 'Follow latest');
		const action = st && !missing && (st.needs_update || st.state === 'newer_exists')
			? h('button', { type: 'button', class: 'tws-as-btn tws-as-small tws-as-go', disabled: state.busy, onclick: () => applyOne(obj, ref, st) }, st.state === 'repin_needed' ? `Restore v${st.target}` : ref.policy === 'pinned' ? `Move pin to v${st.latest}` : `Update to v${st.latest}`)
			: null;
		return h('li', { class: 'tws-as-item' },
			h('button', { type: 'button', class: 'tws-as-name', onclick: () => editor.select(obj), title: 'Select in the scene' }, obj.name || ref.name || 'Asset'),
			h('span', { class: 'tws-as-meta' }, `${ref.policy === 'pinned' ? `pinned v${ref.pinned_version}` : 'latest'}, showing v${ref.applied_version}`),
			h('span', { class: `tws-as-chip ${tone}` }, label),
			h('span', { class: 'tws-as-row' }, action, policyBtn));
	}

	function renderResults(rows) {
		if (state.workspaces === null) return;
		if (!state.workspaces.length) {
			results.replaceChildren(h('div', { class: 'tws-as-empty' }, 'You are not in a workspace yet. ', h('a', { class: 'tws-as-link', href: '/workspace', target: '_blank', rel: 'noopener' }, 'Create one'), ' to share assets with your team.'));
			return;
		}
		if (!rows.length) {
			results.replaceChildren(h('div', { class: 'tws-as-empty' }, search.value.trim() ? 'No asset matches. Try another word.' : 'This library is empty. Add models in the Library, or save the selection from this scene.'));
			return;
		}
		results.replaceChildren(...rows.slice(0, 30).map((a) => h('div', { class: 'tws-as-card' },
			a.thumbnail_url ? h('img', { src: a.thumbnail_url, alt: '', loading: 'lazy' }) : h('span', { class: 'tws-as-noimg', 'aria-hidden': 'true' }, a.name.slice(0, 1).toUpperCase()),
			h('span', { class: 'tws-as-card-text' }, h('strong', {}, a.name), h('small', {}, `${a.class}, v${a.latest_version}, ${a.license}`)),
			h('button', { type: 'button', class: 'tws-as-btn tws-as-small', disabled: state.busy, 'aria-label': `Add ${a.name} to the scene`, onclick: () => addToScene(a) }, 'Add'))));
	}

	function skeleton() {
		results.replaceChildren(...[0, 1, 2].map(() => h('div', { class: 'tws-as-skel', 'aria-hidden': 'true' })));
	}

	// ---- Library ---------------------------------------------------------------

	async function loadWorkspaces() {
		skeleton();
		try {
			// The studio is open to everyone: a signed-out visitor stays here and is
			// offered a sign-in link, not redirected off the page.
			state.workspaces = await api.listWorkspaces({ allowAnonymous: true });
		} catch (err) {
			state.workspaces = null;
			const next = encodeURIComponent(location.pathname + location.search + location.hash);
			const action = err.status === 401
				? h('a', { class: 'tws-as-btn tws-as-small', href: `/login?next=${next}` }, 'Sign in')
				: h('button', { type: 'button', class: 'tws-as-btn tws-as-small', onclick: loadWorkspaces }, 'Try again');
			results.replaceChildren(h('div', { class: 'tws-as-empty is-error' }, err.status === 401 ? 'Sign in to use your team library.' : errText(err), ' ', action));
			return;
		}
		const stored = readLocal(WS_KEY);
		state.wsId = state.workspaces.find((w) => w.id === stored)?.id || state.workspaces[0]?.id || '';
		wsSelect.replaceChildren(...state.workspaces.map((w) => h('option', { value: w.id, selected: w.id === state.wsId }, `${w.name} (${w.role})`)));
		wsSelect.hidden = !state.workspaces.length;
		await loadResults();
	}

	async function loadResults() {
		if (!state.wsId) { state.results = []; renderResults([]); renderUsed(); return; }
		const seq = ++state.loadSeq;
		skeleton();
		try {
			const out = await api.searchAssets(state.wsId, { q: search.value.trim(), limit: 30 });
			if (seq !== state.loadSeq) return;
			state.results = out.results;
			renderResults(out.results);
		} catch (err) {
			if (seq !== state.loadSeq) return;
			results.replaceChildren(h('div', { class: 'tws-as-empty is-error' }, errText(err), ' ', h('button', { type: 'button', class: 'tws-as-btn tws-as-small', onclick: loadResults }, 'Try again')));
		}
		renderUsed();
	}

	let debounce = 0;
	search.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadResults, 250); });

	// ---- Actions ---------------------------------------------------------------

	async function busy(label, fn) {
		if (state.busy) return;
		state.busy = true;
		say(label);
		renderUsed();
		try {
			await fn();
		} catch (err) {
			say(errText(err), 'error');
			toastError(errText(err));
		} finally {
			state.busy = false;
			renderUsed();
			renderResults(state.results);
		}
	}

	function addToScene(a) {
		return busy(`Adding ${a.name}`, async () => {
			const asset = await api.getAsset(state.wsId, a.id);
			const v = asset.versions[0];
			const object = await parseGltfBuffer(editor, await download(v.glb_url), asset.name);
			object.userData = { ...object.userData, asset: { workspace_id: state.wsId, asset_id: asset.id, name: asset.name, policy: 'latest', pinned_version: null, applied_version: v.version } };
			editor.execute(new AddObjectCommand(editor, object));
			await resolve();
			say(`Added ${asset.name} v${v.version}. It follows the latest version.`);
		});
	}

	async function swapTo(obj, ref, st) {
		const next = applyUpdate(toResolve(ref), st.latest);
		const version = st.target_version && next.applied_version === st.target ? st.target_version : null;
		let glb = version?.glb_url;
		if (!glb) {
			const asset = await api.getAsset(ref.workspace_id, ref.asset_id);
			glb = asset.versions.find((x) => x.version === next.applied_version)?.glb_url;
		}
		if (!glb) throw new Error(`Version ${next.applied_version} of ${ref.name || 'the asset'} could not be found.`);
		const fresh = await parseGltfBuffer(editor, await download(glb), obj.name);
		fresh.uuid = obj.uuid;
		fresh.position.copy(obj.position);
		fresh.quaternion.copy(obj.quaternion);
		fresh.scale.copy(obj.scale);
		fresh.userData = { ...obj.userData, asset: { ...ref, policy: next.policy, pinned_version: next.pinned_version ?? null, applied_version: next.applied_version } };
		editor.execute(new ReplaceObjectCommand(editor, obj, fresh));
		return next.applied_version;
	}

	function applyOne(obj, ref, st) {
		return busy(`Updating ${obj.name}`, async () => {
			const v = await swapTo(obj, ref, st);
			await resolve();
			say(`${obj.name} now shows v${v}. Edit, Undo steps back.`);
			toast(`Updated ${obj.name} to v${v}`);
		});
	}

	function applyAll(pending) {
		return busy(`Updating ${pending.length} models`, async () => {
			let done = 0;
			for (const { obj, ref } of pending) {
				await swapTo(obj, ref, state.statuses.get(obj.uuid));
				done += 1;
			}
			await resolve();
			say(`Updated ${done} ${done === 1 ? 'model' : 'models'}. Each one is its own undo step.`);
			toast(`Updated ${done} ${done === 1 ? 'model' : 'models'}`);
		});
	}

	function togglePolicy(obj, ref, st) {
		return busy('Changing the policy', async () => {
			const next = setPolicy(toResolve(ref), ref.policy === 'latest' ? 'pinned' : 'latest', st.latest);
			editor.execute(new SetValueCommand(editor, obj, 'userData', { ...obj.userData, asset: { ...ref, policy: next.policy, pinned_version: next.pinned_version ?? null } }));
			await resolve();
			say(next.policy === 'pinned' ? `${obj.name} is pinned to v${next.pinned_version}.` : `${obj.name} follows the latest version again.`);
		});
	}

	function exportScene() {
		return busy('Building the OpenUSD package', async () => {
			const entries = sceneEntries();
			const here = entries.filter((e) => e.ref.workspace_id === state.wsId);
			if (!here.length) throw new Error('No model from the selected workspace is in this scene. Pick the workspace that holds them.');
			editor.scene.updateMatrixWorld(true);
			const instances = here.map((e) => ({
				asset_id: e.ref.asset_id, name: e.obj.name || undefined, policy: e.ref.policy, pinned_version: e.ref.pinned_version ?? null,
				applied_version: e.ref.applied_version, matrix: Array.from(e.obj.matrixWorld.elements),
			}));
			const { blob, filename, report } = await api.exportUsd(state.wsId, { title: editor.scene.name || 'scene', instances });
			const a = h('a', { href: URL.createObjectURL(blob), download: filename });
			document.body.append(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
			const skipped = entries.length - here.length;
			say(`Exported ${here.length} ${here.length === 1 ? 'model' : 'models'} to ${filename}${skipped ? `, skipped ${skipped} from other workspaces` : ''}.${report?.warnings?.length ? ` ${report.warnings.length} notes.` : ''}`);
		});
	}

	function saveSelection() {
		return busy('Saving to the library', async () => {
			const selected = editor.selected;
			if (!selected || selected === editor.scene || selected.isCamera) throw new Error('Select a model in the scene first.');
			if (!canWrite()) throw new Error('Viewers cannot add to this library. Ask an editor.');
			const copy = selected.clone(true);
			copy.position.set(0, 0, 0);
			copy.quaternion.identity();
			copy.userData = {};
			copy.traverse((o) => { if (o.userData?.asset) delete o.userData.asset; });
			const glb = new Blob([await exportGlb(copy)], { type: 'model/gltf-binary' });
			const thumbnail_data_url = await thumbnailFor({ file: glb });
			const source = await api.uploadGlb(state.wsId, glb);
			const ref = selected.userData?.asset;
			if (ref && ref.workspace_id === state.wsId) {
				const out = await api.publishVersion(state.wsId, ref.asset_id, { source, thumbnail_data_url, label: 'From Scene Studio', note: `Saved from "${editor.scene.name || 'a Scene Studio scene'}".`, lineage: {} });
				editor.execute(new SetValueCommand(editor, selected, 'userData', { ...selected.userData, asset: { ...ref, applied_version: out.version.version } }));
				say(`Published ${ref.name || selected.name} as v${out.version.version}. Scenes that follow latest are offered it.`);
			} else {
				const name = selected.name || 'Scene Studio model';
				const out = await api.createAsset(state.wsId, { name, source, thumbnail_data_url, class: 'prop', lineage: {} });
				editor.execute(new SetValueCommand(editor, selected, 'userData', { ...selected.userData, asset: { workspace_id: state.wsId, asset_id: out.asset.id, name: out.asset.name, policy: 'latest', pinned_version: null, applied_version: out.version.version } }));
				say(`Saved ${name} to the library as v1.`);
			}
			await loadResults();
			await resolve();
		});
	}

	// ---- Keeping current -------------------------------------------------------

	let scan = 0;
	editor.signals.sceneGraphChanged.add(() => { clearTimeout(scan); scan = setTimeout(resolve, 700); });
	editor.signals.objectChanged.add((o) => { if (o?.userData?.asset) { clearTimeout(scan); scan = setTimeout(resolve, 700); } });
	document.addEventListener('visibilitychange', () => { if (!document.hidden) resolve(); });
	setInterval(() => { if (!document.hidden && !state.busy) resolve(); }, POLL_MS);

	loadWorkspaces().then(resolve);
	return { panel: new UIElement(root), refresh: async () => { await loadResults(); await resolve(); } };
}

function ensureStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const style = document.createElement('style');
	style.id = STYLE_ID;
	style.textContent = CSS;
	document.head.appendChild(style);
}

const CSS = `
.tws-as-panel { display: flex; flex-direction: column; gap: 10px; padding: 10px; font: 400 12.5px/1.45 system-ui, -apple-system, sans-serif; color: var(--ink, #e8e8ec); box-sizing: border-box; }
.tws-as-intro { margin: 0; color: #9a9aa8; font-size: 12px; }
.tws-as-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tws-as-row .tws-as-input { flex: 1; min-width: 0; }
.tws-as-input { border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; padding: 8px 9px; background: rgba(10,10,14,0.8); color: var(--ink, #e8e8ec); font: inherit; width: 100%; box-sizing: border-box; }
.tws-as-input:hover { border-color: rgba(255,255,255,0.32); }
.tws-as-input:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 1px; }
.tws-as-link { color: #6ee7b7; text-decoration: none; }
.tws-as-link:hover { text-decoration: underline; }
.tws-as-link:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 2px; border-radius: 3px; }
.tws-as-btn { appearance: none; cursor: pointer; border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; padding: 8px 12px; background: rgba(255,255,255,0.06); color: var(--ink, #e8e8ec); font: 500 12px/1 system-ui, sans-serif; transition: background 0.12s, transform 0.06s; }
.tws-as-btn:hover:not(:disabled) { background: rgba(255,255,255,0.14); }
.tws-as-btn:active:not(:disabled) { transform: scale(0.97); }
.tws-as-btn:disabled { opacity: 0.5; cursor: default; }
.tws-as-btn:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 2px; }
a.tws-as-btn { display: inline-block; text-decoration: none; }
.tws-as-small { padding: 5px 9px; font-size: 11.5px; }
.tws-as-go { background: #e8e8ec; color: #0a0a0f; border-color: transparent; font-weight: 600; }
.tws-as-go:hover:not(:disabled) { background: #fff; }
.tws-as-results { display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow-y: auto; }
.tws-as-card { display: flex; align-items: center; gap: 8px; padding: 5px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); }
.tws-as-card:hover { background: rgba(255,255,255,0.05); }
.tws-as-card img, .tws-as-noimg { width: 44px; height: 33px; border-radius: 5px; object-fit: cover; background: #15151b; flex-shrink: 0; display: grid; place-items: center; color: #70707c; font-weight: 600; }
.tws-as-card-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tws-as-card-text strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.tws-as-card-text small { color: #70707c; font-size: 11px; }
.tws-as-skel { height: 43px; border-radius: 8px; background: linear-gradient(100deg, #15151b 30%, #1f1f27 50%, #15151b 70%); background-size: 200% 100%; animation: tws-as-shimmer 1.2s linear infinite; }
@keyframes tws-as-shimmer { to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .tws-as-skel { animation: none; } }
.tws-as-empty { color: #9a9aa8; padding: 6px 2px; font-size: 12px; }
.tws-as-empty.is-error { color: #ffb3b3; }
.tws-as-h { margin: 6px 0 0; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #9a9aa8; }
.tws-as-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(255,211,122,0.12); border: 1px solid rgba(255,211,122,0.45); color: #ffd37a; }
.tws-as-banner[hidden] { display: none; }
.tws-as-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.tws-as-item { display: flex; flex-direction: column; gap: 4px; padding: 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); }
.tws-as-name { appearance: none; background: none; border: 0; padding: 0; text-align: left; color: var(--ink, #e8e8ec); font: 600 12.5px/1.3 system-ui, sans-serif; cursor: pointer; }
.tws-as-name:hover { text-decoration: underline; }
.tws-as-name:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 2px; border-radius: 3px; }
.tws-as-meta { color: #70707c; font-size: 11px; }
.tws-as-chip { align-self: flex-start; font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.18); color: #b4b4c0; }
.tws-as-chip.is-update { border-color: #ffd37a; color: #ffd37a; }
.tws-as-chip.is-current { border-color: #6ee7b7; color: #6ee7b7; }
.tws-as-chip.is-missing { border-color: #ff8a80; color: #ff8a80; }
.tws-as-actions { margin-top: 4px; }
.tws-as-status { margin: 0; min-height: 1.4em; color: #6ee7b7; font-size: 11.5px; }
.tws-as-status.is-error { color: #ffb3b3; }
`;
