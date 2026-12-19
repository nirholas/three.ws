// Scene Studio: Navigation tab.
//
// Bake a navmesh from the open scene, see it as an overlay, read the bake
// stats, and set how the selected object counts in a bake (walkable floor, an
// obstacle, or left out). The work happens in navigation.js; this file is the
// panel. Like the Agent tab it is a sibling of the vendored editor, added
// through Sidebar.addTab, and every change goes through editor.execute so
// Edit > Undo and autosave treat it like any other edit.

import { UIElement } from './vendor/js/libs/ui.js';
import { SetValueCommand } from './vendor/js/commands/SetValueCommand.js';
import { NAV_PARAM_FIELDS, bakeStudioNavmesh, currentStats, navParams, navState, onNavChange, savedNavmesh, setOverlay, findAvatar } from './navigation.js';

const STYLE_ID = 'tws-studio-nav-styles';

const MODE_OPTIONS = [
	{ value: '', label: 'Automatic' },
	{ value: 'walkable', label: 'Walkable floor' },
	{ value: 'blocked', label: 'Obstacle' },
	{ value: 'ignore', label: 'Leave out' },
];

const MODE_HELP = {
	'': 'Static meshes are floor where they are flat enough and walls where they are steep. Avatars and moving physics bodies are never floor.',
	walkable: 'Always baked as surface to walk on, even under a parent set otherwise.',
	blocked: 'Walked around as a solid block, however flat it is (a rug you must not cross, a roped-off area).',
	ignore: 'Not part of the navmesh at all: avatars walk through it.',
};

function ensureStyles() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const el = document.createElement('style');
	el.id = STYLE_ID;
	el.textContent = CSS;
	document.head.appendChild(el);
}

function fmtBytes(n) {
	return n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;
}

export function statsLine(stats) {
	if (!stats) return '';
	const parts = [`${stats.navTriangles} walkable triangles`, fmtBytes(stats.bytes)];
	if (Number.isFinite(stats.totalMs ?? stats.ms)) parts.push(`baked in ${Math.round(stats.totalMs ?? stats.ms)} ms${stats.worker ? ' (worker)' : ''}`);
	if (Number.isFinite(stats.walkableMeshes)) parts.push(`${stats.walkableMeshes} static mesh${stats.walkableMeshes === 1 ? '' : 'es'}, ${stats.obstacles} obstacle${stats.obstacles === 1 ? '' : 's'}`);
	return parts.join(' · ');
}

export function createNavigationPanel(editor) {
	ensureStyles();
	const st = navState(editor);
	const root = document.createElement('div');
	root.className = 'tws-nav-panel';
	root.innerHTML = `
		<p class="tws-nav-intro">Bake a navmesh so avatars walk around walls and props. In Play, click the floor and the scene's avatar walks there.</p>
		<div class="tws-nav-params"></div>
		<div class="tws-nav-actions">
			<button type="button" class="tws-nav-bake">Bake navmesh</button>
			<label class="tws-nav-overlay"><input type="checkbox"> Show navmesh</label>
		</div>
		<p class="tws-nav-stats" aria-live="polite"></p>
		<p class="tws-nav-stale" hidden>The scene changed since this bake. Bake again to include the change.</p>
		<p class="tws-nav-avatar"></p>
		<div class="tws-nav-object">
			<h4>Selected object</h4>
			<p class="tws-nav-object-name">Select an object to set how it counts.</p>
			<label class="tws-nav-mode-label" hidden>Navigation <select class="tws-nav-mode"></select></label>
			<p class="tws-nav-mode-help" hidden></p>
		</div>
	`;

	const paramsEl = root.querySelector('.tws-nav-params');
	const inputs = {};
	for (const f of NAV_PARAM_FIELDS) {
		const label = document.createElement('label');
		label.className = 'tws-nav-param';
		label.innerHTML = `<span>${f.label} <small>${f.unit}</small></span>`;
		const input = document.createElement('input');
		input.type = 'number';
		input.step = String(f.step);
		input.min = '0';
		input.dataset.key = f.key;
		label.appendChild(input);
		paramsEl.appendChild(label);
		inputs[f.key] = input;
	}

	const bakeBtn = root.querySelector('.tws-nav-bake');
	const overlayBox = root.querySelector('.tws-nav-overlay input');
	const statsEl = root.querySelector('.tws-nav-stats');
	const staleEl = root.querySelector('.tws-nav-stale');
	const avatarEl = root.querySelector('.tws-nav-avatar');
	const objName = root.querySelector('.tws-nav-object-name');
	const modeLabel = root.querySelector('.tws-nav-mode-label');
	const modeSel = root.querySelector('.tws-nav-mode');
	const modeHelp = root.querySelector('.tws-nav-mode-help');
	for (const o of MODE_OPTIONS) modeSel.add(new Option(o.label, o.value));

	function fillParams() {
		const p = navParams(editor.scene);
		for (const f of NAV_PARAM_FIELDS) if (document.activeElement !== inputs[f.key]) inputs[f.key].value = String(p[f.key]);
	}

	function readParams() {
		const out = {};
		for (const f of NAV_PARAM_FIELDS) {
			const v = Number(inputs[f.key].value);
			if (Number.isFinite(v) && v > 0) out[f.key] = v;
		}
		return out;
	}

	function render() {
		fillParams();
		const stats = currentStats(editor);
		statsEl.classList.remove('tws-nav-error');
		statsEl.textContent = stats ? statsLine(stats) : 'No navmesh yet.';
		if (stats && !st.stats && savedNavmesh(editor.scene)) statsEl.textContent += ' · saved with the scene';
		staleEl.hidden = !st.stale;
		overlayBox.checked = st.overlayOn;
		const avatar = findAvatar(editor.scene);
		avatarEl.textContent = avatar
			? `Play walks "${avatar.name || avatar.type}" when you click the floor.`
			: 'No avatar in the scene: import a rigged model, or give an object an "agent" component, to walk in Play.';
		renderObject();
	}

	function renderObject() {
		const object = editor.selected;
		if (!object || object === editor.scene) {
			objName.textContent = 'Select an object to set how it counts.';
			modeLabel.hidden = true;
			modeHelp.hidden = true;
			return;
		}
		objName.textContent = object.name || object.type;
		const mode = object.userData?.components?.navigable?.mode || '';
		modeSel.value = MODE_OPTIONS.some((o) => o.value === mode) ? mode : '';
		modeHelp.textContent = MODE_HELP[modeSel.value];
		modeLabel.hidden = false;
		modeHelp.hidden = false;
	}

	bakeBtn.addEventListener('click', async () => {
		bakeBtn.disabled = true;
		bakeBtn.textContent = 'Baking…';
		try {
			await bakeStudioNavmesh(editor, readParams());
			render();
		} catch (err) {
			statsEl.textContent = err.message || String(err);
			statsEl.classList.add('tws-nav-error');
		} finally {
			bakeBtn.disabled = false;
			bakeBtn.textContent = 'Bake navmesh';
		}
	});

	overlayBox.addEventListener('change', async () => {
		const shown = await setOverlay(editor, overlayBox.checked);
		if (overlayBox.checked && !shown) {
			overlayBox.checked = false;
			statsEl.textContent = 'Bake a navmesh first to see it.';
		}
	});

	modeSel.addEventListener('change', () => {
		const object = editor.selected;
		if (!object || object === editor.scene) return;
		const components = { ...(object.userData?.components || {}) };
		if (modeSel.value) components.navigable = { mode: modeSel.value };
		else delete components.navigable;
		const userData = { ...object.userData };
		if (Object.keys(components).length) userData.components = components;
		else delete userData.components;
		editor.execute(new SetValueCommand(editor, object, 'userData', userData), `Navigation: ${modeSel.value || 'automatic'}`);
		modeHelp.textContent = MODE_HELP[modeSel.value];
	});

	onNavChange(editor, render);
	editor.signals.objectSelected.add(renderObject);
	editor.signals.sceneGraphChanged.add(render);
	editor.signals.objectChanged.add((o) => {
		if (o === editor.selected) renderObject();
	});
	render();
	return new UIElement(root);
}

const CSS = `
.tws-nav-panel {
	display: flex; flex-direction: column; gap: 10px;
	padding: 10px; font: 400 12.5px/1.45 system-ui, -apple-system, sans-serif;
	color: var(--ink, #e8e8ec); box-sizing: border-box;
}
.tws-nav-intro, .tws-nav-avatar, .tws-nav-mode-help { margin: 0; color: #9a9aa8; font-size: 12px; }
.tws-nav-params { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; }
.tws-nav-param { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: #b8b8c4; }
.tws-nav-param small { color: #70707c; }
.tws-nav-param input, .tws-nav-mode {
	border: 1px solid rgba(255,255,255,0.18); border-radius: 6px; padding: 5px 7px;
	background: rgba(10,10,14,0.8); color: var(--ink, #e8e8ec); font: inherit;
}
.tws-nav-param input:focus-visible, .tws-nav-mode:focus-visible, .tws-nav-bake:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 1px; }
.tws-nav-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.tws-nav-bake {
	appearance: none; cursor: pointer; border: 0; border-radius: 8px; padding: 9px 14px;
	background: #e8e8ec; color: #0a0a0f; font: 600 12.5px/1 system-ui, sans-serif;
}
.tws-nav-bake:hover { background: #fff; }
.tws-nav-bake:disabled { opacity: 0.6; cursor: progress; }
.tws-nav-overlay { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.tws-nav-stats { margin: 0; color: #6ee7b7; font-size: 12px; }
.tws-nav-stats.tws-nav-error { color: #ffb3b3; }
.tws-nav-stale { margin: 0; color: #fcd34d; font-size: 12px; }
.tws-nav-object { border-top: 1px solid rgba(255,255,255,0.12); padding-top: 8px; display: flex; flex-direction: column; gap: 6px; }
.tws-nav-object h4 { margin: 0; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #9a9aa8; }
.tws-nav-object-name { margin: 0; }
.tws-nav-mode-label { display: flex; align-items: center; gap: 8px; }
`;
