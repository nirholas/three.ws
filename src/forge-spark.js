// /forge-spark: a sentence in, a textured 3D model out. The prompt helper
// (Nemotron first) sharpens the words, POST /api/forge paints a reference image
// and reconstructs the mesh, and the stage list names whatever actually ran.
//
// This page is one of Forge's other front doors, so it behaves like /forge: a
// signed-out visitor is asked to sign in before anything runs and gets the
// prompt back on return (src/forge-entry-handoff.js), refusals use the same
// copy as /forge (src/forge-errors.js), the request carries the anonymous Forge
// client id, and the status poll is the shared resilient one with a run budget
// that line time does not spend. Tests: tests/forge-spark.test.js.

import { resolveDevR2Url } from './shared/dev-r2-proxy.js';
import { requestEnhance } from './forge-enhance-request.js';
import { accountState } from './shared/upload-sign-in.js';
import { laneLabel } from './shared/forge-frames.js';
import {
	sleepUntilVisibleOrElapsed,
	createHiddenClock,
	fetchJobStatus,
	nextBackoff,
} from './shared/resilient-poll.js';
import {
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

const POLL_INTERVAL_MS = 2500;
// Same ceilings as the homepage Forge (src/home-forge.js): the budget covers
// the slowest real generation, and queue time does not count against it.
const MAX_POLL_MS = 12 * 60 * 1000;
const POLL_MAX_BACKOFF_MS = 20_000;
const POLL_TRANSPORT_GRACE_MS = 90_000;
const GENERATE_LABEL = 'Generate 3D model';
const RETRY_LABEL = 'Try again';

// The anonymous Forge handle, shared with /forge and the homepage (same storage
// key), so a model made here shows in the visitor's gallery there.
const CLIENT_ID = (() => {
	const KEY = 'forge:cid';
	const mint = () =>
		globalThis.crypto?.randomUUID?.() ||
		`c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	try {
		let id = localStorage.getItem(KEY);
		if (!id) {
			id = mint();
			localStorage.setItem(KEY, id);
		}
		return id;
	} catch {
		return mint();
	}
})();
const CLIENT_HEADERS = { 'x-forge-client': CLIENT_ID };

const form = document.getElementById('composer');
const promptEl = document.getElementById('prompt');
const generateBtn = document.getElementById('generate');
const refinedEl = document.getElementById('refined');
const shell = document.getElementById('viewer-shell');
const emptyEl = document.getElementById('viewer-empty');
const statusEl = document.getElementById('viewer-status');
const statusText = document.getElementById('viewer-status-text');
const errorEl = document.getElementById('error');
const errorTitle = document.getElementById('error-title');
const errorText = document.getElementById('error-text');
const errorActions = document.getElementById('error-actions');
const retry = document.getElementById('retry');
const actions = document.getElementById('actions');
const download = document.getElementById('download');
const again = document.getElementById('again');
const stages = {
	nemotron: document.querySelector('[data-stage="nemotron"]'),
	flux: document.querySelector('[data-stage="flux"]'),
	trellis: document.querySelector('[data-stage="trellis"]'),
};
// What each stage is called before anything has run: the default lanes.
const DEFAULT_WHO = { nemotron: 'Nemotron', flux: 'FLUX', trellis: 'TRELLIS' };
// Lanes that build the mesh straight from the prompt: no reference image is
// painted, so stage 2 says so instead of claiming a painter ran.
const TEXT_NATIVE_LANES = new Set(['nvidia']);
let referenceSkipped = false;
let fluxDoes = null; // stage 2's own (possibly translated) line, kept to restore
let viewer = null;
let busy = false;
let statusTimer = null;
let retryTimer = null;
let retryMode = 'run'; // 'run' sends the prompt again; 'edit' goes back to the prompt
let lastPrompt = '';

document.getElementById('examples').addEventListener('click', (e) => {
	const chip = e.target.closest('.chip');
	if (!chip) return;
	promptEl.value = chip.dataset.fill;
	promptEl.focus();
});

function setStage(name, state, label) {
	const el = stages[name];
	if (!el) return;
	el.dataset.state = state;
	const s = el.querySelector('.state');
	if (s) s.textContent = label || state;
}
// Each stage is a chain, not one fixed model: the prompt helper, the reference
// painter and the reconstructor each fall through to the next free rung when
// one is busy. Rename the stage to whatever actually answered so the pipeline
// never claims a model that did not run.
function setStageWho(name, who) {
	const el = stages[name];
	const w = el && el.querySelector('.who');
	if (w && who) w.textContent = who;
}
function setStageDoes(name, text) {
	const d = stages[name]?.querySelector('.does');
	if (d && text != null) d.textContent = text;
}
function resetStages() {
	for (const name of Object.keys(stages)) {
		setStage(name, 'idle', 'idle');
		setStageWho(name, DEFAULT_WHO[name]);
	}
	if (referenceSkipped) setStageDoes('flux', fluxDoes);
	referenceSkipped = false;
}
// The reference image model, from the job's own text_to_image_model field.
function referenceModelLabel(model) {
	const m = String(model || '').toLowerCase();
	if (!m) return null;
	if (m.includes('flux')) return 'FLUX';
	if (m.includes('imagen')) return 'Imagen';
	if (m.includes('stable-diffusion') || m.includes('sdxl') || m.includes('sd3'))
		return 'Stable Diffusion';
	return String(model).split('/').pop();
}
function nameStagesFrom(job) {
	if (TEXT_NATIVE_LANES.has(job?.backend) && !job?.text_to_image_model) {
		if (!referenceSkipped) fluxDoes = stages.flux?.querySelector('.does')?.textContent ?? null;
		referenceSkipped = true;
		setStageWho('flux', 'No reference image');
		setStageDoes('flux', 'the engine builds the mesh from your prompt');
	} else {
		setStageWho('flux', referenceModelLabel(job?.text_to_image_model));
	}
	setStageWho('trellis', laneLabel(job?.backend));
}
function finishReferenceStage() {
	if (referenceSkipped) setStage('flux', 'skipped', 'not needed');
	else setStage('flux', 'done', 'done');
}
// A real elapsed counter (never a synthetic progress bar): a cold lane can hold
// a request for minutes, and a frozen line reads as a hang.
function showStatus(text) {
	const started = Date.now();
	statusText.textContent = text;
	statusEl.hidden = false;
	clearInterval(statusTimer);
	statusTimer = setInterval(() => {
		const secs = Math.round((Date.now() - started) / 1000);
		statusText.textContent = secs >= 5 ? text + ' (' + secs + 's)' : text;
	}, 1000);
}
function hideStatus() {
	clearInterval(statusTimer);
	statusTimer = null;
	statusEl.hidden = true;
}

// ── Error and sign-in note ──────────────────────────────────────────

function waitLabel(seconds) {
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
	return `${Math.ceil(seconds / 3600)} h`;
}
function clearRetryCountdown() {
	clearInterval(retryTimer);
	retryTimer = null;
	retry.disabled = false;
	retry.textContent = retryMode === 'edit' ? 'Back to the prompt' : RETRY_LABEL;
}
// The wait comes from the endpoint's own retry-after hint, so the button opens
// exactly when a retry can succeed.
function startRetryCountdown(seconds) {
	let left = Math.ceil(seconds);
	retry.disabled = true;
	const tick = () => {
		if (left <= 0) {
			clearRetryCountdown();
			return;
		}
		retry.textContent = `${RETRY_LABEL} in ${waitLabel(left)}`;
		left -= 1;
	};
	tick();
	retryTimer = setInterval(tick, 1000);
}
function resetNote() {
	retryMode = 'run';
	clearRetryCountdown();
	for (const a of errorActions.querySelectorAll('a')) a.remove();
	delete errorEl.dataset.kind;
	retry.hidden = false;
	errorTitle.textContent = '';
	errorText.textContent = '';
}
function addNoteLink(label, href, primary = false) {
	const a = document.createElement('a');
	a.href = href;
	a.textContent = label;
	if (primary) a.className = 'primary';
	errorActions.appendChild(a);
	return a;
}
function clearError() {
	resetNote();
	errorEl.hidden = true;
}

// Where the full Forge can take the visitor further than this page.
function handoffLabel(d) {
	if (d.code === 'forge_queued' || d.code === 'rate_limited_queued')
		return 'Open the full Forge to hold your place';
	if (d.code === 'forge_full') return 'Use a photo in the full Forge';
	if (d.action === 'switch_engine') return 'Pick another engine in the full Forge';
	return '';
}

function showError(err) {
	const d = forgeErrorDescriptor(err, 'generation_failed');
	resetNote();
	errorTitle.textContent = d.title || 'Generation failed';
	errorText.textContent = d.message;
	if (d.retry === 'never') {
		retryMode = 'edit';
		retry.textContent = 'Back to the prompt';
	} else if (d.retry === 'wait' && d.retryAfter > 0) {
		startRetryCountdown(Math.min(d.retryAfter, 24 * 3600));
	}
	const handoff = handoffLabel(d);
	// The visitor's own words go to /forge, which runs its own prompt helper.
	if (handoff) addNoteLink(handoff, forgeHandoffUrl({ prompt: lastPrompt }));
	errorEl.hidden = false;
}

// Making a model needs a free account (api/forge.js answers 401
// sign_in_required). Asked before the prompt helper runs, with links that come
// back here; the prompt rides along (installEntryDraftCapture below).
function showSignIn({ sessionEnded = false } = {}) {
	resetNote();
	errorEl.dataset.kind = 'sign-in';
	errorTitle.textContent = sessionEnded ? 'Your session ended' : 'Sign in to make a 3D model';
	errorText.textContent = sessionEnded
		? 'This model did not start. Sign in again and you come straight back here with your prompt kept.'
		: 'Making a 3D model needs a free three.ws account, and every model you make is saved to it. Sign in or create one and you come straight back here with your prompt kept.';
	retry.hidden = true;
	const signIn = addNoteLink(
		sessionEnded ? 'Sign in again' : 'Sign in',
		entryAuthHref('login', location),
		true,
	);
	if (!sessionEnded) addNoteLink('Create a free account', entryAuthHref('register', location));
	errorEl.hidden = false;
	try {
		signIn.focus({ preventScroll: true });
	} catch {
		signIn.focus();
	}
}

function renderModel(url) {
	if (!viewer) {
		viewer = document.createElement('model-viewer');
		viewer.setAttribute('camera-controls', '');
		viewer.setAttribute('auto-rotate', '');
		viewer.setAttribute('shadow-intensity', '1.0');
		viewer.setAttribute('shadow-softness', '0.9');
		viewer.setAttribute('exposure', '1.5');
		viewer.setAttribute('tone-mapping', 'aces');
		viewer.setAttribute('environment-image', 'neutral');
		viewer.setAttribute('ar', '');
		viewer.setAttribute('alt', 'Generated 3D model');
		shell.appendChild(viewer);
	}
	// The R2 asset host only sends CORS headers for the production origins, so
	// the viewer's fetch reads through the dev proxy on localhost / Codespaces
	// and the raw URL everywhere else. The download link is a plain navigation,
	// so it always keeps the canonical URL.
	viewer.src = resolveDevR2Url(url);
	emptyEl.hidden = true;
	download.href = url;
	actions.hidden = false;
}

// Step 1: the prompt helper refines the prompt. Enhancement is a boost, never a
// gate: if the lane is unavailable we keep the user's own words.
async function refinePrompt(raw) {
	setStage('nemotron', 'active', 'refining');
	showStatus('Sharpening your prompt…');
	// requestEnhance always settles (a stalled request ends at its timeout) and
	// only reports a rewrite when one actually came back, so the "Refined prompt"
	// card never shows the user's own words as refined.
	const out = await requestEnhance(raw, {
		body: { engine: 'nemotron' },
		headers: CLIENT_HEADERS,
	});
	refinedEl.hidden = false;
	if (out.kind !== 'rewritten') {
		refinedEl.innerHTML =
			'<b>Using your prompt as written.</b><span class="by">' +
			escapeHtml(out.message) +
			'</span>';
		setStage('nemotron', 'done', 'skipped');
		return raw;
	}
	const label = prettyModel(out.model || 'Nemotron', out.provider);
	refinedEl.innerHTML =
		'<b>Refined prompt</b> · ' +
		escapeHtml(out.prompt) +
		'<span class="by">refined with ' +
		escapeHtml(label) +
		'</span>';
	setStageWho('nemotron', label);
	setStage('nemotron', 'done', 'done');
	return out.prompt;
}

// Steps 2 + 3: paint a reference, reconstruct the mesh. /api/forge returns a
// finished glb_url synchronously, or a job to poll.
async function generateMesh(prompt) {
	// Which lane answers (and whether it paints a reference first) is only
	// known from the response, so nothing here names a step that may not run.
	setStage('flux', 'active', 'starting');
	showStatus('Starting the generation…');
	const r = await fetch('/api/forge', {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...CLIENT_HEADERS },
		body: JSON.stringify({ prompt, path: 'image' }),
	});
	const data = await r.json().catch(() => ({}));
	if (!r.ok) {
		const err = forgeErrorFromResponse(r.status, data, {
			retryAfter: r.headers.get('retry-after'),
		});
		if (r.status === 401 && data.error === 'sign_in_required') err.signInRequired = true;
		throw err;
	}
	nameStagesFrom(data);
	if (data.status === 'done' && (data.glb_url || data.model_url)) {
		markReconstructDone();
		return data.glb_url || data.model_url;
	}
	const jobId = data.job_id;
	if (!jobId)
		throw forgeCopyError(
			'Generation failed',
			'The generator answered without a model or a job. Try again.',
		);
	// The reference step is over; move into reconstruction while we poll.
	finishReferenceStage();
	setStage('trellis', 'active', data.status === 'queued' ? 'in line' : 'reconstructing');
	showStatus('Reconstructing the mesh…');
	return pollJob(jobId);
}

function markReconstructDone() {
	finishReferenceStage();
	setStage('trellis', 'done', 'done');
}

async function pollJob(jobId) {
	// Foreground-only elapsed time: a backgrounded tab has its timers clamped, so
	// charging that stretch to the budget would time out a job still finishing.
	const hidden = createHiddenClock();
	const runNow = () => performance.now() - hidden.hiddenMs();
	let deadline = runNow() + MAX_POLL_MS;
	let backoffMs = POLL_INTERVAL_MS;
	let offlineSince = 0;
	try {
		while (runNow() < deadline) {
			await sleepUntilVisibleOrElapsed(backoffMs);
			let data;
			try {
				data = await fetchJobStatus('/api/forge?job=' + encodeURIComponent(jobId), {
					headers: CLIENT_HEADERS,
				});
			} catch (err) {
				// A dropped socket or an edge 5xx says nothing about the job, which
				// keeps running server-side: back off and hold.
				if (err?.kind !== 'transport') throw err;
				if (!offlineSince) offlineSince = runNow();
				if (runNow() - offlineSince > POLL_TRANSPORT_GRACE_MS) {
					throw forgeCopyError(
						'Lost the connection',
						'Lost the connection to the generator. Your model is still being built; it will be in your gallery on /forge when it finishes.',
					);
				}
				backoffMs = nextBackoff(backoffMs, POLL_MAX_BACKOFF_MS);
				continue;
			}
			if (offlineSince) {
				offlineSince = 0;
				backoffMs = POLL_INTERVAL_MS;
			}
			if (data.status === 'done' && (data.glb_url || data.model_url)) {
				nameStagesFrom({
					backend: data.backend,
					text_to_image_model: data.text_to_image_model,
				});
				markReconstructDone();
				return data.glb_url || data.model_url;
			}
			// The server masks a failed job's sentence; forgeJobFailedError screens
			// it again, so provider text never reaches the page.
			if (data.status === 'failed' || data.status === 'error')
				throw forgeJobFailedError(data.error);
			if (data.error === 'invalid_job' || data.error === 'missing_job')
				throw forgeErrorFromResponse(200, data);
			if (data.status === 'queued') {
				// Waiting for a GPU is not a slow generation: line time never
				// spends the run budget.
				setStage('trellis', 'active', 'in line');
				deadline = runNow() + MAX_POLL_MS;
			} else if (data.status === 'running') {
				setStage('trellis', 'active', 'reconstructing');
			}
		}
	} finally {
		hidden.stop();
	}
	throw forgeCopyError(
		'That took too long',
		'Generation timed out. Try a simpler, single-subject prompt.',
	);
}

async function run() {
	if (busy) return;
	const raw = promptEl.value.trim();
	if (raw.length < 3) {
		showError(
			forgeCopyError(
				'Describe it first',
				'Describe the object in a few words, then hit generate.',
			),
		);
		promptEl.focus();
		return;
	}

	busy = true;
	generateBtn.disabled = true;
	lastPrompt = raw;
	refinedEl.removeAttribute('role');
	clearError();
	actions.hidden = true;
	let account = 'unknown';
	try {
		account = await accountState();
		if (account === 'out') {
			showSignIn();
			return;
		}
		generateBtn.textContent = 'Generating…';
		resetStages();
		const refined = await refinePrompt(raw);
		const url = await generateMesh(refined);
		hideStatus();
		renderModel(url);
	} catch (err) {
		hideStatus();
		// Mark whichever stage was active as failed.
		for (const name of Object.keys(stages)) {
			if (stages[name].dataset.state === 'active') setStage(name, 'failed', 'failed');
		}
		if (err?.signInRequired) showSignIn({ sessionEnded: account === 'in' });
		else showError(err);
	} finally {
		busy = false;
		generateBtn.disabled = false;
		generateBtn.textContent = GENERATE_LABEL;
	}
}

form.addEventListener('submit', (e) => {
	e.preventDefault();
	run();
});

// The note's own recovery action: same prompt, same pipeline, no scrolling back
// up to the button; or, for a refusal a retry cannot fix, back to the prompt.
retry.addEventListener('click', () => {
	if (retryMode === 'edit') {
		clearError();
		promptEl.focus();
		return;
	}
	run();
});

again.addEventListener('click', () => {
	promptEl.focus();
	promptEl.select();
});

function entryStorage() {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

// Park the prompt whenever the visitor follows a sign-in or registration link
// (the note's own or the site nav's), and bring it back once on return. Nothing
// generates until the visitor presses Generate.
installEntryDraftCapture('spark', () => ({ prompt: promptEl.value.trim() || lastPrompt }), {
	storage: entryStorage(),
});
const restored = takeEntryDraft(entryStorage(), 'spark');
if (restored?.prompt) {
	promptEl.value = restored.prompt;
	refinedEl.hidden = false;
	refinedEl.setAttribute('role', 'status');
	refinedEl.textContent = restoredEntryNote(GENERATE_LABEL, { settings: false });
	promptEl.focus();
}

function escapeHtml(s) {
	return String(s).replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}
function prettyModel(model, provider) {
	const m = String(model || '').toLowerCase();
	if (m.includes('nemotron')) return 'Nemotron (NVIDIA NIM)';
	if (provider === 'nvidia') return model + ' (NVIDIA NIM)';
	if (provider) return model + ' · ' + provider;
	return model;
}
