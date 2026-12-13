// Characters workspace: bring in a rigged character (from the platform's
// avatar studio, selfie-to-3D, or any glTF rig), preview the platform's
// motion library retargeted onto it, and export an animated GLB.

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { parseClipJSON, retargetClipToObject } from '../animation-retarget.js';
import { getLoader } from './model.js';
import { renderObjectThumbnail } from './impostor.js';
import { downloadBytes, safeName } from './export.js';
import { el, fill, rangeRow, section, button, toast, progress } from './ui.js';
import { card, grid, empty, nameField, sectionLabel } from './designer.js';

const MAX_BYTES = 96 * 1048576;
const local = { key: null, root: null, m: null, mixer: null, action: null, playing: null, speed: 1, manifest: null, manifestError: null, clips: new Map(), coverage: new Map(), selected: new Set(), busy: null, filter: '' };
const cur = (ctx) => ctx.state.current.characters;

function measure(root) {
	root.updateMatrixWorld(true);
	const box = new THREE.Box3().setFromObject(root);
	const size = box.getSize(new THREE.Vector3());
	return { box, height: Math.max(0.05, size.y), radius: Math.max(size.x, size.z) / 2 };
}

async function parse(ctx, bytes) {
	const loader = await getLoader(ctx.vp.renderer);
	let gltf;
	try {
		gltf = await loader.parseAsync(bytes.slice(0), '');
	} catch (err) {
		throw new Error(`That GLB could not be read (${err?.message || 'unknown format'}).`, { cause: err });
	}
	const root = gltf.scene;
	let skinned = false;
	root.traverse((o) => {
		if (o.isSkinnedMesh) {
			skinned = true;
			o.frustumCulled = false;
		}
		if (o.isMesh) o.castShadow = o.receiveShadow = true;
	});
	if (!skinned) throw new Error('That model has no skeleton, so it cannot animate. Rig it first (try the Rig Doctor), or import it under Models instead.');
	// Stand it on the ground, centred.
	const m = measure(root);
	const c = m.box.getCenter(new THREE.Vector3());
	root.position.set(-c.x, -m.box.min.y, -c.z);
	return { root, embedded: gltf.animations || [], m: measure(root) };
}

function stopMixer() {
	local.mixer?.stopAllAction();
	local.mixer = null;
	local.action = null;
	local.playing = null;
}

async function show(ctx) {
	const c = cur(ctx);
	if (!c || ctx.state.workspace !== 'characters') return;
	const key = c.entry.id || c.entry.modelKey;
	if (local.key !== key) {
		stopMixer();
		local.clips.clear();
		local.coverage.clear();
		local.selected = new Set(c.entry.params.clips || []);
		try {
			const { root, embedded, m } = await parse(ctx, c.entry.model);
			local.root = root;
			local.m = m;
			local.key = key;
			for (const clip of embedded) {
				local.clips.set(`embedded:${clip.name}`, clip);
				local.coverage.set(`embedded:${clip.name}`, 1);
			}
		} catch (err) {
			toast(err.message || String(err), 'error');
			return;
		}
	}
	const wrapper = new THREE.Group();
	wrapper.add(local.root);
	wrapper.userData.dispose = () => wrapper.remove(local.root);
	ctx.stage.showObject(wrapper, local.m, { key, stats: `Character\n${local.m.height.toFixed(2)} m tall\n${local.clips.size} animation${local.clips.size === 1 ? '' : 's'} ready` });
	local.mixer = new THREE.AnimationMixer(local.root);
	if (local.playing) play(local.playing, ctx);
}

async function loadManifest(ctx) {
	if (local.manifest || local.manifestError) return;
	try {
		const r = await fetch('/animations/manifest.json');
		if (!r.ok) throw new Error(`The motion library answered ${r.status}.`);
		local.manifest = await r.json();
	} catch (err) {
		local.manifestError = err.message || String(err);
	}
	if (ctx.state.workspace === 'characters') ctx.renderTab();
}

/** Loads and retargets one library clip onto the current rig. */
async function clipFor(name) {
	if (local.clips.has(name)) return local.clips.get(name);
	const meta = local.manifest.find((x) => x.name === name);
	const r = await fetch(meta.url);
	if (!r.ok) throw new Error(`${meta.label} could not be downloaded (${r.status}).`);
	const source = parseClipJSON(await r.json(), meta.label || name);
	const result = retargetClipToObject(source, local.root);
	local.coverage.set(name, result.bodyCoverage ?? result.coverage);
	if (!result.clip) throw new Error(`${meta.label} cannot drive this rig: only ${Math.round((result.bodyCoverage ?? result.coverage) * 100)}% of its bones match. Check the rig in the Rig Doctor.`);
	result.clip.name = meta.label || name;
	local.clips.set(name, result.clip);
	return result.clip;
}

async function play(name, ctx) {
	if (!local.root) return;
	try {
		local.busy = name;
		ctx.renderTab();
		const clip = await clipFor(name);
		local.mixer.stopAllAction();
		local.action = local.mixer.clipAction(clip);
		local.action.timeScale = local.speed;
		local.action.reset().play();
		local.playing = name;
	} catch (err) {
		toast(err.message || String(err), 'error');
	} finally {
		local.busy = null;
		ctx.renderTab();
	}
}

async function importFile(file, ctx) {
	try {
		if (file.size > MAX_BYTES) throw new Error('That GLB is over 96 MB.');
		const bytes = await file.arrayBuffer();
		await parse(ctx, bytes);
		ctx.state.current.characters = { entry: { id: null, modelKey: crypto.randomUUID(), name: file.name.replace(/\.(glb|vrm)$/i, '').slice(0, 60) || 'Character', params: { kind: 'character', clips: [] }, seed: 1, model: bytes }, saved: false, dirty: true };
		ctx.stage.reframe();
		ctx.refresh();
		show(ctx);
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
}

async function save(ctx) {
	const c = cur(ctx);
	try {
		const thumb = local.root && local.m ? renderObjectThumbnail(ctx.vp.renderer, local.root, local.m, 160) : '';
		const stored = await ctx.saveEntry({ ...c.entry, params: { ...c.entry.params, clips: [...local.selected] } }, { thumb });
		c.entry = { ...stored, params: { ...stored.params } };
		c.saved = true;
		local.key = stored.id;
		ctx.refresh();
		toast(`${stored.name} is in your library.`, 'ok');
	} catch (err) {
		toast(`Could not save: ${err.message || err}`, 'error');
	}
}

async function exportGlb(ctx) {
	const c = cur(ctx);
	if (!c || !local.root || local.busy) return;
	try {
		local.busy = 'export';
		ctx.renderTab();
		const clips = [];
		for (const name of local.selected) clips.push(await clipFor(name));
		stopMixer();
		const bytes = new Uint8Array(await new GLTFExporter().parseAsync(local.root, { binary: true, animations: clips, onlyVisible: true }));
		local.mixer = new THREE.AnimationMixer(local.root);
		downloadBytes(bytes, `${safeName(c.entry.name)}.glb`, 'model/gltf-binary');
		toast(`Downloaded ${safeName(c.entry.name)}.glb with ${clips.length} animation${clips.length === 1 ? '' : 's'}.`, 'ok');
	} catch (err) {
		toast(`Export failed: ${err.message || err}`, 'error');
	} finally {
		local.busy = null;
		ctx.renderTab();
	}
}

function renderAnimations(host, ctx) {
	const c = cur(ctx);
	if (!c) return fill(host, empty('No character open', 'Import a rigged GLB on the left, or make one in the avatar studio first.'));
	loadManifest(ctx);
	const filter = el('input', { type: 'search', placeholder: 'Filter motions', value: local.filter, 'aria-label': 'Filter motions' });
	filter.addEventListener('input', () => {
		local.filter = filter.value;
		ctx.renderTab();
		document.querySelector('#fs-panel input[type=search]')?.focus();
	});
	const library = local.manifest ? local.manifest.filter((x) => !local.filter || (x.label || x.name).toLowerCase().includes(local.filter.toLowerCase())) : [];
	const embedded = [...local.clips.keys()].filter((k) => k.startsWith('embedded:'));
	const row = (name, label, note) => {
		const check = el('input', { type: 'checkbox', checked: local.selected.has(name), 'aria-label': `Include ${label} in the export` });
		check.addEventListener('change', () => {
			if (check.checked) local.selected.add(name);
			else local.selected.delete(name);
			c.dirty = true;
		});
		const cov = local.coverage.get(name);
		return el(
			'div',
			{ class: 'fs-pal-item fs-anim', dataset: { selected: String(local.playing === name) } },
			check,
			el('span', { class: 'fs-pal-name' }, label, el('small', { text: note || (cov != null ? `${Math.round(cov * 100)}% of bones matched` : 'retargets on play') })),
			el('span'),
			el('button', { type: 'button', class: 'fs-mini', text: local.busy === name ? 'Loading…' : local.playing === name ? 'Replay' : 'Play', onClick: () => play(name, ctx) }),
		);
	};
	fill(
		host,
		nameField(c),
		el('div', { class: 'fs-actions' }, button(c.saved ? 'Save' : 'Add to library', () => save(ctx)), c.saved ? button('Delete', async () => (await ctx.deleteEntry(ctx.findEntry(c.entry.id))) && ((c.saved = false), ctx.refresh()), { variant: 'fs-btn-danger' }) : null),
		rangeRow({ label: 'Speed', min: 0.25, max: 2, step: 0.05, value: local.speed, onInput: (v) => ((local.speed = v), local.action && (local.action.timeScale = v)) }),
		embedded.length ? section('In the file', el('div', { class: 'fs-palette' }, ...embedded.map((k) => row(k, k.slice(9), 'embedded animation')))) : null,
		section(
			'Motion library',
			el('p', { class: 'fs-note', text: 'Every clip is retargeted onto your rig in the browser. Tick the ones to bake into the exported GLB.' }),
			filter,
			local.manifestError ? el('div', { class: 'fs-callout', dataset: { tone: 'error' } }, el('strong', { text: 'The motion library did not load. ' }), local.manifestError) : null,
			!local.manifest && !local.manifestError ? progress('Loading the motion library') : null,
			el('div', { class: 'fs-palette' }, ...library.map((x) => row(x.name, x.label || x.name))),
		),
	);
}

export const characters = {
	id: 'characters',
	label: 'Characters',
	hint: 'Rigged characters with the platform motion library',
	icon: 'M12 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 15 2-8-3-2 3-4h8l3 4-3 2 2 8',
	kinds: ['character'],
	view: 'design',
	tabs: [
		{ id: 'animate', label: 'Animate' },
		{ id: 'export', label: 'Export' },
	],
	enter(ctx) {
		if (cur(ctx)) show(ctx);
		else {
			ctx.stage.clear();
			ctx.stage.stats = 'No character open';
		}
	},
	leave() {
		local.mixer?.stopAllAction();
	},
	edit(entry, ctx) {
		ctx.state.current.characters = { entry: { ...entry, params: { ...entry.params } }, saved: true };
		ctx.stage.reframe();
		ctx.refresh();
		show(ctx);
	},
	refreshStage: (ctx) => show(ctx),
	frame(dt) {
		local.mixer?.update(dt);
	},
	renderLeft(host, ctx) {
		const c = cur(ctx);
		const mine = ctx.libraryOf(['character']);
		const file = el('input', { type: 'file', accept: '.glb,.vrm,model/gltf-binary', class: 'fs-sr-only', id: 'fs-char-glb' });
		file.addEventListener('change', () => file.files[0] && importFile(file.files[0], ctx));
		fill(
			host,
			sectionLabel('Bring a character'),
			el('label', { class: 'fs-drop', for: 'fs-char-glb' }, file, el('strong', { text: 'Import a rigged GLB or VRM' }), el('span', { text: 'Mixamo, Ready-style, VRoid, Blender Rigify and three.ws avatars all retarget.' })),
			sectionLabel('Make one on three.ws'),
			el(
				'div',
				{ class: 'fs-linklist' },
				el('a', { href: '/create/studio' }, 'Avatar studio: build a character from parts'),
				el('a', { href: '/create-selfie' }, 'Selfie to 3D: a character from your photo'),
				el('a', { href: '/rig-doctor' }, 'Rig Doctor: check a rig will animate'),
				el('a', { href: '/animations' }, 'Browse the motion library'),
			),
			sectionLabel(`My characters (${mine.length})`),
			grid(
				mine.map((e) => card({ name: e.name, thumb: e.thumb, current: c?.entry.id === e.id, onClick: () => characters.edit(e, ctx) })),
				empty('None saved yet', 'Import a rigged character above and press Add to library.'),
			),
		);
	},
	renderTab(tab, host, ctx) {
		if (tab === 'export') {
			const c = cur(ctx);
			return fill(
				host,
				section(
					'Animated GLB',
					el('p', { class: 'fs-note', text: `Your character with ${local.selected.size} ticked animation${local.selected.size === 1 ? '' : 's'} baked in, ready for Unity (glTFast), Godot, Unreal, Blender or any web viewer.` }),
					local.busy === 'export' ? progress('Retargeting and exporting') : null,
					button('Download animated GLB', () => exportGlb(ctx), { variant: 'fs-btn-block', disabled: !c || !!local.busy }),
				),
				section('Sprite sheets', el('p', { class: 'fs-note', text: 'Render the playing animation as an 8-direction sprite sheet.' }), button('Open in Sprites', () => ctx.open('sprites'), { variant: 'fs-btn-ghost', disabled: !c })),
			);
		}
		return renderAnimations(host, ctx);
	},
	status: (ctx) => (cur(ctx) ? `Drag to orbit · ${local.playing ? `playing ${local.clips.get(local.playing)?.name || local.playing}` : 'pick a motion to play'}` : 'Import a rigged character on the left'),
	/** The live rig and the playing clip, for the Sprites workspace. */
	live: () => (local.root ? { root: local.root, m: local.m, clip: local.playing ? local.clips.get(local.playing) : null } : null),
};
