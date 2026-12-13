// The action row every placeable asset shares (save to the library, place it
// in the World, reseed, delete) and the single-asset GLB export with LODs
// and an optional engine collider.

import { el, button, toast } from './ui.js';
import { buildParts, measureParts, isGroundCover, isPlaceable } from './plant.js';
import { bakeImpostor } from './impostor.js';
import { exportPlantGlb, downloadBytes, safeName } from './export.js';
import { convexHull, colliderName } from './modelops.js';
import { cloneParams } from './species.js';

/** Saves the workspace's current entry; returns the stored entry or null. */
export async function saveCurrent(ctx, wsId) {
	const c = ctx.state.current[wsId];
	if (!c) return null;
	try {
		const stored = await ctx.saveEntry(c.entry);
		c.entry = { ...stored, params: cloneParams(stored.params) };
		c.saved = true;
		c.dirty = false;
		ctx.refresh();
		return stored;
	} catch (err) {
		toast(`Could not save ${c.entry.name} in this browser: ${err.message || err}. Export it to keep it.`, 'error');
		return null;
	}
}

export function assetActions(ctx, wsId, c, { onReseed = null } = {}) {
	const kind = c.entry.params.kind;
	return el(
		'div',
		{ class: 'fs-actions' },
		button(c.saved ? 'Save' : 'Add to library', async () => {
			const wasSaved = c.saved;
			const stored = await saveCurrent(ctx, wsId);
			if (stored) toast(wasSaved ? `Saved ${stored.name}${ctx.scatter.plants.has(stored.id) ? ' and updated every copy in the world' : ''}.` : `${stored.name} is in your library.`, 'ok');
		}, { title: 'Keep it in this browser, ready to place in the World' }),
		isPlaceable(kind)
			? button('Place in World', async () => {
					const stored = c.saved && !c.dirty ? ctx.findEntry(c.entry.id) : await saveCurrent(ctx, wsId);
					if (!stored) return;
					await ctx.addToWorld(stored);
					ctx.open('world', { tab: 'paint' });
					toast(`${stored.name} is selected in the World palette. Drag on the terrain to place it.`, 'ok');
				}, { variant: 'fs-btn-ghost' })
			: null,
		onReseed ? button('Reseed', onReseed, { variant: 'fs-btn-ghost', title: 'A new variation (R)' }) : null,
		c.saved
			? button('Delete', async () => {
					const entry = ctx.findEntry(c.entry.id);
					if (entry && (await ctx.deleteEntry(entry))) {
						c.saved = false;
						c.entry = { ...c.entry, id: null };
						ctx.refresh();
					}
				}, { variant: 'fs-btn-danger' })
			: null,
	);
}

/**
 * Downloads one asset as GLB: _LOD0, _LOD1 and (for anything taller than
 * ground cover) an impostor _LOD2, plus a convex collider named for the
 * chosen engine.
 */
export async function downloadAssetGlb(ctx, entry, { collider = 'none' } = {}) {
	if (!entry) return;
	toast(`Exporting ${entry.name}…`);
	try {
		const a = await ctx.loadAssets(entry);
		const lod0 = buildParts(entry, { detail: 1, season: ctx.state.season, image: a.image, model: a.model });
		const lod1 = buildParts(entry, { detail: 0.5, season: ctx.state.season, image: a.image, model: a.model });
		const m = measureParts(lod0);
		const bake = isGroundCover(entry.params.kind) ? null : bakeImpostor(ctx.vp.renderer, lod1, m);
		let hull = null;
		if (collider !== 'none') hull = { geometry: await convexHull(lod0), name: colliderName(collider, safeName(entry.name)) };
		const bytes = await exportPlantGlb({ lod0, lod1, bake }, entry.name, { collider: hull });
		for (const p of [...lod0, ...lod1]) p.geometry.dispose();
		downloadBytes(bytes, `${safeName(entry.name)}.glb`, 'model/gltf-binary');
		toast(`Downloaded ${safeName(entry.name)}.glb (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
	} catch (err) {
		toast(`Export failed: ${err.message || err}`, 'error');
	}
}
