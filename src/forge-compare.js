/**
 * Side-by-side compare for two forge generations.
 *
 * The forge can produce the same prompt on several different engines, and the
 * only honest way to tell whether "TRELLIS or Hunyuan3D?" matters for a given
 * subject is to look at both meshes from the same camera. This module adds
 * that: a compare mode over the "Your creations" gallery, a two-pane viewer
 * with the same light on both sides, a linked camera (angle and zoom) that can
 * be unlinked, the facts that explain a difference (engine, options, time,
 * triangles, file size, bounds), and a way to pick the winner.
 *
 * Scale is normalised on purpose: each model is framed to fill its own pane,
 * because generators emit arbitrary units and a true-scale view would often
 * show one model as a speck. The dialog says so, and lists real bounds.
 *
 * It owns no data. `forge.js` hands it the creation rows it already fetched
 * from /api/forge-gallery, and hands back a click when a card is picked while
 * compare mode is active. Nothing here fabricates a model, a label, or an
 * engine name: a row with no `glb_url` is never offered for comparison.
 */

import { ensureModelViewer } from './shared/model-viewer-loader.js';
import './forge-compare.css';

// The <body> class a full-screen dialog sets so the shared corner stack and the
// walk companion step aside (public/corner-stack.js MODAL_CLASS).
const CORNER_MODAL_CLASS = 'tws-modal-open';

/**
 * Normalise a prompt for grouping.
 *
 * Two generations count as "the same prompt" when the text matches after case
 * and whitespace are ignored. This is deliberately strict: a near-match is a
 * different prompt, and claiming otherwise would make the engine comparison
 * dishonest.
 */
function promptKey(text) {
	return String(text || '')
		.trim()
		.toLowerCase()
		.replace(/\s+/g, ' ');
}

/**
 * Find prompts that appear on two or more DIFFERENT engines.
 *
 * Two runs of one prompt on one engine is a re-roll, which is worth looking at
 * but is not the engine comparison this feature is for, so the hint only fires
 * on a genuine A/B.
 */
export function findComparablePrompts(creations) {
	const groups = new Map();
	for (const c of creations) {
		if (!c?.glb_url || !c?.prompt) continue;
		const key = promptKey(c.prompt);
		if (!key) continue;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(c);
	}
	const out = [];
	for (const [key, rows] of groups) {
		const engines = new Set(rows.map((r) => r.backend).filter(Boolean));
		if (rows.length >= 2 && engines.size >= 2) out.push({ key, rows });
	}
	return out;
}

const DEG = Math.PI / 180;
// model-viewer frames every model with a 30-degree field of view, widened for
// the pane's aspect ratio, and starts the orbit at 75 degrees of polar angle.
const FRAMED_FOV_DEG = 30;
const DEFAULT_PHI = 75 * DEG;

const halfTan = (deg) => Math.tan((deg * DEG) / 2);
const fmt = (n) => String(Number(n.toFixed(9)));

/**
 * Where the follower's camera goes so it shows the same view as the leader.
 *
 * The angle is copied as is. Zoom is not: the two models were framed at their
 * own distances, so a radius copied across would push one model out of frame
 * or into its own interior. Instead the leader's zoom is expressed as a share
 * of its own framing (how big the model looks compared to the view it opened
 * at) and the follower is set to the same share of its framing. The field of
 * view moves by the same ratio so the perspective matches too; when that would
 * fall below the follower's minimum, the radius makes up the difference so the
 * apparent size still agrees.
 *
 * `leader` is { theta, phi, radius, fov, base } and `follower` is
 * { base, minFov }, where base is the { radius, fov } the side was framed at
 * (null until its model has loaded). Without both bases only the angle can be
 * mirrored honestly, so only the angle is returned.
 */
export function mirrorCamera(leader, follower) {
	const out = { theta: leader.theta, phi: leader.phi };
	const lb = leader.base;
	const fb = follower.base;
	if (!lb || !fb || !(leader.radius > 0) || !(leader.fov > 0)) return out;
	const zoom = (leader.radius * halfTan(leader.fov)) / (lb.radius * halfTan(lb.fov));
	const fov = Math.min(fb.fov, Math.max(Number(follower.minFov) || 0, fb.fov * (leader.fov / lb.fov)));
	const radius = (zoom * fb.radius * halfTan(fb.fov)) / halfTan(fov);
	return { ...out, fov, radius };
}

/**
 * Write a camera property so model-viewer always applies it.
 *
 * model-viewer's properties only react to a value that differs from the last
 * one written. The user's own drags and wheel turns move the camera without
 * touching the property, so writing the same text twice in a row (zoom in,
 * zoom the other pane back, zoom in again) would be silently dropped. When the
 * text repeats, the alternate form, which means the same camera, goes instead.
 */
function assign(viewer, key, value, alternate) {
	viewer[key] = viewer[key] === value ? alternate : value;
}

function writeFov(viewer, deg, base) {
	// model-viewer widens a written field of view by the pane's aspect factor,
	// the same factor that turned its 30-degree default into base.fov. Undo it
	// so the camera lands on the field of view asked for.
	const framed = (2 * Math.atan((halfTan(deg) * halfTan(FRAMED_FOV_DEG)) / halfTan(base.fov))) / DEG;
	assign(viewer, 'fieldOfView', `${fmt(framed)}deg`, `${fmt(framed + 1e-8)}deg`);
}

function resetFov(viewer) {
	assign(viewer, 'fieldOfView', 'auto', `${FRAMED_FOV_DEG}deg`);
}

function writeOrbit(viewer, theta, phi, radius) {
	const r = radius == null ? 'auto' : `${fmt(radius)}m`;
	assign(viewer, 'cameraOrbit', `${fmt(theta)}rad ${fmt(phi)}rad ${r}`, `${fmt(theta + 1e-8)}rad ${fmt(phi)}rad ${r}`);
}

/**
 * Keep two or more <model-viewer> panes on one camera.
 *
 * Only a camera move the user made leads. model-viewer tags every
 * camera-change with its source, and a camera this function moved reports
 * 'none', so a follower easing toward its new goal can never drag the leader
 * back. Followers are snapped to their goal, so both panes show the same view
 * on the same frame instead of one trailing the other.
 *
 * Returns { relink, resetView, refit, dispose }:
 * - relink(): bring every side to the side the user moved last (after the
 *   link is switched back on).
 * - resetView(): every side back to the default angle and its own framing.
 * - refit(): after the panes change size, return zoom to each side's framing
 *   at the current angle and measure that framing again.
 * - dispose(): stop listening.
 */
export function linkCameras(viewers, { isLinked }) {
	const bases = new Map(viewers.map((v) => [v, null]));
	const listeners = [];
	let lastLeader = null;
	let disposed = false;

	function capture(viewer) {
		const orbit = viewer.getCameraOrbit?.();
		const fov = Number(viewer.getFieldOfView?.());
		bases.set(viewer, orbit && orbit.radius > 0 && fov > 0 ? { radius: orbit.radius, fov } : null);
	}

	function follow(leader) {
		const orbit = leader.getCameraOrbit?.();
		if (!orbit) return;
		const from = { ...orbit, fov: Number(leader.getFieldOfView?.()), base: bases.get(leader) };
		for (const viewer of viewers) {
			if (viewer === leader) continue;
			const base = bases.get(viewer);
			const cam = mirrorCamera(from, { base, minFov: viewer.getMinimumFieldOfView?.() });
			if (cam.fov != null) writeFov(viewer, cam.fov, base);
			// No framing to scale yet: keep this side's own distance, or let
			// model-viewer frame it ('auto') if its model has not loaded.
			const radius = cam.radius ?? (base ? viewer.getCameraOrbit().radius : null);
			writeOrbit(viewer, cam.theta, cam.phi, radius);
			viewer.jumpCameraToGoal?.();
		}
	}

	function on(viewer, type, fn) {
		viewer.addEventListener(type, fn);
		listeners.push(() => viewer.removeEventListener(type, fn));
	}

	for (const viewer of viewers) {
		if (viewer.loaded) capture(viewer);
		on(viewer, 'camera-change', (e) => {
			if (disposed || e?.detail?.source !== 'user-interaction') return;
			lastLeader = viewer;
			if (isLinked()) follow(viewer);
		});
		on(viewer, 'load', () => {
			if (disposed) return;
			capture(viewer);
			// A model that finishes loading after the user already moved the
			// other side catches up with that view.
			if (isLinked() && lastLeader && lastLeader !== viewer) follow(lastLeader);
		});
	}

	return {
		relink() {
			if (!disposed && lastLeader && isLinked()) follow(lastLeader);
		},
		resetView() {
			if (disposed) return;
			for (const viewer of viewers) {
				resetFov(viewer);
				writeOrbit(viewer, 0, DEFAULT_PHI, null);
				viewer.jumpCameraToGoal?.();
			}
		},
		refit() {
			if (disposed) return;
			for (const viewer of viewers) {
				const orbit = viewer.getCameraOrbit?.();
				if (!orbit) continue;
				resetFov(viewer);
				writeOrbit(viewer, orbit.theta, orbit.phi, null);
				viewer.jumpCameraToGoal?.();
			}
			// The jump lands on model-viewer's next update; measure after it.
			requestAnimationFrame(() => {
				if (disposed) return;
				for (const viewer of viewers) if (viewer.loaded) capture(viewer);
			});
		},
		dispose() {
			disposed = true;
			for (const off of listeners.splice(0)) off();
		},
	};
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
// A GLB's JSON chunk describes the scene, not the vertex data. Even a dense
// mesh stays far under this; anything larger is not worth reading for a label.
const MAX_JSON_BYTES = 8 * 1024 * 1024;

/**
 * Read the 20-byte GLB preamble: file header plus the JSON chunk header.
 * Returns null when the bytes are not a glTF 2 binary with a JSON chunk first.
 */
export function parseGlbHeader(bytes) {
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (u8.byteLength < 20) return null;
	const view = new DataView(u8.buffer, u8.byteOffset, 20);
	if (view.getUint32(0, true) !== GLB_MAGIC) return null;
	const version = view.getUint32(4, true);
	if (version !== 2) return null;
	if (view.getUint32(16, true) !== CHUNK_JSON) return null;
	return { version, length: view.getUint32(8, true), jsonLength: view.getUint32(12, true) };
}

function primitiveCounts(gltf, prim) {
	const accessors = gltf.accessors || [];
	const vertices = Number(accessors[prim?.attributes?.POSITION]?.count) || 0;
	const indexCount = prim?.indices != null ? Number(accessors[prim.indices]?.count) || 0 : vertices;
	const mode = prim?.mode ?? 4;
	let triangles = 0;
	if (mode === 4) triangles = Math.floor(indexCount / 3);
	else if (mode === 5 || mode === 6) triangles = Math.max(0, indexCount - 2);
	// Modes 0 to 3 are points and lines: vertices, but no triangles.
	return { triangles, vertices };
}

function meshCounts(gltf, meshIndex) {
	const total = { triangles: 0, vertices: 0 };
	for (const prim of gltf.meshes?.[meshIndex]?.primitives || []) {
		const c = primitiveCounts(gltf, prim);
		total.triangles += c.triangles;
		total.vertices += c.vertices;
	}
	return total;
}

/**
 * Count what a viewer actually draws: every mesh once per node that places it
 * in the default scene (and once per instance under EXT_mesh_gpu_instancing).
 * A file with no scene graph counts each mesh once.
 */
export function countGeometry(gltf) {
	const total = { triangles: 0, vertices: 0 };
	if (!gltf || !Array.isArray(gltf.meshes)) return total;
	const nodes = gltf.nodes || [];
	const scene = gltf.scenes?.[gltf.scene ?? 0];
	if (!scene) {
		for (let i = 0; i < gltf.meshes.length; i++) {
			const c = meshCounts(gltf, i);
			total.triangles += c.triangles;
			total.vertices += c.vertices;
		}
		return total;
	}
	const seen = new Set();
	const stack = [...(scene.nodes || [])];
	while (stack.length) {
		const idx = stack.pop();
		if (seen.has(idx) || !nodes[idx]) continue;
		seen.add(idx);
		const node = nodes[idx];
		if (node.mesh != null) {
			const inst = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
			const firstAttr = inst ? Object.values(inst)[0] : null;
			const copies = firstAttr != null ? Number(gltf.accessors?.[firstAttr]?.count) || 1 : 1;
			const c = meshCounts(gltf, node.mesh);
			total.triangles += c.triangles * copies;
			total.vertices += c.vertices * copies;
		}
		for (const child of node.children || []) stack.push(child);
	}
	return total;
}

/**
 * Triangle count, vertex count and byte size of a GLB, reading only its
 * header and JSON chunk: two small range requests instead of the whole file.
 * A server that ignores Range sends the whole body, which is parsed the same.
 */
export async function readGlbFacts(url, { signal, fetchImpl = globalThis.fetch } = {}) {
	const head = await fetchImpl(url, { headers: { Range: 'bytes=0-19' }, signal });
	if (!head.ok) throw new Error(`model file returned HTTP ${head.status}`);
	const first = new Uint8Array(await head.arrayBuffer());
	const header = parseGlbHeader(first);
	if (!header) throw new Error('not a glTF binary');
	if (header.jsonLength > MAX_JSON_BYTES) throw new Error('scene description too large to read');
	let json;
	let bytes = header.length;
	if (head.status === 206) {
		const range = /\/(\d+)\s*$/.exec(head.headers.get('content-range') || '');
		if (range) bytes = Number(range[1]);
		const body = await fetchImpl(url, { headers: { Range: `bytes=20-${19 + header.jsonLength}` }, signal });
		if (!body.ok) throw new Error(`model file returned HTTP ${body.status}`);
		const buf = new Uint8Array(await body.arrayBuffer());
		// A server that ignores the second range sends the file from byte 0.
		json = body.status === 206 ? buf.subarray(0, header.jsonLength) : buf.subarray(20, 20 + header.jsonLength);
	} else {
		bytes = first.byteLength;
		json = first.subarray(20, 20 + header.jsonLength);
	}
	const gltf = JSON.parse(new TextDecoder().decode(json));
	return { bytes, ...countGeometry(gltf) };
}

export function formatBytes(n) {
	const v = Number(n);
	if (!(v > 0)) return '';
	if (v < 1024) return `${v} B`;
	if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
	return `${(v / (1024 * 1024)).toFixed(v < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Wall time from submit to finish, or '' when either stamp is missing or implausible. */
export function formatGenerationTime(createdAt, completedAt) {
	const ms = Date.parse(completedAt) - Date.parse(createdAt);
	if (!(ms > 0) || ms > 24 * 3600 * 1000) return '';
	const s = Math.round(ms / 1000);
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m} min ${s % 60} s`;
	return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const PATH_LABEL = { geometry: 'geometry-first', sketch: 'sketch to 3D', image: 'image path' };

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text != null) node.textContent = text;
	return node;
}

const FOCUSABLE =
	'button:not([disabled]), input:not([disabled]), a[href], model-viewer, [tabindex]:not([tabindex="-1"])';

// model-viewer's own starting camera, restored on a reused viewer so the next
// pair opens framed from the front rather than where the last pair was left.
const DEFAULT_ORBIT = '0deg 75deg 105%';

// What every compare viewer shares. Per pair only the model and its alt text change.
const VIEWER_ATTRS = {
	'camera-controls': '',
	'disable-pan': '',
	'touch-action': 'pan-y',
	'interaction-prompt': 'none',
	// The same light, exposure and tone mapping as the main Forge viewer,
	// so neither side looks better or worse for reasons of its own.
	'shadow-intensity': '1.0',
	'shadow-softness': '0.9',
	exposure: '1.5',
	'tone-mapping': 'aces',
	'environment-image': '/environments/gallery/env.hdr',
	crossorigin: 'anonymous',
	// Load both now. The default waits until a viewer nears the viewport,
	// and on a phone the stacked model B starts below the fold: it sat on
	// its skeleton until scrolled to, with nothing for the linked camera
	// to follow.
	loading: 'eager',
};

const holdsFocus = (node) => document.activeElement === node || !!node.contains?.(document.activeElement);

/**
 * Move focus to `target` and report whether it took. A custom element such as
 * <model-viewer> keeps its focusable part in its shadow root, and focus() on
 * the host alone does nothing, so that part is tried next.
 */
function focusInto(target, preventScroll) {
	if (!target?.isConnected || target === document.body) return false;
	target.focus?.({ preventScroll });
	if (holdsFocus(target)) return true;
	const root = target.shadowRoot;
	if (!root) return false;
	for (const selector of ['[tabindex="0"]', FOCUSABLE]) {
		for (const node of root.querySelectorAll(selector)) {
			node.focus?.({ preventScroll });
			if (holdsFocus(target)) return true;
		}
	}
	return false;
}

export function createCompare({ engineLabel, clientHeaders = {}, onChoose } = {}) {
	const els = {
		toggle: document.getElementById('compare-toggle'),
		hint: document.getElementById('compare-hint'),
		grid: document.getElementById('creations-grid'),
		tray: document.getElementById('compare-tray'),
		trayLabel: document.getElementById('compare-tray-label'),
		clear: document.getElementById('compare-clear'),
		open: document.getElementById('compare-open'),
		modal: document.getElementById('compare-modal'),
		modalClose: document.getElementById('compare-close'),
		panes: document.getElementById('compare-panes'),
		modalPrompt: document.getElementById('compare-prompt'),
		sync: document.getElementById('compare-sync'),
	};

	// Without the markup (an older cached page, or a trimmed build) every entry
	// point below turns into a no-op rather than throwing into the gallery.
	if (!els.toggle || !els.grid || !els.modal) {
		return { setCreations() {}, isActive: () => false, handleCardClick: () => false };
	}

	let active = false;
	let picked = [];
	let rows = [];
	let lastFocused = null;
	// True while this dialog holds the corner-stack modal flag on <body>; it
	// only clears the flag it set, never one another open modal put there.
	let heldModalFlag = false;
	// Everything one open dialog owns, torn down together on close.
	let session = null;
	// Facts read once per creation; reopening the same pair costs no requests.
	const factsCache = new Map();

	// The page's engineLabel() answers 'the engine' for a missing id (wording for
	// the middle of a sentence), so a creation saved without its backend is named
	// here instead of being passed through.
	const label = (c) =>
		[c.backend ? engineLabel?.(c.backend) || c.backend : 'Unknown engine', c.tier].filter(Boolean).join(' · ');

	// Two <model-viewer> elements for the life of the page, reused by every open.
	// A fresh pair per open was never freed: Chromium's style cache kept each
	// closed viewer alive through the SVG icon in its shadow root, so ten open
	// and close cycles left 19 detached viewers. Reuse caps it at two.
	const viewerPool = [];
	function pooledViewer(index) {
		if (!viewerPool[index]) {
			const viewer = document.createElement('model-viewer');
			for (const [k, v] of Object.entries(VIEWER_ATTRS)) viewer.setAttribute(k, v);
			viewerPool[index] = viewer;
		}
		return viewerPool[index];
	}

	// Close-time cleanup for a pooled viewer: drop its model so the GPU memory is
	// freed, put the camera back to its default, and take it out of the page.
	function unloadViewer(viewer) {
		viewer.removeAttribute('src');
		viewer.cameraOrbit = DEFAULT_ORBIT;
		viewer.fieldOfView = 'auto';
		viewer.remove();
	}

	// Controls the page markup does not carry: reset, the scale note and a
	// status line for screen readers. Built once, reused on every open.
	const tools = els.modal.querySelector('.compare-modal-tools');
	const resetBtn = el('button', 'compare-reset', 'Reset view');
	resetBtn.type = 'button';
	tools?.insertBefore(resetBtn, els.modalClose);
	const scaleNote = el(
		'p',
		'compare-scale-note',
		'Each model is scaled to fill its own view, so the two are not shown at true relative size. The bounds below each model give its real dimensions.',
	);
	scaleNote.id = 'compare-scale-note';
	els.modalPrompt?.after(scaleNote);
	const status = el('p', 'compare-status');
	status.setAttribute('role', 'status');
	status.setAttribute('aria-live', 'polite');
	els.modal.querySelector('.compare-modal-inner')?.appendChild(status);
	els.panes.setAttribute('role', 'group');
	els.panes.setAttribute('aria-label', 'Models side by side');

	function syncTray() {
		els.trayLabel.textContent =
			picked.length === 0
				? 'Pick two models to compare'
				: picked.length === 1
					? 'Pick one more'
					: `${label(picked[0])} vs ${label(picked[1])}`;
		els.open.disabled = picked.length !== 2;
	}

	function paintCards() {
		for (const card of els.grid.querySelectorAll('.creation')) {
			const id = card.dataset.creationId;
			const idx = picked.findIndex((p) => String(p.id) === String(id));
			card.querySelector('.pick')?.remove();
			if (active) {
				card.setAttribute('aria-pressed', String(idx >= 0));
			} else {
				card.removeAttribute('aria-pressed');
			}
			if (idx >= 0) {
				const badge = document.createElement('span');
				badge.className = 'pick';
				badge.textContent = String(idx + 1);
				card.appendChild(badge);
			}
		}
	}

	function setActive(next) {
		active = next;
		els.toggle.setAttribute('aria-pressed', String(active));
		els.grid.classList.toggle('is-comparing', active);
		els.tray.classList.toggle('is-hidden', !active);
		if (!active) picked = [];
		syncTray();
		paintCards();
	}

	function loadFacts(c, signal) {
		const key = String(c.id);
		if (factsCache.has(key)) return Promise.resolve(factsCache.get(key));
		const detail = fetch(`/api/forge-creation?id=${encodeURIComponent(c.id)}`, { headers: clientHeaders, signal })
			.then((r) => (r.ok ? r.json() : null))
			.then((d) => d?.creation || null);
		const geometry = readGlbFacts(c.glb_url, { signal });
		return Promise.allSettled([detail, geometry]).then(([d, g]) => {
			const facts = {
				detail: d.status === 'fulfilled' ? d.value : null,
				geometry: g.status === 'fulfilled' ? g.value : null,
			};
			// Keep only complete reads; a failed or aborted one is tried again
			// next time the dialog opens.
			if (facts.detail && facts.geometry) factsCache.set(key, facts);
			if (signal.aborted) throw new DOMException('closed', 'AbortError');
			return facts;
		});
	}

	function factRow(list, name, key) {
		const row = el('div', 'compare-fact is-loading');
		row.dataset.fact = key;
		const dd = el('dd');
		dd.appendChild(el('span', 'compare-fact-skel'));
		row.append(el('dt', null, name), dd);
		list.appendChild(row);
		return row;
	}

	function settleRow(row, value) {
		if (!row) return;
		if (!value) {
			row.remove();
			return;
		}
		row.classList.remove('is-loading');
		row.querySelector('dd').textContent = value;
	}

	function buildPane(c, index, s) {
		const letter = index === 0 ? 'A' : 'B';
		const titleId = `compare-pane-${letter}-title`;
		const pane = el('section', 'compare-pane');
		pane.setAttribute('aria-labelledby', titleId);
		pane.setAttribute('aria-busy', 'true');

		const head = el('header', 'compare-pane-head');
		const tag = el('span', 'compare-pane-tag', letter);
		tag.setAttribute('aria-hidden', 'true');
		const title = el('h3', 'compare-pane-engine', label(c));
		title.id = titleId;
		head.append(tag, title);

		const stage = el('div', 'compare-stage');
		const skeleton = el('div', 'compare-skeleton');
		skeleton.setAttribute('aria-hidden', 'true');
		const bar = el('span', 'compare-progress');
		skeleton.append(el('span', 'compare-skeleton-sheen'), bar);
		const error = el('div', 'compare-error');
		error.hidden = true;
		error.setAttribute('role', 'alert');
		const errorText = el('p');
		const retry = el('button', 'compare-retry', 'Retry');
		retry.type = 'button';
		error.append(errorText, retry);
		stage.append(skeleton, error);

		const facts = el('dl', 'compare-facts');
		const options = [
			PATH_LABEL[c.path] || PATH_LABEL.image,
			Number(c.views_used) > 1 ? `${c.views_used} views` : null,
			c.multiview ? 'multi-view' : null,
		]
			.filter(Boolean)
			.join(' · ');
		const engineRow = el('div', 'compare-fact');
		engineRow.append(el('dt', null, 'Engine'), el('dd', null, label(c)));
		const optionsRow = el('div', 'compare-fact');
		optionsRow.append(el('dt', null, 'Options'), el('dd', null, options));
		facts.append(engineRow, optionsRow);
		if (c.seed != null && c.seed !== '') {
			const seedRow = el('div', 'compare-fact');
			seedRow.append(el('dt', null, 'Seed'), el('dd', null, String(c.seed)));
			facts.appendChild(seedRow);
		}
		const rowsFor = {
			time: factRow(facts, 'Generation time', 'time'),
			triangles: factRow(facts, 'Triangles', 'triangles'),
			vertices: factRow(facts, 'Vertices', 'vertices'),
			size: factRow(facts, 'File size', 'size'),
			bounds: factRow(facts, 'Bounds', 'bounds'),
		};

		const choose = el('button', 'compare-choose', 'Use this one');
		choose.type = 'button';
		choose.setAttribute('aria-label', `Use model ${letter}, ${label(c)}, as the current model`);
		choose.addEventListener('click', () => {
			const target = onChoose?.(c);
			setActive(false);
			closeModal(target);
		});

		pane.append(head, stage, facts, choose);

		const viewer = pooledViewer(index);
		const src = c.web_glb_url || c.glb_url;
		viewer.setAttribute('alt', `Model ${letter}: ${c.prompt || 'forged model'}, made with ${label(c)}`);
		stage.prepend(viewer);
		// The viewer outlives this open; its listeners go when the session closes.
		const live = { signal: s.abort.signal };

		let counted = false;
		const ready = () => {
			skeleton.hidden = true;
			error.hidden = true;
			pane.setAttribute('aria-busy', 'false');
			const d = viewer.getDimensions?.();
			if (d && [d.x, d.y, d.z].every((n) => Number.isFinite(n) && n > 0)) {
				const f = (n) => (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toPrecision(2));
				settleRow(rowsFor.bounds, `${f(d.x)} × ${f(d.y)} × ${f(d.z)} m`);
			} else {
				settleRow(rowsFor.bounds, '');
			}
			if (!counted) s.loadedCount++;
			counted = true;
			announce();
		};
		const failed = () => {
			skeleton.hidden = true;
			error.hidden = false;
			pane.setAttribute('aria-busy', 'false');
			errorText.textContent = `Model ${letter} could not be loaded. The file may be unavailable or your connection dropped.`;
			status.textContent = `Model ${letter} failed to load.`;
		};
		const progress = (e) => {
			const p = Number(e.detail?.totalProgress);
			if (Number.isFinite(p)) bar.style.transform = `scaleX(${Math.max(0.04, Math.min(1, p))})`;
		};
		viewer.addEventListener('load', ready, live);
		viewer.addEventListener('error', failed, live);
		viewer.addEventListener('progress', progress, live);
		retry.addEventListener('click', () => {
			error.hidden = true;
			skeleton.hidden = false;
			pane.setAttribute('aria-busy', 'true');
			viewer.removeAttribute('src');
			requestAnimationFrame(() => {
				if (!s.abort.signal.aborted) viewer.setAttribute('src', src);
			});
		});
		viewer.setAttribute('src', src);

		loadFacts(c, s.abort.signal).then(
			({ detail, geometry }) => {
				const row = { ...c, ...(detail || {}) };
				settleRow(rowsFor.time, formatGenerationTime(row.created_at, row.completed_at));
				settleRow(rowsFor.triangles, geometry ? geometry.triangles.toLocaleString() : '');
				settleRow(rowsFor.vertices, geometry ? geometry.vertices.toLocaleString() : '');
				const total = formatBytes(row.size_bytes || geometry?.bytes);
				const streamed = src === row.web_glb_url && row.web_size_bytes ? formatBytes(row.web_size_bytes) : '';
				settleRow(rowsFor.size, total && streamed ? `${total} (${streamed} web copy shown)` : total);
			},
			(err) => {
				if (err?.name === 'AbortError') return;
				for (const key of ['time', 'triangles', 'vertices', 'size']) settleRow(rowsFor[key], '');
			},
		);

		return { pane, viewer };
	}

	function announce() {
		if (!session) return;
		status.textContent =
			session.loadedCount >= session.viewers.length
				? 'Both models loaded. Drag either one to turn both.'
				: `Loaded ${session.loadedCount} of ${session.viewers.length} models.`;
	}

	function showViewerError(retryOpen) {
		els.panes.replaceChildren();
		const box = el('div', 'compare-error compare-error--page');
		box.setAttribute('role', 'alert');
		const retry = el('button', 'compare-retry', 'Try again');
		retry.type = 'button';
		retry.addEventListener('click', retryOpen);
		box.append(el('p', null, 'The 3D viewer could not be loaded. Check your connection, then try again.'), retry);
		els.panes.appendChild(box);
		retry.focus();
	}

	function teardown() {
		if (!session) return;
		session.abort.abort();
		session.link?.dispose();
		session.resize?.disconnect();
		clearTimeout(session.resizeTimer);
		for (const v of session.viewers) unloadViewer(v);
		session = null;
		els.panes.replaceChildren();
	}

	function closeModal(focusTarget) {
		if (els.modal.classList.contains('is-hidden')) return;
		teardown();
		els.modal.classList.add('is-hidden');
		if (heldModalFlag) document.body.classList.remove(CORNER_MODAL_CLASS);
		heldModalFlag = false;
		status.textContent = '';
		document.removeEventListener('keydown', onKeydown, true);
		// The chosen model when a winner was picked, else where the user came
		// from; the Compare toggle when neither can take focus (the tray that
		// held the opener hides once compare mode ends).
		for (const target of [focusTarget, lastFocused, els.toggle]) {
			if (focusInto(target, !!focusTarget)) break;
		}
	}

	function onKeydown(e) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeModal();
			return;
		}
		if (e.key !== 'Tab') return;
		// Keep keyboard focus inside the dialog while it is open.
		const items = [...els.modal.querySelectorAll(FOCUSABLE)].filter(
			(n) => !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0,
		);
		if (!items.length) return;
		const first = items[0];
		const last = items[items.length - 1];
		const at = document.activeElement;
		if (e.shiftKey && (at === first || !els.modal.contains(at))) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && (at === last || !els.modal.contains(at))) {
			e.preventDefault();
			first.focus();
		}
	}

	async function openModal() {
		if (picked.length !== 2) return;
		if (els.modal.classList.contains('is-hidden')) lastFocused = document.activeElement;
		teardown();
		const pair = [...picked];
		const s = { abort: new AbortController(), viewers: [], loadedCount: 0, link: null, resize: null, resizeTimer: 0 };
		session = s;

		const samePrompt = promptKey(pair[0].prompt) === promptKey(pair[1].prompt);
		els.modalPrompt.textContent = samePrompt
			? pair[0].prompt || ''
			: `Different prompts: "${pair[0].prompt || 'untitled'}" vs "${pair[1].prompt || 'untitled'}"`;
		els.modalPrompt.title = els.modalPrompt.textContent;

		const panes = pair.map((c, i) => buildPane(c, i, s));
		els.panes.replaceChildren(...panes.map((p) => p.pane));
		s.viewers = panes.map((p) => p.viewer);

		els.modal.classList.remove('is-hidden');
		// The floating corner widgets and the walk companion sit far above any
		// dialog; this flag (public/corner-stack.js) hides them while it is up,
		// so they cannot cover a pane's "Use this one" button.
		if (!heldModalFlag && !document.body.classList.contains(CORNER_MODAL_CLASS)) {
			document.body.classList.add(CORNER_MODAL_CLASS);
			heldModalFlag = true;
		}
		document.addEventListener('keydown', onKeydown, true);
		els.modalClose.focus();
		status.textContent = 'Loading both models.';

		try {
			await ensureModelViewer();
		} catch {
			if (session !== s) return;
			showViewerError(openModal);
			status.textContent = 'The 3D viewer could not be loaded.';
			return;
		}
		if (session !== s) return;

		s.link = linkCameras(s.viewers, { isLinked: () => !!els.sync?.checked });
		// model-viewer re-frames when a pane changes width (rotating a phone,
		// resizing the window); measure each side's framing again after it.
		let lastWidth = els.panes.clientWidth;
		s.resize = new ResizeObserver(() => {
			const width = els.panes.clientWidth;
			if (Math.abs(width - lastWidth) < 2) return;
			lastWidth = width;
			clearTimeout(s.resizeTimer);
			s.resizeTimer = setTimeout(() => s.link?.refit(), 200);
		});
		s.resize.observe(els.panes);
	}

	els.toggle.addEventListener('click', () => setActive(!active));
	els.clear.addEventListener('click', () => {
		picked = [];
		syncTray();
		paintCards();
	});
	els.open.addEventListener('click', openModal);
	els.modalClose.addEventListener('click', () => closeModal());
	resetBtn.addEventListener('click', () => {
		session?.link?.resetView();
		status.textContent = 'Both views reset.';
	});
	els.sync?.addEventListener('change', () => {
		if (els.sync.checked) session?.link?.relink();
		status.textContent = els.sync.checked ? 'Cameras linked.' : 'Cameras unlinked. Each model turns on its own.';
	});
	els.modal.addEventListener('click', (e) => {
		if (e.target === els.modal) closeModal();
	});

	return {
		isActive: () => active,

		/**
		 * Called by the gallery on every card click. Returns true when compare
		 * mode consumed the click, so the caller knows not to open the viewer.
		 */
		handleCardClick(creation) {
			if (!active) return false;
			if (!creation?.glb_url) return true;
			const at = picked.findIndex((p) => String(p.id) === String(creation.id));
			if (at >= 0) picked.splice(at, 1);
			else if (picked.length < 2) picked.push(creation);
			else picked = [picked[1], creation];
			syncTray();
			paintCards();
			return true;
		},

		/** Refresh after the gallery reloads: offer compare only when it is possible. */
		setCreations(list) {
			rows = Array.isArray(list) ? list.filter((c) => c?.glb_url) : [];
			const possible = rows.length >= 2;
			els.toggle.classList.toggle('is-hidden', !possible);
			if (!possible && active) setActive(false);

			const comparable = findComparablePrompts(rows);
			if (comparable.length > 0) {
				const engines = new Set(comparable[0].rows.map((r) => r.backend).filter(Boolean));
				els.hint.textContent = `You forged "${comparable[0].rows[0].prompt}" on ${engines.size} engines. Compare them side by side.`;
				els.hint.classList.remove('is-hidden');
			} else {
				els.hint.classList.add('is-hidden');
			}
			// Drop selections whose rows are gone after a reload.
			picked = picked.filter((p) => rows.some((r) => String(r.id) === String(p.id)));
			syncTray();
			paintCards();
		},
	};
}
