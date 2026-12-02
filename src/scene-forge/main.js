// Scene Forge editor (/scene-forge and /scene-forge/<id>). Home: describe a
// scene or drop a photo, watch the server build it stage by stage, browse what
// was forged. Scene page: the scene running live in <three-live> with
// three-live's AI editing plugin, refine-by-sentence, the script editor with
// validate and save-as-version, compiler diagnostics, the 60 Hz simulator, a
// closed-loop gym episode, GLB/USDZ downloads, a QR play link and WebXR.

import { compileScript, fetchGallery, fetchScene, gymClose, gymReset, gymStep, runTool, SceneApiError, streamScene } from './api.js';
import { gymActions, gymPlan, rankedNodes } from './gym-plan.js';
import { createLiveElement, loadThreeLive, nextLoad, runScript } from './live.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REMIX_KEY = 'scene-forge:remix';
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const EXAMPLES = [
	['Courtyard game', 'A walkable courtyard with a runner character, a ball to push into a glowing goal pad, and a crate that changes color when tapped'],
	['Marble run', 'A wooden marble run on a table: three ramps, a funnel and a cup at the bottom, with a marble that rolls down under physics'],
	['Bowling lane', 'A short bowling lane with ten pins and a ball you can grab and throw; knocking pins over scores points'],
	['Desk lamp', 'A desk with an articulated lamp that turns on and off when tapped, a mug and a stack of books'],
	['Solar system', 'A tabletop solar system model with the sun and four planets orbiting at different speeds; tapping a planet pauses it'],
	['Obstacle course', 'An obstacle course for a character: stepping stones over water, a moving platform, and a flag that completes the level when reached'],
];

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
	return node;
}

/** replaceChildren that skips null/false, which replaceChildren would print as text. */
function fill(node, ...children) {
	node.replaceChildren(...children.filter((c) => c != null && c !== false));
}

function toast(message) {
	const node = $('sfToast');
	node.textContent = message;
	node.hidden = false;
	requestAnimationFrame(() => node.classList.add('is-on'));
	clearTimeout(toast.timer);
	toast.timer = setTimeout(() => {
		node.classList.remove('is-on');
		node.hidden = true;
	}, 3200);
}

function setBusy(btn, busy) {
	btn.classList.toggle('is-busy', busy);
	btn.disabled = busy;
	btn.setAttribute('aria-busy', busy ? 'true' : 'false');
}

function showInline(node, text, kind = 'ok') {
	node.textContent = text;
	node.className = kind === 'error' ? 'sf-inline-error' : 'sf-inline-ok';
	node.hidden = !text;
}

function errorText(err, fallback) {
	if (err instanceof SceneApiError) {
		if (err.status === 429) return err.message || 'Too many requests. Give it a moment and try again.';
		if (err.code === 'scene_forge_unavailable') return 'Scene Forge cannot build on this deployment right now. Saved scenes still open and play.';
		return err.message || fallback;
	}
	if (err?.name === 'AbortError') return '';
	if (err instanceof TypeError) return 'Could not reach the server. Check your connection and try again.';
	return err?.message || fallback;
}

const relTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function timeAgo(iso) {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return '';
	const s = Math.round((t - Date.now()) / 1000);
	const units = [
		['year', 31_536_000],
		['month', 2_592_000],
		['week', 604_800],
		['day', 86_400],
		['hour', 3_600],
		['minute', 60],
	];
	for (const [unit, size] of units) if (Math.abs(s) >= size) return relTime.format(Math.round(s / size), unit);
	return 'just now';
}

const fmt = (n, digits = 2) => (Number.isFinite(n) ? Number(n.toFixed(digits)).toString() : '?');
const vec = (v) => (Array.isArray(v) ? `(${v.map((x) => fmt(x)).join(', ')})` : '?');
const pretty = (name) => String(name || '').replace(/[_-]+/g, ' ');
const SOURCE_LABEL = { prompt: 'From a prompt', image: 'From a photo', code: 'Hand-written script', refine: 'Refined' };

// ── routing ─────────────────────────────────────────────────────────────────

function sceneIdFromPath() {
	const m = /^\/scene-forge\/([^/]+)\/?$/.exec(location.pathname);
	return m && m[1] !== 'play' ? m[1] : null;
}

function navigate(path) {
	if (location.pathname + location.search + location.hash === path) return;
	history.pushState({}, '', path);
	route();
	window.scrollTo({ top: 0 });
}

function interceptLinks(root) {
	root.addEventListener('click', (e) => {
		const a = e.target.closest('a[data-nav]');
		if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		navigate(a.getAttribute('href'));
	});
}

function route() {
	const id = sceneIdFromPath();
	teardownScene();
	if (id) {
		$('sfHome').hidden = true;
		$('sfScene').hidden = false;
		openScene(id);
	} else {
		$('sfScene').hidden = true;
		$('sfHome').hidden = false;
		document.title = 'Scene Forge · Describe a scene, play it live · three.ws';
		loadGallery($('sfSearch').value.trim());
		intakeRemix();
	}
}

// ── progress (real server stages) ───────────────────────────────────────────

const STAGE_LABEL = {
	'reading-image': 'Reading the photo',
	writing: 'Writing the scene script',
	building: 'Compiling in the sandbox',
	repairing: 'Repairing what the compiler rejected',
	polishing: 'Polishing from compiler diagnostics',
	built: 'The scene compiles clean',
	saving: 'Rendering previews and exporting GLB and USDZ',
};

function createProgress(host, title) {
	host.replaceChildren();
	const clock = el('span', { class: 'sf-progress__clock', text: '0s' });
	const steps = el('ol', { class: 'sf-steps' });
	const box = el('div', { class: 'sf-progress', role: 'status', 'aria-live': 'polite' }, [el('div', { class: 'sf-progress__head' }, [el('span', { class: 'sf-progress__title', text: title }), clock]), steps]);
	host.append(box);
	host.hidden = false;
	const started = Date.now();
	const timer = setInterval(() => {
		const s = Math.round((Date.now() - started) / 1000);
		clock.textContent = s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
	}, 1000);
	let active = null;
	const finishActive = (cls) => {
		if (!active) return;
		active.classList.remove('is-active');
		active.classList.add(cls);
	};
	return {
		stage(evt) {
			finishActive('is-done');
			let detail = evt.attempt > 1 ? `attempt ${evt.attempt}` : '';
			if (evt.stage === 'repairing' && evt.problem?.message) detail = `${evt.problem.kind ? `${evt.problem.kind}: ` : ''}${evt.problem.message}`.slice(0, 220);
			if (evt.stage === 'polishing' && Array.isArray(evt.diagnostics)) detail = `${evt.diagnostics.length} diagnostic${evt.diagnostics.length === 1 ? '' : 's'} to address`;
			active = el('li', { class: 'is-active' }, [STAGE_LABEL[evt.stage] || pretty(evt.stage), detail ? el('small', { text: detail }) : null]);
			steps.append(active);
		},
		done() {
			finishActive('is-done');
			clearInterval(timer);
		},
		fail(message, retry) {
			finishActive('is-failed');
			clearInterval(timer);
			const err = el('div', { class: 'sf-progress__error', role: 'alert' }, [el('span', { text: message })]);
			if (retry) err.append(' ', el('button', { type: 'button', class: 'sf-link', text: 'Try again', onclick: retry }));
			box.append(err);
		},
		destroy() {
			clearInterval(timer);
			host.replaceChildren();
			host.hidden = true;
		},
	};
}

// ── home: create ────────────────────────────────────────────────────────────

const home = { photo: null, available: true, abort: null, gallery: null, debounce: null };

function renderExamples() {
	const host = $('sfExamples');
	host.replaceChildren(
		...EXAMPLES.map(([label, prompt]) =>
			el('button', {
				type: 'button',
				class: 'sf-chip',
				title: prompt,
				text: label,
				onclick: () => {
					$('sfPrompt').value = prompt;
					$('sfPrompt').focus();
				},
			}),
		),
	);
}

function setPhoto(file) {
	if (!file) return;
	if (!PHOTO_TYPES.has(file.type)) return showInline($('sfFormError'), 'Use a PNG, JPEG or WebP photo.', 'error');
	if (file.size > MAX_PHOTO_BYTES) return showInline($('sfFormError'), 'That photo is larger than 12 MB. Use a smaller one.', 'error');
	const reader = new FileReader();
	reader.onload = () => {
		home.photo = { dataUrl: String(reader.result), name: file.name };
		$('sfPhotoImg').src = home.photo.dataUrl;
		$('sfPhotoName').textContent = file.name;
		$('sfPhoto').classList.add('is-on');
		$('sfPrompt').placeholder = 'Optional: what to keep, add or make interactive';
		showInline($('sfFormError'), '');
	};
	reader.onerror = () => showInline($('sfFormError'), 'Could not read that file. Try another photo.', 'error');
	reader.readAsDataURL(file);
}

function clearPhoto() {
	home.photo = null;
	$('sfPhotoInput').value = '';
	$('sfPhoto').classList.remove('is-on');
	$('sfPhotoImg').removeAttribute('src');
	$('sfPrompt').placeholder = 'A walkable courtyard with a runner, a ball to push into a goal, and a crate that changes color when tapped';
}

async function forge({ body, host, title, button, onDone }) {
	const progress = createProgress(host, title);
	setBusy(button, true);
	try {
		const { scene } = await streamScene(body, { onStage: (evt) => progress.stage(evt) });
		progress.done();
		onDone(scene);
	} catch (err) {
		let message = errorText(err, 'The scene could not be built. Try again.');
		const last = err?.body?.lastProblem;
		if (last?.message) message += ` Last problem: ${last.message.slice(0, 200)}`;
		progress.fail(message, () => forge({ body, host, title, button, onDone }));
	} finally {
		setBusy(button, false);
	}
}

function submitForge(e) {
	e?.preventDefault();
	if (!home.available) return;
	const prompt = $('sfPrompt').value.trim();
	showInline($('sfFormError'), '');
	if (!home.photo && prompt.length < 3) {
		showInline($('sfFormError'), 'Describe the scene you want, or use a photo.', 'error');
		$('sfPrompt').focus();
		return;
	}
	const body = home.photo ? { action: 'from_image', image: home.photo.dataUrl, ...(prompt ? { prompt } : {}) } : { action: 'generate', prompt };
	forge({
		body,
		host: $('sfProgress'),
		title: home.photo ? 'Rebuilding your photo as a scene' : 'Forging your scene',
		button: $('sfSubmit'),
		onDone: (scene) => {
			clearPhoto();
			$('sfPrompt').value = '';
			navigate(`/scene-forge/${scene.id}`);
		},
	});
}

function wireForm() {
	const form = $('sfForm');
	form.addEventListener('submit', submitForge);
	$('sfPrompt').addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitForge(e);
	});
	$('sfPhotoBtn').addEventListener('click', () => $('sfPhotoInput').click());
	$('sfPhotoInput').addEventListener('change', (e) => setPhoto(e.target.files?.[0]));
	$('sfPhotoClear').addEventListener('click', clearPhoto);
	form.addEventListener('dragover', (e) => {
		if (![...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) return;
		e.preventDefault();
		form.classList.add('is-drop');
	});
	form.addEventListener('dragleave', () => form.classList.remove('is-drop'));
	form.addEventListener('drop', (e) => {
		const file = e.dataTransfer?.files?.[0];
		form.classList.remove('is-drop');
		if (!file) return;
		e.preventDefault();
		setPhoto(file);
	});
	$('sfPrompt').addEventListener('paste', (e) => {
		const file = [...(e.clipboardData?.files || [])].find((f) => PHOTO_TYPES.has(f.type));
		if (file) {
			e.preventDefault();
			setPhoto(file);
		}
	});
}

function setAvailable(available) {
	home.available = available;
	$('sfOffline').hidden = available;
	$('sfSubmit').disabled = !available;
	$('sfPhotoBtn').disabled = !available;
}

// ── home: remix intake from the player ──────────────────────────────────────

function readRemix() {
	try {
		const raw = sessionStorage.getItem(REMIX_KEY);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function intakeRemix() {
	const remix = location.hash === '#remix' ? readRemix() : null;
	$('sfRemix').hidden = !remix?.code;
	if (!remix?.code) return;
	$('sfRemixTitle').textContent = remix.title || 'a shared scene';
	showInline($('sfRemixError'), '');
}

function wireRemix() {
	$('sfRemixSave').addEventListener('click', async () => {
		const remix = readRemix();
		if (!remix?.code) return intakeRemix();
		const btn = $('sfRemixSave');
		setBusy(btn, true);
		showInline($('sfRemixError'), '');
		try {
			const out = await compileScript({ code: remix.code, parentId: remix.parentId && UUID_RE.test(remix.parentId) ? remix.parentId : null, prompt: remix.title ? `Remix of ${remix.title}` : undefined });
			if (!out.ok) {
				const first = out.validation?.diagnostics?.find((d) => d.severity === 'error');
				showInline($('sfRemixError'), `This script did not compile (${out.stage}): ${first?.message || out.error || 'the sandbox rejected it'}.`, 'error');
				return;
			}
			sessionStorage.removeItem(REMIX_KEY);
			toast('Saved your copy. Edit away.');
			navigate(`/scene-forge/${out.scene.id}`);
		} catch (err) {
			showInline($('sfRemixError'), errorText(err, 'Could not save the copy. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
		}
	});
	$('sfRemixDismiss').addEventListener('click', () => {
		try {
			sessionStorage.removeItem(REMIX_KEY);
		} catch {
			/* storage blocked: nothing was stored */
		}
		history.replaceState({}, '', '/scene-forge');
		$('sfRemix').hidden = true;
	});
}

// ── home: gallery ───────────────────────────────────────────────────────────

function skeletonCards(n = 6) {
	return Array.from({ length: n }, () => el('div', { class: 'sf-card sf-card--skeleton', 'aria-hidden': 'true' }, [el('div', { class: 'sf-card__thumb' }), el('div', { class: 'sf-card__body' }, [el('div', { class: 'sf-card__title' }), el('div', { class: 'sf-card__meta' })])]));
}

function sceneCard(s) {
	const meta = [s.meshCount ? `${s.meshCount} object${s.meshCount === 1 ? '' : 's'}` : null, SOURCE_LABEL[s.source] || null, timeAgo(s.createdAt)].filter(Boolean).join(' · ');
	return el('a', { class: 'sf-card', href: `/scene-forge/${s.id}`, 'data-nav': true, title: s.summary || s.prompt || s.title }, [
		el('div', { class: 'sf-card__thumb' }, s.thumb ? el('img', { src: s.thumb, alt: '', loading: 'lazy', decoding: 'async', width: 480, height: 300 }) : null),
		el('div', { class: 'sf-card__body' }, [el('span', { class: 'sf-card__title', text: s.title }), el('span', { class: 'sf-card__meta', text: meta })]),
	]);
}

async function loadGallery(q = '') {
	home.abort?.abort();
	const ctrl = new AbortController();
	home.abort = ctrl;
	const grid = $('sfGallery');
	const status = $('sfGalleryStatus');
	status.hidden = true;
	grid.setAttribute('aria-busy', 'true');
	grid.replaceChildren(...skeletonCards());
	try {
		const { scenes, available } = await fetchGallery({ limit: 24, q, signal: ctrl.signal });
		setAvailable(available !== false);
		grid.replaceChildren(...scenes.map(sceneCard));
		if (!scenes.length) {
			status.replaceChildren(
				...(q
					? [el('strong', { text: `No scenes match "${q}"` }), el('span', { text: 'Try another word, or forge it yourself above.' }), el('button', { type: 'button', class: 'sf-btn sf-btn--small', text: 'Clear search', onclick: clearSearch })]
					: [el('strong', { text: 'Nothing forged yet' }), el('span', { text: 'Describe a scene above or pick an example to make the first one.' })]),
			);
			status.hidden = false;
		}
	} catch (err) {
		if (err?.name === 'AbortError') return;
		grid.replaceChildren();
		status.replaceChildren(el('strong', { text: 'The gallery could not load' }), el('span', { text: errorText(err, 'The server did not answer.') }), el('button', { type: 'button', class: 'sf-btn sf-btn--small', text: 'Retry', onclick: () => loadGallery(q) }));
		status.hidden = false;
	} finally {
		if (home.abort === ctrl) grid.removeAttribute('aria-busy');
	}
}

function clearSearch() {
	$('sfSearch').value = '';
	$('sfSearch').focus();
	loadGallery();
}

function wireSearch() {
	$('sfSearch').addEventListener('input', (e) => {
		clearTimeout(home.debounce);
		home.debounce = setTimeout(() => loadGallery(e.target.value.trim()), 250);
	});
}

// ── scene page ──────────────────────────────────────────────────────────────

let view = null;

function teardownScene() {
	if (!view) return;
	view.dead = true;
	if (view.gym) gymClose(view.gym.sessionId).catch(() => {});
	view.live?.remove();
	view = null;
	$('sfViewport').replaceChildren();
	for (const id of ['sfRefineProgress']) {
		$(id).replaceChildren();
		$(id).hidden = true;
	}
}

function sceneError(title, text, retry) {
	const box = $('sfSceneError');
	box.replaceChildren(el('strong', { text: title }), el('span', { text }), el('div', { class: 'sf-actions' }, [retry ? el('button', { type: 'button', class: 'sf-btn', text: 'Retry', onclick: retry }) : null, el('a', { class: 'sf-btn sf-btn--primary', href: '/scene-forge', 'data-nav': true, text: 'Make a scene' })]));
	box.hidden = false;
	$('sfSceneBody').hidden = true;
}

async function openScene(id) {
	$('sfSceneError').hidden = true;
	$('sfSceneBody').hidden = true;
	if (!UUID_RE.test(id)) return sceneError('This is not a scene link', 'Scene links end in a scene id. Check that the whole link was copied.');
	const v = { id, dead: false, aiHistory: [], gym: null };
	view = v;
	let data;
	try {
		data = await fetchScene(id);
	} catch (err) {
		if (v.dead) return;
		if (err instanceof SceneApiError && err.status === 404) return sceneError('This scene does not exist', 'Nothing is saved under that id. It may have been made on another deployment.');
		return sceneError('The scene could not load', errorText(err, 'The server did not answer.'), () => openScene(id));
	}
	if (v.dead) return;
	v.scene = data.scene;
	v.savedCode = data.scene.code;
	v.code = data.scene.code;
	v.nodes = data.scene.stats?.nodes || [];
	document.title = `${data.scene.title} · Scene Forge · three.ws`;
	$('sfSceneBody').hidden = false;
	renderHeader(data.scene, data.lineage);
	renderFiles(data.scene);
	renderMetrics(data.scene.stats);
	renderDiagnostics(data.scene.diagnostics);
	renderNodes(v.nodes);
	fillTargets(v.nodes);
	resetEditor();
	resetSim();
	resetGym();
	setMode('live');
	mountLive(v);
}

function renderHeader(scene, lineage) {
	$('sfTitle').textContent = scene.title;
	$('sfSummary').textContent = scene.summary || '';
	$('sfSummary').hidden = !scene.summary;
	$('sfAsked').textContent = scene.prompt || '';
	$('sfAskedWrap').hidden = !scene.prompt;
	const meta = [SOURCE_LABEL[scene.source] || 'Saved scene', timeAgo(scene.createdAt), Number.isFinite(scene.views) && scene.views > 0 ? `${scene.views.toLocaleString('en-US')} view${scene.views === 1 ? '' : 's'}` : null].filter(Boolean);
	$('sfMeta').replaceChildren(meta.join(' · '));
	const parts = [];
	if (lineage?.parent) parts.push('Refined from ', el('a', { href: `/scene-forge/${lineage.parent.id}`, 'data-nav': true, text: lineage.parent.title }), '. ');
	const kids = lineage?.children || [];
	if (kids.length) {
		parts.push(`${kids.length} version${kids.length === 1 ? '' : 's'} made from this: `);
		kids.slice(0, 6).forEach((k, i) => parts.push(i ? ', ' : '', el('a', { href: `/scene-forge/${k.id}`, 'data-nav': true, text: k.title })));
		if (kids.length > 6) parts.push(` and ${kids.length - 6} more`);
		parts.push('.');
	}
	$('sfLineage').replaceChildren(...parts);
	$('sfLineage').hidden = !parts.length;
	$('sfOpenPlayer').href = `/scene-forge/play?scene=${scene.id}`;
}

function renderFiles(scene) {
	const f = scene.files || {};
	const items = [
		[f.glb, 'GLB', 'Web, Android, Blender, game engines', 'scene.glb'],
		[f.usdz, 'USDZ', 'iPhone, iPad and Vision Pro Quick Look', 'scene.usdz'],
		[`/api/scene-forge?id=${scene.id}&format=js`, 'Script', 'three-live source, runs in any <three-live>', null],
		[f.hero, 'Hero render', 'PNG from the scene camera', 'hero.png'],
		[f.sheet, 'Contact sheet', 'PNG with four views', 'sheet.png'],
	].filter(([href]) => href);
	$('sfDownloads').replaceChildren(...items.map(([href, label, note, name]) => el('a', { class: 'sf-download', href, download: name || true, rel: 'noopener' }, [el('strong', { text: label }), el('span', { text: note })])));
	$('sfModeSheet').hidden = !f.sheet;
	if (f.sheet) $('sfSheetImg').src = f.sheet;
	const playUrl = `${location.origin}/scene-forge/play?scene=${scene.id}`;
	$('sfPlayLink').href = playUrl;
	$('sfShare').hidden = true;
	$('sfShowQr').setAttribute('aria-expanded', 'false');
	$('sfXr').hidden = true;
	wireXrButton(scene);
}

async function wireXrButton(scene) {
	if (!scene.files?.glb || !navigator.xr?.isSessionSupported) return;
	const [vr, ar] = await Promise.all([navigator.xr.isSessionSupported('immersive-vr').catch(() => false), navigator.xr.isSessionSupported('immersive-ar').catch(() => false)]);
	if (!view || view.scene !== scene || (!vr && !ar)) return;
	$('sfXr').textContent = vr ? 'Open in VR' : 'Open in AR';
	$('sfXr').hidden = false;
}

function renderMetrics(stats = {}) {
	const size = stats.worldBounds?.size;
	const rows = [
		['Objects', stats.meshCount],
		['Nodes', stats.nodeCount],
		['Vertices', stats.vertexCount?.toLocaleString('en-US')],
		['Triangles', Number.isFinite(stats.indexCount) ? Math.round(stats.indexCount / 3).toLocaleString('en-US') : null],
		['Materials', stats.materialCount],
		['Lights', stats.lightCount],
		['Size', size ? `${size.map((x) => fmt(x, 1)).join(' x ')} m` : null],
		['Interactive', stats.hasInteractivity == null ? null : stats.hasInteractivity ? 'Yes' : 'No'],
		['Build time', Number.isFinite(stats.executionTimeMs) ? `${Math.round(stats.executionTimeMs)} ms` : null],
	].filter(([, v]) => v != null && v !== '');
	$('sfMetrics').replaceChildren(...rows.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: String(v) })])));
}

function renderDiagnostics(diags) {
	const list = Array.isArray(diags) ? diags : [];
	const order = { error: 0, warning: 1, info: 2 };
	const sorted = [...list].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
	$('sfDiags').replaceChildren(
		...(sorted.length
			? sorted.map((d) =>
					el('li', { class: 'sf-diag', 'data-severity': d.severity || 'info' }, [
						el('div', { class: 'sf-diag__head' }, [el('code', { text: d.code || 'TL' }), el('span', { text: d.severity || 'info' }), d.node ? el('span', { text: pretty(d.node) }) : null]),
						el('span', { text: d.message }),
						d.hint ? el('span', { class: 'sf-diag__hint', text: d.hint }) : null,
					]),
				)
			: [el('li', { class: 'sf-diag', 'data-severity': 'info' }, [el('span', { text: 'The compiler found nothing to fix.' })])]),
	);
}

function renderNodes(nodes) {
	$('sfNodes').replaceChildren(
		...(nodes.length
			? nodes.map((n) => el('li', {}, [el('code', { text: n.name, title: n.name }), el('span', { class: 'sf-tags' }, [...(n.traits || []).map((t) => el('span', { class: 'sf-tag', text: t })), ...(n.events || []).map((t) => el('span', { class: 'sf-tag sf-tag--event', text: t }))])]))
			: [el('li', {}, [el('span', { text: 'No named nodes. Name objects in the script to give them behaviors.' })])]),
	);
}

const GYM_TARGET_LABEL = { walk: 'Character', tap: 'Object to tap', watch: 'Body to watch' };

/** The gym panel's current plan for the open scene (see gym-plan.js). */
let gymMode = null;

function fillTargets(nodes) {
	const ranked = rankedNodes(nodes || []);
	const option = (name) => el('option', { value: name, text: pretty(name) });
	$('sfSimTarget').replaceChildren(...ranked.map((n) => option(n.name)));

	const plan = gymPlan(nodes);
	gymMode = plan.mode;
	// In watch mode there is nothing to act on, so the select picks which body
	// to follow: physics bodies first, then any named node.
	const bodies = ranked.filter((n) => n.traits?.some((t) => t === 'physics' || t === 'rigidBody'));
	const shown = plan.mode === 'watch' ? (bodies.length ? bodies : ranked).map((n) => n.name) : plan.targets;
	$('sfGymTarget').replaceChildren(...shown.map(option));
	$('sfGymTargetLabel').textContent = GYM_TARGET_LABEL[plan.mode] || 'Target';
	$('sfGymPad').hidden = plan.mode !== 'walk';
	$('sfGymTap').hidden = plan.mode !== 'tap';
	if (plan.mode === 'tap') $('sfGymTap').textContent = `Tap ${pretty(plan.targets[0])}`;
	$('sfGymStart').disabled = plan.mode === null;
	if (plan.mode === null) showInline($('sfGymError'), 'This scene has no named object to step or observe. Ask for one with "Refine".', 'error');
	else showInline($('sfGymError'), '');
}

function pickSimTarget(type) {
	const nodes = view?.nodes || [];
	const want = {
		moveCharacter: (n) => n.traits?.includes('character'),
		push: (n) => n.traits?.some((t) => t === 'physics' || t === 'rigidBody' || t === 'grab'),
		impulse: (n) => n.traits?.some((t) => t === 'physics' || t === 'rigidBody'),
		select: (n) => n.events?.includes('onSelect'),
	}[type];
	const hit = want && rankedNodes(nodes).find(want);
	if (hit) $('sfSimTarget').value = hit.name;
	$('sfSimTarget').disabled = !type;
}

// ── live viewport ───────────────────────────────────────────────────────────

async function mountLive(v) {
	$('sfViewportError').hidden = true;
	$('sfViewLoading').hidden = false;
	try {
		await loadThreeLive();
	} catch {
		if (v.dead) return;
		$('sfViewLoading').hidden = true;
		return viewportError('The 3D engine could not load. Reload the page to try again.');
	}
	if (v.dead) return;
	const live = createLiveElement();
	// three-live's AI plugin talks to our same-origin proxy (the provider key
	// stays on the server); the capability names that one origin.
	live.setAttribute('ai-endpoint', `${location.origin}/api/scene-forge/ai/chat/completions`);
	live.setAttribute('capabilities', `scripts ai network@${location.origin}`);
	live.setAttribute('ar', '');
	live.setAttribute('ar-modes', 'webxr scene-viewer quick-look');
	if (v.scene.files?.usdz) live.setAttribute('ios-src', v.scene.files.usdz);
	live.addEventListener('meshclick', (e) => {
		const name = e.detail?.name || e.detail?.mesh?.name;
		if (name) toast(pretty(name));
	});
	v.live = live;
	$('sfViewport').append(live);
	await runLive(v, v.code);
}

function viewportError(text) {
	const node = $('sfViewportError');
	node.textContent = text;
	node.hidden = !text;
}

/** Run a script in the viewport. Resolves true when it loaded. */
async function runLive(v, code) {
	if (!v.live) return false;
	$('sfViewLoading').hidden = false;
	viewportError('');
	const loaded = nextLoad(v.live, 45_000);
	runScript(v.live, code).catch(() => {});
	try {
		await loaded;
		return true;
	} catch (err) {
		if (!v.dead) viewportError(`The script failed to run: ${err?.message || 'the sandbox raised an error'}`);
		return false;
	} finally {
		if (!v.dead) $('sfViewLoading').hidden = true;
	}
}

function setMode(mode) {
	const sheet = mode === 'sheet';
	$('sfModeLive').setAttribute('aria-pressed', String(!sheet));
	$('sfModeSheet').setAttribute('aria-pressed', String(sheet));
	$('sfSheet').hidden = !sheet;
	$('sfViewport').hidden = sheet;
}

// ── share ───────────────────────────────────────────────────────────────────

async function copyText(text, done) {
	try {
		await navigator.clipboard.writeText(text);
		toast(done);
	} catch {
		toast('The browser blocked the clipboard. Copy the link from the QR panel instead.');
		toggleQr(true);
	}
}

async function toggleQr(force) {
	const share = $('sfShare');
	const open = force ?? share.hidden;
	share.hidden = !open;
	$('sfShowQr').setAttribute('aria-expanded', String(open));
	if (!open) return;
	const url = $('sfPlayLink').href;
	try {
		const { default: QRCode } = await import('qrcode');
		await QRCode.toCanvas($('sfQr'), url, { width: 112, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0d12', light: '#ffffff' } });
	} catch {
		$('sfShareNote').textContent = 'The QR code could not be drawn. Use the link below instead.';
	}
}

// ── refine (server rewrite, new version) ────────────────────────────────────

function wireRefine() {
	$('sfRefine').addEventListener('submit', (e) => {
		e.preventDefault();
		if (!view?.scene) return;
		const prompt = $('sfRefineInput').value.trim();
		if (prompt.length < 3) return $('sfRefineInput').focus();
		forge({
			body: { action: 'generate', prompt, parentId: view.scene.id },
			host: $('sfRefineProgress'),
			title: 'Refining into a new version',
			button: $('sfRefineSubmit'),
			onDone: (scene) => {
				$('sfRefineInput').value = '';
				toast('Saved as a new version.');
				navigate(`/scene-forge/${scene.id}`);
			},
		});
	});
}

// ── AI quick edit (three-live's plugin, in the viewport) ────────────────────

function wireAiEdit() {
	$('sfAiEdit').addEventListener('submit', async (e) => {
		e.preventDefault();
		const v = view;
		const instruction = $('sfAiInput').value.trim();
		if (!v?.live || !instruction) return $('sfAiInput').focus();
		if (typeof v.live.editScene !== 'function') return showInline($('sfAiStatus'), 'The AI editor is still loading. Try again in a moment.', 'error');
		const btn = $('sfAiSubmit');
		setBusy(btn, true);
		$('sfEditing').hidden = false;
		showInline($('sfAiStatus'), '');
		const before = v.code;
		try {
			const out = await v.live.editScene(instruction, { source: before });
			if (v.dead) return;
			if (!out?.applied) {
				showInline($('sfAiStatus'), out?.error || 'The edit could not be applied. Rephrase it and try again.', 'error');
				return;
			}
			v.aiHistory.push(before);
			setCode(out.code);
			$('sfAiInput').value = '';
			$('sfAiUndo').disabled = false;
			const repairs = out.repairs?.length || 0;
			showInline($('sfAiStatus'), `Applied${repairs ? ` after ${repairs} repair${repairs === 1 ? '' : 's'}` : ''}. Save a version to keep it.`);
		} catch (err) {
			if (!v.dead) showInline($('sfAiStatus'), errorText(err, 'The AI editor could not reach the model. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
			$('sfEditing').hidden = true;
		}
	});
	$('sfAiUndo').addEventListener('click', async () => {
		const v = view;
		if (!v?.live || !v.aiHistory.length) return;
		const undone = await v.live.undoEdit().catch(() => false);
		const previous = v.aiHistory.pop();
		if (undone) setCode(previous);
		else await runLive(v, previous).then((ok) => ok && setCode(previous));
		$('sfAiUndo').disabled = !v.aiHistory.length;
		showInline($('sfAiStatus'), 'Undid the last edit.');
	});
}

// ── script editor ───────────────────────────────────────────────────────────

function setCode(code) {
	if (!view) return;
	view.code = code;
	$('sfCode').value = code;
	markDirty();
}

function markDirty() {
	if (!view) return;
	const dirty = view.code !== view.savedCode;
	$('sfDirty').hidden = !dirty;
	$('sfSave').disabled = !dirty;
	$('sfRevert').hidden = !dirty;
}

function resetEditor() {
	$('sfCode').value = view.code;
	showInline($('sfCodeStatus'), '');
	showInline($('sfAiStatus'), '');
	$('sfAiUndo').disabled = true;
	$('sfAiInput').value = '';
	$('sfRefineInput').value = '';
	markDirty();
}

function firstError(validation) {
	return validation?.diagnostics?.find((d) => d.severity === 'error');
}

function wireEditor() {
	const area = $('sfCode');
	area.addEventListener('input', () => {
		if (!view) return;
		view.code = area.value;
		markDirty();
	});
	area.addEventListener('keydown', (e) => {
		if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
			e.preventDefault();
			area.setRangeText('\t', area.selectionStart, area.selectionEnd, 'end');
			area.dispatchEvent(new Event('input'));
		} else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			$('sfRun').click();
		} else if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			if (!$('sfSave').disabled) $('sfSave').click();
		}
	});

	$('sfRun').addEventListener('click', async () => {
		if (!view) return;
		const ok = await runLive(view, view.code);
		showInline($('sfCodeStatus'), ok ? 'Running the edited script.' : 'The script failed in the sandbox. See the message on the viewport.', ok ? 'ok' : 'error');
	});

	$('sfValidate').addEventListener('click', async () => {
		const v = view;
		if (!v) return;
		const btn = $('sfValidate');
		setBusy(btn, true);
		try {
			const out = await runTool('three_live_validate', { code: v.code });
			if (v.dead) return;
			const res = out.json;
			if (out.isError || !res) return showInline($('sfCodeStatus'), out.error || 'The compiler could not run this script.', 'error');
			renderDiagnostics(res.diagnostics);
			renderMetrics({ ...res.summary, executionTimeMs: res.executionTimeMs });
			const nodes = (res.nodes || []).map((n) => ({ name: n.name, traits: n.xrTraits || [], events: n.interactivityEvents || [] }));
			v.nodes = nodes;
			renderNodes(nodes);
			fillTargets(nodes);
			const count = res.diagnostics?.length || 0;
			if (res.valid) showInline($('sfCodeStatus'), `Valid: ${res.summary?.meshCount ?? 0} objects, ${count} diagnostic${count === 1 ? '' : 's'}.`);
			else showInline($('sfCodeStatus'), `Not valid: ${firstError(res)?.message || 'the compiler rejected the script'}.`, 'error');
		} catch (err) {
			if (!v.dead) showInline($('sfCodeStatus'), errorText(err, 'The compiler could not be reached. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
		}
	});

	$('sfSave').addEventListener('click', async () => {
		const v = view;
		if (!v || v.code === v.savedCode) return;
		const btn = $('sfSave');
		setBusy(btn, true);
		try {
			const out = await compileScript({ code: v.code, parentId: v.scene.id, prompt: v.scene.prompt || undefined });
			if (v.dead) return;
			if (!out.ok) {
				if (out.validation?.diagnostics) renderDiagnostics(out.validation.diagnostics);
				return showInline($('sfCodeStatus'), `Not saved, the ${out.stage || 'compile'} step failed: ${firstError(out.validation)?.message || out.error || 'the sandbox rejected the script'}.`, 'error');
			}
			toast('Saved as a new version.');
			navigate(`/scene-forge/${out.scene.id}`);
		} catch (err) {
			if (!v.dead) showInline($('sfCodeStatus'), errorText(err, 'Could not save. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
			markDirty();
		}
	});

	$('sfRevert').addEventListener('click', async () => {
		if (!view) return;
		setCode(view.savedCode);
		view.aiHistory = [];
		$('sfAiUndo').disabled = true;
		await runLive(view, view.code);
		showInline($('sfCodeStatus'), 'Back to the saved version.');
	});

	$('sfCopyCode').addEventListener('click', () => view && copyText(view.code, 'Script copied.'));
}

// ── simulate ────────────────────────────────────────────────────────────────

function resetSim() {
	$('sfSimType').value = '';
	pickSimTarget('');
	$('sfSimResult').hidden = true;
	$('sfSimResult').replaceChildren();
	showInline($('sfSimError'), '');
}

function simAction(type, target, duration) {
	if (!type || !target) return [];
	const at = Math.min(0.2, duration / 4);
	if (type === 'select') return [{ type, target, at }];
	if (type === 'moveCharacter') return [{ type, target, at, duration: Math.max(0.1, duration - at), direction: [1, 0, 0] }];
	if (type === 'impulse') return [{ type, target, at, direction: [0, 1, 0.4], amount: 6 }];
	return [{ type, target, at, direction: [1, 0, 0], amount: 4 }];
}

function movedBodies(bodies = [], from = 'initialTranslation', to = 'finalTranslation') {
	return bodies.filter((b) => {
		const a = b[from];
		const z = b[to];
		return Array.isArray(a) && Array.isArray(z) && a.some((x, i) => Math.abs(x - z[i]) > 0.001);
	});
}

function kv(pairs) {
	return el(
		'div',
		{ class: 'sf-kv' },
		pairs.filter(([, v]) => v != null).map(([k, v]) => el('span', {}, [`${k} `, el('b', { text: String(v) })])),
	);
}

function wireSim() {
	$('sfSimType').addEventListener('change', (e) => pickSimTarget(e.target.value));
	$('sfSimRun').addEventListener('click', async () => {
		const v = view;
		if (!v) return;
		const duration = Math.min(20, Math.max(0.5, Number($('sfSimDuration').value) || 3));
		const actions = simAction($('sfSimType').value, $('sfSimTarget').value, duration);
		const btn = $('sfSimRun');
		setBusy(btn, true);
		showInline($('sfSimError'), '');
		try {
			const out = await runTool('three_live_sim', { code: v.code, duration, actions, includeFilmstrip: true });
			if (v.dead) return;
			const r = out.json;
			if (out.isError || !r) return showInline($('sfSimError'), out.error || 'The simulator could not run this script.', 'error');
			const moved = movedBodies(r.bodies);
			const result = $('sfSimResult');
			fill(result,
				kv([
					['Simulated', `${fmt(r.durationSec, 1)} s`],
					['Ticks', r.ticksSimulated],
					['Score', r.score],
					['State', r.scenarioState],
					['Objectives done', r.completedObjectives?.length ?? 0],
					['Events', r.triggeredEvents?.length ?? 0],
				]),
				moved.length
					? el('ul', { class: 'sf-moved', 'aria-label': 'Bodies that moved' }, moved.map((b) => el('li', { text: `${b.name}  ${vec(b.initialTranslation)} → ${vec(b.finalTranslation)}` })))
					: el('p', { class: 'sf-note', text: actions.length ? 'Nothing moved. The target may need a physics or character trait for this action.' : 'Nothing moved on its own. Add an action to poke the scene.' }),
				r.triggeredEvents?.length ? el('p', { class: 'sf-note', text: `Fired: ${r.triggeredEvents.join(', ')}` }) : null,
				...(out.images || []).map((img) => el('img', { src: `data:${img.mime};base64,${img.base64}`, alt: 'Simulation filmstrip, frames left to right in time order' })),
			);
			result.hidden = false;
		} catch (err) {
			if (!v.dead) showInline($('sfSimError'), errorText(err, 'The simulator could not be reached. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
		}
	});
}

// ── gym ─────────────────────────────────────────────────────────────────────

function setPad(enabled) {
	for (const b of $('sfGymPad').querySelectorAll('button')) b.disabled = !enabled;
	$('sfGymTap').disabled = !enabled;
	$('sfGymWait').disabled = !enabled;
	$('sfGymStop').hidden = !enabled;
	$('sfGymTarget').disabled = enabled && gymMode === 'walk';
}

function resetGym() {
	setPad(false);
	$('sfGymResult').hidden = true;
	$('sfGymResult').replaceChildren();
	if (!$('sfGymStart').disabled) showInline($('sfGymError'), '');
}

function renderGym(out, prevPos) {
	const o = out.observation || {};
	const target = $('sfGymTarget').value;
	const body = o.bodies?.find((b) => b.name === target);
	fill($('sfGymResult'),
		kv([
			['Step', o.step ?? out.steps ?? 0],
			['Time', `${fmt(o.timeSec ?? 0, 2)} s`],
			['Reward', fmt(o.reward ?? 0, 3)],
			['Score', o.score ?? 0],
			['State', o.scenarioState],
			['Done', o.done ? 'yes' : 'no'],
		]),
		body ? el('p', { class: 'sf-note', text: `${pretty(target)} at ${vec(body.position)}${prevPos ? `, was ${vec(prevPos)}` : ''}` }) : null,
		o.newObjectives?.length ? el('p', { class: 'sf-inline-ok', text: `Objective complete: ${o.newObjectives.join(', ')}` }) : null,
		out.frame?.base64 ? el('img', { src: `data:${out.frame.mime || 'image/png'};base64,${out.frame.base64}`, alt: `Rendered frame at step ${o.step ?? 0}` }) : null,
	);
	$('sfGymResult').hidden = false;
	return body?.position || null;
}

function wireGym() {
	$('sfGymStart').addEventListener('click', async () => {
		const v = view;
		if (!v) return;
		const btn = $('sfGymStart');
		setBusy(btn, true);
		showInline($('sfGymError'), '');
		try {
			if (v.gym) await gymClose(v.gym.sessionId).catch(() => {});
			const dirty = v.code !== v.savedCode;
			const out = await gymReset(dirty ? { code: v.code } : { sceneId: v.scene.id });
			if (v.dead) return gymClose(out.sessionId).catch(() => {});
			v.gym = { sessionId: out.sessionId, pos: renderGym(out, null), busy: false };
			btn.querySelector('.sf-btn__label').textContent = 'Restart episode';
			setPad(true);
		} catch (err) {
			if (!v.dead) showInline($('sfGymError'), errorText(err, 'The gym could not start. Try again.'), 'error');
		} finally {
			setBusy(btn, false);
		}
	});

	/** One gym step: the actions for this press, then half a second of physics. */
	async function step(btn, actions) {
		const v = view;
		if (!v?.gym || v.gym.busy) return;
		v.gym.busy = true;
		btn.classList.add('is-busy');
		try {
			const out = await gymStep({ sessionId: v.gym.sessionId, actions, ticks: 30 });
			if (v.dead || !v.gym) return;
			v.gym.pos = renderGym(out, v.gym.pos);
		} catch (err) {
			if (v.dead) return;
			showInline($('sfGymError'), errorText(err, 'That step failed. Try again.'), 'error');
			if (err instanceof SceneApiError && err.status === 404) {
				v.gym = null;
				setPad(false);
			}
		} finally {
			if (v.gym) v.gym.busy = false;
			btn.classList.remove('is-busy');
		}
	}

	$('sfGymPad').addEventListener('click', (e) => {
		const btn = e.target.closest('button[data-dir]');
		if (!btn || gymMode !== 'walk') return;
		const direction = btn.dataset.dir.split(',').map(Number);
		step(btn, gymActions('walk', { target: $('sfGymTarget').value, direction }));
	});

	$('sfGymTap').addEventListener('click', (e) => {
		if (gymMode !== 'tap') return;
		step(e.currentTarget, gymActions('tap', { target: $('sfGymTarget').value }));
	});

	$('sfGymWait').addEventListener('click', (e) => step(e.currentTarget, gymActions('wait')));

	$('sfGymTarget').addEventListener('change', () => {
		if (gymMode === 'tap') $('sfGymTap').textContent = `Tap ${pretty($('sfGymTarget').value)}`;
	});

	$('sfGymStop').addEventListener('click', async () => {
		const v = view;
		if (!v?.gym) return;
		const { sessionId } = v.gym;
		v.gym = null;
		setPad(false);
		$('sfGymStart').querySelector('.sf-btn__label').textContent = 'Start episode';
		await gymClose(sessionId).catch(() => {});
		toast('Episode ended.');
	});

	// Free the server-side episode when the tab goes away.
	window.addEventListener('pagehide', () => {
		if (!view?.gym) return;
		fetch('/api/scene-forge', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'gym_close', sessionId: view.gym.sessionId }) }).catch(() => {});
	});
}

// ── boot ────────────────────────────────────────────────────────────────────

function wireScenePage() {
	$('sfModeLive').addEventListener('click', () => setMode('live'));
	$('sfModeSheet').addEventListener('click', () => setMode('sheet'));
	$('sfRestart').addEventListener('click', () => view && runLive(view, view.code));
	$('sfCopyLink').addEventListener('click', () => copyText($('sfPlayLink').href, 'Play link copied. It opens on any phone, with View in AR.'));
	$('sfShowQr').addEventListener('click', () => toggleQr());
	$('sfXr').addEventListener('click', () => view && location.assign(`/scene-forge/play?scene=${view.scene.id}&xr=1`));
	wireRefine();
	wireAiEdit();
	wireEditor();
	wireSim();
	wireGym();
}

renderExamples();
wireForm();
wireRemix();
wireSearch();
wireScenePage();
interceptLinks(document.querySelector('main.sf'));
window.addEventListener('popstate', route);
route();
