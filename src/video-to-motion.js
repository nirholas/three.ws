// /video-to-motion: turn a video of one to four people into animation files.
//
// By default everything happens in this browser (src/group-mocap/): the video is
// never uploaded, each performer gets their own track and their own avatar, and
// the cast shares one stage. Two things still go to the server worker that
// /motion-swap uses: 360 footage, and a capture with fingers.
//
// Downloads: GLB (one performer, or the whole cast in formation), BVH on the
// platform's canonical skeleton, FBX through /api/forge-remesh, and a video of
// the footage above the animated cast.
//
// The clip can also come from Grok: "Describe a move" has Grok Imagine film a
// person doing it, on the visitor's own xAI key (src/video-to-motion-grok.js),
// and the result is captured here like any other video.

import {
	buildCaptureBody,
	classifyCaptureError,
	createMotion360Stage,
	createReframePanel,
	fileProblem,
	inspectVideoFile,
	isRawCameraFile,
	reframeUrlOf,
} from './motion-360.js';
import { COLOURS, drawSkeletons } from './group-mocap/overlay.js';
import { createGrokFilm } from './video-to-motion-grok.js';
import { detectArDevice } from './ar-links.js';
import { renderQRToSVG } from './erc8004/qr.js';
import { arRoute, hostGlb, moveArLink, SignInRequired } from './video-to-motion-ar.js';

const STOCK_AVATARS = [
	{ id: 'default', name: 'Standard', url: '/avatars/default.glb' },
	{ id: 'michelle', name: 'Michelle', url: '/avatars/michelle.glb' },
	{ id: 'xbot', name: 'X Bot', url: '/avatars/xbot.glb' },
	{ id: 'realistic-female', name: 'Realistic', url: '/avatars/realistic-female.glb' },
	{ id: 'realistic-male', name: 'Realistic 2', url: '/avatars/realistic-male.glb' },
];

const POLL_MS = 3000;
const CONVERT_POLL_MS = 2_500;
const CONVERT_TIMEOUT_MS = 180_000;
const EVERYONE = 'all';

const $ = (id) => document.getElementById(id);

const state = {
	stage: null, // createStage() once the first capture is ready
	file: null, // the video on this device, for footage and the video export
	footageUrl: null,
	capture: null, // Capture from group-mocap; null for a server capture
	cast: [], // { id, clip, avatarUrl, hidden, seen }
	selected: 'A',
	avatarUrl: '', // picked before a capture, for the first performer
	playing: true,
	time: 0,
	duration: 0,
	trimStart: 0,
	trimEnd: 0,
	inPlace: false,
	busy: null, // AbortController of the running capture or export
	session: false,
	agents: [],
	pending: null, // { file, inspection } while the 360 stage is open
};

let stage360 = null;
let reframe = null;
let grok = null;
// The processing and failure titles as the page shipped them (translated),
// restored after the Grok steps borrow those overlays.
let captureTitle = '';
let failTitle = '';

const EXPORT_BUTTONS = ['vtm-export-ar', 'vtm-export-glb', 'vtm-export-bvh', 'vtm-export-fbx', 'vtm-export-video'];

function setStatus(text, kind = 'info') {
	const el = $('vtm-status');
	if (!el) return;
	el.textContent = text;
	el.dataset.kind = kind;
	el.hidden = !text;
}

function showStage(stage) {
	if (stage !== 'pick') stage360?.hide();
	if (stage !== 'ready') reframe?.hide();
	for (const s of ['empty', 'processing', 'failed', 'limit', 'pick']) {
		const el = $(`vtm-stage-${s}`);
		if (el) el.hidden = s !== stage;
	}
	const ready = stage === 'ready';
	$('vtm-stage').classList.toggle('is-ready', ready);
	$('vtm-stage-ready').hidden = !ready;
	$('vtm-trim-row').hidden = !ready;
	$('vtm-controls').hidden = !ready;
	$('vtm-cast-card').hidden = !ready;
	if (!ready) {
		$('vtm-footage').hidden = true;
		$('vtm-video').pause();
	}
	for (const id of EXPORT_BUTTONS) $(id).disabled = !ready;
	if (ready) $('vtm-export-video').disabled = !state.file;
}

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`;

// ---------------------------------------------------------------------------
// Server capture (the /api/motion-swap worker): 360 clips and fingers
// ---------------------------------------------------------------------------

async function uploadVideo(file) {
	const problem = fileProblem(file);
	if (problem) throw new Error(problem);
	const type = file.type || 'video/mp4';
	setStatus('Requesting upload slot…');
	const presign = await fetch('/api/motion-swap', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ action: 'upload', content_type: type, size_bytes: file.size }),
	});
	const slot = await presign.json();
	if (presign.status >= 500) {
		const err = new Error('Server capture is offline right now.');
		err.offline = true;
		throw err;
	}
	if (!presign.ok) throw new Error(slot?.message || 'Upload is unavailable right now.');

	setStatus('Uploading video…');
	const put = await fetch(slot.upload_url, {
		method: slot.method || 'PUT',
		headers: slot.headers || { 'content-type': type },
		body: file,
	}).catch(() => {
		throw new Error('The upload was interrupted before it finished. Check your connection and try again.');
	});
	if (!put.ok) throw new Error(`Upload failed (${put.status}). Try again.`);
	return slot.public_url;
}

async function submitJob(videoUrl, capture) {
	setStatus('Starting capture…');
	const res = await fetch('/api/motion-swap', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(buildCaptureBody(videoUrl, capture)),
	});
	const data = await res.json();
	if (res.status === 429) {
		const err = new Error(data?.message || 'Too many captures from this connection. Try again later.');
		err.limited = true;
		throw err;
	}
	if (res.status >= 500) {
		const err = new Error('Server capture is offline right now.');
		err.offline = true;
		throw err;
	}
	if (!res.ok) throw new Error(data?.message || 'Capture could not start.');
	return data;
}

async function pollJob(jobId, etaSeconds) {
	const started = Date.now();
	for (;;) {
		await new Promise((r) => setTimeout(r, POLL_MS));
		const res = await fetch(`/api/motion-swap?job=${encodeURIComponent(jobId)}`);
		const data = await res.json().catch(() => ({}));
		if (res.status >= 400) {
			throw new Error(data?.message || `Capture status unavailable (${res.status}).`);
		}
		if (data.status === 'done' && data.clip_url) return data;
		if (data.status === 'failed') {
			const err = new Error(data.error || 'Capture failed. Make sure one person is clearly visible.');
			err.code = data.error_code || '';
			throw err;
		}
		const elapsed = Math.round((Date.now() - started) / 1000);
		const pct = etaSeconds ? Math.min(95, Math.round((elapsed / etaSeconds) * 100)) : null;
		const bar = $('vtm-progress-bar');
		if (bar && pct !== null) bar.style.width = `${pct}%`;
		const note = $('vtm-processing-note');
		if (note) {
			note.textContent =
				pct !== null
					? `Tracking motion… ${pct}% (about ${Math.max(1, etaSeconds - elapsed)}s left)`
					: `Tracking motion… ${elapsed}s`;
		}
	}
}

// A chosen file is inspected first: a stitched 360 clip (2:1) or a raw camera
// file goes to the 360 stage to pick the person; anything else is captured as
// before.
async function onFileChosen(file) {
	grok?.clear();
	setStatus('Reading the clip…');
	const inspection = await inspectVideoFile(file);
	setStatus('');
	state.pending = { file, inspection };
	if (inspection.kind === 'raw') {
		showStage('pick');
		await stage360.review(file, inspection);
		return;
	}
	const is360 = inspection.kind === 'equirect';
	const problem = fileProblem(file, { is360 });
	if (problem) {
		showStage('pick');
		stage360.failure({
			title: 'That file is too large',
			text: problem,
			retryLabel: 'Choose another video',
			onRetry: resetToEmpty,
			single: true,
		});
		return;
	}
	if (is360) {
		showStage('pick');
		await stage360.review(file, inspection);
		return;
	}
	await handleFile(file, null);
}

function resetToEmpty() {
	showStage('empty');
	setStatus('');
	state.pending = null;
}

async function handleFile(file, capture, { count, onDevice = false } = {}) {
	// The browser engine reads a flat picture, so a 360 clip always goes to the
	// worker, which can follow a person around the sphere.
	const onServer = !onDevice && (Boolean(capture) || $('vtm-engine').value === 'server');
	resetProcessing();
	showStage('processing');
	setProgress(0);
	setStatus('');
	const note = $('vtm-processing-note');
	note.textContent = 'Getting ready…';
	$('vtm-cancel').hidden = onServer;
	try {
		if (onServer) {
			note.textContent = capture
				? 'Following the person around the 360 view, then tracking pose.'
				: 'Sending the video to the capture worker.';
			await captureOnServer(file, capture);
		} else await captureHere(file, count);
	} catch (err) {
		if (err?.name === 'AbortError') {
			resetToEmpty();
			return;
		}
		if (err?.limited) showStage('limit');
		else if (capture && classifyCaptureError(err?.message, err?.code) === 'subject_lost') {
			showStage('pick');
			stage360.failure({
				title: 'We lost track of the person',
				text: err.message,
				retryLabel: 'Pick the person again',
				onRetry: () => {
					showStage('pick');
					stage360.review(file, state.pending?.inspection);
				},
			});
		} else {
			showStage('failed');
			const local = err?.offline && !capture;
			$('vtm-fail-reason').textContent = local
				? `${err.message} This browser can do it instead, without uploading anything.`
				: err?.message || 'Make sure everyone is clearly visible and well lit.';
			$('vtm-local').hidden = !local;
		}
		setStatus('');
	} finally {
		state.busy = null;
	}
}

async function captureOnServer(file, capture) {
	const videoUrl = await uploadVideo(file);
	const job = await submitJob(videoUrl, capture);
	const done = await pollJob(job.job_id, job.eta_seconds);
	setStatus('Loading motion…');
	const clip = await fetch(done.clip_url).then((r) => {
		if (!r.ok) throw new Error(`The captured motion could not be loaded (${r.status}). Try again.`);
		return r.json();
	});
	// The worker may have re-timed a 360 clip, so only a flat video is shown as
	// footage next to its own motion.
	await present({ file: capture ? null : file, capture: null, cast: [{ id: 'A', clip, seen: null }] });
	const reframeUrl = reframeUrlOf(done);
	if (reframeUrl) reframe.show(reframeUrl);
}

// ---------------------------------------------------------------------------
// Capture in this browser
// ---------------------------------------------------------------------------

function setProgress(done) {
	$('vtm-progress-bar').style.width = `${Math.round(done * 100)}%`;
}

async function captureHere(file, count) {
	const { captureGroup } = await import('./group-mocap/capture.js');
	state.busy = new AbortController();
	const note = $('vtm-processing-note');
	// Share of the bar each step takes, and when it began.
	const steps = {
		load: [0, 0.04, () => 'Loading the pose model…'],
		find: [0.04, 0.3, (left) => `Finding everyone in the video${left}`],
		read: [0.3, 0.98, (left) => `Reading every move${left}`],
		solve: [0.98, 1, () => 'Building the animation…'],
	};
	let current = '';
	let began = 0;
	const capture = await captureGroup(file, {
		count: count ?? (Number($('vtm-count').value) || 0),
		signal: state.busy.signal,
		onProgress: ({ stage, done }) => {
			if (stage !== current) {
				current = stage;
				began = performance.now();
			}
			const [from, to, text] = steps[stage];
			setProgress(from + (to - from) * done);
			const spent = (performance.now() - began) / 1000;
			const left = done > 0.05 ? Math.round((spent * (1 - done)) / done) : 0;
			note.textContent = text(left > 1 ? `, about ${left > 90 ? `${Math.round(left / 60)} min` : `${left}s`} to go` : '…');
		},
	});
	await present({
		file,
		capture,
		cast: capture.performers.map((p) => ({ id: p.id, clip: p.clip, seen: p.seen })),
	});
	if (capture.truncated) setStatus('Only the first 90 seconds were captured. Trim the video to reach a later part.');
	else if (capture.stride > 1) {
		setStatus(
			`This device has no fast graphics, so ${Math.round(capture.fps / capture.stride)} frames a second were read and the rest filled in. A computer with a graphics card reads every frame.`,
		);
	}
}

// ---------------------------------------------------------------------------
// The result: avatars, footage and one shared clock
// ---------------------------------------------------------------------------

async function bootStage() {
	if (state.stage) return state.stage;
	const { createStage } = await import('./group-mocap/stage.js');
	state.stage = createStage($('vtm-canvas'), { onFrame: tick });
	$('vtm-canvas').addEventListener('dblclick', () => state.stage.frameCast());
	return state.stage;
}

function layout() {
	if (!state.stage) return;
	const w = $('vtm-canvas-wrap').clientWidth || 960;
	// Under the footage the stage is a wide strip, so both fit on one screen.
	const aspect = $('vtm-footage').hidden ? 16 / 9 : 2.2;
	state.stage.resize(w, Math.max(240, Math.round(w / aspect)));
	const video = $('vtm-video');
	const overlay = $('vtm-overlay');
	const ratio = Math.min(2, window.devicePixelRatio || 1);
	overlay.width = Math.round(video.clientWidth * ratio);
	overlay.height = Math.round(video.clientHeight * ratio);
}

async function present({ file, capture, cast }) {
	const stage = await bootStage();
	stage.clear();
	state.file = file;
	state.capture = capture;
	state.duration = Math.max(...cast.map((p) => p.clip.duration ?? 0));
	state.trimStart = 0;
	state.trimEnd = state.duration;
	state.time = 0;
	state.playing = true;
	state.inPlace = false;
	$('vtm-in-place').checked = false;
	// Everyone starts as someone different, beginning with the avatar picked
	// before the capture ran.
	const first = Math.max(0, STOCK_AVATARS.findIndex((a) => a.url === state.avatarUrl));
	state.cast = cast.map((p, i) => ({
		...p,
		hidden: false,
		avatarUrl: i === 0 && state.avatarUrl ? state.avatarUrl : STOCK_AVATARS[(first + i) % STOCK_AVATARS.length].url,
	}));
	state.selected = state.cast[0].id;
	setStatus('Loading avatars…');
	let replaced = '';
	await Promise.all(
		state.cast.map(async (p) => {
			try {
				await stage.setPerformer({ ...p, colour: COLOURS[p.id] });
			} catch (err) {
				// A custom avatar that will not load should not cost the capture.
				if (p.avatarUrl === STOCK_AVATARS[0].url) throw err;
				replaced = `${err.message} Performer ${p.id} is played by ${STOCK_AVATARS[0].name} for now.`;
				p.avatarUrl = STOCK_AVATARS[0].url;
				await stage.setPerformer({ ...p, colour: COLOURS[p.id] });
			}
		}),
	);
	showFootage(file);
	showStage('ready');
	$('vtm-footage').hidden = !file || !$('vtm-show-footage').checked;
	renderCast();
	wireRanges();
	layout();
	stage.setInPlace(false);
	stage.frameCast();
	stage.loop.start();
	setStatus(replaced, replaced ? 'error' : 'info');
}

function showFootage(file) {
	const video = $('vtm-video');
	if (state.footageUrl) URL.revokeObjectURL(state.footageUrl);
	state.footageUrl = file ? URL.createObjectURL(file) : null;
	if (!file) {
		video.removeAttribute('src');
		return;
	}
	video.src = state.footageUrl;
	video.muted = !$('vtm-sound').checked;
}

// The footage is the master clock while it plays, so the avatars follow the
// music. Without footage the frame timer takes over.
function tick(dt) {
	const video = $('vtm-video');
	const onVideo = Boolean(state.file) && !$('vtm-footage').hidden && video.readyState >= 2;
	if (onVideo) {
		if (state.playing && video.paused) video.play().catch(() => {});
		if (!state.playing && !video.paused) video.pause();
		if (state.playing && !video.seeking) state.time = video.currentTime;
	} else if (state.playing) state.time += dt;
	if (state.time >= state.trimEnd - 1e-3 || state.time < state.trimStart - 0.05) seek(state.trimStart);
	state.stage.seek(state.time);
	if (reframe?.visible) reframe.sync(state.time, state.playing);
	if (state.file && state.capture && !$('vtm-footage').hidden) {
		const canvas = $('vtm-overlay');
		const ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		if ($('vtm-show-bones').checked) {
			drawSkeletons(ctx, state.capture, state.time, canvas.width, canvas.height, { hidden: hiddenIds() });
		}
	}
	const scrub = $('vtm-scrub');
	if (document.activeElement !== scrub || state.playing) scrub.value = String(state.time);
	$('vtm-time').textContent = `${clock(state.time)} / ${clock(state.duration)}`;
}

function seek(t) {
	state.time = Math.max(0, Math.min(state.duration, t));
	const video = $('vtm-video');
	if (state.file && video.readyState >= 1) video.currentTime = state.time;
}

function setPlaying(on) {
	state.playing = on;
	$('vtm-play').setAttribute('aria-pressed', String(on));
}

const hiddenIds = () => new Set(state.cast.filter((p) => p.hidden).map((p) => p.id));
const performer = (id) => state.cast.find((p) => p.id === id);

function wireRanges() {
	const { duration } = state;
	for (const [id, value] of [['vtm-scrub', 0], ['vtm-trim-start', 0], ['vtm-trim-end', duration]]) {
		const el = $(id);
		el.min = '0';
		el.max = String(duration);
		el.step = '0.01';
		el.value = String(value);
	}
	$('vtm-trim-start-out').textContent = clock(0);
	$('vtm-trim-end-out').textContent = clock(duration);
}

// ---------------------------------------------------------------------------
// The cast panel
// ---------------------------------------------------------------------------

function el(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (k in node && k !== 'list') node[k] = v;
		else node.setAttribute(k, v);
	}
	node.append(...children);
	return node;
}

function avatarName(url) {
	return STOCK_AVATARS.find((a) => a.url === url)?.name || 'Your own';
}

function renderCast() {
	const list = $('vtm-cast');
	list.replaceChildren(
		...state.cast.map((p) => {
			const dot = el('span', { className: 'vtm-dot' });
			dot.style.background = COLOURS[p.id];
			const pick = el(
				'button',
				{ type: 'button', className: 'vtm-person', ariaPressed: String(p.id === state.selected) },
				dot,
				el('strong', { textContent: p.id }),
				el('span', { textContent: avatarName(p.avatarUrl) }),
				el('small', { textContent: p.seen === null ? '' : `seen ${Math.round(p.seen * 100)}%` }),
			);
			pick.setAttribute('aria-label', `Performer ${p.id}, played by ${avatarName(p.avatarUrl)}. Select.`);
			pick.addEventListener('click', () => {
				state.selected = p.id;
				renderCast();
			});
			const show = el('button', {
				type: 'button',
				className: 'vtm-btn vtm-btn--small',
				textContent: p.hidden ? 'Show' : 'Hide',
			});
			show.setAttribute('aria-label', `${p.hidden ? 'Show' : 'Hide'} performer ${p.id}`);
			show.addEventListener('click', () => {
				p.hidden = !p.hidden;
				state.stage.setVisible(p.id, !p.hidden);
				renderCast();
			});
			return el('li', {}, pick, ...(state.cast.length > 1 ? [show] : []));
		}),
	);

	const target = $('vtm-export-target');
	const chosen = target.value;
	target.replaceChildren(
		...(state.cast.length > 1 ? [el('option', { value: EVERYONE, textContent: 'Everyone, in formation' })] : []),
		...state.cast.map((p) => el('option', { value: p.id, textContent: `Performer ${p.id}` })),
	);
	if ([...target.options].some((o) => o.value === chosen)) target.value = chosen;
	$('vtm-export-who').hidden = state.cast.length < 2;

	const named = $('vtm-avatar-for');
	named.hidden = state.cast.length < 2;
	named.textContent = `for performer ${state.selected}`;
	syncAvatarChips();
	renderChecks();
}

function renderChecks() {
	const { capture } = state;
	const box = $('vtm-checks');
	const items = capture?.checks ?? [];
	box.hidden = !items.length;
	$('vtm-check-list').replaceChildren(
		...items.slice(0, 12).map((c) => {
			const at = c.from / capture.fps;
			const text =
				c.reason === 'overlap' ? `${c.ids.join(' and ')} cross` : `${c.ids[0]} out of sight`;
			const b = el('button', { type: 'button', className: 'vtm-check', textContent: `${clock(at)} ${text}` });
			b.addEventListener('click', () => {
				setPlaying(false);
				seek(Math.max(0, at - 0.3));
			});
			return b;
		}),
	);
	const swap = $('vtm-swap');
	swap.hidden = !capture || state.cast.length < 2;
	if (swap.hidden) return;
	for (const [id, fallback] of [['vtm-swap-a', 0], ['vtm-swap-b', 1]]) {
		const sel = $(id);
		const keep = sel.value;
		sel.replaceChildren(...state.cast.map((p) => el('option', { value: p.id, textContent: p.id })));
		sel.value = state.cast.some((p) => p.id === keep) ? keep : state.cast[fallback].id;
	}
}

async function swapHere() {
	const a = $('vtm-swap-a').value;
	const b = $('vtm-swap-b').value;
	if (a === b) {
		setStatus('Choose two different performers to swap.', 'error');
		return;
	}
	const { swapPerformers } = await import('./group-mocap/capture.js');
	try {
		state.capture = swapPerformers(state.capture, a, b, state.time * state.capture.fps);
		for (const p of state.capture.performers) {
			const member = performer(p.id);
			if (!member) continue;
			member.clip = p.clip;
			member.seen = p.seen;
			await state.stage.setPerformer({ ...member, colour: COLOURS[p.id] });
		}
		renderCast();
		setStatus(`${a} and ${b} are swapped from ${clock(state.time)} on. Swap again at the same spot to undo.`, 'success');
	} catch (err) {
		setStatus(err?.message || 'Those two could not be swapped.', 'error');
	}
}

// ---------------------------------------------------------------------------
// Avatars
// ---------------------------------------------------------------------------

function syncAvatarChips() {
	const url = state.cast.length ? performer(state.selected).avatarUrl : state.avatarUrl || STOCK_AVATARS[0].url;
	for (const chip of $('vtm-avatars').children) chip.setAttribute('aria-pressed', String(chip.dataset.url === url));
}

async function chooseAvatar(url) {
	// Before a capture this picks who plays the first performer.
	if (!state.cast.length || $('vtm-stage-ready').hidden) {
		state.avatarUrl = url;
		syncAvatarChips();
		return;
	}
	const p = performer(state.selected);
	const before = p.avatarUrl;
	p.avatarUrl = url;
	renderCast();
	setStatus('Loading avatar…');
	try {
		await state.stage.setPerformer({ ...p, colour: COLOURS[p.id] });
		setStatus('');
	} catch (err) {
		if (p.avatarUrl === url) p.avatarUrl = before;
		renderCast();
		setStatus(err?.message || 'Avatar failed to load. Is it a rigged humanoid GLB?', 'error');
	}
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function downloadBlob(blob, filename) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

/** Performer ids the download applies to, and the word for the file name. */
function exportTarget() {
	const value = state.cast.length > 1 ? $('vtm-export-target').value : state.cast[0]?.id;
	if (!value) throw new Error('Load a capture first.');
	if (value !== EVERYONE) return { ids: [value], id: value, name: state.cast.length > 1 ? `motion-${value}` : 'motion' };
	const ids = state.cast.filter((p) => !p.hidden).map((p) => p.id);
	if (!ids.length) throw new Error('Everyone is hidden. Show at least one performer.');
	return { ids, id: null, name: 'motion-group' };
}

// The converter is a separate service. When it fails, for any reason, give the
// way round it instead of a bare error code.
const FBX_DOWN =
	'Could not convert to FBX right now. Download the GLB instead and export it as FBX from Blender (File, Export, FBX).';

const glbOf = (id) => state.stage.exportGlb(id, state.trimStart, state.trimEnd);

async function withButton(id, label, run) {
	const btn = $(id);
	const original = btn.textContent;
	btn.disabled = true;
	if (label) btn.textContent = label;
	try {
		await run(btn);
	} catch (err) {
		if (err?.name !== 'AbortError') setStatus(err?.message || `${original} export failed.`, 'error');
	} finally {
		btn.disabled = false;
		btn.textContent = original;
	}
}

const exportGlb = () =>
	withButton('vtm-export-glb', '', async () => {
		const { id, name } = exportTarget();
		downloadBlob(await glbOf(id), `${name}.glb`);
	});

// "See it in your room": the move, on the avatar, in AR (src/video-to-motion-ar.js).
const arDevice = detectArDevice({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints });
let arUsdzUrl = null;

function showArOut({ link = null, signIn = false } = {}) {
	const out = $('vtm-ar-out');
	out.hidden = !link && !signIn;
	$('vtm-ar-signin').hidden = !signIn;
	$('vtm-ar-ready').hidden = !link;
	if (!link) return;
	$('vtm-ar-open').href = link;
	const qr = $('vtm-ar-qr');
	qr.hidden = arRoute(arDevice) !== 'qr';
	if (!qr.hidden) qr.innerHTML = renderQRToSVG(link, { scale: 4, margin: 2 });
}

const exportAr = () =>
	withButton('vtm-export-ar', 'Preparing…', async () => {
		const { id } = exportTarget();
		showArOut();
		const glb = await glbOf(id);
		if (arRoute(arDevice) === 'quicklook') {
			setStatus('Building the AR file on this phone…');
			const [{ glbBlobToAnimatedUsdzBlob, MOTION_AR_OPTIONS }, { openQuickLook }] = await Promise.all([
				import('./usdz-animated.js'),
				import('./ar/quick-look.js'),
			]);
			const usdz = await glbBlobToAnimatedUsdzBlob(glb, MOTION_AR_OPTIONS);
			if (arUsdzUrl) URL.revokeObjectURL(arUsdzUrl);
			arUsdzUrl = URL.createObjectURL(usdz);
			setStatus('');
			openQuickLook(arUsdzUrl);
			return;
		}
		setStatus('Hosting the move so your phone can open it…');
		try {
			const url = await hostGlb(glb);
			showArOut({ link: moveArLink(url, { title: 'Your move', origin: location.origin }) });
			setStatus('');
		} catch (err) {
			if (!(err instanceof SignInRequired)) throw err;
			setStatus('');
			showArOut({ signIn: true });
		}
	});

const exportBvh = () =>
	withButton('vtm-export-bvh', '', async () => {
		const { ids, name } = exportTarget();
		const [{ readClip }, { trimClip }, { clipToBVH }] = await Promise.all([
			import('./group-mocap/stage.js'),
			import('./animation-retarget.js'),
			import('./animation-bvh-export.js'),
		]);
		// A BVH holds one skeleton, so a group is one file per performer.
		for (const id of ids) {
			const clip = trimClip(readClip(performer(id).clip, { inPlace: state.inPlace }), state.trimStart, state.trimEnd);
			const text = clipToBVH(clip, { fps: state.capture?.fps || 30 });
			downloadBlob(new Blob([text], { type: 'text/plain' }), ids.length > 1 ? `motion-${id}.bvh` : `${name}.bvh`);
		}
	});

const exportFbx = () =>
	withButton('vtm-export-fbx', 'Converting…', async () => {
		const { id, name } = exportTarget();
		const glbBlob = await glbOf(id);
		setStatus('Hosting GLB for conversion…');
		const presign = await fetch('/api/avatar/presign-glb', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ content_type: 'model/gltf-binary', bytes: glbBlob.size }),
		});
		const slot = await presign.json();
		if (!presign.ok) throw new Error(slot?.message || 'Could not prepare FBX conversion.');
		const put = await fetch(slot.upload_url, {
			method: 'PUT',
			headers: { 'content-type': 'model/gltf-binary' },
			body: glbBlob,
		});
		if (!put.ok) throw new Error(`Upload for conversion failed (${put.status}).`);

		setStatus('Converting to FBX…');
		const res = await fetch('/api/forge-remesh', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mesh_url: slot.public_url, operation: 'convert', output_format: 'fbx' }),
		});
		const started = await res.json().catch(() => ({}));
		if (!res.ok || !started.job_id) {
			if (res.status >= 500) throw new Error(FBX_DOWN);
			throw new Error(started.message || started.error || `FBX conversion returned ${res.status}`);
		}
		const deadline = Date.now() + CONVERT_TIMEOUT_MS;
		let resultUrl = null;
		while (Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, CONVERT_POLL_MS));
			const pollRes = await fetch(`/api/forge-remesh?job=${encodeURIComponent(started.job_id)}`, {
				headers: { accept: 'application/json' },
			});
			const data = await pollRes.json().catch(() => ({}));
			if (pollRes.status >= 500) throw new Error(FBX_DOWN);
			if (!pollRes.ok) throw new Error(data.message || `FBX conversion returned ${pollRes.status}`);
			if (data.status === 'done' && data.result_url) {
				resultUrl = data.result_url;
				break;
			}
			if (data.status === 'failed') throw new Error(FBX_DOWN);
			setStatus(data.status === 'running' ? 'Converting to FBX…' : 'Queued for conversion…');
		}
		if (!resultUrl) throw new Error(FBX_DOWN);
		const fbxRes = await fetch(resultUrl);
		if (!fbxRes.ok) throw new Error(`Could not fetch the converted FBX (${fbxRes.status}).`);
		const fbxBlob = await fbxRes.blob();
		downloadBlob(fbxBlob, `${name}.fbx`);
		setStatus('');
	});

const exportVideo = () =>
	withButton('vtm-export-video', 'Rendering…', async (btn) => {
		const { exportVideo: render } = await import('./group-mocap/video-export.js');
		const { stage, capture } = state;
		const wasPlaying = state.playing;
		setPlaying(false);
		$('vtm-video').pause();
		stage.loop.stop();
		const footage = $('vtm-show-footage').checked;
		const bones = $('vtm-show-bones').checked && capture;
		const ratio = stage.renderer.getPixelRatio();
		state.busy = new AbortController();
		try {
			const { blob, ext } = await render({
				file: state.file,
				start: state.trimStart,
				end: state.trimEnd,
				fps: capture?.fps || 30,
				footage,
				signal: state.busy.signal,
				drawStage: (size, t) => {
					if (stage.canvas.width !== size.width || stage.canvas.height !== size.height) {
						stage.renderer.setPixelRatio(1);
						stage.resize(size.width, size.height);
						stage.frameCast();
					}
					stage.seek(t);
					stage.draw();
					return stage.canvas;
				},
				drawOverlay: bones
					? (ctx, t, w, h) => drawSkeletons(ctx, capture, t, w, h, { hidden: hiddenIds() })
					: null,
				onProgress: (done) => {
					btn.textContent = `Rendering ${Math.round(done * 100)}%`;
				},
			});
			downloadBlob(blob, `performance.${ext}`);
			setStatus('');
		} finally {
			state.busy = null;
			stage.renderer.setPixelRatio(ratio);
			layout();
			stage.frameCast();
			stage.loop.start();
			setPlaying(wasPlaying);
		}
	});

// ---------------------------------------------------------------------------
// Save to library (signed-in only)
// ---------------------------------------------------------------------------

async function checkSession() {
	try {
		const res = await fetch('/api/auth/me', { credentials: 'include' });
		const data = await res.json().catch(() => ({}));
		state.session = Boolean(data?.user);
	} catch {
		state.session = false;
	}
	const { noteSession } = await import('./api.js');
	noteSession(state.session);
	$('vtm-save-signed-out').hidden = state.session;
	$('vtm-save-signed-in').hidden = !state.session;
	if (state.session) await loadAgents();
}

async function loadAgents() {
	try {
		const res = await fetch('/api/agents', { credentials: 'include' });
		const data = await res.json().catch(() => ({}));
		state.agents = Array.isArray(data?.agents) ? data.agents : Array.isArray(data) ? data : [];
	} catch {
		state.agents = [];
	}
	const select = $('vtm-save-agent');
	if (!select) return;
	select.innerHTML = '';
	if (!state.agents.length) {
		const opt = document.createElement('option');
		opt.value = '';
		opt.textContent = 'No agents yet';
		select.appendChild(opt);
		return;
	}
	for (const agent of state.agents) {
		const opt = document.createElement('option');
		opt.value = agent.id;
		opt.textContent = agent.name || 'Agent';
		select.appendChild(opt);
	}
}

async function saveToLibrary() {
	const agentId = $('vtm-save-agent')?.value;
	if (!agentId) {
		setStatus('No agent selected to save this clip to.', 'error');
		return;
	}
	await withButton('vtm-save-go', 'Saving…', async () => {
		// An agent has one body, so this saves the selected performer.
		if (!state.cast.length) throw new Error('Load a capture first.');
		const glbBlob = await glbOf(state.selected);
		const presignRes = await fetch('/api/animations/presign', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			credentials: 'include',
			body: JSON.stringify({ size_bytes: glbBlob.size, content_type: 'model/gltf-binary', slug: 'video-to-motion' }),
		});
		const presign = await presignRes.json();
		if (!presignRes.ok) throw new Error(presign?.message || 'Could not prepare the save.');

		const put = await fetch(presign.upload_url, {
			method: presign.method || 'PUT',
			headers: presign.headers || { 'content-type': 'model/gltf-binary' },
			body: glbBlob,
		});
		if (!put.ok) throw new Error(`Upload failed (${put.status}).`);

		const { apiFetch } = await import('./api.js');
		const agentRes = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, { credentials: 'include' }).then((r) =>
			r.json(),
		);
		const current = Array.isArray(agentRes?.meta?.animations) ? agentRes.meta.animations : [];
		const entry = {
			name: `Video capture ${new Date().toLocaleDateString()}`,
			url: presign.storage_key,
			loop: true,
			source: 'custom',
			addedAt: new Date().toISOString(),
		};
		const putRes = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/animations`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ animations: [...current, entry] }),
		});
		const putData = await putRes.json().catch(() => ({}));
		if (!putRes.ok) throw new Error(putData?.message || 'Could not save the clip.');
		setStatus('Saved to your animation library.', 'success');
	});
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

// Where the clip comes from: a file, or a move Grok films.
function selectSource(source) {
	const grokTab = source === 'grok';
	$('vtm-tab-upload').setAttribute('aria-selected', String(!grokTab));
	$('vtm-tab-grok').setAttribute('aria-selected', String(grokTab));
	$('vtm-tab-upload').tabIndex = grokTab ? -1 : 0;
	$('vtm-tab-grok').tabIndex = grokTab ? 0 : -1;
	$('vtm-source-upload').hidden = grokTab;
	$('vtm-source-grok').hidden = !grokTab;
	$('vtm-stage').classList.toggle('is-grok', grokTab);
}

function wireSources() {
	const tabs = [$('vtm-tab-upload'), $('vtm-tab-grok')];
	for (const tab of tabs) {
		tab.addEventListener('click', () => selectSource(tab.dataset.source));
		tab.addEventListener('keydown', (e) => {
			if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
			e.preventDefault();
			const next = tabs[(tabs.indexOf(tab) + 1) % tabs.length];
			selectSource(next.dataset.source);
			next.focus();
		});
	}
	if (new URLSearchParams(location.search).get('source') === 'grok') selectSource('grok');

	grok = createGrokFilm({
		captureFile: async (file) => {
			await handleFile(file, null, { count: 1, onDevice: true });
			return !$('vtm-stage-ready').hidden;
		},
		showProcessing: ({ title, note, progress, onCancel }) => {
			const heading = $('vtm-processing-title');
			if (!captureTitle) captureTitle = heading.textContent;
			heading.textContent = title;
			if ($('vtm-stage-processing').hidden) showStage('processing');
			$('vtm-processing-note').textContent = note;
			setProgress(progress ?? 0);
			$('vtm-progress-bar').parentElement.hidden = progress === null;
			const cancel = $('vtm-cancel');
			cancel.hidden = false;
			cancel.onclick = onCancel;
		},
		showEmpty: () => {
			resetProcessing();
			resetToEmpty();
		},
		showFailed: (message, title = 'Grok could not make that clip') => {
			resetProcessing();
			const heading = $('vtm-fail-title');
			if (!failTitle) failTitle = heading.textContent;
			heading.textContent = title;
			showStage('failed');
			$('vtm-fail-reason').textContent = message;
			$('vtm-local').hidden = true;
		},
		current: () => ({ stage: state.stage, capture: state.capture, file: state.file, trimStart: state.trimStart, trimEnd: state.trimEnd }),
	});
}

// The Grok steps take over the processing overlay; hand it back as it was.
function resetProcessing() {
	if (captureTitle) $('vtm-processing-title').textContent = captureTitle;
	if (failTitle) $('vtm-fail-title').textContent = failTitle;
	$('vtm-progress-bar').parentElement.hidden = false;
	$('vtm-cancel').onclick = null;
}

function wireUI() {
	const drop = $('vtm-drop');
	const input = $('vtm-file');

	drop.addEventListener('click', () => input.click());
	drop.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			input.click();
		}
	});
	input.addEventListener('change', () => {
		if (input.files?.[0]) onFileChosen(input.files[0]);
		input.value = '';
	});
	for (const evt of ['dragover', 'dragenter']) {
		drop.addEventListener(evt, (e) => {
			e.preventDefault();
			drop.classList.add('is-drag');
		});
	}
	for (const evt of ['dragleave', 'drop']) {
		drop.addEventListener(evt, (e) => {
			e.preventDefault();
			drop.classList.remove('is-drag');
		});
	}
	drop.addEventListener('drop', (e) => {
		const file = e.dataTransfer?.files?.[0];
		if (file && (file.type.startsWith('video/') || isRawCameraFile(file))) onFileChosen(file);
		else if (file) setStatus('That is not a video file.', 'error');
	});

	const engine = $('vtm-engine');
	const syncEngine = () => {
		$('vtm-count').disabled = engine.value === 'server';
		$('vtm-engine-note').textContent =
			engine.value === 'server'
				? 'Uploads the video. One person, with fingers. Needs an account.'
				: 'The video stays on this device. One to four people.';
	};
	engine.addEventListener('change', syncEngine);
	syncEngine();

	$('vtm-cancel').addEventListener('click', () => state.busy?.abort());
	$('vtm-retry').addEventListener('click', resetToEmpty);
	$('vtm-local').addEventListener('click', () => {
		engine.value = 'device';
		syncEngine();
		const file = state.pending?.file;
		if (file) handleFile(file, null);
		else resetToEmpty();
	});
	$('vtm-new').addEventListener('click', () => {
		state.stage?.loop.stop();
		setPlaying(false);
		resetToEmpty();
		history.replaceState(null, '', '/video-to-motion');
	});
	$('vtm-play').addEventListener('click', () => setPlaying(!state.playing));
	$('vtm-restart').addEventListener('click', () => seek(state.trimStart));
	$('vtm-reset-view').addEventListener('click', () => state.stage?.frameCast());
	$('vtm-scrub').addEventListener('input', (e) => {
		setPlaying(false);
		const t = Number(e.target.value);
		seek(Math.max(state.trimStart, Math.min(state.trimEnd - 0.01, t)));
	});
	$('vtm-show-footage').addEventListener('change', (e) => {
		$('vtm-footage').hidden = !state.file || !e.target.checked;
		if (!e.target.checked) $('vtm-video').pause();
		seek(state.time);
		layout();
		state.stage?.frameCast();
	});
	$('vtm-sound').addEventListener('change', (e) => {
		$('vtm-video').muted = !e.target.checked;
	});
	$('vtm-in-place').addEventListener('change', (e) => {
		state.inPlace = e.target.checked;
		state.stage?.setInPlace(state.inPlace);
	});
	$('vtm-swap-go').addEventListener('click', swapHere);
	$('vtm-video').addEventListener('loadedmetadata', layout);

	// Avatar picker: stock avatars, a URL, or a file.
	const picker = $('vtm-avatars');
	for (const av of STOCK_AVATARS) {
		const b = el('button', { type: 'button', className: 'vtm-avatar-chip', textContent: av.name });
		b.dataset.url = av.url;
		b.addEventListener('click', () => chooseAvatar(av.url));
		picker.appendChild(b);
	}
	syncAvatarChips();
	$('vtm-avatar-url-go').addEventListener('click', () => {
		const url = $('vtm-avatar-url').value.trim();
		if (url) chooseAvatar(url);
	});
	$('vtm-avatar-file').addEventListener('change', (e) => {
		const file = e.target.files?.[0];
		if (file) chooseAvatar(URL.createObjectURL(file));
	});

	// Trim only moves the play range; the cut itself is made on export.
	const bindTrim = (id, out, apply) =>
		$(id).addEventListener('input', (e) => {
			apply(Number(e.target.value));
			const value = id === 'vtm-trim-start' ? state.trimStart : state.trimEnd;
			e.target.value = String(value);
			$(out).textContent = clock(value);
			seek(id === 'vtm-trim-start' ? value : Math.max(state.trimStart, value - 0.5));
		});
	bindTrim('vtm-trim-start', 'vtm-trim-start-out', (v) => {
		state.trimStart = Math.max(0, Math.min(v, state.trimEnd - 0.1));
	});
	bindTrim('vtm-trim-end', 'vtm-trim-end-out', (v) => {
		state.trimEnd = Math.min(state.duration, Math.max(v, state.trimStart + 0.1));
	});

	$('vtm-export-ar').addEventListener('click', exportAr);
	$('vtm-export-glb').addEventListener('click', exportGlb);
	$('vtm-export-bvh').addEventListener('click', exportBvh);
	$('vtm-export-fbx').addEventListener('click', exportFbx);
	$('vtm-export-video').addEventListener('click', exportVideo);
	$('vtm-save-go').addEventListener('click', saveToLibrary);

	window.addEventListener('resize', layout);
	document.addEventListener('keydown', (e) => {
		if (e.key !== ' ' || $('vtm-stage-ready').hidden) return;
		if (e.target.closest('input, select, textarea, button, a, [role="button"]')) return;
		e.preventDefault();
		setPlaying(!state.playing);
	});
}

stage360 = createMotion360Stage($('vtm-stage-pick'), {
	onStart: (file, capture) => handleFile(file, capture),
	onRegular: (file) => {
		const problem = fileProblem(file);
		if (problem) {
			stage360.failure({
				title: 'That file is too large',
				text: problem,
				retryLabel: 'Choose another video',
				onRetry: resetToEmpty,
				single: true,
			});
			return;
		}
		handleFile(file, null);
	},
	onCancel: resetToEmpty,
});
reframe = createReframePanel($('vtm-reframe'));

wireUI();
wireSources();
showStage('empty');
checkSession();
