// Models workspace: props, vehicles, furniture, anything. Generate one from
// words or a photo on the platform's Forge, or import a GLB (file or link),
// then size it to the real world, check its LODs and export it with a
// collider for your engine.

import { forgeWorldProp, ForgeError } from '../game/forge-prop.js';
import { buildParts } from './plant.js';
import { COLLIDER_STYLES } from './modelops.js';
import { loadModelParts } from './model.js';
import { newId } from './store.js';
import { el, fill, rangeRow, selectRow, section, button, toast, progress } from './ui.js';
import { card, grid, empty, nameField, sectionLabel } from './designer.js';
import { assetActions, downloadAssetGlb } from './asset-actions.js';

const MAX_BYTES = 64 * 1048576;
const local = { prompt: '', file: null, busy: null, abort: null, error: null, collider: 'unreal', preview: 'lod0', url: '' };
const cur = (ctx) => ctx.state.current.models;

async function openBytes(ctx, bytes, name, origin) {
	if (bytes.byteLength > MAX_BYTES) throw new Error('That GLB is over 64 MB. Simplify it first (Forge Game-ready, or Blender Decimate).');
	const key = newId();
	const model = await loadModelParts(ctx.vp.renderer, key, bytes);
	if (!model.parts.length) throw new Error('That GLB has no meshes.');
	ctx.state.current.models = {
		entry: { id: null, modelKey: key, name: name.slice(0, 60) || 'Model', params: { kind: 'model', scale: 1, nativeHeight: model.height, origin }, seed: 1, model: bytes },
		saved: false,
		dirty: true,
	};
	ctx.stage.reframe();
	ctx.refresh();
	show(ctx);
}

function edit(entry, ctx) {
	ctx.state.current.models = { entry: { ...entry, params: { ...entry.params } }, saved: true };
	ctx.stage.reframe();
	ctx.refresh();
	show(ctx);
}

async function show(ctx) {
	const c = cur(ctx);
	if (!c || ctx.state.workspace !== 'models') return;
	try {
		const a = await ctx.loadAssets(c.entry);
		const detail = local.preview === 'lod0' ? 1 : 0.5;
		const parts = buildParts(c.entry, { detail, image: null, model: a.model });
		ctx.stage.showParts(parts, { key: c.entry.id || c.entry.modelKey, label: local.preview === 'lod0' ? 'LOD0' : 'LOD1 (auto)' });
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
}

async function generate(ctx) {
	if (local.busy) return;
	const prompt = local.prompt.trim();
	if (!local.file && prompt.length < 3) {
		local.error = 'Describe the object in a few words, or attach a photo of it.';
		ctx.renderLeft();
		return;
	}
	local.error = null;
	local.abort = new AbortController();
	local.busy = 'Sending to the Forge…';
	ctx.renderLeft();
	try {
		const res = await forgeWorldProp({
			prompt,
			file: local.file,
			signal: local.abort.signal,
			// The studio keeps the full mesh and makes its own LODs.
			budget: { maxTriangles: 2_000_000, maxBytes: MAX_BYTES },
			onStatus: (text) => {
				local.busy = text;
				const line = document.querySelector('#fs-left-body .fs-progress span:last-child');
				if (line) line.textContent = text;
			},
		});
		local.busy = 'Downloading the model…';
		ctx.renderLeft();
		const r = await fetch(res.url);
		if (!r.ok) throw new Error(`The finished model could not be downloaded (${r.status}). It is still in your /forge gallery.`);
		await openBytes(ctx, await r.arrayBuffer(), res.name || prompt || 'Forged model', 'forge');
		toast('Your model is ready. Set its real height, then Add to library.', 'ok');
	} catch (err) {
		if (!(err instanceof ForgeError && err.cancelled)) {
			local.error = err.signInRequired ? `${err.message} Sign in from the top bar, then try again.` : err.message || String(err);
		}
	} finally {
		local.busy = null;
		local.abort = null;
		ctx.renderLeft();
	}
}

async function importFile(file, ctx) {
	try {
		await openBytes(ctx, await file.arrayBuffer(), file.name.replace(/\.glb$/i, ''), 'import');
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
}

async function importUrl(ctx) {
	const url = local.url.trim();
	if (!/^https:\/\//i.test(url)) return toast('Paste an https link to a .glb file.', 'error');
	try {
		const r = await fetch(url);
		if (!r.ok) throw new Error(`That link answered ${r.status}.`);
		await openBytes(ctx, await r.arrayBuffer(), decodeURIComponent(url.split('/').pop() || 'Model').replace(/\.glb.*$/i, ''), 'link');
	} catch (err) {
		toast(err instanceof TypeError ? 'That site does not allow downloads from other pages (CORS). Download the file and import it instead.' : err.message || String(err), 'error');
	}
}

function renderLeft(host, ctx) {
	const c = cur(ctx);
	const mine = ctx.libraryOf(['model']);
	const prompt = el('textarea', { rows: 2, placeholder: 'e.g. a mossy wooden treasure chest', maxlength: 400, 'aria-label': 'Describe a model' });
	prompt.value = local.prompt;
	prompt.addEventListener('input', () => (local.prompt = prompt.value));
	const photo = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'fs-sr-only', id: 'fs-model-photo' });
	photo.addEventListener('change', () => ((local.file = photo.files[0] || null), renderLeft(host, ctx)));
	const glb = el('input', { type: 'file', accept: '.glb,model/gltf-binary', class: 'fs-sr-only', id: 'fs-model-glb' });
	glb.addEventListener('change', () => glb.files[0] && importFile(glb.files[0], ctx));
	const link = el('input', { type: 'url', placeholder: 'https://…/model.glb', value: local.url, 'aria-label': 'GLB link' });
	link.addEventListener('input', () => (local.url = link.value));
	fill(
		host,
		sectionLabel('Generate with the Forge'),
		prompt,
		el(
			'div',
			{ class: 'fs-actions' },
			el('label', { class: 'fs-btn fs-btn-ghost', for: 'fs-model-photo' }, local.file ? `Photo: ${local.file.name.slice(0, 18)}` : 'Add a photo', photo),
			local.file ? button('Clear photo', () => ((local.file = null), renderLeft(host, ctx)), { variant: 'fs-btn-ghost' }) : null,
		),
		el('div', { class: 'fs-actions' }, local.busy ? button('Cancel', () => local.abort?.abort(), { variant: 'fs-btn-ghost' }) : button('Generate model', () => generate(ctx), { variant: 'fs-btn-block' })),
		local.busy ? progress(local.busy) : null,
		local.error ? el('div', { class: 'fs-callout', dataset: { tone: 'error' }, role: 'alert' }, el('strong', { text: 'That did not work. ' }), local.error) : null,
		el('p', { class: 'fs-note' }, 'Runs on the free Forge lane; every model also lands in your ', el('a', { href: '/forge' }, 'Forge gallery'), '.'),
		sectionLabel('Or bring your own'),
		el('div', { class: 'fs-actions' }, el('label', { class: 'fs-btn fs-btn-ghost', for: 'fs-model-glb' }, 'Import GLB file', glb)),
		el('div', { class: 'fs-row fs-row-wide' }, link, button('Open', () => importUrl(ctx), { variant: 'fs-btn-ghost' })),
		sectionLabel(`My models (${mine.length})`),
		grid(
			mine.map((e) => card({ name: e.name, thumb: e.thumb, current: c?.entry.id === e.id, onClick: () => edit(e, ctx) })),
			empty('No models yet', 'Generate one above or import a GLB, then Add to library to place it in the World.'),
		),
	);
}

function renderTab(tab, host, ctx) {
	const c = cur(ctx);
	if (!c) return fill(host, empty('No model open', 'Generate a model from words or a photo on the left, or import a GLB.'));
	const native = c.entry.params.nativeHeight || 1;
	if (tab === 'export') {
		return fill(
			host,
			section(
				'This model',
				el('p', { class: 'fs-note', text: 'GLB with your full mesh as _LOD0, a meshoptimizer-simplified _LOD1, a billboard _LOD2 and an optional convex collider.' }),
				selectRow({ label: 'Collider', options: COLLIDER_STYLES, value: local.collider, onChange: (v) => (local.collider = v) }),
				button('Download model GLB', () => downloadAssetGlb(ctx, c.entry, { collider: local.collider }), { variant: 'fs-btn-block' }),
			),
			section('Sprites and icons', button('Open in Sprites', () => ctx.open('sprites'), { variant: 'fs-btn-ghost' })),
		);
	}
	fill(
		host,
		nameField(c),
		el('p', { class: 'fs-meta', text: `Model · ${c.entry.params.origin || 'import'}${c.saved ? ' · in your library' : ''}` }),
		assetActions(ctx, 'models', c),
		selectRow({
			label: 'Preview',
			options: [
				{ id: 'lod0', label: 'LOD0 (original)' },
				{ id: 'lod1', label: 'LOD1 (auto, 25%)' },
			],
			value: local.preview,
			onChange: (v) => ((local.preview = v), show(ctx)),
		}),
		rangeRow({
			label: 'Real height (m)',
			min: 0.05,
			max: 40,
			step: 0.01,
			value: +(native * (c.entry.params.scale ?? 1)).toFixed(2),
			onInput: (v) => {
				c.entry = { ...c.entry, params: { ...c.entry.params, scale: v / native } };
				c.dirty = true;
				show(ctx);
			},
		}),
		el('p', { class: 'fs-note', text: 'Generated models come out about 1 unit tall. Set the height the object has in your game: a chair is about 0.9 m, a door 2.1 m, a car 1.5 m.' }),
	);
}

export const models = {
	id: 'models',
	label: 'Models',
	hint: 'Props and objects from words, a photo or a GLB',
	icon: 'M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 0v10m0 0 9-5m-9 5-9-5',
	kinds: ['model'],
	view: 'design',
	tabs: [
		{ id: 'model', label: 'Model' },
		{ id: 'export', label: 'Export' },
	],
	enter(ctx) {
		if (cur(ctx)) show(ctx);
		else {
			ctx.stage.clear();
			ctx.stage.stats = 'No model open';
		}
	},
	edit,
	refreshStage: (ctx) => show(ctx),
	renderLeft,
	renderTab,
	status: (ctx) => (cur(ctx) ? 'Drag to orbit · scroll to zoom · F frames · Place in World to drop it on the terrain' : 'Describe an object or import a GLB on the left'),
};
