// Scene Studio: Nodes tab, a TSL (Three.js Shading Language) material graph
// editor for the selected object.
//
// Sibling to the vendored editor (never edits vendor/**). The graph document,
// its types and its validation live in tsl-graph-schema.js; this module owns
// what turns a graph into a real material: one `build` per node kind, the
// compile walk, and "Apply to selected object", which swaps a
// THREE.MeshStandardNodeMaterial onto the object through the vendored
// SetMaterialCommand, so Edit > Undo removes a graph exactly like any other
// material edit. The applied material keeps its graph in
// material.userData.tslGraph, so selecting the object later reopens it.
//
// The tab hosts two views of one graph: the node canvas (tsl-canvas.js, drag
// wires between typed ports) and the List view (tsl-list-view.js, the
// keyboard path). Around them: starter presets for the empty state, "Describe
// a material" (POST /api/material-graph, works with Grok), undo and redo for
// graph edits, a live preview sphere, and the material library
// (tsl-library.js). The preview and Apply need a node-material renderer; the
// preview uses WebGPURenderer, which falls back to WebGL 2 by itself.

import {
	Color, TextureLoader, SRGBColorSpace,
	Scene, PerspectiveCamera, DirectionalLight, Mesh, SphereGeometry, MeshStandardMaterial,
} from 'three';
import { UIElement } from './vendor/js/libs/ui.js';
import { SetMaterialCommand } from './vendor/js/commands/SetMaterialCommand.js';
import { toast, toastError } from '../shared/toast.js';
import {
	NODE_KINDS, OUTPUT_SLOTS, emptyGraph, migrateGraph, resolveTypes, topoOrder, validateGraph,
} from './tsl-graph-schema.js';
import { addNode, autoLayout, createTslCanvas, needsLayout, setParam } from './tsl-canvas.js';
import { createTslListView } from './tsl-list-view.js';
import { createTslLibrary } from './tsl-library.js';
import { PRESETS, presetGraph } from './tsl-presets.js';
import { ensureTslStyles } from './tsl-styles.js';

const DRAFT_KEY = 'tws-scene-tsl-graph';
const VIEW_KEY = 'tws-scene-tsl-view';
const HISTORY_MAX = 60;
const BUILD_ENDPOINT = '/api/material-graph';
export const GRAPH_EVENT = 'tws:tsl-graph';

// ── Compile ─────────────────────────────────────────────────────────────

const COMPONENTS = { x: 'x', y: 'y', z: 'z', w: 'w' };

/** A literal of the same type as an input, so math on vectors never mixes sizes in the shader. */
function lit(tsl, value, type) {
	if (type === 'vec2') return tsl.vec2(value);
	if (type === 'vec3' || type === 'color') return tsl.vec3(value);
	return tsl.float(value);
}

/**
 * One builder per node kind: (tsl, inputs, params, ctx, inputTypes) -> TSL node.
 * Every input arrives already resolved (a texture sample as its RGB unless the
 * node reads channels), every param already validated by the schema.
 */
const BUILDERS = {
	uv: (t) => t.uv(),
	time: (t) => t.time,
	positionWorld: (t) => t.positionWorld,
	positionLocal: (t) => t.positionLocal,
	normalWorld: (t) => t.normalWorld,
	cameraPosition: (t) => t.cameraPosition,
	float: (t, _i, p) => t.float(p.value),
	vec2: (t, _i, p) => t.vec2(p.x, p.y),
	vec3: (t, _i, p) => t.vec3(p.x, p.y, p.z),
	color: (t, _i, p) => t.color(new Color(p.hex)),
	texture: (t, i, p, ctx) => t.texture(ctx.getTexture(p.image), i.uv ?? t.uv()),
	add: (t, i) => i.a.add(i.b),
	sub: (t, i) => i.a.sub(i.b),
	mul: (t, i) => i.a.mul(i.b),
	div: (t, i) => i.a.div(i.b),
	mix: (t, i) => t.mix(i.a, i.b, i.t),
	max: (t, i) => t.max(i.a, i.b),
	min: (t, i) => t.min(i.a, i.b),
	dot: (t, i) => t.dot(i.a, i.b),
	length: (t, i) => t.length(i.a),
	clamp: (t, i, p, _c, ty) => t.clamp(i.a, lit(t, p.min, ty.a), lit(t, p.max, ty.a)),
	oneMinus: (t, i) => t.oneMinus(i.a),
	abs: (t, i) => t.abs(i.a),
	fract: (t, i) => t.fract(i.a),
	sin: (t, i) => t.sin(i.a),
	cos: (t, i) => t.cos(i.a),
	pow: (t, i, p, _c, ty) => t.pow(i.a, lit(t, p.exponent, ty.a)),
	smoothstep: (t, i, p, _c, ty) => t.smoothstep(lit(t, p.edge0, ty.a), lit(t, p.edge1, ty.a), i.a),
	step: (t, i, p, _c, ty) => t.step(lit(t, p.edge, ty.a), i.a),
	channel: (t, i, p) => i.a[COMPONENTS[p.component]],
	noise: (t, i, p) => t.mx_noise_float(i.p.mul(p.scale)).mul(0.5).add(0.5),
	fractalNoise: (t, i, p) => t.mx_fractal_noise_float(i.p.mul(p.scale), Math.round(p.octaves)).mul(0.5).add(0.5).clamp(0, 1),
	triplanarNoise: (t, _i, p) => {
		const w = t.pow(t.abs(t.normalWorld), t.vec3(p.sharpness));
		const weights = w.div(w.x.add(w.y).add(w.z));
		const pos = t.positionWorld.mul(p.scale);
		const sample = (v) => t.mx_noise_float(v);
		return sample(pos.yz).mul(weights.x).add(sample(pos.xz).mul(weights.y)).add(sample(pos.xy).mul(weights.z)).mul(0.5).add(0.5);
	},
};

export class GraphCompileError extends Error {}

/**
 * Compile a validated graph into the TSL nodes for each wired output slot.
 * @returns {Record<string, object>} slot key -> TSL node
 */
export function compileGraph(tsl, ctx, graph) {
	const check = validateGraph(graph);
	if (!check.ok) throw new GraphCompileError(check.errors[0].message);
	const types = resolveTypes(graph);
	const byId = new Map(graph.nodes.map((n) => [n.id, n]));
	const built = new Map();
	const read = (srcId, keepTexture) => {
		const value = built.get(srcId);
		return types.get(srcId) === 'texture' && !keepTexture ? value.rgb : value;
	};
	for (const id of topoOrder(graph)) {
		const node = byId.get(id);
		const def = NODE_KINDS[node.kind];
		const inputs = {};
		const inputTypes = {};
		for (const port of def.inputs) {
			const src = node.inputs[port.key];
			if (!src) continue;
			const keep = node.kind === 'channel';
			inputs[port.key] = read(src, keep);
			const t = types.get(src);
			inputTypes[port.key] = t === 'texture' && !keep ? 'color' : t;
		}
		built.set(id, BUILDERS[node.kind](tsl, inputs, node.params, ctx, inputTypes));
	}
	const out = {};
	for (const slot of OUTPUT_SLOTS) {
		const src = graph.outputs[slot.key];
		if (src) out[slot.key] = read(src, false);
	}
	return out;
}

const textureCache = new Map(); // image URL -> THREE.Texture, so re-applying never reloads

async function loadTexture(url) {
	if (textureCache.has(url)) return textureCache.get(url);
	const texture = await new TextureLoader().loadAsync(url);
	texture.colorSpace = SRGBColorSpace;
	textureCache.set(url, texture);
	return texture;
}

/** Build a MeshStandardNodeMaterial from a graph (throws GraphCompileError on an invalid graph). */
export async function compileGraphMaterial(graph) {
	const tsl = await import('three/tsl');
	// The compile walk is synchronous, so every image a texture node names is
	// loaded into the cache first.
	const images = graph.nodes.filter((n) => n.kind === 'texture' && n.params.image).map((n) => n.params.image);
	await Promise.all([...new Set(images)].map(loadTexture));
	const compiled = compileGraph(tsl, { getTexture: (url) => textureCache.get(url) }, graph);
	const { MeshStandardNodeMaterial } = await import('three/webgpu');
	const material = new MeshStandardNodeMaterial();
	for (const [slot, node] of Object.entries(compiled)) material[slot] = node;
	if (graph.outputs.opacityNode) material.transparent = true;
	material.userData.tslGraph = JSON.parse(JSON.stringify(graph));
	// The TSL nodes override these when drawing; GLTFExporter (Export, Share)
	// reads only these, so they carry the graph's own constants.
	applyPlainFactors(material, graph);
	material.toJSON = (meta) => standInMaterial(material).toJSON(meta);
	return material;
}

/** The nearest constant of `kind` upstream of `id`, breadth first. */
function nearestConstant(graph, id, kind) {
	const byId = new Map(graph.nodes.map((n) => [n.id, n]));
	const seen = new Set();
	const queue = id ? [id] : [];
	while (queue.length) {
		const node = byId.get(queue.shift());
		if (!node || seen.has(node.id)) continue;
		seen.add(node.id);
		if (node.kind === kind) return node;
		queue.push(...Object.values(node.inputs || {}).filter(Boolean));
	}
	return null;
}

/**
 * What a node material saves as: a plain MeshStandardMaterial (same uuid and
 * name) carrying the graph in userData.tslGraph. THREE.ObjectLoader cannot
 * parse a node material, so the editor's autosave, scene JSON and history
 * all store this, and restoreNodeMaterials compiles the graph again on load.
 * The plain factors come from the graph's own constants, so a reader that
 * never compiles TSL still gets a sensible PBR material.
 */
function standInMaterial(material) {
	const graph = material.userData.tslGraph;
	const plain = new MeshStandardMaterial();
	plain.uuid = material.uuid;
	plain.name = material.name;
	plain.side = material.side;
	plain.transparent = material.transparent;
	plain.userData = JSON.parse(JSON.stringify(material.userData));
	applyPlainFactors(plain, graph);
	return plain;
}

/**
 * Plain PBR factors from the graph's constants, for readers that never compile
 * TSL: the nearest colour upstream of Base color and Emissive, and Roughness
 * or Metalness when wired straight to a number.
 */
function applyPlainFactors(target, graph) {
	const base = nearestConstant(graph, graph.outputs.colorNode, 'color');
	if (base) target.color.set(base.params.hex);
	const glow = nearestConstant(graph, graph.outputs.emissiveNode, 'color');
	if (glow) target.emissive.set(glow.params.hex);
	const byId = new Map(graph.nodes.map((n) => [n.id, n]));
	for (const [slot, key] of [['roughnessNode', 'roughness'], ['metalnessNode', 'metalness']]) {
		const node = byId.get(graph.outputs[slot]);
		if (node?.kind === 'float') target[key] = Math.min(1, Math.max(0, node.params.value));
	}
}

/**
 * Compile every saved graph in the scene back into a live node material: the
 * load half of standInMaterial. Runs after autosave restores a scene, a scene
 * file is opened, or a collaborator's scene arrives. It is loading, not an
 * edit, so it writes no undo history. A graph that fails to compile (a texture
 * whose image is gone) keeps its plain stand-in, is reported to `onError`,
 * and does not stop the rest. Materials whose uuid is in `skip` are left as
 * they are. Resolves to the number restored.
 */
export async function restoreNodeMaterials(editor, { onError, skip } = {}) {
	const found = [];
	editor.scene.traverse((object) => {
		const list = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
		list.forEach((material, i) => {
			if (!material.isNodeMaterial && material.userData?.tslGraph && !skip?.has(material.uuid)) found.push({ object, slot: Array.isArray(object.material) ? i : -1, material });
		});
	});
	if (!found.length) return 0;
	await ensureNodeRenderer(editor);
	let restored = 0;
	for (const { object, slot, material } of found) {
		const graph = migrateGraph(material.userData.tslGraph);
		if (!validateGraph(graph).ok) continue;
		let live;
		try {
			live = await compileGraphMaterial(graph);
		} catch (err) {
			onError?.(object, err, material);
			continue;
		}
		live.uuid = material.uuid;
		live.name = material.name;
		editor.setObjectMaterial(object, slot, live);
		editor.signals.materialChanged.dispatch(object, slot);
		material.dispose();
		restored++;
	}
	return restored;
}

const NODE_RENDERER = 'WebGPURenderer';

/**
 * Node materials only draw on three.js's WebGPURenderer (which runs on WebGPU,
 * or on its own WebGL 2 backend where WebGPU is missing). The editor's
 * viewport starts on the classic WebGLRenderer, which throws compiling a node
 * material, so before the first apply this flips the vendored Project >
 * Renderer select to WebGPU, the same change a visitor makes by hand: the
 * vendored panel rebuilds the viewport renderer and remembers the choice.
 * Resolves true when it had to switch.
 */
export async function ensureNodeRenderer(editor) {
	if (editor.config.getKey('project/renderer/type') === NODE_RENDERER) return false;
	const select = [...document.querySelectorAll('select')].find((el) => el.querySelector(`option[value="${NODE_RENDERER}"]`));
	if (!select) throw new Error('Switch Project > Renderer to WebGPU to use node materials.');
	const created = new Promise((resolve) => {
		const once = (renderer) => {
			editor.signals.rendererCreated.remove(once);
			resolve(renderer);
		};
		editor.signals.rendererCreated.add(once);
	});
	select.value = NODE_RENDERER;
	select.dispatchEvent(new Event('change'));
	const renderer = await created;
	if (!renderer.isWebGPURenderer) throw new Error('This browser cannot start the WebGPU renderer that node materials need (no WebGPU or WebGL 2).');
	return true;
}

/**
 * Compile a graph and put it on `object` as one undoable editor command.
 * Shared by the Nodes tab, its library, and the Agent tab's build_material tool.
 */
export async function applyGraphToObject(editor, object, graph, name) {
	if (await ensureNodeRenderer(editor)) {
		toast('The viewport now uses the WebGPU renderer (Project > Renderer), which node materials need.', { duration: 4000 });
	}
	const material = await compileGraphMaterial(graph);
	material.name = name || `Node material (${object.name || object.type})`;
	editor.execute(new SetMaterialCommand(editor, object, material, -1), 'Apply node material');
	return material;
}

/**
 * POST /api/material-graph: a validated graph from a description. Throws an
 * Error carrying the HTTP `status` (and the validator's `errors` on a 422);
 * a network failure throws without a status. Shared with the Agent tab.
 */
export async function requestMaterialGraph(prompt, baseGraph) {
	const res = await fetch(BUILD_ENDPOINT, {
		method: 'POST',
		credentials: 'same-origin',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt, ...(baseGraph ? { base_graph: baseGraph } : {}) }),
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw Object.assign(new Error(data.message || `The server answered HTTP ${res.status}.`), { status: res.status, errors: data.errors });
	return { ...data, graph: migrateGraph(data.graph) };
}

// ── Preview ─────────────────────────────────────────────────────────────

/**
 * The preview stage: a sphere in a neutral studio room. The room is an
 * environment map (RoomEnvironment through PMREMGenerator, as the editor's own
 * viewport does), so metals and glossy surfaces show reflections instead of
 * going black away from the one key light. Shared with
 * scripts/material-graph-render.mjs so the evaluation renders match the panel.
 */
export async function createPreviewStage(renderer) {
	const { PMREMGenerator } = await import('three/webgpu');
	const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
	const scene = new Scene();
	const pmrem = new PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	pmrem.dispose();
	const camera = new PerspectiveCamera(45, 1, 0.1, 10);
	camera.position.set(0, 0, 2.4);
	const key = new DirectionalLight(0xffffff, 1.4);
	key.position.set(2, 3, 4);
	scene.add(key);
	const mesh = new Mesh(new SphereGeometry(0.85, 64, 64), new MeshStandardMaterial());
	scene.add(mesh);
	return { scene, camera, mesh };
}

/** One lit sphere wearing the live material. capture() returns a PNG of the next frame. */
async function startPreview(canvas) {
	const { WebGPURenderer } = await import('three/webgpu');
	const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true });
	await renderer.init();
	renderer.setSize(canvas.width, canvas.height, false);
	const { scene, camera, mesh } = await createPreviewStage(renderer);
	const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	let stopped = false;
	let waiters = [];
	renderer.setAnimationLoop(() => {
		if (stopped) return;
		if (!reduceMotion) mesh.rotation.y += 0.01;
		renderer.render(scene, camera);
		if (waiters.length) {
			// Read the canvas in the same task as the render, before the buffer is presented.
			const url = canvas.toDataURL('image/png');
			waiters.forEach((resolve) => resolve(url.length > 100 ? url : null));
			waiters = [];
		}
	});
	return {
		setMaterial(material) {
			mesh.material.dispose();
			mesh.material = material;
		},
		capture: () => new Promise((resolve) => waiters.push(resolve)),
		backend: renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2',
		stop() {
			stopped = true;
			renderer.setAnimationLoop(null);
		},
	};
}

// ── Panel ───────────────────────────────────────────────────────────────

function readDraft() {
	try {
		const raw = localStorage.getItem(DRAFT_KEY);
		return raw ? migrateGraph(JSON.parse(raw)) : null;
	} catch {
		return null;
	}
}

function kindOptions() {
	const groups = new Map();
	for (const [key, def] of Object.entries(NODE_KINDS)) {
		if (!groups.has(def.group)) groups.set(def.group, []);
		groups.get(def.group).push(`<option value="${key}" title="${def.summary}">${def.label}</option>`);
	}
	return [...groups].map(([g, opts]) => `<optgroup label="${g}">${opts.join('')}</optgroup>`).join('');
}

const PROVIDER_LABEL = { xai: 'Grok' };

/**
 * Builds the Nodes tab's panel: sidebar.addTab('nodes', 'Nodes', panel).
 * @param {import('./vendor/js/Editor.js').Editor} editor
 */
export function createTslEditorPanel(editor) {
	ensureTslStyles();

	let graph = readDraft() || emptyGraph();
	if (needsLayout(graph)) graph = autoLayout(graph);
	const history = { past: [], future: [] };
	let view = localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'canvas';
	let preview = null;
	let previewStarting = null;
	let building = false;

	const root = document.createElement('div');
	root.className = 'tws-tsl-panel';
	// Material words ("Base color") are not glossary terms here (public/glossary.js).
	root.dataset.noGlossary = '';
	root.innerHTML = `
		<p class="tsl-intro">Build a material from nodes, then apply it to the selected object. Drag from a port to wire it; colours show each wire's type.</p>
		<form class="tsl-describe" novalidate>
			<label class="tsl-field"><span>Describe a material</span>
				<textarea name="prompt" rows="2" maxlength="600" placeholder="Rusty iron with orange flakes" aria-describedby="tsl-describe-hint"></textarea></label>
			<div class="tsl-row">
				<button type="submit" class="tsl-btn tsl-btn-primary tsl-describe-btn">Build graph</button>
				<label class="tsl-check"><input type="checkbox" name="edit"> Edit the current graph</label>
			</div>
			<p class="tsl-hint" id="tsl-describe-hint">Works with Grok. Every graph is checked before it loads, and you can edit it after.</p>
			<p class="tsl-describe-status" role="status" aria-live="polite"></p>
		</form>
		<div class="tsl-stage">
			<div class="tsl-toolbar" role="toolbar" aria-label="Graph tools">
				<div class="tsl-seg" role="group" aria-label="View">
					<button type="button" class="tsl-btn" data-view="canvas" aria-pressed="true">Canvas</button>
					<button type="button" class="tsl-btn" data-view="list" aria-pressed="false">List</button>
				</div>
				<label class="tsl-visually-hidden" for="tsl-kind">Node kind</label>
				<select id="tsl-kind" class="tsl-kind">${kindOptions()}</select>
				<button type="button" class="tsl-btn" data-act="add" title="Add node">Add</button>
				<span class="tsl-toolbar-gap"></span>
				<button type="button" class="tsl-btn tsl-btn-icon" data-act="undo" aria-label="Undo graph edit" title="Undo (Ctrl+Z)">\u21b6</button>
				<button type="button" class="tsl-btn tsl-btn-icon" data-act="redo" aria-label="Redo graph edit" title="Redo (Ctrl+Shift+Z)">\u21b7</button>
				<span class="tsl-canvas-only">
					<button type="button" class="tsl-btn tsl-btn-icon" data-act="zoom-out" aria-label="Zoom out">\u2212</button>
					<button type="button" class="tsl-btn tsl-btn-icon" data-act="zoom-in" aria-label="Zoom in">+</button>
					<button type="button" class="tsl-btn" data-act="fit" title="Fit graph (F)">Fit</button>
					<button type="button" class="tsl-btn" data-act="layout" title="Arrange nodes left to right">Tidy</button>
					<button type="button" class="tsl-btn" data-act="expand" aria-pressed="false" title="Larger canvas (Esc to close)">Expand</button>
				</span>
				<button type="button" class="tsl-btn" data-act="clear" title="Remove every node">Clear</button>
			</div>
			<div class="tsl-views">
				<div class="tsl-canvas-host"></div>
				<div class="tsl-list-host" hidden></div>
				<div class="tsl-empty" hidden>
					<h4>Start from a preset</h4>
					<div class="tsl-presets">${PRESETS.map((p) => `
						<button type="button" class="tsl-preset" data-preset="${p.key}">
							<span class="tsl-swatch" style="background:${p.swatch}" aria-hidden="true"></span>
							<span class="tsl-preset-text"><strong>${p.name}</strong><span>${p.description}</span></span>
						</button>`).join('')}
					</div>
					<p class="tsl-hint">Or add nodes from the toolbar, or describe a material above.</p>
				</div>
				<div class="tsl-building" hidden aria-hidden="true"><span></span><span></span><span></span></div>
			</div>
			<p class="tsl-help tsl-canvas-only">Drag empty space to pan, Ctrl+wheel to zoom, Shift+drag to box-select, Delete to remove. Grab a wired input to move or drop its wire.</p>
		</div>
		<p class="tsl-issue" role="alert" hidden></p>
		<div class="tsl-apply-row">
			<div class="tsl-preview"><canvas width="128" height="128" aria-label="Material preview"></canvas><p class="tsl-preview-msg">Wire an output to see the preview.</p></div>
			<div class="tsl-apply-side">
				<button type="button" class="tsl-btn tsl-btn-primary tsl-apply">Apply to selected object</button>
				<p class="tsl-target"></p>
				<button type="button" class="tsl-btn tsl-load-object" hidden>Edit this object's graph</button>
			</div>
		</div>
		<section class="tsl-library-host"></section>
	`;

	const $ = (s) => root.querySelector(s);
	const stage = $('.tsl-stage');
	const canvasHost = $('.tsl-canvas-host');
	const listHost = $('.tsl-list-host');
	const emptyEl = $('.tsl-empty');
	const issueEl = $('.tsl-issue');
	const applyBtn = $('.tsl-apply');
	const targetEl = $('.tsl-target');
	const loadObjectBtn = $('.tsl-load-object');
	const previewCanvas = $('.tsl-preview canvas');
	const previewMsg = $('.tsl-preview-msg');
	const describe = $('.tsl-describe');
	const describeStatus = $('.tsl-describe-status');
	const buildingEl = $('.tsl-building');

	const notify = (message, kind = 'ok') => (kind === 'error' ? toastError(message, { duration: 6000 }) : toast(message, { variant: 'success', duration: 2500 }));

	function onImage(id, file) {
		if (file.size > 1_000_000) return notify('Use an image under 1 MB for a texture node.', 'error');
		const reader = new FileReader();
		reader.onload = () => commit(setParam(graph, id, 'image', reader.result), 'Set texture image');
		reader.onerror = () => notify('Could not read that image file.', 'error');
		reader.readAsDataURL(file);
	}

	const canvas = createTslCanvas(canvasHost, {
		getGraph: () => graph,
		commit: (next, label) => commit(next, label),
		onError: (m) => notify(m, 'error'),
		onImage,
	});
	const list = createTslListView(listHost, { getGraph: () => graph, commit: (next, label) => commit(next, label), onError: (m) => notify(m, 'error'), onImage });
	const library = createTslLibrary($('.tsl-library-host'), {
		getGraph: () => graph,
		check: () => validateGraph(graph),
		loadGraph: (next, label) => load(next, label),
		applyGraph: (g, name) => applyToSelected(g, name),
		canApply: () => Boolean(editor.selected),
		captureThumbnail: async () => {
			await refreshPreview();
			return preview ? preview.capture() : null;
		},
		notify,
	});

	// ── State ──
	let draftTimer = null;
	function saveDraft() {
		clearTimeout(draftTimer);
		draftTimer = setTimeout(() => {
			try {
				localStorage.setItem(DRAFT_KEY, JSON.stringify(graph));
			} catch {
				// Storage full (large texture images): the graph stays in memory and in the library.
			}
		}, 300);
	}

	function commit(next, label) {
		if (next === graph) return;
		history.past.push(graph);
		if (history.past.length > HISTORY_MAX) history.past.shift();
		history.future = [];
		graph = next;
		changed(label);
	}

	/** Replace the whole graph (preset, prompt, library, paste), laid out if it came without positions. */
	function load(next, label) {
		commit(needsLayout(next) ? autoLayout(next) : next, label);
		requestAnimationFrame(() => canvas.fit());
	}

	function undo() {
		if (!history.past.length) return;
		history.future.push(graph);
		graph = history.past.pop();
		changed('Undo');
	}
	function redo() {
		if (!history.future.length) return;
		history.past.push(graph);
		graph = history.future.pop();
		changed('Redo');
	}

	function changed() {
		saveDraft();
		render();
		schedulePreview();
	}

	function render() {
		const empty = graph.nodes.length === 0;
		const check = validateGraph(graph);
		canvasHost.hidden = view !== 'canvas';
		listHost.hidden = view !== 'list';
		emptyEl.hidden = !empty;
		stage.dataset.view = view;
		for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
		if (view === 'canvas') canvas.render();
		else list.render();
		canvas.setIssues(check.ok ? [] : check.errors);
		$('[data-act="undo"]').disabled = !history.past.length;
		$('[data-act="redo"]').disabled = !history.future.length;
		$('[data-act="clear"]').disabled = empty;
		describe.edit.disabled = empty || graph.nodes.some((n) => n.kind === 'texture');
		if (describe.edit.disabled) describe.edit.checked = false;
		issueEl.hidden = empty || check.ok;
		issueEl.textContent = check.ok ? '' : check.errors[0].message;
		syncTarget(check);
	}

	function syncTarget(check = validateGraph(graph)) {
		const object = editor.selected;
		const ownGraph = object?.material?.userData?.tslGraph;
		loadObjectBtn.hidden = !ownGraph;
		if (!object) targetEl.textContent = 'Select an object in the scene to apply this material.';
		else if (!object.isMesh) targetEl.textContent = `${object.name || object.type} has no surface to paint. Select a mesh.`;
		else targetEl.textContent = `Applies to: ${object.name || object.type}`;
		applyBtn.disabled = !object?.isMesh || !check.ok;
		applyBtn.title = !check.ok && graph.nodes.length ? check.errors[0].message : '';
	}

	// ── Preview ──
	let previewTimer = null;
	function schedulePreview() {
		clearTimeout(previewTimer);
		previewTimer = setTimeout(refreshPreview, 250);
	}
	async function refreshPreview() {
		const check = validateGraph(graph);
		if (!check.ok) {
			previewMsg.hidden = false;
			previewMsg.textContent = graph.nodes.length ? 'Fix the graph to see the preview.' : 'Wire an output to see the preview.';
			return;
		}
		let material;
		try {
			material = await compileGraphMaterial(graph);
		} catch (err) {
			previewMsg.hidden = false;
			previewMsg.textContent = err.message || 'This graph does not compile.';
			return;
		}
		try {
			if (!preview) {
				previewStarting ||= startPreview(previewCanvas);
				preview = await previewStarting;
			}
			preview.setMaterial(material);
			previewMsg.hidden = true;
			previewCanvas.title = `Preview (${preview.backend})`;
		} catch {
			previewStarting = null;
			previewMsg.hidden = false;
			previewMsg.textContent = 'This browser cannot draw node materials (no WebGPU or WebGL 2).';
		}
	}

	// ── Apply ──
	async function applyToSelected(g, name) {
		const object = editor.selected;
		if (!object?.isMesh) {
			notify('Select a mesh in the scene first.', 'error');
			return;
		}
		try {
			await applyGraphToObject(editor, object, g, name);
			notify(`Applied ${name ? `"${name}"` : 'the material'} to ${object.name || object.type}. Edit > Undo reverts it.`);
		} catch (err) {
			notify(`Could not apply the material: ${err.message}`, 'error');
		}
		syncTarget();
	}

	applyBtn.addEventListener('click', async () => {
		applyBtn.disabled = true;
		await applyToSelected(graph);
		syncTarget();
	});
	loadObjectBtn.addEventListener('click', () => {
		const own = editor.selected?.material?.userData?.tslGraph;
		if (own) load(migrateGraph(own), "Load object's graph");
	});

	// ── Toolbar ──
	root.querySelector('.tsl-toolbar').addEventListener('click', (ev) => {
		const btn = ev.target.closest('button');
		if (!btn) return;
		if (btn.dataset.view) {
			view = btn.dataset.view;
			try {
				localStorage.setItem(VIEW_KEY, view);
			} catch {
				// Private mode: the choice lasts for this visit.
			}
			if (view !== 'canvas') setExpanded(false);
			render();
			if (view === 'canvas') requestAnimationFrame(() => canvas.fit());
			return;
		}
		const act = btn.dataset.act;
		if (act === 'add') {
			const kind = $('.tsl-kind').value;
			const res = addNode(graph, kind, view === 'canvas' ? canvas.centerPoint() : nextListSpot());
			commit(res.graph, `Add ${NODE_KINDS[kind].label}`);
			if (view === 'canvas') canvas.focusNode(res.id);
			else listHost.querySelector(`.tsl-list-node[data-id="${CSS.escape(res.id)}"] select, .tsl-list-node[data-id="${CSS.escape(res.id)}"] input`)?.focus();
		} else if (act === 'undo') undo();
		else if (act === 'redo') redo();
		else if (act === 'zoom-in') canvas.zoomIn();
		else if (act === 'zoom-out') canvas.zoomOut();
		else if (act === 'fit') canvas.fit();
		else if (act === 'layout') {
			commit(autoLayout(graph), 'Tidy layout');
			requestAnimationFrame(() => canvas.fit());
		} else if (act === 'expand') setExpanded(!stage.classList.contains('is-expanded'));
		else if (act === 'clear') commit(emptyGraph(), 'Clear graph');
	});

	function nextListSpot() {
		const maxY = Math.max(-140, ...graph.nodes.map((n) => n.y || 0));
		return { x: 0, y: maxY + 140 };
	}

	function setExpanded(on) {
		stage.classList.toggle('is-expanded', on);
		$('[data-act="expand"]').setAttribute('aria-pressed', String(on));
		$('[data-act="expand"]').textContent = on ? 'Close' : 'Expand';
		requestAnimationFrame(() => canvas.fit());
	}

	emptyEl.addEventListener('click', (ev) => {
		const btn = ev.target.closest('[data-preset]');
		if (!btn) return;
		const preset = PRESETS.find((p) => p.key === btn.dataset.preset);
		load(presetGraph(preset.key), `Load preset ${preset.name}`);
	});

	// Keys typed in this panel belong to it: the vendored editor's document-wide
	// shortcuts (Delete removes the selected object, W/E/R switch gizmos) must
	// not fire while someone edits a graph. Ctrl+Z here undoes graph edits.
	root.addEventListener('keydown', (ev) => {
		ev.stopPropagation();
		const mod = ev.metaKey || ev.ctrlKey;
		const inField = ev.target.closest('input, textarea, select');
		if (ev.key === 'Escape' && stage.classList.contains('is-expanded')) {
			setExpanded(false);
			return;
		}
		if (inField || !mod) return;
		const key = ev.key.toLowerCase();
		if (key === 'z' && !ev.shiftKey) {
			ev.preventDefault();
			undo();
		} else if ((key === 'z' && ev.shiftKey) || key === 'y') {
			ev.preventDefault();
			redo();
		}
	});

	// ── Describe a material ──
	describe.addEventListener('submit', async (ev) => {
		ev.preventDefault();
		if (building) return;
		const prompt = describe.prompt.value.trim();
		if (prompt.length < 3) {
			describeStatus.textContent = 'Describe the material in a few words first.';
			describe.prompt.focus();
			return;
		}
		building = true;
		const btn = $('.tsl-describe-btn');
		btn.disabled = true;
		btn.textContent = 'Building...';
		buildingEl.hidden = false;
		describeStatus.textContent = 'Asking the model for a graph. This takes a few seconds.';
		describeStatus.classList.remove('is-error');
		try {
			const data = await requestMaterialGraph(prompt, describe.edit.checked ? graph : null);
			load(data.graph, `Build "${prompt.slice(0, 40)}"`);
			const who = `${PROVIDER_LABEL[data.provider] || 'a free model'}${data.key_source === 'user' ? ' on your own key' : ''}`;
			const keyNote = data.grok_fallback_key === 'user' ? ` Grok could not use your saved key (${data.grok_fallback === 'auth_failed' ? 'xAI refused it; check it on your Account page' : data.grok_fallback.replace(/_/g, ' ')}).` : '';
			describeStatus.textContent = `Built ${data.graph.nodes.length} nodes with ${who}${data.repaired ? ' (fixed after one check)' : ''}. Edit anything, then apply.${keyNote}`;
		} catch (err) {
			describeStatus.classList.add('is-error');
			if (err.status === 401) {
				describeStatus.innerHTML = `Sign in to build materials by prompt. <a href="/login?next=${encodeURIComponent(location.pathname + location.search)}">Sign in</a>`;
			} else if (err.status === 404) {
				describeStatus.textContent = 'Materials by prompt are not available on this server yet. Start from a preset instead.';
			} else if (err.status === 422) {
				describeStatus.textContent = `${err.message}${err.errors?.[0] ? ` First problem: ${err.errors[0].message}` : ''}`;
			} else {
				describeStatus.textContent = err.status ? err.message : 'Could not reach the server. Check your connection and try again.';
			}
		} finally {
			building = false;
			btn.disabled = false;
			btn.textContent = 'Build graph';
			buildingEl.hidden = true;
		}
	});

	// The Agent tab (agent-tab.js) builds and applies graphs too; show its graph here.
	window.addEventListener(GRAPH_EVENT, (ev) => {
		if (ev.detail?.graph) load(migrateGraph(ev.detail.graph), ev.detail.label || 'Load graph from agent');
	});

	editor.signals.objectSelected.add(() => {
		syncTarget();
		library.render();
	});

	// A scene restored by autosave, opened from a file or sent by a
	// collaborator holds node materials as plain stand-ins; compile them back.
	let restoring = null;
	const unrestorable = new Set(); // tried once and failed: say so once, not on every scene change
	const restoreSaved = () => {
		restoring ||= restoreNodeMaterials(editor, {
			skip: unrestorable,
			onError: (object, err, material) => {
				unrestorable.add(material.uuid);
				notify(`${object.name || object.type} keeps a plain material: its node graph could not be rebuilt (${err.message}).`, 'error');
			},
		})
			.then((n) => n && syncTarget())
			.catch((err) => notify(`Could not restore a saved node material: ${err.message}`, 'error'))
			.finally(() => {
				restoring = null;
			});
	};
	editor.signals.sceneGraphChanged.add(restoreSaved);
	restoreSaved();

	render();
	schedulePreview();
	library.refresh();
	// The panel mounts hidden (the Scene tab is selected first); fit once it has a size.
	const fitWhenVisible = new IntersectionObserver((entries) => {
		if (entries.some((e) => e.isIntersecting)) {
			canvas.fit();
			fitWhenVisible.disconnect();
		}
	});
	fitWhenVisible.observe(canvasHost);

	return new UIElement(root);
}
