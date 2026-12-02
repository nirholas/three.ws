// /reality-capture: stream a point cloud, measure and section it, extract a plan
// from a scanned room, load IFC beside it, and export the twin.
//
// Heavy lifting lives in modules: src/pointcloud/* (COPC streaming and LOD),
// src/reality/* (scan to plan, IFC read and write), src/floorplan/* (the shared
// vectorizer and 3D builder) and workers/pointcloud-ingest (PDAL and Open3D).

import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, MeshBasicMaterial, Points, Vector3 } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { CopcViewer, formatLength } from './pointcloud/copc-viewer.js';
import { scanToPlan } from './reality/scan-to-plan.js';
import { writeIfc } from './reality/ifc-writer.js';
import { IfcOverlay } from './reality/ifc-overlay.js';
import { buildPlan3D } from './floorplan/build3d.js';
import { effectiveScale, wallBounds } from './floorplan/plan.js';
import { exportUsd } from './forge-openusd.js';

const $ = (id) => document.getElementById(id);
const el = Object.fromEntries(
	['view', 'hud', 'fps', 'pts', 'total', 'viewbar', 'fit', 'top', 'another', 'bench', 'empty-back', 'source-line', 'empty', 'samples', 'pick', 'file', 'url-form', 'url', 'loading', 'loading-title', 'loading-detail', 'bar', 'bar-fill', 'error', 'error-text', 'error-back', 'modes', 'size', 'budget', 'edl', 'box', 'box-sliders', 'measure', 'measure-clear', 'measure-hint', 'measures', 'plan-note', 'extract', 'show-plan', 'facts', 'plan', 'ifc-pick', 'ifc-align', 'ifc-save', 'ifc-ctl', 'ifc-opacity', 'ifc-dx', 'ifc-dy', 'ifc-dz', 'ifc-rot', 'ifc-file', 'ref-cloud', 'glb', 'ifc-out', 'usd', 'usd-box', 'usd-bar', 'usd-status', 'usd-files', 'status'].map((k) => [k, $(k.startsWith('rc-') ? k : `rc-${k}`)]),
);

const SAMPLES = [
	{ id: 'sofi', title: 'SoFi Stadium, 364 million points', note: 'Aerial lidar streamed from a 2 GB COPC file. Courtesy of US Army Corps of Engineers RSGIS and NCALM via copc.io.', url: 'https://s3.amazonaws.com/hobu-lidar/sofi.copc.laz' },
	{ id: 'autzen', title: 'Autzen Stadium, classified', note: 'Aerial lidar with ground, building and vegetation classes. 10 million points. Courtesy of Oregon DOGAMI via the PDAL project.', url: 'https://s3.amazonaws.com/hobu-lidar/autzen-classified.copc.laz' },
	...[
		['bedRoom2', 'Bedroom, HoloLens scan'],
		['bathRoom2', 'Bathroom, HoloLens scan'],
		['corridor', 'Corridor, HoloLens scan'],
	].map(([name, title]) => ({
		id: name,
		title,
		note: 'A real room from the Scan-to-BIM apartment dataset (CC BY 4.0, CINTECX, University of Vigo). Walls extract in seconds.',
		ply: `/reality-samples/hl2-apartmentC-${name}.ply`,
		extract: `/reality-samples/hl2-apartmentC-${name}.extract.json`,
	})),
];

const state = {
	viewer: null,
	source: null, // { label, url?, file?, ply?, extract? }
	extract: null,
	result: null, // scanToPlan output
	walls: null, // viewer overlay group
	ifc: null,
	ifcName: '',
	savedGlb: null,
	box: null,
};

// ---------------------------------------------------------------------------
// Small helpers

function setStatus(html, kind = 'info') {
	el.status.hidden = !html;
	el.status.className = `rc-status${kind === 'error' ? ' is-error' : kind === 'success' ? ' is-success' : ''}`;
	el.status.innerHTML = html || '';
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtCount = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} million` : n.toLocaleString('en-US'));

function showOverlay(which) {
	for (const k of ['empty', 'loading', 'error']) el[k].hidden = k !== which;
	if (which === 'empty') el['empty-back'].hidden = !state.viewer?.info;
	const open = which === null;
	el.hud.hidden = !open;
	el.viewbar.hidden = !open;
	el['source-line'].hidden = !open;
}

function failWith(message) {
	el['error-text'].textContent = message;
	showOverlay('error');
}

function download(blob, name) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = name;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function api(action, payload) {
	let res;
	try {
		res = await fetch('/api/reality-capture', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ action, ...payload }),
		});
	} catch {
		throw new Error('Could not reach three.ws. Check your connection and try again.');
	}
	const data = await res.json().catch(() => ({}));
	if (res.status === 401) {
		const err = new Error('Sign in to convert and analyse scan files. A three.ws account is free.');
		err.signIn = true;
		throw err;
	}
	if (res.status === 503) throw new Error('Scan conversion is not switched on for this deployment yet. Sample scans, COPC and PLY files still open here.');
	if (!res.ok) throw new Error(data.message || data.error_description || `The request failed (${res.status}).`);
	return data;
}

function reportError(err) {
	if (err.signIn) setStatus(`${escapeHtml(err.message)} <a href="/login?next=${encodeURIComponent(location.pathname)}">Sign in</a>`, 'error');
	else setStatus(escapeHtml(err.message || String(err)), 'error');
}

// ---------------------------------------------------------------------------
// Viewer

function ensureViewer() {
	if (state.viewer) return state.viewer;
	const viewer = new CopcViewer(el.view, {
		onStats: (s) => {
			el.fps.textContent = `${Math.round(s.fps)} fps`;
			el.pts.textContent = `${fmtCount(s.points)} drawn`;
			el.total.textContent = s.total ? `of ${fmtCount(s.total)}${s.loading ? ' (streaming)' : ''}` : '';
		},
		onMeasure: renderMeasure,
		onStatus: (msg, kind) => {
			if (kind === 'loading') {
				el['loading-title'].textContent = msg;
			} else setStatus(escapeHtml(msg), kind === 'error' ? 'error' : 'info');
		},
	});
	state.viewer = viewer;
	window.__rcViewer = viewer;
	return viewer;
}

function resetScanState() {
	state.extract = null;
	state.result = null;
	state.savedGlb = null;
	if (state.walls) {
		state.viewer.overlay.remove(state.walls);
		state.walls.traverse((o) => o.geometry?.dispose());
		state.walls = null;
	}
	el.facts.hidden = true;
	el.plan.hidden = true;
	el.plan.replaceChildren();
	el['show-plan'].disabled = true;
	el.usd.disabled = true;
	el.glb.disabled = true;
	el['ifc-out'].disabled = true;
	el['usd-box'].hidden = true;
	el['box'].checked = false;
	el['box-sliders'].hidden = true;
	state.box = null;
	state.viewer?.clearMeasure();
	setStatus('');
}

async function openSource(src) {
	resetScanState();
	state.source = src;
	showOverlay('loading');
	el['loading-title'].textContent = 'Reading the file header';
	el['loading-detail'].textContent = 'Only the index is fetched first. Points stream in as the view needs them.';
	el.bar.hidden = true;
	const viewer = ensureViewer();
	try {
		let info;
		if (src.ply) {
			const res = await fetch(src.ply);
			if (!res.ok) throw new Error(`The sample could not be downloaded (${res.status}).`);
			info = await viewer.openPly(await res.arrayBuffer());
		} else if (src.plyFile) {
			info = await viewer.openPly(await src.plyFile.arrayBuffer());
		} else {
			info = await viewer.open({ url: src.url, file: src.file });
		}
		if (src.extract) {
			const res = await fetch(src.extract);
			if (res.ok) state.extract = await res.json();
		}
		showOverlay(null);
		el['source-line'].textContent = `${src.label} · ${fmtCount(info.pointCount)} points`;
		el['plan-note'].textContent = src.extract
			? 'This sample has its floor, ceiling and walls measured already. Run the extraction to trace the plan.'
			: 'Extract the floor, ceiling and walls from this scan. The worker thins the cloud and fits planes, then the plan is traced here.';
		el.extract.disabled = false;
		el.glb.disabled = true;
		setupBox();
		setStatus('');
	} catch (err) {
		failWith(explainOpenError(err, src));
	}
}

function explainOpenError(err, src) {
	const msg = err?.message || String(err);
	if (/COPC|header|not a valid|magic|VLR/i.test(msg)) return `This file is not a COPC point cloud (${msg}). Open a .copc.laz or .ply, or sign in and upload a LAS, LAZ or E57 to convert it.`;
	if (/Failed to fetch|NetworkError|CORS|Range/i.test(msg) && src.url) return 'The server hosting this file blocked the browser from reading it. It must allow cross-origin range requests (CORS), or you can download it and open it from disk.';
	return msg;
}

// ---------------------------------------------------------------------------
// Sources

function renderSamples() {
	for (const s of SAMPLES) {
		const b = document.createElement('button');
		b.type = 'button';
		b.className = 'rc-sample';
		b.setAttribute('role', 'listitem');
		b.innerHTML = `<strong>${escapeHtml(s.title)}</strong><span>${escapeHtml(s.note)}</span>`;
		b.addEventListener('click', () => openSource({ label: s.title, url: s.url, ply: s.ply, extract: s.extract }));
		el.samples.append(b);
	}
}

async function openLocalFile(file) {
	const name = file.name.toLowerCase();
	if (name.endsWith('.ply')) return openSource({ label: file.name, plyFile: file });
	if (name.endsWith('.ifc')) return loadIfc(file);
	if (/\.(copc\.laz|copc)$/.test(name) || name.endsWith('.laz') || name.endsWith('.las')) {
		const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
		const copc = new TextDecoder('latin1').decode(header).includes('copc');
		if (copc) return openSource({ label: file.name, file });
	}
	if (/\.(las|laz|e57)$/.test(name)) return convertAndOpen(file);
	failWith('Unsupported file. Open a COPC (.copc.laz), PLY, LAS, LAZ or E57 scan.');
}

async function uploadResumable(file, uploadUrl) {
	const CHUNK = 16 * 1024 * 1024; // multiple of 256 KiB, as GCS requires
	let offset = 0;
	while (offset < file.size) {
		const end = Math.min(offset + CHUNK, file.size);
		let res;
		for (let attempt = 0; ; attempt++) {
			try {
				res = await fetch(uploadUrl, {
					method: 'PUT',
					headers: { 'content-range': `bytes ${offset}-${end - 1}/${file.size}` },
					body: file.slice(offset, end),
				});
				break;
			} catch (err) {
				if (attempt >= 4) throw new Error('The upload was interrupted. Check your connection and open the file again to retry.');
				const q = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-range': `bytes */${file.size}` } }).catch(() => null);
				if (q && q.status === 308) {
					const m = /bytes=0-(\d+)/.exec(q.headers.get('range') || '');
					offset = m ? Number(m[1]) + 1 : 0;
					if (offset >= end) break;
				}
			}
		}
		if (res && res.status !== 308 && !res.ok) throw new Error(`The upload failed (${res.status}).`);
		offset = end;
		el['bar-fill'].style.width = `${Math.round((offset / file.size) * 100)}%`;
	}
}

async function uploadToWorker(file) {
	showOverlay('loading');
	el.bar.hidden = false;
	el['bar-fill'].style.width = '0%';
	el['loading-title'].textContent = `Uploading ${file.name}`;
	el['loading-detail'].textContent = 'Large scans upload in resumable chunks.';
	const session = await api('upload-session', { filename: file.name, size: file.size });
	await uploadResumable(file, session.upload_url);
	return session.gs_uri;
}

async function convertAndOpen(file) {
	try {
		const gs = await uploadToWorker(file);
		el.bar.hidden = true;
		el['loading-title'].textContent = 'Converting to a streamable COPC file';
		el['loading-detail'].textContent = 'PDAL reads the scan, reprojects it, removes noise and builds the octree. This can take several minutes for a large scan.';
		const out = await api('ingest', { source: gs });
		await openSource({ label: file.name, url: out.copc_url, gs });
	} catch (err) {
		showOverlay('empty');
		reportError(err);
	}
}

// ---------------------------------------------------------------------------
// Display controls

function bindControls() {
	for (const b of el.modes.querySelectorAll('[data-mode]')) {
		b.addEventListener('click', () => {
			for (const o of el.modes.querySelectorAll('[data-mode]')) o.setAttribute('aria-pressed', String(o === b));
			state.viewer?.setColorMode(b.dataset.mode);
		});
	}
	el.size.addEventListener('input', () => state.viewer?.setPointSize(Number(el.size.value)));
	el.budget.addEventListener('change', () => state.viewer?.setBudget(Number(el.budget.value)));
	el.edl.addEventListener('change', () => state.viewer?.setEdl(el.edl.checked));
	el.fit.addEventListener('click', () => state.viewer?.frameAll());
	el.top.addEventListener('click', () => state.viewer?.planView());
	el.bench.addEventListener('click', async () => {
		if (!state.viewer?.info) return;
		el.bench.disabled = true;
		el.bench.textContent = 'Measuring…';
		setStatus('Orbiting the cloud for 8 seconds to measure the frame rate on this device.', 'info');
		try {
			const r = await state.viewer.benchmark(8);
			setStatus(`Benchmark: <strong>${r.fps.toFixed(0)} fps</strong> average, median frame ${r.p50Ms.toFixed(1)} ms, 95th percentile ${r.p95Ms.toFixed(1)} ms, with ${fmtCount(r.points)} points drawn (budget ${fmtCount(r.budget)}).`, r.fps >= 30 ? 'success' : 'info');
		} finally {
			el.bench.disabled = false;
			el.bench.textContent = 'Benchmark';
		}
	});
	el.another.addEventListener('click', () => {
		el['empty-back'].hidden = false;
		showOverlay('empty');
	});
	el['empty-back'].addEventListener('click', () => showOverlay(null));
	el.pick.addEventListener('click', () => el.file.click());
	el.file.addEventListener('change', () => {
		const f = el.file.files[0];
		el.file.value = '';
		if (f) openLocalFile(f);
	});
	el['url-form'].addEventListener('submit', (e) => {
		e.preventDefault();
		const raw = el.url.value.trim();
		let u;
		try {
			u = new URL(raw);
		} catch {
			setStatus('Enter a full web address that starts with https://.', 'error');
			return;
		}
		if (u.protocol !== 'https:') {
			setStatus('Only https:// addresses can be opened.', 'error');
			return;
		}
		const base = u.pathname.split('/').pop() || u.hostname;
		if (/\.ply$/i.test(base)) openSource({ label: base, ply: u.href });
		else openSource({ label: base, url: u.href });
	});
	el['error-back'].addEventListener('click', () => showOverlay(state.viewer?.info ? null : 'empty'));
	window.addEventListener('dragover', (e) => e.preventDefault());
	window.addEventListener('drop', (e) => {
		e.preventDefault();
		const f = e.dataTransfer?.files?.[0];
		if (f) openLocalFile(f);
	});

	el.measure.addEventListener('click', () => {
		const on = el.measure.getAttribute('aria-pressed') !== 'true';
		el.measure.setAttribute('aria-pressed', String(on));
		el['measure-hint'].textContent = on ? 'Click points on the cloud. Each click adds a segment. Orbit with the right mouse button.' : 'Turn on, then click points on the cloud. Each click adds a segment.';
		state.viewer?.setMeasure(on);
	});
	el['measure-clear'].addEventListener('click', () => state.viewer?.clearMeasure());

	el.extract.addEventListener('click', runExtract);
	el['show-plan'].addEventListener('change', () => {
		if (state.walls) state.walls.visible = el['show-plan'].checked;
		state.viewer?.invalidate();
	});
	el['ifc-pick'].addEventListener('click', () => el['ifc-file'].click());
	el['ifc-file'].addEventListener('change', () => {
		const f = el['ifc-file'].files[0];
		el['ifc-file'].value = '';
		if (f) loadIfc(f);
	});
	el['ifc-align'].addEventListener('click', alignIfc);
	el['ifc-opacity'].addEventListener('input', () => {
		state.ifc?.setOpacity(Number(el['ifc-opacity'].value));
		state.viewer?.invalidate();
	});
	for (const k of ['dx', 'dy', 'dz', 'rot']) el[`ifc-${k}`].addEventListener('input', placeIfc);
	el['ifc-save'].addEventListener('click', saveIfc);
	el.glb.addEventListener('click', exportGlbClick);
	el['ifc-out'].addEventListener('click', downloadIfc);
	el.usd.addEventListener('click', exportOpenUsd);
}

function renderMeasure({ segments, total }) {
	el['measure-clear'].disabled = !segments.length;
	el.measures.replaceChildren(
		...segments.map((s, i) => {
			const li = document.createElement('li');
			li.innerHTML = `<strong>${formatLength(s.length ?? s)}</strong>`;
			li.title = `Segment ${i + 1}`;
			return li;
		}),
	);
	if (segments.length > 1) {
		const li = document.createElement('li');
		li.innerHTML = `Total <strong>${formatLength(total)}</strong>`;
		li.style.listStyle = 'none';
		el.measures.append(li);
	}
}

// ---------------------------------------------------------------------------
// Section box

const AXES = ['x', 'y', 'z'];
function setupBox() {
	const b = state.viewer.localBounds();
	el['box-sliders'].replaceChildren();
	state.box = { min: [...b.min], max: [...b.max] };
	AXES.forEach((axis, i) => {
		const lo = b.min[i];
		const hi = b.max[i];
		const step = Math.max((hi - lo) / 500, 0.001);
		const row = document.createElement('div');
		row.className = 'rc-field';
		row.innerHTML = `<span>${axis.toUpperCase()}</span>`;
		const mk = (which, value) => {
			const input = document.createElement('input');
			input.type = 'range';
			input.min = lo;
			input.max = hi;
			input.step = step;
			input.value = value;
			input.setAttribute('aria-label', `Section box ${axis.toUpperCase()} ${which}`);
			input.addEventListener('input', () => {
				const v = Number(input.value);
				if (which === 'min') state.box.min[i] = Math.min(v, state.box.max[i]);
				else state.box.max[i] = Math.max(v, state.box.min[i]);
				applyBox();
			});
			return input;
		};
		row.append(mk('min', lo), mk('max', hi));
		el['box-sliders'].append(row);
	});
	el.box.onchange = () => {
		el['box-sliders'].hidden = !el.box.checked;
		applyBox();
	};
}
function applyBox() {
	state.viewer.setBox(el.box.checked ? { min: [...state.box.min], max: [...state.box.max] } : null);
}

// ---------------------------------------------------------------------------
// Scan to plan

async function remoteSource() {
	const s = state.source;
	if (s.gs) return s.gs;
	if (s.url && !s.ply) return s.url;
	if (s.ply) return new URL(s.ply, location.origin).href;
	if (s.file) return uploadToWorker(s.file).finally(() => showOverlay(null));
	if (s.plyFile) return uploadToWorker(s.plyFile).finally(() => showOverlay(null));
	throw new Error('This scan has no address the worker can read. Upload it, or open it from a URL.');
}

async function runExtract() {
	if (!state.viewer?.info) return;
	el.extract.disabled = true;
	const before = el.extract.textContent;
	el.extract.textContent = 'Extracting…';
	try {
		if (!state.extract) {
			setStatus('Fitting the floor, ceiling and walls. Large scans can take a few minutes.', 'info');
			const source = await remoteSource();
			state.extract = await api('extract', { source });
			state.source.gs ||= source.startsWith('gs://') ? source : undefined;
		}
		showPlan();
		setStatus('Plan extracted. Walls are drawn on the scan; export the twin below.', 'success');
	} catch (err) {
		reportError(err);
	} finally {
		el.extract.textContent = before;
		el.extract.disabled = false;
	}
}

function showPlan() {
	const ex = state.extract;
	const res = scanToPlan(ex, { name: state.source.label.replace(/\.[a-z0-9.]+$/i, '') || 'Scanned floor plan' });
	state.result = res;
	const area = res.rooms.reduce((s, r) => s + (r.areaM2 || 0), 0);
	const facts = [
		['Up axis', ex.up_axis.toUpperCase()],
		['Floor height', `${res.floorHeight.toFixed(2)} m`],
		['Ceiling height', `${ex.ceiling_height_m.toFixed(2)} m`],
		['Walls', String(res.plan.walls.length)],
		['Rooms', `${res.rooms.length}${res.rooms.some((r) => r.footprint) ? ' (floor outline, no closed walls)' : ''}`],
		['Floor area', `${area.toFixed(1)} m²`],
	];
	el.facts.replaceChildren(...facts.flatMap(([k, v]) => {
		const dt = document.createElement('dt');
		dt.textContent = k;
		const dd = document.createElement('dd');
		dd.textContent = v;
		return [dt, dd];
	}));
	el.facts.hidden = false;
	drawPlanSvg(res);
	drawWallsOnScan(res);
	el['show-plan'].disabled = !state.walls;
	el.glb.disabled = false;
	el['ifc-out'].disabled = false;
	el.usd.disabled = false;
	state.savedGlb = null;
}

function drawPlanSvg({ plan, rooms }) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const pad = 0.4;
	const x0 = b.minX / ppm - pad;
	const y0 = b.minY / ppm - pad;
	const w = (b.maxX - b.minX) / ppm + pad * 2;
	const h = (b.maxY - b.minY) / ppm + pad * 2;
	const NS = 'http://www.w3.org/2000/svg';
	el.plan.setAttribute('viewBox', `${x0} ${y0} ${w} ${h}`);
	el.plan.replaceChildren();
	for (const r of rooms) {
		const p = document.createElementNS(NS, 'polygon');
		p.setAttribute('class', 'r');
		p.setAttribute('points', r.polygon.map(([x, y]) => `${x / ppm},${y / ppm}`).join(' '));
		el.plan.append(p);
		const t = document.createElementNS(NS, 'text');
		t.setAttribute('x', r.cx / ppm);
		t.setAttribute('y', r.cy / ppm);
		t.textContent = `${r.areaM2.toFixed(1)} m²`;
		el.plan.append(t);
	}
	for (const wall of plan.walls) {
		const l = document.createElementNS(NS, 'line');
		l.setAttribute('class', 'w');
		l.setAttribute('x1', wall.x1 / ppm);
		l.setAttribute('y1', wall.y1 / ppm);
		l.setAttribute('x2', wall.x2 / ppm);
		l.setAttribute('y2', wall.y2 / ppm);
		l.setAttribute('stroke-width', wall.t / ppm);
		el.plan.append(l);
	}
	el.plan.hidden = false;
}

/** Wall centrelines at floor and ceiling height, drawn in the viewer's local frame. */
function drawWallsOnScan({ plan, toWorld, upAxis, floorHeight, ceilingHeight }) {
	const v = state.viewer;
	if (state.walls) v.overlay.remove(state.walls);
	state.walls = null;
	if (upAxis !== 'z') {
		setStatus('The plan is extracted. Wall lines are drawn only on Z-up scans, so the 3D overlay is skipped for this one.', 'info');
		return;
	}
	const o = v.origin;
	const top = floorHeight + ceilingHeight;
	const pos = [];
	const seg = (a, b) => pos.push(...a, ...b);
	for (const w of plan.walls) {
		const p1 = toWorld(w.x1, w.y1);
		const p2 = toWorld(w.x2, w.y2);
		const A = [p1.x - o[0], p1.y - o[1]];
		const B = [p2.x - o[0], p2.y - o[1]];
		seg([A[0], A[1], floorHeight - o[2]], [B[0], B[1], floorHeight - o[2]]);
		seg([A[0], A[1], top - o[2]], [B[0], B[1], top - o[2]]);
		seg([A[0], A[1], floorHeight - o[2]], [A[0], A[1], top - o[2]]);
		seg([B[0], B[1], floorHeight - o[2]], [B[0], B[1], top - o[2]]);
	}
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute(pos, 3));
	const lines = new LineSegments(g, new LineBasicMaterial({ color: 0x6ee7a2, depthTest: false, transparent: true }));
	lines.renderOrder = 10;
	lines.frustumCulled = false;
	const group = new Group();
	group.name = 'Extracted walls';
	group.add(lines);
	group.visible = el['show-plan'].checked;
	v.overlay.add(group);
	state.walls = group;
	v.invalidate();
}

// ---------------------------------------------------------------------------
// IFC

async function loadIfc(file) {
	if (!state.viewer?.info) {
		setStatus('Open a scan first, then add the IFC beside it.', 'error');
		return;
	}
	setStatus('Reading the IFC model…', 'info');
	try {
		state.ifc?.dispose();
		if (state.ifc) state.viewer.overlay.remove(state.ifc.group);
		const ifc = await IfcOverlay.load(new Uint8Array(await file.arrayBuffer()));
		state.ifc = ifc;
		state.ifcName = file.name;
		state.viewer.overlay.add(ifc.group);
		ifc.setOpacity(Number(el['ifc-opacity'].value));
		el['ifc-ctl'].hidden = false;
		el['ifc-align'].disabled = false;
		el['ifc-save'].disabled = false;
		alignIfc();
		setStatus(`Loaded ${escapeHtml(file.name)} beside the scan. Use Align to scan, or shift and rotate it by hand.`, 'success');
	} catch (err) {
		setStatus(`That IFC could not be opened: ${escapeHtml(err?.message || err)}`, 'error');
	}
}

/** Centre the IFC on the scan's footprint, at the scan's floor height. */
function alignIfc() {
	if (!state.ifc) return;
	const v = state.viewer;
	const sb = v.localBounds();
	state.ifc.place({ origin: [0, 0, 0], dx: 0, dy: 0, dz: 0, rotDeg: 0, pivot: new Vector3() });
	const ib = state.ifc.bounds();
	const dx = (sb.min[0] + sb.max[0]) / 2 - (ib.min.x + ib.max.x) / 2;
	const dy = (sb.min[1] + sb.max[1]) / 2 - (ib.min.y + ib.max.y) / 2;
	const dz = (state.result ? state.result.floorHeight - v.origin[2] : sb.min[2]) - ib.min.z;
	el['ifc-dx'].value = dx.toFixed(2);
	el['ifc-dy'].value = dy.toFixed(2);
	el['ifc-dz'].value = dz.toFixed(2);
	el['ifc-rot'].value = '0';
	placeIfc();
}

function placeIfc() {
	if (!state.ifc) return;
	const ib = state.ifc.bounds();
	state.ifc.place({
		origin: [0, 0, 0],
		dx: Number(el['ifc-dx'].value) || 0,
		dy: Number(el['ifc-dy'].value) || 0,
		dz: Number(el['ifc-dz'].value) || 0,
		rotDeg: Number(el['ifc-rot'].value) || 0,
		pivot: new Vector3((ib.min.x + ib.max.x) / 2, (ib.min.y + ib.max.y) / 2, 0),
	});
	state.viewer.invalidate();
}

function saveIfc() {
	if (!state.ifc) return;
	try {
		const bytes = state.ifc.save();
		download(new Blob([bytes], { type: 'application/x-step' }), state.ifcName.replace(/(\.ifc)?$/i, '-saved.ifc'));
		setStatus('Saved the IFC with web-ifc. The file is written back as it was read, with no changes to the model.', 'success');
	} catch (err) {
		setStatus(`Saving the IFC failed: ${escapeHtml(err?.message || err)}`, 'error');
	}
}

function downloadIfc() {
	const r = state.result;
	if (!r) return;
	const text = writeIfc({
		plan: r.plan,
		rooms: r.rooms,
		toWorld: r.toWorld,
		upAxis: r.upAxis,
		floorHeight: r.floorHeight,
		ceilingHeight: r.ceilingHeight,
		pixelM: state.extract.raster.pixel_m,
		name: r.plan.name,
	});
	download(new Blob([text], { type: 'application/x-step' }), `${(r.plan.name || 'scan').replace(/[^\w.-]+/g, '-')}.ifc`);
	setStatus('IFC written with walls, spaces and a storey in survey coordinates.', 'success');
}

// ---------------------------------------------------------------------------
// GLB and OpenUSD

/** The scan as a decimated point layer, aligned to the plan model's frame. */
function referenceCloud(maxPoints = 250_000) {
	const v = state.viewer;
	const r = state.result;
	const meshes = [...v.meshes.values()];
	const total = meshes.reduce((s, m) => s + m.userData.count, 0);
	if (!total) return null;
	const stride = Math.max(1, Math.ceil(total / maxPoints));
	const { plan } = r;
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2;
	const cy = (b.minY + b.maxY) / 2;
	const rs = state.extract.raster;
	const pm = rs.pixel_m;
	const ax = { x: 0, y: 1, z: 2 };
	const i1 = ax[rs.h1_axis];
	const i2 = ax[rs.h2_axis];
	const iu = ax[r.upAxis];
	const pos = [];
	const col = [];
	for (const m of meshes) {
		const p = m.userData.positions;
		const c = m.geometry.getAttribute('color');
		for (let k = 0; k < m.userData.count; k += stride) {
			const w = [p[k * 3] + v.origin[0], p[k * 3 + 1] + v.origin[1], p[k * 3 + 2] + v.origin[2]];
			const x = w[i1] - (rs.origin_h1 + cx * pm);
			const z = rs.row_sign * (w[i2] - rs.origin_h2) - cy * pm;
			pos.push(x, w[iu] - r.floorHeight, z);
			col.push(c.getX(k), c.getY(k), c.getZ(k));
		}
	}
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute(pos, 3));
	g.setAttribute('color', new Float32BufferAttribute(col, 3));
	const pts = new Points(g, new MeshBasicMaterial({ vertexColors: true }));
	pts.name = 'Scan reference';
	return pts;
}

async function buildGlb() {
	const r = state.result;
	const built = buildPlan3D(r.plan, r.rooms);
	try {
		if (el['ref-cloud'].checked && r.upAxis === 'z') {
			const cloud = referenceCloud();
			if (cloud) built.group.add(cloud);
		}
		return await new GLTFExporter().parseAsync(built.group, { binary: true });
	} finally {
		built.group.traverse((o) => {
			o.geometry?.dispose();
		});
	}
}

async function exportGlbClick() {
	if (!state.result) return;
	const before = el.glb.textContent;
	el.glb.disabled = true;
	el.glb.textContent = 'Building…';
	try {
		const glb = await buildGlb();
		download(new Blob([glb], { type: 'model/gltf-binary' }), `${(state.result.plan.name || 'scan').replace(/[^\w.-]+/g, '-')}.glb`);
		setStatus('GLB downloaded with the walls and floors' + (el['ref-cloud'].checked ? ' plus the scan as a reference layer.' : '.'), 'success');
	} catch (err) {
		setStatus(`The GLB export failed: ${escapeHtml(err?.message || err)}`, 'error');
	} finally {
		el.glb.textContent = before;
		el.glb.disabled = false;
	}
}

const USD_FILES = [
	['usdz', 'USDZ'],
	['zip', 'USD package (.zip)'],
	['usda', 'USDA text'],
	['report', 'Validation report'],
];

async function exportOpenUsd() {
	const r = state.result;
	if (!r || state.exportingUsd) return;
	state.exportingUsd = true;
	el.usd.disabled = true;
	el['usd-box'].hidden = false;
	el['usd-files'].replaceChildren();
	const bar = el['usd-bar'].firstElementChild;
	bar.style.width = '0%';
	try {
		el['usd-status'].textContent = 'Saving the model so the exporter can read it…';
		const glb = await buildGlb();
		const b64 = await new Promise((res, rej) => {
			const fr = new FileReader();
			fr.onload = () => res(String(fr.result).split(',')[1]);
			fr.onerror = () => rej(new Error('Could not encode the model.'));
			fr.readAsDataURL(new Blob([glb]));
		});
		const resp = await fetch('/api/floorplan?action=save', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ plan: r.plan, glb: b64 }),
		});
		const saved = await resp.json().catch(() => ({}));
		if (resp.status === 401) {
			const err = new Error('Sign in to export OpenUSD. A three.ws account is free.');
			err.signIn = true;
			throw err;
		}
		if (!resp.ok) throw new Error(saved.error_description || saved.message || `Saving failed (${resp.status}).`);
		el['usd-status'].textContent = 'Starting the OpenUSD export…';
		const ppm = effectiveScale(r.plan);
		const wb = wallBounds(r.plan);
		const size = Math.min(500, Math.max(0.01, Math.max((wb.maxX - wb.minX) / ppm, (wb.maxY - wb.minY) / ppm, r.ceilingHeight)));
		const job = await exportUsd(
			{ src: new URL(saved.glb_url, location.origin).href, label: 'building', size_m: Math.round(size * 100) / 100 },
			{
				onProgress: (j) => {
					const pct = Math.round((j.progress || 0) * 100);
					bar.style.width = `${pct}%`;
					el['usd-bar'].setAttribute('aria-valuenow', String(pct));
					el['usd-status'].textContent = `${j.stage_label || 'Working'}…`;
				},
			},
		);
		if (!job) return;
		bar.style.width = '100%';
		el['usd-status'].textContent = 'Ready. The walls and the scan reference layer are in the stage.';
		for (const [key, label] of USD_FILES) {
			const url = job.files?.[key];
			if (!url) continue;
			const a = document.createElement('a');
			a.href = url;
			a.textContent = label;
			a.rel = 'noopener';
			if (key !== 'report') a.download = '';
			else a.target = '_blank';
			el['usd-files'].append(a);
		}
	} catch (err) {
		bar.style.width = '0%';
		el['usd-status'].textContent = '';
		el['usd-box'].hidden = true;
		reportError(err);
	} finally {
		state.exportingUsd = false;
		el.usd.disabled = !state.result;
	}
}

// ---------------------------------------------------------------------------

renderSamples();
bindControls();
showOverlay('empty');
window.__rc = state;
