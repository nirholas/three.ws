// Sprites workspace: render any asset in the library (or the character
// animation playing in Characters) to icons and multi-direction sprite
// sheets for 2D games. Output is a PNG atlas plus a JSON in the
// TexturePacker "JSON Hash" layout, with one animation per direction, which
// Phaser, PixiJS and most engines read directly.

import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { buildParts, measureParts, partsToGroup, disposeParts } from './plant.js';
import { renderToPixels, pixelsToCanvas } from './impostor.js';
import { downloadBytes, safeName } from './export.js';
import { characters } from './ws-characters.js';
import { el, fill, rangeRow, selectRow, section, button, toast, progress } from './ui.js';
import { card, grid, empty, sectionLabel } from './designer.js';

const WINDS = ['S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW', 'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE'];
const MAX_ATLAS = 8192;

const local = {
	source: null, // { type: 'entry', id } | { type: 'character' }
	directions: 8,
	elevation: 30,
	size: 128,
	frames: 8,
	padding: 2,
	sheet: null, // { canvas, json, name }
	busy: null,
};

/** Direction label for direction i of n, as the asset faces on screen. */
export function directionLabel(i, n) {
	return WINDS[Math.round((i * 16) / n) % 16];
}

function sourceLabel(ctx) {
	if (!local.source) return null;
	if (local.source.type === 'character') {
		const live = characters.live();
		return live ? `${ctx.state.current.characters?.entry.name || 'Character'}${live.clip ? `: ${live.clip.name}` : ''}` : null;
	}
	return ctx.findEntry(local.source.id)?.name || null;
}

/** Builds the object to render; returns { object, m, clip, dispose }. */
async function prepare(ctx) {
	if (local.source?.type === 'character') {
		const live = characters.live();
		if (!live) throw new Error('Open a character in the Characters workspace first.');
		return { object: live.root, m: live.m, clip: live.clip, dispose: () => {} };
	}
	const entry = ctx.findEntry(local.source?.id);
	if (!entry) throw new Error('Pick an asset on the left first.');
	const a = await ctx.loadAssets(entry);
	const parts = buildParts(entry, { detail: 1, season: ctx.state.season, image: a.image, model: a.model });
	const group = partsToGroup(parts, entry.name);
	return { object: group, m: measureParts(parts), clip: null, dispose: () => disposeParts(parts) };
}

/** Renders the sheet: rows are directions, columns are animation frames. */
async function render(ctx) {
	if (local.busy) return;
	local.busy = 'Rendering…';
	ctx.renderTab();
	let prepared;
	try {
		prepared = await prepare(ctx);
		const { object, m, clip } = prepared;
		const n = local.directions;
		const frames = clip ? local.frames : 1;
		const cell = local.size;
		const pad = local.padding;
		const W = frames * (cell + pad * 2);
		const H = n * (cell + pad * 2);
		if (W > MAX_ATLAS || H > MAX_ATLAS) throw new Error(`That sheet would be ${W} x ${H} px. Lower the frame size, directions or frames to stay under ${MAX_ATLAS} px.`);

		const scene = new THREE.Scene();
		scene.add(new THREE.HemisphereLight(0xe6efff, 0x3a3428, 1.2));
		const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
		scene.add(key, key.target);
		const parent = object.parent;
		scene.add(object);
		// One orthographic frustum for every direction, sized to the bounding
		// sphere, so the asset keeps the same pixel scale in every frame.
		const center = new THREE.Vector3(0, m.height / 2, 0);
		const r = Math.hypot(m.height / 2, m.radius) * 1.04;
		const cam = new THREE.OrthographicCamera(-r, r, r, -r, 0.01, r * 8);
		const mixer = clip ? new THREE.AnimationMixer(object) : null;
		const action = clip ? mixer.clipAction(clip).play() : null;

		const atlas = document.createElement('canvas');
		atlas.width = W;
		atlas.height = H;
		const g = atlas.getContext('2d');
		const json = { frames: {}, animations: {}, meta: { app: 'three.ws Asset Studio', version: '1', image: '', format: 'RGBA8888', size: { w: W, h: H }, scale: '1', directions: n, elevationDegrees: local.elevation, frameSize: cell } };
		const elev = THREE.MathUtils.degToRad(local.elevation);
		for (let d = 0; d < n; d++) {
			const theta = (d / n) * Math.PI * 2;
			const dir = new THREE.Vector3(Math.sin(theta) * Math.cos(elev), Math.sin(elev), Math.cos(theta) * Math.cos(elev));
			cam.position.copy(center).addScaledVector(dir, r * 4);
			cam.up.set(0, 1, 0);
			if (local.elevation > 89) cam.up.set(-Math.sin(theta), 0, -Math.cos(theta));
			cam.lookAt(center);
			cam.updateMatrixWorld();
			// Key light from the viewer's upper left, the convention most 2D art follows.
			const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
			key.position.copy(center).addScaledVector(dir, r * 3).addScaledVector(right, -r * 3).add(new THREE.Vector3(0, r * 4, 0));
			key.target.position.copy(center);
			const label = directionLabel(d, n);
			json.animations[label] = [];
			for (let f = 0; f < frames; f++) {
				if (mixer) {
					mixer.setTime((f / frames) * clip.duration);
					object.updateMatrixWorld(true);
				}
				local.busy = `Rendering ${label}${frames > 1 ? `, frame ${f + 1} of ${frames}` : ''}`;
				const pixels = renderToPixels(ctx.vp.renderer, scene, cam, cell, cell);
				const x = f * (cell + pad * 2) + pad;
				const y = d * (cell + pad * 2) + pad;
				g.drawImage(pixelsToCanvas(pixels, cell, cell), x, y);
				const name = frames > 1 ? `${label}_${String(f).padStart(2, '0')}` : label;
				json.frames[name] = { frame: { x, y, w: cell, h: cell }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: cell, h: cell }, sourceSize: { w: cell, h: cell }, pivot: { x: 0.5, y: 0.5 + ((m.height / 2) * Math.cos(elev)) / (2 * r) } };
				json.animations[label].push(name);
			}
			// Yield so the progress line and the browser stay alive on big sheets.
			ctx.renderTab();
			await new Promise((res) => requestAnimationFrame(res));
		}
		if (action) {
			action.stop();
			mixer.uncacheRoot(object);
		}
		if (parent) parent.add(object);
		else scene.remove(object);
		const name = safeName(sourceLabel(ctx) || 'sprite');
		json.meta.image = `${name}.png`;
		local.sheet = { canvas: atlas, json, name, url: atlas.toDataURL('image/png') };
	} catch (err) {
		toast(err.message || String(err), 'error');
	} finally {
		prepared?.dispose();
		local.busy = null;
		ctx.renderTab();
	}
}

async function download() {
	const sheet = local.sheet;
	if (!sheet) return;
	const png = await new Promise((res, rej) => sheet.canvas.toBlob((b) => (b ? res(b) : rej(new Error('The browser could not encode the PNG.'))), 'image/png'));
	const files = { [`${sheet.name}.png`]: new Uint8Array(await png.arrayBuffer()), [`${sheet.name}.json`]: strToU8(JSON.stringify(sheet.json, null, 2)) };
	downloadBytes(zipSync(files, { level: 0 }), `${sheet.name}_sprites.zip`, 'application/zip');
	toast(`Downloaded ${sheet.name}_sprites.zip.`, 'ok');
}

export const sprites = {
	id: 'sprites',
	label: 'Sprites',
	leftTitle: 'Render what?',
	hint: 'Icons and 8-direction sprite sheets for 2D games',
	icon: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM16 14v6m-3-3h6',
	view: 'design',
	tabs: [{ id: 'sheet', label: 'Sprite sheet' }],
	enter(ctx) {
		sprites.refreshStage(ctx);
	},
	async refreshStage(ctx) {
		if (local.source?.type === 'entry') {
			const entry = ctx.findEntry(local.source.id);
			if (!entry) return;
			const a = await ctx.loadAssets(entry);
			ctx.stage.showParts(buildParts(entry, { detail: 1, season: ctx.state.season, image: a.image, model: a.model }), { key: `sprite:${entry.id}` });
		} else if (local.source?.type === 'character' && characters.live()) {
			const live = characters.live();
			const wrap = new THREE.Group();
			wrap.add(live.root);
			wrap.userData.dispose = () => wrap.remove(live.root);
			ctx.stage.showObject(wrap, live.m, { key: 'sprite:character', stats: 'Character' });
		} else {
			ctx.stage.clear();
			ctx.stage.stats = 'Pick something to render';
		}
	},
	renderLeft(host, ctx) {
		const entries = ctx.state.library.filter((e) => e.params.kind !== 'material');
		const live = characters.live();
		fill(
			host,
			live
				? el(
						'div',
						{},
						sectionLabel('Animation'),
						card({ name: `${ctx.state.current.characters?.entry.name || 'Character'}${live.clip ? `: ${live.clip.name}` : ' (no motion playing)'}`, current: local.source?.type === 'character', onClick: () => ((local.source = { type: 'character' }), (local.sheet = null), ctx.refresh(), sprites.refreshStage(ctx)) }),
					)
				: null,
			sectionLabel('Your library'),
			grid(
				entries.map((e) => card({ name: e.name, thumb: e.thumb, current: local.source?.id === e.id, onClick: () => ((local.source = { type: 'entry', id: e.id }), (local.sheet = null), ctx.refresh(), sprites.refreshStage(ctx)) })),
				empty('Nothing to render yet', 'Add plants, models, buildings or characters to your library first. Each workspace has an Add to library button.'),
			),
		);
	},
	renderTab(tab, host, ctx) {
		const label = sourceLabel(ctx);
		const isAnim = local.source?.type === 'character' && characters.live()?.clip;
		fill(
			host,
			section(
				label ? `Render ${label}` : 'Pick something on the left',
				selectRow({ label: 'Directions', options: [{ id: '1', label: '1 (icon)' }, { id: '4', label: '4' }, { id: '8', label: '8' }, { id: '16', label: '16' }], value: String(local.directions), onChange: (v) => (local.directions = Number(v)) }),
				selectRow({ label: 'Camera', options: [{ id: '0', label: 'Side view (0°)' }, { id: '30', label: 'Isometric (30°)' }, { id: '45', label: 'Three-quarter (45°)' }, { id: '60', label: 'High (60°)' }, { id: '90', label: 'Top-down (90°)' }], value: String(local.elevation), onChange: (v) => (local.elevation = Number(v)) }),
				selectRow({ label: 'Frame size', options: [64, 96, 128, 192, 256, 512].map((n) => ({ id: String(n), label: `${n} px` })), value: String(local.size), onChange: (v) => (local.size = Number(v)) }),
				isAnim ? rangeRow({ label: 'Frames per direction', min: 2, max: 32, step: 1, value: local.frames, onInput: (v) => (local.frames = v) }) : null,
				rangeRow({ label: 'Padding (px)', min: 0, max: 8, step: 1, value: local.padding, onInput: (v) => (local.padding = v) }),
				local.busy ? progress(local.busy) : null,
				button('Render sprite sheet', () => render(ctx), { variant: 'fs-btn-block', disabled: !label || !!local.busy }),
			),
			local.sheet
				? section(
						'Result',
						el('img', { class: 'fs-sheet fs-checker', src: local.sheet.url, alt: 'Rendered sprite sheet' }),
						el('p', { class: 'fs-note', text: `${local.sheet.json.meta.size.w} x ${local.sheet.json.meta.size.h} px, ${Object.keys(local.sheet.json.frames).length} frames, one animation per direction (${Object.keys(local.sheet.json.animations).join(', ')}).` }),
						button('Download PNG + JSON (.zip)', () => download(), { variant: 'fs-btn-block' }),
					)
				: null,
		);
	},
	status: () => 'Rows are directions, columns are animation frames; S faces the viewer',
};
