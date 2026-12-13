// Buildings workspace: procedural buildings from footprint, floors, windows,
// doors and roof, with real-scale wall and roof materials.

import { BUILDING_PRESETS, BUILDING_SCHEMA } from './building.js';
import { buildParts, buildTransientParts, disposeTransient, measureParts } from './plant.js';
import { renderThumbnail } from './impostor.js';
import { setParam, cloneParams } from './species.js';
import { COLLIDER_STYLES } from './modelops.js';
import { el, fill, rangeRow, selectRow, section, button, toast } from './ui.js';
import { paramGroups, card, grid, empty, nameField, sectionLabel } from './designer.js';
import { assetActions, downloadAssetGlb } from './asset-actions.js';

const local = { timer: 0, collider: 'unreal' };
const cur = (ctx) => ctx.state.current.buildings;

function design(preset, ctx) {
	ctx.state.current.buildings = { entry: { id: null, name: preset.name, presetId: preset.id, params: cloneParams(preset.params), seed: Math.floor(Math.random() * 1e6) }, saved: false };
	ctx.stage.reframe();
	ctx.refresh();
	rebuild(ctx, 0);
}

function edit(entry, ctx) {
	ctx.state.current.buildings = { entry: { ...entry, params: cloneParams(entry.params) }, saved: true };
	ctx.stage.reframe();
	ctx.refresh();
	rebuild(ctx, 0);
}

function rebuild(ctx, delay = 90) {
	clearTimeout(local.timer);
	local.timer = setTimeout(() => {
		const c = cur(ctx);
		if (!c || ctx.state.workspace !== 'buildings') return;
		const t0 = performance.now();
		try {
			const parts = buildParts(c.entry, { detail: 1 });
			ctx.stage.showParts(parts, { key: c.entry.id || c.entry.presetId, label: 'Building', ms: Math.round(performance.now() - t0) });
		} catch (err) {
			toast(`That building could not be built: ${err.message || err}. Try a larger footprint.`, 'error');
		}
	}, delay);
}

function update(ctx, key, value) {
	const c = cur(ctx);
	c.entry = { ...c.entry, params: setParam(c.entry.params, key, value) };
	c.dirty = true;
	rebuild(ctx);
}

function presetThumb(preset, ctx) {
	const parts = buildTransientParts({ id: null, name: preset.name, params: preset.params, seed: 3 }, { detail: 1 });
	const url = renderThumbnail(ctx.vp.renderer, parts, measureParts(parts), 160);
	disposeTransient(parts);
	return url;
}

export const buildings = {
	id: 'buildings',
	label: 'Buildings',
	hint: 'Houses, shops, towers, barns and warehouses',
	icon: 'M3 21V9l9-6 9 6v12M9 21v-6h6v6M3 21h18',
	kinds: ['building'],
	view: 'design',
	tabs: [
		{ id: 'building', label: 'Building' },
		{ id: 'export', label: 'Export' },
	],
	enter(ctx) {
		if (!cur(ctx)) design(BUILDING_PRESETS[0], ctx);
		else rebuild(ctx, 0);
	},
	edit,
	refreshStage: (ctx) => rebuild(ctx, 0),
	renderLeft(host, ctx) {
		const c = cur(ctx);
		const mine = ctx.libraryOf(['building']);
		fill(
			host,
			sectionLabel('Start from'),
			grid(
				BUILDING_PRESETS.map((p) => card({ name: p.name, current: !c?.entry.id && c?.entry.presetId === p.id, onClick: () => design(p, ctx), root: host, lazy: { key: `as-thumb:v1:building:${p.id}`, make: () => presetThumb(p, ctx) } })),
				null,
			),
			sectionLabel(`My buildings (${mine.length})`),
			grid(
				mine.map((e) => card({ name: e.name, thumb: e.thumb, current: c?.entry.id === e.id, onClick: () => edit(e, ctx) })),
				empty('None saved yet', 'Shape a building and press Add to library to keep it and place it in the World.'),
			),
		);
	},
	renderTab(tab, host, ctx) {
		const c = cur(ctx);
		if (!c) return fill(host, empty('Pick a building to start', 'Choose a starting point on the left.'));
		if (tab === 'export') {
			return fill(
				host,
				section(
					'This building',
					el('p', { class: 'fs-note', text: 'GLB with _LOD0, _LOD1 and a billboard _LOD2, plus a convex collider named the way your engine picks it up.' }),
					selectRow({ label: 'Collider', options: COLLIDER_STYLES, value: local.collider, onChange: (v) => (local.collider = v) }),
					button('Download building GLB', () => downloadAssetGlb(ctx, c.entry, { collider: local.collider }), { variant: 'fs-btn-block' }),
				),
				section('Sprites and icons', button('Open in Sprites', () => ctx.open('sprites'), { variant: 'fs-btn-ghost' })),
			);
		}
		fill(
			host,
			nameField(c),
			el('p', { class: 'fs-meta', text: `Building${c.saved ? ' · in your library' : ''}` }),
			assetActions(ctx, 'buildings', c, { onReseed: () => ((c.entry = { ...c.entry, seed: Math.floor(Math.random() * 1e6) }), (c.dirty = true), rebuild(ctx, 0)) }),
			rangeRow({ label: 'Seed', min: 0, max: 999999, step: 1, value: c.entry.seed, onInput: (v) => ((c.entry = { ...c.entry, seed: v }), (c.dirty = true), rebuild(ctx)) }),
			...paramGroups(BUILDING_SCHEMA, c.entry.params, (k, v) => update(ctx, k, v)),
		);
	},
	onKey(ev, ctx) {
		if ((ev.key === 'r' || ev.key === 'R') && cur(ctx)) {
			const c = cur(ctx);
			c.entry = { ...c.entry, seed: Math.floor(Math.random() * 1e6) };
			c.dirty = true;
			ctx.renderTab();
			rebuild(ctx, 0);
		}
	},
	status: () => 'Drag to orbit · R reshuffles the blank bays · Place in World to drop it on the terrain',
};
