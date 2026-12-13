// Materials workspace: tileable PBR texture sets (albedo, normal, roughness,
// ambient occlusion, height) from eleven procedural families or from a
// photo made seamless, previewed on a sphere, cube, floor or wall, and
// exported as PNGs.

import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { MATERIAL_FAMILIES, familyById, generatePbr, seamlessFromPixels, pbrMaterial, disposePbrMaterial, mapToPng } from './pbr.js';
import { renderThumbnail } from './impostor.js';
import { setParam } from './species.js';
import { downloadBytes, safeName } from './export.js';
import { el, fill, rangeRow, selectRow, section, button, toast, progress } from './ui.js';
import { paramGroups, card, grid, empty, nameField, sectionLabel } from './designer.js';

const SIZES = [
	{ id: '256', label: '256 px' },
	{ id: '512', label: '512 px' },
	{ id: '1024', label: '1024 px' },
	{ id: '2048', label: '2048 px' },
];
const SHAPES = [
	{ id: 'sphere', label: 'Sphere' },
	{ id: 'cube', label: 'Cube' },
	{ id: 'floor', label: 'Floor' },
	{ id: 'wall', label: 'Wall' },
];
const PHOTO_SCHEMA = [
	{ key: 'blend', label: 'Seam blend', type: 'range', min: 0.02, max: 0.45, step: 0.01, group: 'Photo' },
	{ key: 'roughness', label: 'Roughness', type: 'range', min: 0.05, max: 1, step: 0.01, group: 'Photo' },
	{ key: 'depth', label: 'Relief', type: 'range', min: 0, max: 1.5, step: 0.01, group: 'Photo' },
];

const local = { timer: 0, shape: 'sphere', material: null, busy: null };
const cur = (ctx) => ctx.state.current.materials;

function previewGeometry(shape) {
	if (shape === 'cube') return new THREE.BoxGeometry(1.6, 1.6, 1.6).translate(0, 0.8, 0);
	if (shape === 'floor') return new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2).translate(0, 0.01, 0);
	if (shape === 'wall') return new THREE.BoxGeometry(3.2, 2.4, 0.25).translate(0, 1.2, 0);
	return new THREE.SphereGeometry(0.9, 96, 64).translate(0, 0.9, 0);
}

/** The maps for an entry's params: procedural, or a stored photo made seamless. */
async function mapsFor(params, size) {
	if (params.family === 'photo') {
		const bmp = await createImageBitmap(await (await fetch(params.image)).blob());
		const c = document.createElement('canvas');
		c.width = bmp.width;
		c.height = bmp.height;
		const g = c.getContext('2d', { willReadFrequently: true });
		g.drawImage(bmp, 0, 0);
		return seamlessFromPixels(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { size, blend: params.blend, roughness: params.roughness, depth: params.depth });
	}
	return generatePbr(params.family, params, params.seed || 'material', size);
}

function familyLabel(p) {
	return p.family === 'photo' ? 'Photo' : familyById(p.family).label;
}

function design(familyId, ctx) {
	const f = familyById(familyId);
	ctx.state.current.materials = { entry: { id: null, name: f.label, params: { kind: 'material', family: f.id, ...f.defaults, tiling: 1, size: 1024, seed: 'm1' } }, saved: false };
	ctx.stage.reframe();
	ctx.refresh();
	regenerate(ctx, 0);
}

function edit(entry, ctx) {
	ctx.state.current.materials = { entry: { ...entry, params: { ...entry.params } }, saved: true };
	ctx.stage.reframe();
	ctx.refresh();
	regenerate(ctx, 0);
}

function regenerate(ctx, delay = 220) {
	clearTimeout(local.timer);
	local.timer = setTimeout(async () => {
		const c = cur(ctx);
		if (!c || ctx.state.workspace !== 'materials') return;
		const t0 = performance.now();
		// The preview renders at 512 px at most; exports use the chosen size.
		const size = Math.min(512, c.entry.params.size || 512);
		let maps;
		try {
			maps = await mapsFor(c.entry.params, size);
		} catch (err) {
			toast(`That material could not be made: ${err.message || err}`, 'error');
			return;
		}
		if (cur(ctx) !== c) return;
		const previous = local.material;
		const tiling = c.entry.params.tiling || 1;
		local.material = pbrMaterial(maps, { tiling: local.shape === 'floor' || local.shape === 'wall' ? tiling * 2 : tiling, metalness: c.entry.params.family === 'metal' ? 0.85 : 0, name: safeName(c.entry.name) });
		local.material.userData.shared = true;
		const geometry = previewGeometry(local.shape);
		ctx.stage.showParts([{ name: 'preview', geometry, material: local.material }], { key: `mat:${local.shape}` });
		ctx.stage.stats = `${familyLabel(c.entry.params)} material\n${size} px preview, made in ${Math.round(performance.now() - t0)} ms`;
		if (previous) disposePbrMaterial(previous);
	}, delay);
}

function update(ctx, key, value) {
	const c = cur(ctx);
	c.entry = { ...c.entry, params: setParam(c.entry.params, key, value) };
	c.dirty = true;
	regenerate(ctx);
}

function sphereThumb(ctx, material) {
	const geometry = previewGeometry('sphere');
	const url = renderThumbnail(ctx.vp.renderer, [{ name: 'thumb', geometry, material }], { height: 1.8, radius: 0.9 }, 160);
	geometry.dispose();
	return url;
}

function familyThumb(f, ctx) {
	const material = pbrMaterial(generatePbr(f.id, f.defaults, 'm1', 128), { metalness: f.id === 'metal' ? 0.85 : 0 });
	const url = sphereThumb(ctx, material);
	disposePbrMaterial(material);
	return url;
}

async function save(ctx) {
	const c = cur(ctx);
	try {
		const stored = await ctx.saveEntry(c.entry, { thumb: local.material ? sphereThumb(ctx, local.material) : '' });
		c.entry = { ...stored, params: { ...stored.params } };
		c.saved = true;
		c.dirty = false;
		ctx.refresh();
		toast(`${stored.name} is in your library.`, 'ok');
	} catch (err) {
		toast(`Could not save: ${err.message || err}`, 'error');
	}
}

async function exportZip(ctx) {
	const c = cur(ctx);
	if (!c || local.busy) return;
	const size = c.entry.params.size || 1024;
	local.busy = `Rendering ${size} px maps…`;
	ctx.renderTab();
	try {
		// Let the progress line paint before the (synchronous) generation starts.
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const maps = await mapsFor(c.entry.params, size);
		const base = safeName(c.entry.name);
		const files = {};
		for (const key of ['albedo', 'normal', 'roughness', 'ao', 'height']) files[`${base}_${key}.png`] = new Uint8Array(await (await mapToPng(maps[key], size)).arrayBuffer());
		const manifest = {
			format: 'three.ws/material',
			name: c.entry.name,
			size,
			tileMetres: 2,
			maps: { baseColor: `${base}_albedo.png`, normal: `${base}_normal.png`, roughness: `${base}_roughness.png`, occlusion: `${base}_ao.png`, height: `${base}_height.png` },
			normalConvention: 'OpenGL (+Y up), as glTF, Unity and Godot expect; flip the green channel for Unreal or DirectX',
			params: { ...c.entry.params, image: c.entry.params.image ? '(embedded photo omitted)' : undefined },
		};
		files[`${base}.json`] = strToU8(JSON.stringify(manifest, null, 2));
		downloadBytes(zipSync(files, { level: 6 }), `${base}_pbr.zip`, 'application/zip');
		toast(`Downloaded ${base}_pbr.zip.`, 'ok');
	} catch (err) {
		toast(`Export failed: ${err.message || err}. Try a smaller resolution.`, 'error');
	} finally {
		local.busy = null;
		ctx.renderTab();
	}
}

async function usePhoto(file, ctx) {
	try {
		if (!file.type.startsWith('image/')) throw new Error('That file is not an image. Use a JPEG, PNG or WebP photo.');
		const bmp = await createImageBitmap(file);
		// Keep a 1024 px copy so the material can be remade from the library alone.
		const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
		const c = document.createElement('canvas');
		c.width = Math.round(bmp.width * scale);
		c.height = Math.round(bmp.height * scale);
		c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
		ctx.state.current.materials = {
			entry: { id: null, name: file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'Photo material', params: { kind: 'material', family: 'photo', image: c.toDataURL('image/jpeg', 0.9), blend: 0.18, roughness: 0.8, depth: 0.6, tiling: 1, size: 1024 } },
			saved: false,
		};
		ctx.stage.reframe();
		ctx.refresh();
		regenerate(ctx, 0);
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
}

function renderLeft(host, ctx) {
	const c = cur(ctx);
	const mine = ctx.libraryOf(['material']);
	const photo = el('input', { type: 'file', accept: 'image/*', class: 'fs-sr-only', id: 'fs-mat-photo' });
	photo.addEventListener('change', () => photo.files[0] && usePhoto(photo.files[0], ctx));
	fill(
		host,
		sectionLabel('Procedural'),
		grid(MATERIAL_FAMILIES.map((f) => card({ name: f.label, current: !c?.entry.id && c?.entry.params.family === f.id, onClick: () => design(f.id, ctx), root: host, lazy: { key: `as-thumb:v1:mat:${f.id}`, make: () => familyThumb(f, ctx) } })), null),
		sectionLabel('From a photo'),
		el('label', { class: 'fs-drop', for: 'fs-mat-photo' }, photo, el('strong', { text: 'Choose a texture photo' }), el('span', { text: 'A wall, a floor, bark or ground. It is cropped square and made seamless.' })),
		sectionLabel(`My materials (${mine.length})`),
		grid(
			mine.map((e) => card({ name: e.name, thumb: e.thumb, current: c?.entry.id === e.id, onClick: () => edit(e, ctx) })),
			empty('None saved yet', 'Tune a material and press Add to library.'),
		),
	);
}

function renderTab(tab, host, ctx) {
	const c = cur(ctx);
	if (!c) return fill(host, empty('Pick a material', 'Choose a family on the left, or start from a photo.'));
	const p = c.entry.params;
	if (tab === 'export') {
		return fill(
			host,
			section(
				'Texture set',
				el('p', { class: 'fs-note', text: 'Five PNGs (base colour, normal, roughness, ambient occlusion, height) that tile seamlessly, plus a JSON that names them. Normals use the OpenGL convention glTF, Unity and Godot expect.' }),
				selectRow({ label: 'Resolution', options: SIZES, value: String(p.size || 1024), onChange: (v) => ((c.entry = { ...c.entry, params: { ...p, size: Number(v) } }), (c.dirty = true)) }),
				local.busy ? progress(local.busy) : null,
				button('Download PNG set (.zip)', () => exportZip(ctx), { variant: 'fs-btn-block', disabled: !!local.busy }),
			),
		);
	}
	const schema = p.family === 'photo' ? PHOTO_SCHEMA : familyById(p.family).schema.map((s) => ({ ...s, group: 'Pattern' }));
	fill(
		host,
		nameField(c),
		el('p', { class: 'fs-meta', text: `${familyLabel(p)} material${c.saved ? ' · in your library' : ''}` }),
		el(
			'div',
			{ class: 'fs-actions' },
			button(c.saved ? 'Save' : 'Add to library', () => save(ctx)),
			c.saved
				? button('Delete', async () => {
						if (await ctx.deleteEntry(ctx.findEntry(c.entry.id))) {
							c.saved = false;
							c.entry = { ...c.entry, id: null };
							ctx.refresh();
						}
					}, { variant: 'fs-btn-danger' })
				: null,
		),
		selectRow({ label: 'Preview on', options: SHAPES, value: local.shape, onChange: (v) => ((local.shape = v), ctx.stage.reframe(), regenerate(ctx, 0)) }),
		rangeRow({ label: 'Tiling', min: 0.25, max: 8, step: 0.25, value: p.tiling || 1, onInput: (v) => update(ctx, 'tiling', v) }),
		p.family !== 'photo' ? rangeRow({ label: 'Variation', min: 1, max: 999, step: 1, value: Number(String(p.seed || 'm1').replace(/\D/g, '')) || 1, onInput: (v) => update(ctx, 'seed', `m${v}`) }) : null,
		...paramGroups(schema, p, (k, v) => update(ctx, k, v)),
	);
}

export const materials = {
	id: 'materials',
	label: 'Materials',
	hint: 'Tileable PBR textures: bricks, wood, stone, metal and photos',
	icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
	kinds: ['material'],
	view: 'design',
	tabs: [
		{ id: 'material', label: 'Material' },
		{ id: 'export', label: 'Export' },
	],
	enter(ctx) {
		if (!cur(ctx)) design('bricks', ctx);
		else regenerate(ctx, 0);
	},
	leave() {
		clearTimeout(local.timer);
	},
	edit,
	refreshStage: (ctx) => regenerate(ctx, 0),
	renderLeft,
	renderTab,
	status: () => 'Drag to orbit · one repeat covers 2 m, the scale Buildings use',
};
