// The action row every placeable asset shares (save to the library, place it
// in the World, share, variations, reseed, delete) and the single-asset
// export: GLB with LODs and an optional engine collider, or USDZ, OBJ or
// STL at full detail, plus View in AR on iPhone and iPad.

import { el, button, toast, section, selectRow, progress } from './ui.js';
import { buildParts, measureParts, isGroundCover, isPlaceable, partsToGroup } from './plant.js';
import { bakeImpostor } from './impostor.js';
import { exportPlantGlb, downloadBytes, safeName } from './export.js';
import { convexHull, colliderName, COLLIDER_STYLES } from './modelops.js';
import { cloneParams } from './species.js';
import { FORMATS, formatById, canQuickLook, toUsdz, toObjZip, toStl } from './formats.js';
import { SHAREABLE_WORKSPACES } from './share.js';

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
		ctx.tools?.canVary(wsId) ? button('Variations', () => ctx.tools.variations(), { variant: 'fs-btn-ghost', title: 'Pick from eight mutated versions (V)' }) : null,
		SHAREABLE_WORKSPACES.includes(wsId) ? button('Share', () => ctx.tools.share(wsId), { variant: 'fs-btn-ghost', title: 'Copy a link that opens this design for anyone' }) : null,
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

/** Builds LOD0 of `entry` as one Object3D (caller disposes with disposeParts). */
async function fullDetail(ctx, entry) {
	const a = await ctx.loadAssets(entry);
	const parts = buildParts(entry, { detail: 1, season: ctx.state.season, image: a.image, model: a.model });
	if (!parts.length) throw new Error('There is nothing to export yet.');
	return { parts, object: partsToGroup(parts, safeName(entry.name)) };
}

const exporting = new Set();

/**
 * Downloads one asset. GLB carries _LOD0, _LOD1 and (for anything taller than
 * ground cover) an impostor _LOD2, plus a convex collider named for the
 * chosen engine; USDZ, OBJ and STL carry the full-detail mesh.
 */
export async function downloadAsset(ctx, entry, { format = 'glb', collider = 'none' } = {}) {
	if (!entry) return;
	const f = formatById(format);
	const key = `${entry.id || entry.name}:${f.id}`;
	if (exporting.has(key)) return;
	exporting.add(key);
	ctx.renderTab();
	toast(`Exporting ${entry.name} as ${f.id.toUpperCase()}…`);
	try {
		let bytes;
		if (f.id === 'glb') {
			const a = await ctx.loadAssets(entry);
			const lod0 = buildParts(entry, { detail: 1, season: ctx.state.season, image: a.image, model: a.model });
			const lod1 = buildParts(entry, { detail: 0.5, season: ctx.state.season, image: a.image, model: a.model });
			const m = measureParts(lod0);
			const bake = isGroundCover(entry.params.kind) ? null : bakeImpostor(ctx.vp.renderer, lod1, m);
			let hull = null;
			if (collider !== 'none') hull = { geometry: await convexHull(lod0), name: colliderName(collider, safeName(entry.name)) };
			bytes = await exportPlantGlb({ lod0, lod1, bake }, entry.name, { collider: hull });
			for (const p of [...lod0, ...lod1]) p.geometry.dispose();
		} else {
			const { parts, object } = await fullDetail(ctx, entry);
			try {
				bytes = f.id === 'usdz' ? await toUsdz(object, entry.name) : f.id === 'obj' ? await toObjZip(object, entry.name) : await toStl(object, entry.name);
			} finally {
				for (const p of parts) p.geometry.dispose();
			}
		}
		const file = f.id === 'obj' ? `${safeName(entry.name)}_obj.zip` : `${safeName(entry.name)}.${f.ext}`;
		downloadBytes(bytes, file, f.mime);
		toast(`Downloaded ${file} (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
	} catch (err) {
		toast(`Export failed: ${err.message || err}. GLB is the most complete format if another one keeps failing.`, 'error');
	} finally {
		exporting.delete(key);
		ctx.renderTab();
	}
}

/** The GLB-only entry point other modules already use. */
export const downloadAssetGlb = (ctx, entry, opts = {}) => downloadAsset(ctx, entry, { ...opts, format: 'glb' });

/** Opens the asset in AR Quick Look (iOS and iPadOS). */
export async function viewInAr(ctx, entry) {
	toast(`Preparing ${entry.name} for AR…`);
	try {
		const { parts, object } = await fullDetail(ctx, entry);
		let bytes;
		try {
			bytes = await toUsdz(object, entry.name);
		} finally {
			for (const p of parts) p.geometry.dispose();
		}
		const url = URL.createObjectURL(new Blob([bytes], { type: 'model/vnd.usdz+zip' }));
		// Quick Look only takes a link with rel="ar" whose first child is an image.
		const a = el('a', { rel: 'ar', href: url }, el('img', { alt: '', width: 1, height: 1 }));
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	} catch (err) {
		toast(`AR preview failed: ${err.message || err}`, 'error');
	}
}

const exportPrefs = { format: 'glb', collider: 'unreal' };

/**
 * The export panel shared by Plants, Models and Buildings: format, collider
 * (GLB only), download, View in AR where the device has it, and a render.
 */
export function exportSection(ctx, entry, { title, note, colliders = true }) {
	const f = formatById(exportPrefs.format);
	const busy = !!entry && exporting.has(`${entry.id || entry.name}:${f.id}`);
	const notes = {
		glb: note,
		usdz: 'Full detail for Apple AR Quick Look, Reality Composer and Blender. Leaf cards get a back face, since USDZ draws one side only.',
		obj: 'Full detail as OBJ with an MTL file and PNG textures in one zip. Cut-out leaves use map_d, which Blender and most tools read.',
		stl: 'Full detail in millimetres with Z up, ready for a slicer. STL has no colours or textures.',
	};
	return [
		section(
			title,
			el('p', { class: 'fs-note', text: notes[f.id] }),
			selectRow({ label: 'Format', options: FORMATS, value: f.id, onChange: (v) => ((exportPrefs.format = v), ctx.renderTab()) }),
			colliders && f.id === 'glb' ? selectRow({ label: 'Collider', options: COLLIDER_STYLES, value: exportPrefs.collider, onChange: (v) => (exportPrefs.collider = v) }) : null,
			busy ? progress(`Exporting ${f.id.toUpperCase()}…`) : null,
			button(busy ? 'Exporting…' : `Download ${f.id.toUpperCase()}`, () => downloadAsset(ctx, entry, { format: f.id, collider: colliders ? exportPrefs.collider : 'none' }), { variant: 'fs-btn-block', disabled: !entry || busy }),
			entry && canQuickLook() ? button('View in AR', () => viewInAr(ctx, entry), { variant: 'fs-btn-ghost fs-btn-block', title: 'Place it in your room with AR Quick Look' }) : null,
		),
		section(
			'Images',
			el('p', { class: 'fs-note', text: 'A transparent PNG up to 4096 px for a store page or a portfolio, or icons and sprite sheets for a 2D game.' }),
			el('div', { class: 'fs-actions' }, button('Render image', () => ctx.tools.render(), { variant: 'fs-btn-ghost' }), button('Open in Sprites', () => ctx.open('sprites'), { variant: 'fs-btn-ghost' })),
		),
	];
}
