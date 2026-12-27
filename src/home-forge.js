// Mini Forge — homepage slice of /forge (text → 3D, real pipeline).
//
// Drives the same /api/forge endpoint as the full page on its free default:
// the standard tier with NO explicit backend, so the server's health-aware
// router picks the best live lane. Today that is the self-hosted TRELLIS L4
// worker (textured GLBs, GCP-credit funded), with Hunyuan3D and the hosted
// free lanes beneath it as automatic degrades, so no single lane outage ever
// dead-ends a visitor. Pinning a backend here would skip that health routing
// entirely (api/forge.js treats a named backend as an explicit user choice):
// this page once pinned the paid Replicate lane and every homepage job was
// silently failing over to an untextured fallback. The primary lane is
// asynchronous (the POST returns a job_id; we poll to the finished GLB); the
// synchronous done-on-POST branch is kept for when the server degrades to a
// lane that returns immediately. The only timer is the honest elapsed counter —
// progress states come from real API responses.
//
// Presentation: the section is a single state-reactive "chamber" —
// [data-hf-state] on the chamber root drives the ring/floor/telemetry CSS.
// This module adds the typewriter suggestion (Tab accepts), pointer parallax
// on the ambient layers, the scanline + materialize reveal on results, a
// session history rail (real frames captured from the viewer, persisted on
// this device), and a wired result toolbar that carries the model straight
// into Scene Studio, a shareable link, a same-prompt variation, or download.
// All motion respects prefers-reduced-motion.

import {
	absoluteGlb,
	buildIframeSnippet,
	buildWebComponentSnippet,
	embedPageUrl,
	embedPreviewUrl,
	embedSize,
} from './forge-embed-snippets.js';
import { milestoneNote } from './forge-milestones.js';
import { initForgeControls } from './home-forge-controls.js';
import { readFreeStatus } from './forge-free-status.js';
import { createLocalOffer } from './forge-local-offer.js';
import { generateForgePrompt } from './forge-prompt-gen.js';
import { requestEnhance } from './forge-enhance-request.js';
import {
	sleepUntilVisibleOrElapsed,
	createHiddenClock,
	fetchJobStatus,
	nextBackoff,
} from './shared/resilient-poll.js';
import { coldStartLabel } from './shared/forge-frames.js';
import { accountState } from './shared/upload-sign-in.js';
import {
	announceForgeError,
	forgeCopyError,
	forgeErrorDescriptor,
	forgeErrorFromResponse,
	forgeJobFailedError,
} from './forge-errors.js';
import {
	entryAuthHref,
	forgeHandoffUrl,
	installEntryDraftCapture,
	restoredEntryNote,
	takeEntryDraft,
} from './forge-entry-handoff.js';
// model-viewer carries its own renderer (~700 KB): the shared loader fetches it
// only once a generation is running, fails over across CDNs, and registers the
// meshopt decoder that every Forge GLB needs.
import { ensureModelViewer } from './shared/model-viewer-loader.js';
import { smartCropLocal } from './lib/smart-crop.js';
import {
	HOME_INFLIGHT_KEY,
	createInflightStore,
	keepsInflight,
	newIdempotencyKey,
	postGenerationOnce,
	stillBeingMadeError,
} from './forge-inflight.js';

const POLL_INTERVAL_MS = 2500;
// Max-tier texture bakes legitimately run past 10 minutes at full quality; the
// ceiling must sit above the slowest real generation. Queue wait does not count
// against this window (see pollUntilDone).
const MAX_POLL_MS = 12 * 60 * 1000;
// Flaky-network budget for the status poll: a dropped socket or an edge 5xx is
// not a dead job (all job state is server-side), so the poll backs off and
// keeps holding until the network has been unusable for this long.
const POLL_MAX_BACKOFF_MS = 20_000;
const POLL_TRANSPORT_GRACE_MS = 90_000;
const HISTORY_KEY = 'forge:home:history';
const HISTORY_MAX = 6;
// Cumulative models forged on this device, driving the sparse milestone nudge
// (src/forge-milestones.js). Distinct from HISTORY_KEY, which is capped at 6.
const COUNT_KEY = 'forge:home:count';

// The one run this chamber is waiting on, written before its POST and dropped
// when it ends (src/forge-inflight.js). A reload, a closed tab or a dropped
// connection picks the same job back up instead of losing it, and a Try again
// joins the request already sent instead of starting a second generation.
const NO_STORAGE = { getItem: () => null, setItem() {}, removeItem() {} };
const inflightStore = createInflightStore({ storage: entryStorage() || NO_STORAGE, key: HOME_INFLIGHT_KEY });
// The phrase the inflight copy uses for where to come back to.
const COME_BACK = 'this page';

// Increment and return the device's lifetime forge count. Fail-open: a blocked
// or full localStorage just means no milestone this time, never a broken forge.
function bumpForgeCount() {
	try {
		const n = (parseInt(localStorage.getItem(COUNT_KEY), 10) || 0) + 1;
		localStorage.setItem(COUNT_KEY, String(n));
		return n;
	} catch {
		return 0;
	}
}
const THUMB_SIZE = 96;

const root = document.getElementById('home-forge');

const els = root && {
	chamber: root.querySelector('[data-hf-chamber]'),
	form: root.querySelector('[data-hf-form]'),
	prompt: root.querySelector('[data-hf-prompt]'),
	generate: root.querySelector('[data-hf-generate]'),
	generateLabel: root.querySelector('[data-hf-generate-label]'),
	chips: root.querySelector('[data-hf-chips]'),
	surprise: root.querySelector('[data-hf-surprise]'),
	enhance: root.querySelector('[data-hf-enhance]'),
	laneLabel: root.querySelector('[data-hf-lane-label]'),
	states: {
		idle: root.querySelector('[data-hf-idle]'),
		generating: root.querySelector('[data-hf-generating]'),
		result: root.querySelector('[data-hf-result]'),
		error: root.querySelector('[data-hf-error]'),
	},
	telState: root.querySelector('[data-hf-tel-state]'),
	preview: root.querySelector('[data-hf-preview]'),
	steps: {
		mesh: root.querySelector('[data-hf-step="mesh"]'),
		finish: root.querySelector('[data-hf-step="finish"]'),
	},
	elapsed: root.querySelector('[data-hf-elapsed]'),
	warming: root.querySelector('[data-hf-warming]'),
	cancel: root.querySelector('[data-hf-cancel]'),
	resultRegion: root.querySelector('[data-hf-result-region]'),
	resultMeta: root.querySelector('[data-hf-result-meta]'),
	spin: root.querySelector('[data-hf-spin]'),
	vary: root.querySelector('[data-hf-vary]'),
	scene: root.querySelector('[data-hf-scene]'),
	share: root.querySelector('[data-hf-share]'),
	download: root.querySelector('[data-hf-download]'),
	again: root.querySelector('[data-hf-again]'),
	errorTitle: root.querySelector('[data-hf-error-title]'),
	errorMessage: root.querySelector('[data-hf-error-message]'),
	errorActions: root.querySelector('[data-hf-error-actions]'),
	retry: root.querySelector('[data-hf-retry]'),
	viewerSlot: root.querySelector('[data-hf-viewer-slot]'),
	scan: root.querySelector('[data-hf-scan]'),
	history: root.querySelector('[data-hf-history]'),
	historyTrack: root.querySelector('[data-hf-history-track]'),
	toast: root.querySelector('[data-hf-toast]'),
	embedOpen: root.querySelector('[data-hf-embed-open]'),
	embed: root.querySelector('[data-hf-embed]'),
	embedFrame: root.querySelector('[data-hf-embed-frame]'),
	embedPreview: root.querySelector('[data-hf-embed-preview]'),
	embedTabs: root.querySelector('[data-hf-embed-tabs]'),
	embedSizes: root.querySelector('[data-hf-embed-sizes]'),
	embedCode: root.querySelector('[data-hf-embed-code]'),
	embedCopy: root.querySelector('[data-hf-embed-copy]'),
	embedCopyLabel: root.querySelector('[data-hf-embed-copy-label]'),
	embedStandalone: root.querySelector('[data-hf-embed-standalone]'),
	embedCloseEls: root ? Array.from(root.querySelectorAll('[data-hf-embed-close]')) : [],
};

// Same anonymous handle as src/forge.js — keep the storage key in sync so the
// full page's gallery picks up models forged here.
const CLIENT_ID = (() => {
	const KEY = 'forge:cid';
	try {
		let id = localStorage.getItem(KEY);
		if (!id) {
			id =
				crypto?.randomUUID?.() ||
				`c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
			localStorage.setItem(KEY, id);
		}
		return id;
	} catch {
		return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	}
})();

const CLIENT_HEADERS = { 'x-forge-client': CLIENT_ID };

const REDUCED_MOTION =
	typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

let busy = false;
let pollAbort = false;
let elapsedTimer = null;
let lastPrompt = '';
// The Options controls (tier/engine/aspect/BYOK + $THREE High gate). Initialized
// in boot(); null on a page without the panel markup (the mini-forge then keeps
// its original free-standard behavior). highBlocked mirrors the controls' High
// lock so the Forge button reflects it.
let controls = null;
let highBlocked = false;
let enhanceBusy = false;
let currentViewer = null; // the live <model-viewer> on stage
let currentGlbUrl = ''; // what the toolbar acts on
let currentCreationId = ''; // persisted creation id → real shareable permalink
let toastTimer = null;
let embedCopyTimer = null;
let embedTrigger = null; // element to restore focus to when the embed sheet closes
const embedState = { tab: 'iframe', sizeId: 'wide' };
// Monotonic run token: cancel-then-regenerate must not let the first run's
// poll loop wake up and fight the new one over the shared stage.
let runSeq = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// Honest telemetry words for the HUD readout, keyed by state.
const TEL_WORDS = { idle: 'standby', generating: 'forging', result: 'complete', error: 'error' };

function showState(name) {
	for (const [key, node] of Object.entries(els.states)) {
		node.hidden = key !== name;
	}
	// A run, a result or an error each fill the chamber; an open Options panel
	// would cover their message and links (the sign-in ask, a hand-off to /forge).
	if (name !== 'idle') controls?.closePanel();
	els.chamber.dataset.hfState = name;
	els.telState.textContent = TEL_WORDS[name] || name;
	if (name !== 'generating' && name !== 'result') els.elapsed.textContent = '';
}

function setStep(name, state) {
	els.steps[name].dataset.state = state;
}

// Cold-start line, written from a real /api/forge poll frame and nothing else.
// A queued job on a scale-to-zero worker is a container boot: the one wait the
// page can name instead of showing a step that spins with no explanation. The
// wording lives in the shared forge-frames helper, so this chamber, the Studio,
// the in-world prop forge and the MCP tools all describe a boot identically.
// Passing a frame that is not cold clears the line: it is dismissed by the
// first real "running" poll, never by a timer.
function setWarming(job) {
	if (!els.warming) return;
	const label = coldStartLabel(job || {});
	if (!label) {
		els.warming.hidden = true;
		els.warming.textContent = '';
		return;
	}
	els.warming.textContent = `${label}. Sculpting starts the moment the worker answers.`;
	els.warming.hidden = false;
}

// `sinceMs` is how long the run has already been going (a resumed run counts
// from when it started, not from the reload).
function startElapsed(sinceMs = 0) {
	const t0 = performance.now() - Math.max(0, sinceMs);
	stopElapsed();
	els.elapsed.textContent = `${Math.round(Math.max(0, sinceMs) / 1000)}s`;
	elapsedTimer = setInterval(() => {
		els.elapsed.textContent = `${Math.round((performance.now() - t0) / 1000)}s`;
	}, 1000);
}

function stopElapsed() {
	if (elapsedTimer) clearInterval(elapsedTimer);
	elapsedTimer = null;
}

function setBusy(b) {
	busy = b;
	if (els.vary) els.vary.disabled = b;
	if (els.enhance) els.enhance.disabled = b || enhanceBusy;
	reflectGenerate();
}

// The Forge button is disabled while a job runs OR while platform High is selected
// by a non-holder (highBlocked). The label reflects which: "Forging…", "Hold
// $THREE for High", or "Forge". Called by setBusy() and the controls' gate change.
function reflectGenerate() {
	if (!els.generate) return;
	els.generate.disabled = busy || highBlocked;
	els.generate.classList.toggle('is-gated', highBlocked && !busy);
	els.generateLabel.textContent = busy
		? 'Forging…'
		: highBlocked
			? 'Hold $THREE for High'
			: 'Forge';
}

// ── Error and sign-in states ───────────────────────────────────────
// The same copy /forge shows (src/forge-errors.js), never the server's raw
// `message`. A throttle holds "Try again" until the wait the server stated is
// over; a state only the full page can handle (holding a place in the waiting
// line, another engine, a photo) offers /forge with the prompt carried over.

const RETRY_LABEL = 'Try again';
let retryTimer = null;
let retryMode = 'run'; // 'run' re-sends lastPrompt; 'edit' goes back to the prompt

function waitLabel(seconds) {
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
	return `${Math.ceil(seconds / 3600)} h`;
}

function clearRetryCountdown() {
	clearInterval(retryTimer);
	retryTimer = null;
	els.retry.disabled = false;
	els.retry.textContent = RETRY_LABEL;
}

function startRetryCountdown(seconds) {
	let left = Math.ceil(seconds);
	els.retry.disabled = true;
	const tick = () => {
		if (left <= 0) {
			clearRetryCountdown();
			return;
		}
		els.retry.textContent = `${RETRY_LABEL} in ${waitLabel(left)}`;
		left -= 1;
	};
	tick();
	retryTimer = setInterval(tick, 1000);
}

// With no free engine to take the prompt, building on this computer leads.
const localOffer = createLocalOffer({
	host: root?.querySelector('[data-hf-local-offer]'),
	retry: els?.retry,
	primaryClass: 'hf-btn--bright',
	readStatus: readFreeStatus,
});

function resetErrorState() {
	localOffer.hide();
	stopElapsed();
	clearRetryCountdown();
	for (const a of els.errorActions?.querySelectorAll('a') || []) a.remove();
	delete els.states.error.dataset.kind;
	els.retry.hidden = false;
}

function addErrorLink(label, href, className) {
	const a = document.createElement('a');
	a.className = className;
	a.href = href;
	a.textContent = label;
	(els.errorActions || els.states.error).appendChild(a);
	return a;
}

// The full Forge, when it can take the visitor further than this chamber.
function handoffLabel(d) {
	if (d.code === 'forge_queued' || d.code === 'rate_limited_queued') return 'Open the full Forge to hold your place';
	if (d.code === 'forge_full') return 'Use a photo in the full Forge';
	if (d.action === 'switch_engine') return 'Pick another engine in the full Forge';
	return '';
}

function handoffHref(d) {
	const cfg = controls?.getConfig() || DEFAULT_CFG;
	return forgeHandoffUrl({
		prompt: lastPrompt,
		tier: cfg.tier,
		// The engine that just refused is the one the visitor is told to change.
		backend: d.action === 'switch_engine' ? null : cfg.backend,
	});
}

function showError(err) {
	const d = typeof err === 'string' ? { title: 'Generation failed', message: err, retry: 'now' } : forgeErrorDescriptor(err, 'generation_failed');
	resetErrorState();
	els.errorTitle.textContent = d.title || 'Generation failed';
	els.errorMessage.textContent = d.message;
	retryMode = d.retry === 'never' ? 'edit' : 'run';
	if (retryMode === 'edit') els.retry.textContent = 'Back to the prompt';
	else if (d.retry === 'wait' && d.retryAfter > 0) startRetryCountdown(d.retryAfter);
	const handoff = handoffLabel(d);
	if (handoff) addErrorLink(handoff, handoffHref(d), 'hf-btn');
	showState('error');
	announceForgeError(d.title, d.message);
	// A run still being made on the server is picked back up, not replaced.
	if (!keepsInflight(err)) localOffer.consider(err);
}

// Making a model needs a free account (api/forge.js answers 401
// sign_in_required). Asked before anything animates, with links that return
// here; the prompt and options ride along (installEntryDraftCapture in boot).
function showSignIn({ sessionEnded = false } = {}) {
	resetErrorState();
	const title = sessionEnded ? 'Your session ended' : 'Sign in to make a 3D model';
	const message = sessionEnded
		? 'This model did not start. Sign in again and you come straight back here with your prompt and settings kept.'
		: 'Making a 3D model needs a free three.ws account, and every model you make is saved to it. Sign in or create one and you come straight back here with your prompt and settings kept.';
	els.states.error.dataset.kind = 'sign-in';
	els.errorTitle.textContent = title;
	els.errorMessage.textContent = message;
	els.retry.hidden = true;
	const back = { hash: '#home-forge' };
	const signIn = addErrorLink(sessionEnded ? 'Sign in again' : 'Sign in', entryAuthHref('login', location, back), 'hf-btn hf-btn--bright');
	if (!sessionEnded) addErrorLink('Create a free account', entryAuthHref('register', location, back), 'hf-btn');
	showState('error');
	announceForgeError(title, message);
	try {
		signIn.focus({ preventScroll: true });
	} catch {
		signIn.focus();
	}
}

// ── Sign-in round trip ─────────────────────────────────────────────

function readComposerDraft() {
	const hero = document.getElementById('hero-forge-input');
	const prompt = els.prompt.value.trim() || hero?.value.trim() || lastPrompt;
	return { prompt, ...(controls?.readDraft() || {}) };
}

function entryStorage() {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

let restoredNote = null;

// Back from sign-in: the prompt and options return, ready to send. Nothing
// generates until the visitor presses Forge.
function restoreSignInDraft() {
	const draft = takeEntryDraft(entryStorage(), 'home');
	if (!draft) return;
	const hero = document.getElementById('hero-forge-input');
	if (draft.prompt) {
		els.prompt.value = draft.prompt;
		if (hero) hero.value = draft.prompt;
		autoGrow();
	}
	controls?.whenReady.then(() => controls.applyDraft(draft));
	els.chamber.querySelectorAll('.reveal').forEach((el) => el.classList.add('vis'));
	els.chamber.classList.add('vis');
	restoredNote = document.createElement('p');
	restoredNote.className = 'hf-restored';
	restoredNote.setAttribute('role', 'status');
	restoredNote.textContent = restoredEntryNote('Forge');
	els.states.idle.querySelector('h3')?.after(restoredNote);
	try {
		els.prompt.focus({ preventScroll: true });
	} catch {
		els.prompt.focus();
	}
}

function dropRestoredNote() {
	restoredNote?.remove();
	restoredNote = null;
}

function showToast(message) {
	if (!els.toast) return;
	els.toast.textContent = message;
	els.toast.hidden = false;
	// Reflow so the .is-on transition runs even on a rapid second copy.
	void els.toast.offsetWidth;
	els.toast.classList.add('is-on');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => {
		els.toast.classList.remove('is-on');
		setTimeout(() => {
			if (!els.toast.classList.contains('is-on')) els.toast.hidden = true;
		}, 240);
	}, 1800);
}

// ── Session history ────────────────────────────────────────────────
// Each entry: { glbUrl, prompt, thumb (data URL | null), ts }. Persisted on
// this device so a visitor's recent forges survive a scroll-away or reload.

function loadHistory() {
	try {
		const raw = JSON.parse(localStorage.getItem(HISTORY_KEY));
		return Array.isArray(raw) ? raw.filter((it) => it && it.glbUrl) : [];
	} catch {
		return [];
	}
}

function saveHistory(list) {
	try {
		localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
	} catch {
		// Quota or private-mode — the rail just won't persist; not fatal.
	}
}

function pushHistory(entry) {
	const list = loadHistory().filter((it) => it.glbUrl !== entry.glbUrl);
	list.unshift(entry);
	const trimmed = list.slice(0, HISTORY_MAX);
	saveHistory(trimmed);
	renderHistory(trimmed);
}

function renderHistory(list = loadHistory()) {
	if (!els.history || !els.historyTrack) return;
	els.history.hidden = list.length === 0;
	els.historyTrack.innerHTML = '';
	for (const item of list) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'hf-thumb';
		btn.setAttribute('role', 'listitem');
		btn.dataset.glb = item.glbUrl;
		const label = item.prompt || '3D model';
		btn.title = label;
		btn.setAttribute('aria-label', `Bring back: ${label}`);
		btn.setAttribute('aria-current', item.glbUrl === currentGlbUrl ? 'true' : 'false');
		if (item.thumb) {
			btn.style.backgroundImage = `url("${item.thumb}")`;
		} else {
			const fb = document.createElement('span');
			fb.className = 'hf-thumb-fallback';
			fb.textContent = (label.trim()[0] || '?').toUpperCase();
			fb.setAttribute('aria-hidden', 'true');
			btn.appendChild(fb);
		}
		btn.addEventListener('click', () => {
			if (busy) return;
			lastPrompt = item.prompt || lastPrompt;
			showResult(item.glbUrl, item.prompt || '', { fromHistory: true });
		});
		els.historyTrack.appendChild(btn);
	}
}

function markActiveThumb() {
	if (!els.historyTrack) return;
	for (const btn of els.historyTrack.querySelectorAll('.hf-thumb')) {
		btn.setAttribute('aria-current', btn.dataset.glb === currentGlbUrl ? 'true' : 'false');
	}
}

// Grab a real frame off the live viewer's canvas, square-crop it around the
// model (its focal point, not the frame's centre) and shrink it to a tiny WebP
// so a session's worth of thumbnails fits comfortably in storage.
async function captureThumb(viewer) {
	try {
		if (viewer.updateComplete) await viewer.updateComplete;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const full = viewer.toDataURL('image/webp', 0.85);
		return await downscaleDataUrl(full, THUMB_SIZE);
	} catch {
		return null; // tainted canvas / unsupported — fall back to a letter tile.
	}
}

function downscaleDataUrl(src, size) {
	return new Promise((resolve) => {
		const img = new Image();
		img.onload = () => {
			try {
				const canvas = document.createElement('canvas');
				canvas.width = canvas.height = size;
				const ctx = canvas.getContext('2d');
				const { crop } = smartCropLocal(img, 1);
				ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, size, size);
				resolve(canvas.toDataURL('image/webp', 0.7));
			} catch {
				resolve(null);
			}
		};
		img.onerror = () => resolve(null);
		img.src = src;
	});
}

// ── Pipeline ───────────────────────────────────────────────────────

// Build and POST a generation. `config` comes from the Options controls (tier,
// engine/backend, aspect, path); with no controls it defaults to the free
// standard lane. `headers` already carries the client id, any BYOK key, and the
// $THREE tier pass (assembled by the controls). `payment` (a settled $THREE
// pay-per-use proof) is attached for a non-holder's High generation.
const DEFAULT_CFG = { tier: 'standard', path: 'image', backend: null, aspect_ratio: '1:1' };

async function startJob(prompt, { config = DEFAULT_CFG, headers, payment, resume = null } = {}) {
	// A resumed run resends its saved request under its saved key, so the server
	// answers with the job the first POST started.
	if (resume?.body && resume.key) return sendJob(prompt, resume.body, resume.key, headers);
	const body = {
		prompt,
		aspect_ratio: config.aspect_ratio || '1:1',
		path: config.path || 'image',
		tier: config.tier || 'standard',
		// Granite art-director pass (fail-soft): same photoreal-biased prompt
		// rewrite the full /forge page and every MCP tool already get.
		director: true,
	};
	// A backend is sent ONLY when the visitor deliberately picked a lane in Options.
	// With no backend (Auto), the server's health-aware router picks the best live
	// lane — the mini-forge's original "never dead-end a visitor" behavior.
	if (config.backend) body.backend = config.backend;
	// Pay-per-use proof: a non-holder who paid $THREE for this High generation
	// presents the settled payment so the server's gate is satisfied per use.
	if (payment?.payment_id && payment?.ref_id) {
		body.payment_id = payment.payment_id;
		body.ref_id = payment.ref_id;
	}
	// The same request already on record (a Try again after a lost connection)
	// goes out under its first key and joins that job.
	const key = inflightStore.matching(body)?.key || newIdempotencyKey();
	inflightStore.beginSubmit({ key, body, label: prompt });
	return sendJob(prompt, body, key, headers);
}

async function sendJob(prompt, body, key, headers) {
	const { res, data } = await postGenerationOnce({
		url: '/api/forge',
		body,
		key,
		headers: headers || { 'content-type': 'application/json', ...CLIENT_HEADERS },
		page: COME_BACK,
		isCancelled: () => pollAbort,
	});
	if (res.ok) {
		inflightStore.attachJob(data, { label: prompt });
		return data;
	}
	// Every refusal gets the copy /forge shows for its code (throttle, daily
	// limit, outage, the High $THREE gate), with the server's wait attached.
	const err = forgeErrorFromResponse(res.status, data, {
		retryAfter: Number(res.headers?.get?.('retry-after')) || undefined,
	});
	if (Array.isArray(data.retry_backends)) err.retryBackends = data.retry_backends;
	if (res.status === 401 && data.error === 'sign_in_required') err.signInRequired = true;
	// The presented $THREE proof was refused (bad, expired or already spent): the
	// controls drop it from the remembered proofs and, if it was a reused one, pay
	// fresh once. Tagged so run() can report it.
	if (
		(res.status === 402 && (data.error === 'payment_invalid' || data.error === 'payment_expired')) ||
		(res.status === 409 && data.error === 'payment_already_used')
	) {
		Object.assign(err, { paymentRefused: true });
	}
	throw err;
}

async function pollUntilDone(jobId, seq) {
	// Foreground-only elapsed time: a backgrounded tab gets its timers clamped to
	// a minute or more, so charging that stretch to the run budget would time out
	// a job the server is still finishing.
	const hidden = createHiddenClock();
	const runNow = () => performance.now() - hidden.hiddenMs();
	let deadline = runNow() + MAX_POLL_MS;
	let backoffMs = POLL_INTERVAL_MS;
	let offlineSince = 0;
	try {
		while (!pollAbort && seq === runSeq && runNow() < deadline) {
			await sleepUntilVisibleOrElapsed(backoffMs);
			if (pollAbort || seq !== runSeq) return null;

			let data;
			try {
				data = await fetchJobStatus(`/api/forge?job=${encodeURIComponent(jobId)}`, {
					headers: CLIENT_HEADERS,
				});
			} catch (err) {
				// A dropped socket or an edge 5xx says nothing about the job, which
				// keeps running server-side. Back off and hold rather than throwing a
				// finished model away.
				if (err?.kind !== 'transport') throw err;
				if (!offlineSince) offlineSince = runNow();
				if (runNow() - offlineSince > POLL_TRANSPORT_GRACE_MS) {
					// The record is kept (keepsInflight), so the reload this asks for
					// really does pick the job back up.
					throw Object.assign(
						forgeCopyError(
							'Lost the connection',
							'Lost the connection to the generator. Your model is still being built and will keep going. Reload to pick it back up.',
						),
						{ kind: 'transport_lost' },
					);
				}
				backoffMs = nextBackoff(backoffMs, POLL_MAX_BACKOFF_MS);
				continue;
			}
			if (offlineSince) {
				offlineSince = 0;
				backoffMs = POLL_INTERVAL_MS;
			}
			if (data.status === 'done' && data.glb_url) return data;
			// The server masks a failed job's sentence; forgeJobFailedError screens it
			// again and falls back to map copy, so provider text never reaches the page.
			if (data.status === 'failed') throw forgeJobFailedError(data.error);
			if (data.error === 'invalid_job' || data.error === 'missing_job') throw forgeErrorFromResponse(200, data);
			if (data.status === 'queued') {
				// A queued job is alive and waiting for a GPU: keep the step live and
				// never spend the run budget on line time.
				setStep('mesh', 'active');
				setWarming(data);
				deadline = runNow() + MAX_POLL_MS;
			}
			if (data.status === 'running') {
				setStep('mesh', 'active');
				// The worker answered: the boot is over by definition.
				setWarming(null);
			}
		}
	} finally {
		hidden.stop();
		// Never leave the boot line standing over a finished, failed, cancelled or
		// timed-out run.
		setWarming(null);
	}
	if (pollAbort || seq !== runSeq) return null;
	// The page stopped waiting, the server did not: the job can still land, so
	// this says so (as /forge does) and keeps the record for Try again or a reload.
	throw stillBeingMadeError(COME_BACK);
}

function sceneLinkFor(glbUrl, prompt) {
	const q = new URLSearchParams({ model: glbUrl });
	if (prompt) q.set('name', prompt.slice(0, 80));
	return `/scene?${q.toString()}`;
}

// A create-oriented share link. Instead of pointing at one finished file, it
// drops the recipient on the homepage forge with the prompt pre-loaded and
// auto-building — so "share" grows into a loop: create → share → the next
// person watches it build → they tweak and share their own. The `scene` action
// still links the exact finished model; this shares the *idea*, remixable.
export function remixLinkFor(prompt) {
	const clean = (prompt || '').trim().slice(0, 1000);
	if (!clean) return '/';
	return `/?prompt=${encodeURIComponent(clean)}&remix=1`;
}

// Read a forge intent off a URL — a shared remix link, a bookmark, or a
// hand-made one:
//   /?prompt=a%20brass%20compass          → prefill the hero (one tap to forge)
//   /?prompt=a%20brass%20compass&remix=1  → auto-forge on arrival (zero clicks)
// `forge=1` / `auto=1` alias `remix=1`; `p` aliases `prompt`. Never throws.
export function parseForgeIntent(search) {
	let params;
	try {
		params = new URLSearchParams(search || '');
	} catch {
		return { prompt: '', auto: false };
	}
	const prompt = (params.get('prompt') || params.get('p') || '').trim().slice(0, 1000);
	const truthy = (k) => {
		if (!params.has(k)) return false;
		const v = params.get(k);
		return v === '' || v === '1' || v === 'true';
	};
	const auto = Boolean(prompt) && (truthy('remix') || truthy('forge') || truthy('auto'));
	return { prompt, auto };
}

function downloadName(prompt) {
	return (
		`${(prompt || 'forge')
			.replace(/[^a-z0-9]+/gi, '-')
			.slice(0, 48)
			.replace(/^-|-$/g, '')}` || 'forge'
	);
}

function showResult(glbUrl, prompt, { fromHistory = false, creationId = '' } = {}) {
	stopElapsed();
	currentGlbUrl = glbUrl;
	// A fresh forge carries a persisted creation id (real OG permalink); a reload
	// from the on-device history rail does not, so it shares the remix link.
	currentCreationId = creationId || '';
	// Reloading from the history rail can happen before any forge this session,
	// so the viewer library may not be registered yet. The element upgrades
	// retroactively once the script lands — fire the load and let it catch up.
	ensureModelViewer().catch(() => {});
	const viewer = document.createElement('model-viewer');
	viewer.setAttribute('src', glbUrl);
	viewer.setAttribute('alt', prompt ? `3D model: ${prompt}` : '3D model');
	viewer.setAttribute('camera-controls', '');
	viewer.setAttribute('auto-rotate', '');
	viewer.setAttribute('auto-rotate-delay', '0');
	viewer.setAttribute('rotation-per-second', '18deg');
	viewer.setAttribute('interaction-prompt', 'none');
	viewer.setAttribute('shadow-intensity', '1');
	viewer.setAttribute('exposure', '1.05');
	viewer.setAttribute('environment-image', 'neutral');
	viewer.setAttribute('touch-action', 'pan-y');
	// AR where the device supports it — a real, free win on phones.
	viewer.setAttribute('ar', '');
	viewer.setAttribute('ar-modes', 'webxr scene-viewer quick-look');
	els.viewerSlot.innerHTML = '';
	els.viewerSlot.appendChild(viewer);
	currentViewer = viewer;

	// Reset the rotate toggle to its default-on state for the new model.
	if (els.spin) {
		els.spin.setAttribute('aria-pressed', 'true');
		els.spin.title = 'Pause auto-rotate';
	}

	els.resultMeta.textContent = prompt || 'Untitled model';
	els.resultMeta.title = prompt || '';
	if (els.download) {
		els.download.href = glbUrl;
		els.download.setAttribute('download', `${downloadName(prompt)}.glb`);
	}
	if (els.scene) els.scene.href = sceneLinkFor(glbUrl, prompt);

	showState('result');
	markActiveThumb();

	// Capture a frame off this render for the history rail (fresh forges only —
	// a reload from history already has its thumbnail).
	if (!fromHistory) {
		viewer.addEventListener(
			'load',
			() => {
				captureThumb(viewer).then((thumb) => {
					pushHistory({ glbUrl, prompt, thumb, ts: Date.now() });
					markActiveThumb();
				});
			},
			{ once: true },
		);
	}

	// Materialize: blur-in on the viewer + a one-shot scanline sweep.
	if (!REDUCED_MOTION) {
		els.viewerSlot.classList.remove('is-in');
		els.scan.classList.remove('is-scan');
		void els.viewerSlot.offsetWidth; // restart both animations
		els.viewerSlot.classList.add('is-in');
		els.scan.classList.add('is-scan');
	}

	// Hand keyboard focus to the action bar so the model is operable without a
	// mouse the instant it lands.
	if (els.resultRegion) {
		try {
			els.resultRegion.focus({ preventScroll: true });
		} catch {
			els.resultRegion.focus();
		}
	}

	// Same signal the full page emits — the discovery layer turns it into a
	// "what's next?" card (embed it, drop it in a world, …). Only on fresh
	// forges, so reloading a thumbnail doesn't re-trigger the cards.
	if (!fromHistory) {
		document.dispatchEvent(
			new CustomEvent('tws:feature-done', {
				detail: { feature: 'forge', model: { glbUrl, label: prompt } },
			}),
		);
		// Retention beat: acknowledge a growing collection at a few milestones.
		// Delayed so it follows the reveal rather than competing with it, and rare
		// by design (most forges get nothing), so it stays special when it lands.
		const note = milestoneNote(bumpForgeCount());
		if (note) setTimeout(() => showToast(note), 1400);
	}
}

// `resume` is a saved inflight record (resumeInflight): the run picks that job
// back up instead of starting a new one.
async function run(prompt, { payment, resume = null } = {}) {
	if (busy) return;
	closeEmbed();
	lastPrompt = prompt;
	dropRestoredNote();

	// A signed-out visitor is asked to sign in before anything animates or any
	// request is sent: the server would refuse it (401 sign_in_required).
	// 'unknown' (auth service unreachable) lets the server decide.
	const account = await accountState();
	if (busy) return;
	if (account === 'out') {
		// A saved run stays on record for when the visitor signs back in; nothing
		// is polled or resent signed out.
		if (!resume) showSignIn();
		return;
	}

	// Resolve the Options config and clear the $THREE High gate BEFORE animating
	// anything, so a blocked High submit opens the lock instead of flashing the
	// pipeline. A settled pay-per-use proof bypasses the gate (it IS the
	// clearance) and just assembles headers. With no controls, both paths fall
	// through to the free standard defaults.
	let config = DEFAULT_CFG;
	let headers = { 'content-type': 'application/json', ...CLIENT_HEADERS };
	if (controls) {
		// A settled proof, or a resumed run (its request already cleared the gate),
		// only needs its headers.
		if (payment || resume) {
			headers = await controls.buildHeaders({ 'content-type': 'application/json' });
		} else {
			const gate = await controls.beforeSubmit({ 'content-type': 'application/json' });
			if (!gate.ok) return; // High locked — the lock panel opened; nothing to animate
			headers = gate.headers;
		}
		config = controls.getConfig();
	}

	pollAbort = false;
	const seq = ++runSeq;
	setBusy(true);
	setStep('mesh', 'active');
	setStep('finish', 'pending');
	els.preview.classList.remove('is-on');
	els.preview.innerHTML = '';
	startElapsed(resume ? Date.now() - resume.startedAt : 0);
	showState('generating');
	// Fetch the viewer in parallel with the job — a failure surfaces only if a
	// model actually arrives.
	const viewerLoad = ensureModelViewer().catch((err) => err);

	try {
		const job = resume?.jobId
			? { job_id: resume.jobId, creation_id: resume.creationId, preview_image_url: resume.previewImageUrl }
			: await startJob(prompt, { config, headers, payment, resume });
		if (seq !== runSeq) return; // cancelled while the POST was in flight

		if (job.preview_image_url) {
			const img = new Image();
			img.alt = 'Reference image';
			img.src = job.preview_image_url;
			img.onload = () => {
				if (seq !== runSeq) return;
				els.preview.innerHTML = '';
				els.preview.appendChild(img);
				els.preview.classList.add('is-on');
			};
		}

		// TRELLIS returns a job_id to poll; a server degrade to a synchronous
		// lane (NVIDIA) instead returns the finished model on the POST itself
		// (job_id null), where polling would loop on invalid_job. Handle both.
		const done =
			job.status === 'done' && job.glb_url ? job : await pollUntilDone(job.job_id, seq);
		if (pollAbort || seq !== runSeq || !done) return; // cancelled
		setStep('mesh', 'done');
		setStep('finish', 'done');

		const viewerErr = await viewerLoad;
		if (viewerErr instanceof Error) {
			throw forgeCopyError(
				'The 3D viewer did not load',
				'Your model finished, but the 3D viewer could not load. Check your connection or ad blocker and try again.',
			);
		}
		inflightStore.clear();
		// The initial POST always carries the persisted creation id; the async
		// poll result may not, so prefer the job's id and fall back to done's.
		showResult(done.glb_url, prompt, { creationId: job.creation_id || done.creation_id || '' });
		return 'delivered';
	} catch (err) {
		// A run that may still be alive on the server keeps its record; any other
		// ending lets it go.
		if (!pollAbort && seq === runSeq && !keepsInflight(err)) inflightStore.clear();
		if (!pollAbort && seq === runSeq) {
			// A refused reused proof is replaced by a fresh payment right away, so
			// there is nothing to show; any other failure is explained.
			if (err.signInRequired) showSignIn({ sessionEnded: account === 'in' });
			else if (err.paymentRefused && payment?.reused) showState('idle');
			else showError(err);
		}
		if (err.paymentRefused) return 'refused';
	} finally {
		if (seq === runSeq) setBusy(false);
	}
}

// Pick up the run this chamber was waiting on before a reload, a closed tab or
// a lost connection. Returns false when there is none.
function resumeInflight() {
	const rec = inflightStore.read();
	if (!rec) return false;
	const prompt = String(rec.label || rec.body?.prompt || '').trim();
	if (prompt) {
		els.prompt.value = prompt;
		autoGrow();
	}
	els.chamber.querySelectorAll('.reveal').forEach((el) => el.classList.add('vis'));
	els.chamber.classList.add('vis');
	run(prompt, { resume: rec });
	return true;
}

// Cancel, Make another, or Back to the prompt: stop watching and forget the run
// (a job already started still finishes into My creations).
function reset() {
	pollAbort = true;
	inflightStore.clear();
	stopElapsed();
	setBusy(false);
	closeEmbed();
	currentGlbUrl = '';
	currentCreationId = '';
	currentViewer = null;
	markActiveThumb();
	showState('idle');
	els.prompt.focus();
}

// Typewriter suggestion — types real example prompts into the placeholder;
// Tab accepts the one currently showing. Pauses while the user has text, a
// run is live, or the tab is hidden. Reduced motion gets a static placeholder.
const SUGGESTIONS = [
	'a glazed ceramic teapot, studio lighting',
	'a low-poly red fox, sitting',
	'a sci-fi combat helmet, brushed metal',
	'a potted monstera plant',
	'a vintage film camera',
];
let suggestion = ''; // full text of the suggestion currently on screen

function startTypewriter() {
	if (REDUCED_MOTION) {
		suggestion = SUGGESTIONS[0];
		els.prompt.placeholder = suggestion;
		return;
	}
	let i = 0; // suggestion index
	let pos = 0; // chars typed
	let deleting = false;
	const tick = () => {
		const paused = busy || els.prompt.value || document.hidden;
		if (paused) {
			setTimeout(tick, 600);
			return;
		}
		const full = SUGGESTIONS[i];
		pos += deleting ? -1 : 1;
		els.prompt.placeholder = full.slice(0, pos) || '…';
		suggestion = full;
		let delay = deleting ? 22 : 55 + Math.random() * 45;
		if (!deleting && pos === full.length) {
			deleting = true;
			delay = 2400; // hold the finished suggestion
		} else if (deleting && pos === 0) {
			deleting = false;
			i = (i + 1) % SUGGESTIONS.length;
			delay = 350;
		}
		setTimeout(tick, delay);
	};
	setTimeout(tick, 900);
}

// Pointer parallax on the ambient layers (ring + floor) via --px/--py on the
// chamber. Skipped for coarse pointers and reduced motion.
function startParallax() {
	if (REDUCED_MOTION) return;
	if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return;
	let raf = 0;
	let px = 0;
	let py = 0;
	els.chamber.addEventListener('pointermove', (e) => {
		const r = els.chamber.getBoundingClientRect();
		px = ((e.clientX - r.left) / r.width - 0.5) * 2;
		py = ((e.clientY - r.top) / r.height - 0.5) * 2;
		if (!raf) {
			raf = requestAnimationFrame(() => {
				raf = 0;
				els.chamber.style.setProperty('--px', px.toFixed(3));
				els.chamber.style.setProperty('--py', py.toFixed(3));
			});
		}
	});
	els.chamber.addEventListener('pointerleave', () => {
		els.chamber.style.setProperty('--px', '0');
		els.chamber.style.setProperty('--py', '0');
	});
}

// The prompt is a one-line bar that grows with multi-line prompts (capped in CSS).
function autoGrow() {
	els.prompt.style.height = 'auto';
	els.prompt.style.height = `${els.prompt.scrollHeight}px`;
}

async function copyShareLink() {
	if (!currentGlbUrl) return;
	// A freshly forged model has a persisted creation id, so share its real
	// permalink: /forge/share/:id unfurls with an OG card (api/forge-share.js)
	// and opens the actual model, not just its prompt. Only a reload from the
	// on-device history rail lacks an id, so there we share the remix link, which
	// rebuilds the prompt for whoever opens it. Either way the copied link is a
	// real, working destination, never a dead file URL.
	const sharesModel = Boolean(currentCreationId);
	const path = sharesModel ? `/forge/share/${currentCreationId}` : remixLinkFor(lastPrompt);
	const url = new URL(path, location.origin).href;
	const okMsg = sharesModel
		? 'Link copied. Opens your model with a preview card'
		: 'Remix link copied. Whoever opens it builds their own';
	try {
		await navigator.clipboard.writeText(url);
		showToast(okMsg);
	} catch {
		// Clipboard blocked (permissions / insecure context) — fall back to a
		// transient selectable field the user can copy manually.
		const input = document.createElement('input');
		input.value = url;
		input.style.cssText = 'position:fixed;top:-1000px;left:0;opacity:0;';
		document.body.appendChild(input);
		input.select();
		let ok = false;
		try {
			ok = document.execCommand('copy');
		} catch {
			ok = false;
		}
		document.body.removeChild(input);
		showToast(ok ? 'Share link copied' : 'Press ⌘/Ctrl-C to copy');
	}
}

function toggleAutoRotate() {
	if (!currentViewer || !els.spin) return;
	const on = currentViewer.hasAttribute('auto-rotate');
	if (on) currentViewer.removeAttribute('auto-rotate');
	else currentViewer.setAttribute('auto-rotate', '');
	els.spin.setAttribute('aria-pressed', String(!on));
	els.spin.title = on ? 'Resume auto-rotate' : 'Pause auto-rotate';
}

// ── Embed sheet ────────────────────────────────────────────────────
// Drop the forged model on any site. Snippet shapes, size presets, and the
// /forge/embed URLs are shared with the full Forge embed modal via
// ./forge-embed-snippets.js, so the two surfaces never drift.

function currentEmbedSnippet(glb) {
	return embedState.tab === 'iframe'
		? buildIframeSnippet(glb, lastPrompt, embedState.sizeId)
		: buildWebComponentSnippet(glb, lastPrompt, embedState.sizeId);
}

function renderEmbed() {
	if (!els.embed) return;
	const glb = absoluteGlb(currentGlbUrl);
	if (!glb) return;
	els.embedCode.value = currentEmbedSnippet(glb);
	if (els.embedPreview) els.embedPreview.style.aspectRatio = embedSize(embedState.sizeId).ratio;
	if (els.embedStandalone) els.embedStandalone.href = embedPageUrl(glb, lastPrompt);
	for (const b of els.embedTabs.querySelectorAll('[data-hf-embed-tab]')) {
		b.setAttribute('aria-pressed', String(b.dataset.hfEmbedTab === embedState.tab));
	}
	for (const b of els.embedSizes.querySelectorAll('[data-hf-embed-size]')) {
		b.setAttribute('aria-pressed', String(b.dataset.hfEmbedSize === embedState.sizeId));
	}
}

function openEmbed() {
	if (!els.embed || !currentGlbUrl) return;
	const glb = absoluteGlb(currentGlbUrl);
	embedTrigger = document.activeElement;
	// Point the live preview at the real embed viewer so what you see is what
	// ships. Set once on open; size changes only restyle the frame's aspect box.
	els.embedFrame.src = embedPreviewUrl(glb, lastPrompt);
	renderEmbed();
	els.embed.hidden = false;
	document.addEventListener('keydown', onEmbedKeydown, true);
	// Focus the first control so the sheet is operable from the keyboard.
	const first = els.embed.querySelector('[data-hf-embed-close], button, [href], textarea');
	if (first) first.focus();
}

function closeEmbed() {
	if (!els.embed || els.embed.hidden) return;
	els.embed.hidden = true;
	els.embedFrame.removeAttribute('src'); // release the preview's WebGL context
	document.removeEventListener('keydown', onEmbedKeydown, true);
	if (embedTrigger && typeof embedTrigger.focus === 'function') embedTrigger.focus();
	embedTrigger = null;
}

function onEmbedKeydown(e) {
	if (e.key === 'Escape') {
		e.preventDefault();
		closeEmbed();
	}
}

async function copyEmbedCode() {
	const text = els.embedCode.value;
	if (!text) return;
	const label = els.embedCopyLabel;
	const original = label ? label.textContent : '';
	let ok = true;
	try {
		if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
		else {
			els.embedCode.focus();
			els.embedCode.select();
			ok = document.execCommand('copy');
		}
	} catch {
		ok = false;
	}
	els.embedCopy.classList.toggle('is-copied', ok);
	if (label) label.textContent = ok ? 'Copied ✓' : 'Press ⌘/Ctrl-C to copy';
	clearTimeout(embedCopyTimer);
	embedCopyTimer = setTimeout(() => {
		els.embedCopy.classList.remove('is-copied');
		if (label) label.textContent = original;
	}, 2200);
}

function wireEmbed() {
	if (!els.embed || !els.embedOpen) return;
	els.embedOpen.addEventListener('click', openEmbed);
	for (const el of els.embedCloseEls) el.addEventListener('click', closeEmbed);
	els.embedTabs.addEventListener('click', (e) => {
		const btn = e.target.closest('[data-hf-embed-tab]');
		if (!btn) return;
		embedState.tab = btn.dataset.hfEmbedTab;
		renderEmbed();
	});
	els.embedSizes.addEventListener('click', (e) => {
		const btn = e.target.closest('[data-hf-embed-size]');
		if (!btn) return;
		embedState.sizeId = btn.dataset.hfEmbedSize;
		renderEmbed();
	});
	els.embedCopy.addEventListener('click', copyEmbedCode);
}

// Surprise me — drop a fresh, well-formed prompt into the bar and forge it. Uses
// the same curated grammar (src/forge-prompt-gen.js) the full page's dice + the
// "Surprise me" button run on, so the homepage rolls the exact same ideas.
function surpriseMe() {
	if (busy) return;
	const prompt = generateForgePrompt();
	els.prompt.value = prompt;
	autoGrow();
	run(prompt);
}

// Enhance: the art-director rewrite. POST the raw prompt to /api/forge-enhance
// (Vertex Gemini, then the free LLM chain, fail-open), which returns a richer
// single-subject spec with per-part PBR materials. Free, no key. Non-destructive:
// the field is only replaced when a usable, materially different rewrite comes
// back; when the helper is down the toast says so and the words stay.
async function enhance() {
	if (enhanceBusy || busy) return;
	const raw = els.prompt.value.trim();
	if (raw.length < 3) {
		els.prompt.focus();
		showToast('Describe the object in a few words first, then enhance it.');
		return;
	}
	enhanceBusy = true;
	if (els.enhance) {
		els.enhance.disabled = true;
		els.enhance.classList.add('is-working');
	}
	els.prompt.setAttribute('aria-busy', 'true');
	try {
		// requestEnhance always settles (a stalled request ends at its timeout)
		// and hands back the user's words unless a usable rewrite landed.
		const out = await requestEnhance(raw, { headers: CLIENT_HEADERS });
		if (out.kind === 'rewritten') {
			els.prompt.value = out.prompt;
			autoGrow();
			showToast('Rewritten for sharper geometry. Edit freely, or just Forge.');
		} else {
			showToast(out.message);
		}
	} finally {
		enhanceBusy = false;
		if (els.enhance) {
			els.enhance.disabled = busy;
			els.enhance.classList.remove('is-working');
		}
		els.prompt.removeAttribute('aria-busy');
	}
}

function boot() {
	// Bring up the Options controls (tier/engine/aspect/BYOK + $THREE High gate).
	// The chamber owns generation; the controls only shape the request and gate
	// High. onLane keeps the HUD honest ("high · NVIDIA"); onRerun re-fires the
	// current prompt with a settled pay-per-use proof; onBlockedChange reflects the
	// High lock onto the Forge button.
	controls = initForgeControls({
		root,
		clientHeaders: CLIENT_HEADERS,
		onLane: (label) => {
			if (els.laneLabel) els.laneLabel.textContent = label;
		},
		onRerun: (payment) => {
			const p = (els.prompt.value.trim() || lastPrompt || '').trim();
			if (p) return run(p, { payment });
			return undefined;
		},
		onBlockedChange: (blocked) => {
			highBlocked = blocked;
			reflectGenerate();
		},
	});

	els.form.addEventListener('submit', (e) => {
		e.preventDefault();
		const prompt = els.prompt.value.trim();
		if (prompt) run(prompt);
		else if (suggestion) {
			// Forging straight from the live suggestion is a valid ask.
			els.prompt.value = suggestion;
			autoGrow();
			run(suggestion);
		} else els.prompt.focus();
	});

	els.prompt.addEventListener('input', autoGrow);

	els.prompt.addEventListener('keydown', (e) => {
		// Tab accepts the suggestion currently typed into the placeholder.
		if (e.key === 'Tab' && !e.shiftKey && !els.prompt.value && suggestion) {
			e.preventDefault();
			els.prompt.value = suggestion;
			autoGrow();
			return;
		}
		// Cmd/Ctrl+Enter submits — same convention as the full page. Plain
		// Enter submits too: this is a one-line command bar, not a document.
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			els.form.requestSubmit();
		}
	});

	els.chips.addEventListener('click', (e) => {
		const chip = e.target.closest('button[data-prompt]');
		if (!chip || busy) return;
		els.prompt.value = chip.dataset.prompt;
		autoGrow();
		run(chip.dataset.prompt);
	});

	els.cancel.addEventListener('click', reset);
	els.again.addEventListener('click', reset);
	els.retry.addEventListener('click', () => {
		// A run still on record (a lost connection, a long run) is picked back up,
		// never sent as a second generation.
		if (retryMode === 'run' && resumeInflight()) return;
		if (retryMode === 'run' && lastPrompt) run(lastPrompt);
		else reset();
	});

	if (els.spin) els.spin.addEventListener('click', toggleAutoRotate);
	if (els.share) els.share.addEventListener('click', copyShareLink);
	if (els.vary)
		els.vary.addEventListener('click', () => {
			if (lastPrompt && !busy) run(lastPrompt);
		});

	if (els.surprise) els.surprise.addEventListener('click', surpriseMe);
	if (els.enhance) els.enhance.addEventListener('click', enhance);
	// ⌘/Ctrl+E enhances — same shortcut as the full page.
	els.prompt.addEventListener('keydown', (e) => {
		if ((e.metaKey || e.ctrlKey) && (e.key === 'e' || e.key === 'E')) {
			e.preventDefault();
			enhance();
		}
	});

	wireEmbed();
	wireHeroBar();
	// Any sign-in or registration link on the page (the chamber's own prompt,
	// the site nav) parks the prompt and options; they come back on return.
	installEntryDraftCapture('home', readComposerDraft, { storage: entryStorage() });
	restoreSignInDraft();
	resumeInflight();
	renderHistory();
	startTypewriter();
	startParallax();
}

// The hero prompt bar (pages/home.html, #hero-forge-form) is a remote control
// for this chamber: it lets a visitor forge from the very first thing they see,
// no scroll, no navigation. Submitting mirrors the text into the chamber's own
// input and calls the same run() path the dock and chips use, then reveals and
// scrolls the chamber into view so the model builds where the eye follows. The
// chamber owns all generation state; the hero bar only kicks it off. Absent on
// pages without the hero (defensive: the whole thing no-ops).
function wireHeroBar() {
	const heroForm = document.getElementById('hero-forge-form');
	if (!heroForm) return;
	const heroInput = document.getElementById('hero-forge-input');
	const heroGo = document.getElementById('hero-forge-go');
	const tries = document.querySelector('.hero-forge-tries');

	// Reflect the chamber's busy state on the hero button so a visitor who stays
	// at the top sees the generation is running and can't double-fire it.
	const reflectBusy = () => {
		if (heroGo) heroGo.dataset.busy = busy ? '1' : '0';
	};

	const forgeFromHero = (text) => {
		const prompt = (text || '').trim();
		if (!prompt || busy) return;
		// Reveal the chamber (it may still be pre-scroll-reveal at opacity 0) and
		// bring it into view so the build is watched, not hidden below the fold.
		els.chamber.querySelectorAll('.reveal').forEach((el) => el.classList.add('vis'));
		els.chamber.classList.add('vis');
		els.prompt.value = prompt;
		autoGrow();
		els.chamber.scrollIntoView({ behavior: 'smooth', block: 'center' });
		run(prompt);
		reflectBusy();
	};

	heroForm.addEventListener('submit', (e) => {
		e.preventDefault();
		const value = heroInput?.value || '';
		if (value.trim()) forgeFromHero(value);
		else if (suggestion) forgeFromHero(suggestion);
		else heroInput?.focus();
	});

	tries?.addEventListener('click', (e) => {
		const chip = e.target.closest('button[data-prompt]');
		if (!chip) return;
		if (heroInput) heroInput.value = chip.dataset.prompt;
		forgeFromHero(chip.dataset.prompt);
	});

	// A shared remix link (or any /?prompt=… URL) lands the visitor mid-create:
	// prefill the bar, and when the link opts into it (remix=1), forge on arrival
	// so the model builds itself with zero clicks. Guarded so it fires once and
	// not on a hidden/prerendered load.
	const intent = parseForgeIntent(typeof location !== 'undefined' ? location.search : '');
	if (intent.prompt) {
		if (heroInput) heroInput.value = intent.prompt;
		// A run already in flight from this chamber wins over a link's auto-forge.
		if (intent.auto && !document.hidden && !inflightStore.read()) {
			forgeFromHero(intent.prompt);
		} else if (heroInput) {
			try { heroInput.focus({ preventScroll: true }); } catch { heroInput.focus(); }
		}
	}

	// Keep the hero button's busy state honest as generation starts/ends by
	// observing the chamber's state attribute (set by showState()/setBusy()).
	if (window.MutationObserver && els.chamber) {
		new MutationObserver(reflectBusy).observe(els.chamber, {
			attributes: true,
			attributeFilter: ['data-hf-state'],
		});
	}

	// A rotating placeholder makes the empty bar feel alive and quietly teaches
	// what a good prompt looks like (a subject + a material/finish cue). It cycles
	// only while the field is empty and unfocused, pauses on focus/typing, and
	// respects reduced-motion. Pure decoration, never touches the field's value.
	if (heroInput) {
		const HERO_EXAMPLES = [
			'a brass compass, weathered',
			'a low-poly red fox, sitting',
			'a sci-fi combat helmet, brushed metal',
			'a glazed ceramic teapot',
			'a worn leather armchair',
			'a potted monstera plant',
			'a vintage film camera',
			'a crystal geode, amethyst',
		];
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		let idx = 0;
		let paused = false;
		const basePlaceholder = heroInput.getAttribute('placeholder') || '';
		heroInput.addEventListener('focus', () => (paused = true));
		heroInput.addEventListener('blur', () => {
			paused = false;
			if (!heroInput.value) heroInput.placeholder = basePlaceholder;
		});
		// English only: the rotator's template is English, and for a non-English
		// locale the i18n runtime has already set a translated placeholder we must
		// not clobber. `documentElement.lang` carries the active locale (set by
		// src/i18n.js); default/unset is treated as English.
		const isEnglish = () => {
			const lang = (document.documentElement.lang || 'en').toLowerCase();
			return lang === 'en' || lang.startsWith('en-');
		};
		if (!reduce) {
			setInterval(() => {
				if (paused || heroInput.value || document.hidden || !isEnglish()) return;
				idx = (idx + 1) % HERO_EXAMPLES.length;
				heroInput.placeholder = `describe anything: ${HERO_EXAMPLES[idx]}…`;
			}, 3200);
		}
	}
}

if (root && els.form) boot();
