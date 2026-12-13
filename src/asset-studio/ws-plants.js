// Plants workspace: grow trees, palms, shrubs, grass, flowers, ferns, fungi,
// cacti, succulents and rocks from 55 presets, and give them leaves or
// petals cut from a photo or an AI image.

import { SPECIES, CATEGORIES, SCHEMAS, speciesById, setParam, cloneParams } from './species.js';
import { buildParts, buildTransientParts, disposeTransient, measureParts, customImageUrl, isGroundCover } from './plant.js';
import { bakeImpostor, impostorMaterial, impostorQuad, renderThumbnail } from './impostor.js';
import { generateLeafImage, loadBitmap, makeLeafCard } from './ai.js';
import { el, fill, rangeRow, selectRow, section, button, toast, progress } from './ui.js';
import { paramGroups, card, grid, empty, nameField } from './designer.js';
import { assetActions, downloadAssetGlb } from './asset-actions.js';
import * as THREE from 'three';

const PLANT_KINDS = ['tree', 'bush', 'palm', 'grass', 'flower', 'fern', 'mushroom', 'cactus', 'succulent', 'rock'];

const local = {
	cat: 'all',
	search: '',
	tab: 'catalog',
	previewLod: 'lod0',
	growTimer: 0,
	impostor: null,
	ai: { subject: '', part: 'leaf', bitmap: null, sourceUrl: null, card: null, tolerance: 14, rotate: 0, busy: false, error: null, remaining: null },
};

function cur(ctx) {
	return ctx.state.current.plants;
}

function designSpecies(sp, ctx) {
	ctx.state.current.plants = {
		entry: { id: null, name: sp.name, speciesId: sp.id, params: cloneParams(sp.params), seed: Math.floor(Math.random() * 1e6) },
		saved: false,
	};
	ctx.stage.reframe();
	ctx.refresh();
	grow(ctx, 0);
}

function update(ctx, key, value) {
	const c = cur(ctx);
	c.entry = { ...c.entry, params: setParam(c.entry.params, key, value) };
	c.dirty = true;
	grow(ctx);
}

function clearImpostor(ctx) {
	if (!local.impostor) return;
	ctx.vp.plantHolder.remove(local.impostor);
	local.impostor.material.dispose();
	local.impostor.geometry.dispose();
	local.impostor.userData.bake.texture.dispose();
	local.impostor = null;
}

function grow(ctx, delay = 70) {
	clearTimeout(local.growTimer);
	local.growTimer = setTimeout(async () => {
		const c = cur(ctx);
		if (!c || ctx.state.workspace !== 'plants') return;
		const t0 = performance.now();
		let a;
		try {
			a = await ctx.loadAssets(c.entry);
		} catch (err) {
			toast(err.message, 'error');
			return;
		}
		if (cur(ctx) !== c) return;
		clearImpostor(ctx);
		const detail = local.previewLod === 'lod0' ? 1 : 0.5;
		const parts = buildParts(c.entry, { detail, season: ctx.state.season, image: a.image, model: a.model });
		const key = c.entry.id || c.entry.speciesId;
		if (local.previewLod === 'impostor') {
			const m = measureParts(parts);
			const bake = bakeImpostor(ctx.vp.renderer, parts, m);
			const mesh = new THREE.InstancedMesh(impostorQuad(), impostorMaterial(bake), 1);
			mesh.setMatrixAt(0, new THREE.Matrix4());
			mesh.frustumCulled = false;
			mesh.userData.bake = bake;
			mesh.userData.dispose = () => {
				mesh.material.dispose();
				mesh.geometry.dispose();
				bake.texture.dispose();
			};
			ctx.stage.showObject(mesh, m, { key, stats: `Impostor  2 tris\n${bake.frames} views, ${bake.size}px each` });
			for (const p of parts) p.geometry.dispose();
			return;
		}
		ctx.stage.showParts(parts, { key, label: local.previewLod.toUpperCase(), ms: Math.round(performance.now() - t0) });
	}, delay);
}

function reseed(ctx) {
	const c = cur(ctx);
	if (!c) return;
	c.entry = { ...c.entry, seed: Math.floor(Math.random() * 1e6) };
	c.dirty = true;
	ctx.renderTab();
	grow(ctx, 0);
}

// ── Left: catalog and my plants ──────────────────────────────────────────────

function renderLeft(host, ctx) {
	const tabs = el(
		'div',
		{ class: 'fs-seg fs-seg-block', role: 'group', 'aria-label': 'Plant source' },
		el('button', { type: 'button', class: 'fs-seg-btn', 'aria-pressed': String(local.tab === 'catalog'), text: 'Catalog', onClick: () => ((local.tab = 'catalog'), renderLeft(host, ctx)) }),
		el('button', { type: 'button', class: 'fs-seg-btn', 'aria-pressed': String(local.tab === 'mine'), text: `My plants (${ctx.libraryOf(PLANT_KINDS).length})`, onClick: () => ((local.tab = 'mine'), renderLeft(host, ctx)) }),
	);
	const c = cur(ctx);
	if (local.tab === 'mine') {
		const mine = ctx.libraryOf(PLANT_KINDS);
		fill(
			host,
			tabs,
			grid(
				mine.map((e) => {
					const painted = ctx.scatter.plants.get(e.id)?.store.count || 0;
					return card({ name: e.name, thumb: e.thumb, tag: painted ? `${painted.toLocaleString()} placed` : null, current: c?.entry.id === e.id, onClick: () => edit(e, ctx) });
				}),
				empty('No plants yet', 'Pick a plant in the Catalog, tune it, then press Add to library.'),
			),
		);
		return;
	}
	const search = el('input', { type: 'search', placeholder: `Search ${SPECIES.length} plants`, value: local.search, 'aria-label': 'Search plants', autocomplete: 'off' });
	const results = el('div');
	const draw = () => {
		const q = local.search.trim().toLowerCase();
		const list = SPECIES.filter((sp) => (local.cat === 'all' || sp.category === local.cat) && (!q || sp.name.toLowerCase().includes(q) || sp.category.includes(q) || sp.params.kind.includes(q)));
		fill(
			results,
			grid(
				list.map((sp) =>
					card({
						name: sp.name,
						current: !c?.entry.id && c?.entry.speciesId === sp.id,
						onClick: () => designSpecies(sp, ctx),
						root: host,
						lazy: { key: `fs-thumb:v1:${sp.id}`, make: () => presetThumb(sp, ctx) },
					}),
				),
				empty('No plants match', 'Try another word, or pick All.'),
			),
		);
	};
	search.addEventListener('input', () => {
		local.search = search.value;
		draw();
	});
	const chips = el(
		'div',
		{ class: 'fs-chips', role: 'group', 'aria-label': 'Category' },
		...[{ id: 'all', label: 'All' }, ...CATEGORIES].map((cat) =>
			el('button', {
				type: 'button',
				class: 'fs-chip',
				'aria-pressed': String(local.cat === cat.id),
				text: cat.label,
				onClick: () => {
					local.cat = cat.id;
					renderLeft(host, ctx);
				},
			}),
		),
	);
	fill(host, tabs, el('label', { class: 'fs-search' }, search), chips, results);
	draw();
}

function presetThumb(sp, ctx) {
	const parts = buildTransientParts({ id: null, name: sp.name, params: sp.params, seed: 7 }, { detail: 0.5, season: 'summer' });
	const url = renderThumbnail(ctx.vp.renderer, parts, measureParts(parts), 160);
	disposeTransient(parts);
	return url;
}

function edit(entry, ctx) {
	ctx.state.current.plants = { entry: { ...entry, params: cloneParams(entry.params) }, saved: true };
	local.tab = 'mine';
	ctx.stage.reframe();
	ctx.refresh();
	grow(ctx, 0);
}

// ── Right: Plant ─────────────────────────────────────────────────────────────

function renderPlant(host, ctx) {
	const c = cur(ctx);
	if (!c) return fill(host, empty('Pick a plant to start', 'Choose any plant in the Catalog on the left. Every slider here regrows it live.'));
	const e = c.entry;
	const kind = e.params.kind;
	const sp = speciesById(e.speciesId);
	const custom = customImageUrl(e.params);
	fill(
		host,
		nameField(c),
		el('p', { class: 'fs-meta', text: `${sp ? sp.name : 'Plant'} · ${kind}${c.saved ? ' · in your library' : ''}` }),
		assetActions(ctx, 'plants', c, { onReseed: () => reseed(ctx) }),
		custom
			? el(
					'div',
					{ class: 'fs-callout' },
					`Uses your photo ${kind === 'flower' ? 'petal' : 'leaf'}. `,
					el('button', { type: 'button', class: 'fs-mini', text: 'Back to painted leaves', onClick: () => (update(ctx, kind === 'flower' ? 'customPetal' : 'customLeaf', null), ctx.renderTab()) }),
				)
			: null,
		selectRow({
			label: 'Preview',
			options: [{ id: 'lod0', label: 'LOD0 (full detail)' }, { id: 'lod1', label: 'LOD1 (low detail)' }, ...(isGroundCover(kind) ? [] : [{ id: 'impostor', label: 'LOD2 (impostor)' }])],
			value: local.previewLod,
			onChange: (v) => {
				local.previewLod = v;
				grow(ctx, 0);
			},
		}),
		rangeRow({ label: 'Seed', min: 0, max: 999999, step: 1, value: e.seed, onInput: (v) => ((c.entry = { ...c.entry, seed: v }), (c.dirty = true), grow(ctx)) }),
		...paramGroups(SCHEMAS[kind] || [], e.params, (k, v) => update(ctx, k, v)),
		sp ? el('div', { class: 'fs-actions' }, button('Reset to preset', () => designSpecies(sp, ctx), { variant: 'fs-btn-ghost' })) : null,
	);
}

// ── Right: Photo leaf ────────────────────────────────────────────────────────

function renderPhoto(host, ctx) {
	const ai = local.ai;
	const subject = el('input', { type: 'text', id: 'fs-ai-subject', value: ai.subject, placeholder: 'e.g. red maple, monstera, ginkgo', maxlength: 120, autocomplete: 'off' });
	subject.addEventListener('input', () => (ai.subject = subject.value));
	subject.addEventListener('keydown', (ev) => ev.key === 'Enter' && generateAi(ctx));
	const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'fs-sr-only', id: 'fs-ai-file' });
	fileInput.addEventListener('change', () => fileInput.files[0] && useImage(fileInput.files[0], ctx));
	const drop = el('label', { class: 'fs-drop', for: 'fs-ai-file' }, fileInput, el('strong', { text: 'Drop a photo or click to choose' }), el('span', { text: 'A leaf or petal on a plain surface works best' }));
	drop.addEventListener('dragover', (ev) => (ev.preventDefault(), (drop.dataset.over = 'true')));
	drop.addEventListener('dragleave', () => (drop.dataset.over = 'false'));
	drop.addEventListener('drop', (ev) => {
		ev.preventDefault();
		drop.dataset.over = 'false';
		const f = ev.dataTransfer.files[0];
		if (f) useImage(f, ctx);
	});
	const c = cur(ctx);
	const kindOk = c && ['tree', 'bush', 'flower'].includes(c.entry.params.kind);
	fill(
		host,
		section(
			'From a prompt',
			el('div', { class: 'fs-row fs-row-wide' }, el('label', { for: 'fs-ai-subject', text: 'Leaf of' }), subject),
			selectRow({ label: 'Make a', options: [{ id: 'leaf', label: 'Leaf' }, { id: 'petal', label: 'Petal' }], value: ai.part, onChange: (v) => (ai.part = v) }),
			el('div', { class: 'fs-actions' }, button(ai.busy ? 'Generating…' : 'Generate', () => generateAi(ctx), { disabled: ai.busy })),
			ai.busy ? progress('Painting the image on NVIDIA NIM FLUX, usually 5 to 15 seconds') : null,
			ai.remaining != null ? el('p', { class: 'fs-note', text: `${ai.remaining} free AI image${ai.remaining === 1 ? '' : 's'} left today. Photos are always free.` }) : null,
		),
		section('Or from a photo', drop),
		ai.error ? el('div', { class: 'fs-callout', dataset: { tone: 'error' }, role: 'alert' }, el('strong', { text: 'That did not work. ' }), ai.error) : null,
		ai.card
			? section(
					'Cut-out',
					el(
						'div',
						{ class: 'fs-preview' },
						el('figure', {}, el('img', { src: ai.sourceUrl, alt: 'Original image' }), el('figcaption', { text: 'Original' })),
						el('figure', {}, el('img', { src: ai.card.dataUrl, alt: 'Cut-out leaf', class: 'fs-checker' }), el('figcaption', { text: `Cut out, ${Math.round(ai.card.coverage * 100)}% of frame` })),
					),
					rangeRow({ label: 'Tolerance', min: 4, max: 50, step: 1, value: ai.tolerance, onCommit: (v) => ((ai.tolerance = v), recut(ctx)) }),
					el(
						'div',
						{ class: 'fs-actions' },
						button('Turn left', () => ((ai.rotate = (ai.rotate + 3) % 4), recut(ctx)), { variant: 'fs-btn-ghost' }),
						button('Turn right', () => ((ai.rotate = (ai.rotate + 1) % 4), recut(ctx)), { variant: 'fs-btn-ghost' }),
						button('Flip', () => ((ai.rotate = (ai.rotate + 2) % 4), recut(ctx)), { variant: 'fs-btn-ghost' }),
					),
					el('p', { class: 'fs-note', text: 'The stem end should point down: that end attaches to the twig.' }),
					el(
						'div',
						{ class: 'fs-actions' },
						button(kindOk ? `Use on ${c.entry.name}` : 'Open a tree, bush or flower first', () => applyAi(ctx), { disabled: !kindOk }),
						button('New plant from it', () => newPlantFromAi(ctx), { variant: 'fs-btn-ghost' }),
					),
				)
			: null,
	);
}

async function generateAi(ctx) {
	const ai = local.ai;
	if (ai.busy) return;
	if (ai.subject.trim().length < 2) {
		ai.error = 'Name the plant first, for example "red maple" or "monstera".';
		ctx.renderTab();
		return;
	}
	ai.busy = true;
	ai.error = null;
	ctx.renderTab();
	try {
		const { url, remaining } = await generateLeafImage(ai.subject, ai.part);
		ai.remaining = remaining;
		await useImage(url, ctx);
	} catch (err) {
		ai.error = err.message || String(err);
	} finally {
		ai.busy = false;
		ctx.renderTab();
	}
}

async function useImage(src, ctx) {
	const ai = local.ai;
	ai.error = null;
	try {
		const blob = typeof src === 'string' ? await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`The image could not be downloaded (${r.status}). Try again.`)))) : src;
		if (ai.sourceUrl) URL.revokeObjectURL(ai.sourceUrl);
		ai.bitmap = await loadBitmap(blob);
		ai.sourceUrl = URL.createObjectURL(blob);
		ai.rotate = 0;
		recut(ctx);
	} catch (err) {
		ai.error = err.message || String(err);
		ai.card = null;
		ctx.renderTab();
	}
}

function recut(ctx) {
	const ai = local.ai;
	if (!ai.bitmap) return;
	try {
		ai.card = makeLeafCard(ai.bitmap, { tolerance: ai.tolerance, rotate: ai.rotate });
		ai.error = null;
	} catch (err) {
		ai.card = null;
		ai.error = err.message || String(err);
	}
	ctx.renderTab();
}

function applyAi(ctx) {
	const c = cur(ctx);
	const cardData = local.ai.card;
	if (!c || !cardData) return;
	const kind = c.entry.params.kind;
	let params = setParam(c.entry.params, kind === 'flower' ? 'customPetal' : 'customLeaf', cardData.dataUrl);
	if (kind !== 'flower' && (params.leafLayout === 'none' || params.leafLayout === 'needles')) params = setParam(params, 'leafLayout', 'twig');
	c.entry = { ...c.entry, params };
	c.dirty = true;
	ctx.state.tab = 'plant';
	ctx.open('plants', { tab: 'plant' });
	grow(ctx, 0);
	toast(`Your ${local.ai.part} is on ${c.entry.name}. Press ${c.saved ? 'Save' : 'Add to library'} to keep it.`, 'ok');
}

function newPlantFromAi(ctx) {
	const cardData = local.ai.card;
	if (!cardData) return;
	const petal = local.ai.part === 'petal';
	const sp = speciesById(petal ? 'daisy' : 'beech');
	const label = local.ai.subject.trim() || (petal ? 'Photo flower' : 'Photo tree');
	const params = cloneParams(sp.params);
	if (petal) Object.assign(params, { customPetal: cardData.dataUrl, petalColor: cardData.color });
	else Object.assign(params, { customLeaf: cardData.dataUrl, leafColor: cardData.color, leafLayout: 'twig' });
	ctx.state.current.plants = { entry: { id: null, name: label.charAt(0).toUpperCase() + label.slice(1), speciesId: sp.id, params, seed: Math.floor(Math.random() * 1e6) }, saved: false };
	ctx.stage.reframe();
	ctx.open('plants', { tab: 'plant' });
	ctx.refresh();
	grow(ctx, 0);
}

// ── Workspace ────────────────────────────────────────────────────────────────

export const plants = {
	id: 'plants',
	label: 'Plants',
	leftTitle: 'Plants',
	hint: 'Grow trees, grass, flowers, cacti and rocks',
	icon: 'M12 22V12m0 0C12 7 8 4 4 4c0 4 3 8 8 8Zm0 0c0-4 3-7 8-7 0 4-3 7-8 7Z',
	kinds: PLANT_KINDS,
	view: 'design',
	tabs: [
		{ id: 'plant', label: 'Plant' },
		{ id: 'photo', label: 'Photo leaf' },
		{ id: 'export', label: 'Export' },
	],
	enter(ctx) {
		if (!cur(ctx)) designSpecies(speciesById('oak'), ctx);
		else grow(ctx, 0);
	},
	leave(ctx) {
		clearImpostor(ctx);
	},
	edit,
	refreshStage: (ctx) => grow(ctx, 0),
	renderLeft,
	renderTab(tab, host, ctx) {
		if (tab === 'photo') return renderPhoto(host, ctx);
		if (tab === 'export') {
			const c = cur(ctx);
			return fill(
				host,
				section(
					'This plant',
					el('p', { class: 'fs-note', text: 'A GLB with nodes named _LOD0, _LOD1 and _LOD2. Unity turns them into a LOD Group on import; LOD2 is a crossed billboard any engine can draw.' }),
					button('Download plant GLB', () => downloadAssetGlb(ctx, c.entry), { variant: 'fs-btn-block', disabled: !c }),
				),
				section('Sprites and icons', el('p', { class: 'fs-note', text: 'Render this plant as an icon or a sprite sheet for a 2D game.' }), button('Open in Sprites', () => ctx.open('sprites'), { variant: 'fs-btn-ghost' })),
			);
		}
		return renderPlant(host, ctx);
	},
	onKey(ev, ctx) {
		if (ev.key === 'r' || ev.key === 'R') reseed(ctx);
	},
	status: (ctx) => (cur(ctx) ? 'Drag to orbit · scroll to zoom · R reseeds · F frames · Add to library to place it in the World' : ''),
};
