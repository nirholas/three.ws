// /wardrobe — the public garment catalog + the generator lane.
//
// Two jobs on one page:
//   1. Browse every published wearable (live catalog the closet uses:
//      src/garment-catalog.js → gs://three-ws-garments). Search, filter by
//      slot, inspect the 3D asset inline, jump into the editor to wear it.
//   2. Generate a new wearable from a text prompt through the public
//      POST /api/garment-forge proxy, watching the real pipeline stages
//      (image → mesh → compose → rig → extract → validate → save). A finished
//      piece is saved but NOT listed: its maker sees it worn on the canonical
//      body (src/garment-tryon.js), from four sides, standing and walking, and
//      only then adds it to the wardrobe or discards it. A piece they added
//      shows a Remove button on its card, so the decision can be undone.
//
// No mocks anywhere: the grid is the production catalog, the generator is the
// production worker, and a piece shown here is wearable in /avatar-edit now.

import { loadCatalog, bySlot } from './garment-catalog.js';
import { GARMENT_SLOTS } from './garment-taxonomy.js';
import { mountTryOn } from './garment-tryon.js';

const SLOT_LABELS = {
	top: 'Tops', bottom: 'Bottoms', footwear: 'Footwear', outerwear: 'Outerwear',
	hair: 'Hair', headwear: 'Headwear', glasses: 'Glasses', accessory: 'Accessories',
};
const STAGES = ['image', 'mesh', 'compose', 'rig', 'extract', 'validate', 'save'];
const POLL_MS = 10_000;
// A poll can blip (edge restart, offline tab). The job record is durable, so we
// retry rather than orphan it, but not forever: after this many consecutive
// failures we hand the form back to the user instead of leaving it disabled.
const MAX_POLL_FAILURES = 6;
const JOB_KEY = 'twx_wardrobe_job';
// Pieces this browser's person added to the wardrobe: [{ job, id }]. The card
// for one of these offers Remove; the API still checks ownership on every call.
const MINE_KEY = 'twx_wardrobe_mine';
// The catalog file is served with max-age=60, so a piece just added (or just
// removed) can take up to a minute to show. Re-read it on a bounded schedule.
const LISTING_RETRY_MS = 15_000;
const LISTING_RETRIES = 6;
// A rate-limited poll is not a failure: wait this long and ask again.
const THROTTLED_POLL_MS = 30_000;

const $ = (role) => document.querySelector(`[data-role="${role}"]`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
	{ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

let allGarments = [];
// Card elements, parallel to allGarments. Filtering toggles these in place
// rather than re-rendering the grid: a rebuild would drop any <model-viewer>
// the user opened, restart 59 image loads on every keystroke, and throw
// keyboard focus back to <body>.
let cardEls = [];
let activeSlot = 'all';
let query = '';
let highlightId = null;
let tryOn = null;
let reviewJob = null;

async function boot() {
	wireToolbar();
	wireGenerator();
	await refresh();
	resumePendingJob();
}

async function refresh({ force = false } = {}) {
	return refreshWith(null, force);
}

async function refreshWith(fetchImpl, force = true) {
	const loading = $('loading');
	const errorBox = $('error');
	const grid = $('grid');
	try {
		const catalog = await loadCatalog(fetchImpl ? { force: true, fetchImpl } : { force });
		allGarments = catalog.garments;
		loading.hidden = true;
		errorBox.hidden = true;
		renderChips();
		renderGrid();
	} catch (err) {
		loading.hidden = true;
		grid.hidden = true;
		errorBox.hidden = false;
		// The localized sentence stays in the DOM untouched (i18n owns it); the
		// machine-readable cause goes in its own node so a later locale pass
		// cannot overwrite the only actionable half of this state.
		$('error-detail').textContent =
			`Cause: ${err?.message || err}. The catalog is a public feed, so this is almost always a network blip.`;
	}
}

function wireToolbar() {
	const search = $('search');
	search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); applyFilter(); });
	document.addEventListener('keydown', (e) => {
		if (e.key === '/' && document.activeElement !== search && !/input|textarea|select/i.test(document.activeElement?.tagName || '')) {
			e.preventDefault();
			search.focus();
		}
	});
	$('retry').addEventListener('click', () => {
		$('error').hidden = true;
		$('loading').hidden = false;
		refresh({ force: true });
	});
	$('clear-search').addEventListener('click', () => {
		search.value = '';
		query = '';
		applyFilter();
		search.focus();
	});
}

function renderChips() {
	const grouped = bySlot(allGarments);
	const chips = ['all', ...GARMENT_SLOTS.filter((s) => grouped.has(s))];
	if (!chips.includes(activeSlot)) activeSlot = 'all';
	$('chips').innerHTML = chips.map((slot) => `
		<button type="button" class="wd-chip" data-slot="${slot}" aria-pressed="false">
			${slot === 'all' ? 'Everything' : esc(SLOT_LABELS[slot] || slot)}
		</button>
	`).join('');
	$('chips').querySelectorAll('.wd-chip').forEach((chip) => {
		chip.addEventListener('click', () => {
			activeSlot = chip.dataset.slot;
			syncChips();
			applyFilter();
		});
	});
	syncChips();
}

// Reflect the active slot without replacing the buttons, so the chip a keyboard
// user just pressed Enter on still holds focus afterwards.
function syncChips() {
	$('chips').querySelectorAll('.wd-chip').forEach((chip) => {
		const on = chip.dataset.slot === activeSlot;
		chip.classList.toggle('is-active', on);
		chip.setAttribute('aria-pressed', String(on));
	});
}

function matchesFilter(g) {
	if (activeSlot !== 'all' && g.slot !== activeSlot) return false;
	if (!query) return true;
	return `${g.name} ${g.slot} ${g.id}`.toLowerCase().includes(query);
}

function cardHtml(g) {
	const thumb = g.preview?.thumbnail;
	const modelUri = g.model?.uri || '';
	const version = g.version || 1;
	return `
	<article class="wd-card${g.id === highlightId ? ' is-new' : ''}" data-id="${esc(g.id)}" data-slot="${esc(g.slot)}">
		<div class="wd-thumb" data-thumb>
			${thumb
				? `<img src="${esc(thumb)}" alt="${esc(g.name)}" loading="lazy" />`
				: '<span class="wd-thumb-fallback" aria-hidden="true">◆</span>'}
			<span class="wd-pill">${esc(g.slot)}</span>
			${modelUri
				? `<button type="button" class="wd-3d" data-view3d="${esc(modelUri)}"
					aria-label="View ${esc(g.name)} in 3D" title="View in 3D">3D</button>`
				: ''}
		</div>
		<div class="wd-body">
			<h3 class="wd-name" title="${esc(g.name)}">${esc(g.name)}</h3>
			<p class="wd-meta">v${version} · ${esc(g.license || '')}${g.source?.kind === 'generated' ? ' · generated' : ''}</p>
			<div class="wd-actions">
				<a class="wd-btn wd-btn--primary" href="/a/me" title="Open one of your avatars in the editor, Wardrobe tab">Dress your avatar</a>
				${mineEntry(g.id)
					? `<button type="button" class="wd-btn wd-btn--danger" data-remove="${esc(g.id)}"
						aria-label="Remove ${esc(g.name)} from the wardrobe">Remove</button>`
					: ''}
			</div>
		</div>
	</article>`;
}

// Build every card once per catalog load. Filtering never touches this.
function renderGrid() {
	const grid = $('grid');
	grid.innerHTML = allGarments.map(cardHtml).join('');
	cardEls = [...grid.children];
	grid.querySelectorAll('[data-view3d]').forEach((btn) => {
		btn.addEventListener('click', () => swapInViewer(btn));
	});
	grid.querySelectorAll('[data-remove]').forEach((btn) => wireRemove(btn));
	applyFilter();
	if (highlightId) {
		const i = allGarments.findIndex((g) => g.id === highlightId);
		if (i >= 0) cardEls[i]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}
}

function applyFilter() {
	let shown = 0;
	allGarments.forEach((g, i) => {
		const visible = matchesFilter(g);
		if (visible) shown++;
		const el = cardEls[i];
		if (el) el.hidden = !visible;
	});
	$('count').textContent = `${shown} of ${allGarments.length} pieces`;
	$('empty').hidden = allGarments.length !== 0;
	$('empty-search').hidden = !(allGarments.length > 0 && shown === 0);
	$('grid').hidden = shown === 0;
}

// Swap a card's static thumbnail for a live <model-viewer> on demand, so the
// grid stays light (a page of skinned GLBs would be megabytes of parsing) but
// any piece is inspectable without leaving the page.
function swapInViewer(btn) {
	const url = btn.dataset.view3d;
	if (!url) return;
	const thumbBox = btn.closest('[data-thumb]');
	if (!thumbBox || thumbBox.querySelector('model-viewer')) return;
	const mv = document.createElement('model-viewer');
	mv.className = 'wd-mv';
	mv.setAttribute('src', url);
	mv.setAttribute('camera-controls', '');
	mv.setAttribute('auto-rotate', '');
	mv.setAttribute('shadow-intensity', '0.6');
	mv.setAttribute('exposure', '0.9');
	thumbBox.querySelector('img, .wd-thumb-fallback')?.remove();
	btn.remove();
	thumbBox.prepend(mv);
}

/* ── Generator ─────────────────────────────────────────────────────────── */

function wireGenerator() {
	const form = $('gen-form');
	const slotSel = $('gen-slot');
	slotSel.innerHTML = GARMENT_SLOTS.map((s) => `<option value="${s}">${esc(SLOT_LABELS[s] || s)}</option>`).join('');
	form.addEventListener('submit', async (e) => {
		e.preventDefault();
		const prompt = $('gen-prompt').value.trim();
		if (prompt.length < 3) return setGenStatus('err', 'Describe the piece in a few words first.');
		closeReview();
		setGenBusy(true);
		setGenStatus('spin', 'Submitting to the forge…');
		try {
			const r = await fetch('/api/garment-forge', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ prompt, slot: slotSel.value }),
			});
			const body = await r.json().catch(() => ({}));
			if (!r.ok) {
				if (r.status === 401 && !body.message) throw new Error('Sign in to make a garment, then try again.');
				const msg = body.message || body.error_description || body.error || `request failed (${r.status})`;
				throw new Error(msg);
			}
			// Storage is a resume convenience, not a requirement: a sandboxed
			// webview that refuses it still gets a live poll for this session.
			try {
				localStorage.setItem(JOB_KEY, JSON.stringify({ job: body.job_id, prompt, slot: slotSel.value }));
			} catch { /* storage unavailable */ }
			pollJob(body.job_id);
		} catch (err) {
			setGenBusy(false);
			setGenStatus('err', String(err.message || err));
		}
	});
}

// A job named in the link (?job=<id>, from the API, the MCP tool or a shared
// review link) wins over the one this browser remembers.
function resumePendingJob() {
	const fromUrl = new URLSearchParams(location.search).get('job');
	if (fromUrl && /^[0-9a-f-]{8,64}$/i.test(fromUrl)) {
		setGenBusy(true);
		setGenStatus('spin', 'Opening that garment job…');
		pollJob(fromUrl);
		return;
	}
	let saved = null;
	try { saved = JSON.parse(localStorage.getItem(JOB_KEY) || 'null'); } catch { /* corrupt: ignore */ }
	if (!saved?.job) return;
	setGenBusy(true);
	setGenStatus('spin', `Resuming your ${saved.slot} job…`);
	if (saved.prompt) $('gen-prompt').value = saved.prompt;
	pollJob(saved.job);
}

async function pollJob(jobId, failures = 0) {
	try {
		const r = await fetch(`/api/garment-forge?job=${encodeURIComponent(jobId)}`);
		const body = await r.json().catch(() => ({}));
		// A job the forge no longer knows about is terminal, not a blip. Treating
		// it as transient used to keep the saved id in storage forever, so the
		// generator came back disabled on every later visit to this page.
		if (r.status === 404 || body.error === 'job_not_found') {
			forgetJob();
			renderStages(null, false);
			setGenStatus('err', 'That job is no longer on the forge (finished jobs are cleared after a while). Nothing is pending, so describe a piece and forge it again.');
			return;
		}
		if (r.status === 429) {
			setGenStatus('spin', `${body.message || 'Too many checks in a row.'} Checking again in 30 seconds.`);
			setTimeout(() => pollJob(jobId, failures), THROTTLED_POLL_MS);
			return;
		}
		if (!r.ok) throw new Error(body.message || body.error || `poll failed (${r.status})`);

		if (body.status === 'done') {
			forgetJob();
			renderStages('save', true);
			if (body.published) {
				if (body.mine) rememberMine(body.job_id, body.garment_id);
				setGenStatus('ok', 'This piece is in the wardrobe and wearable in the editor right now.');
				await showListed(body.garment_id, true);
			} else if (body.discarded) {
				setGenStatus('err', 'This piece was discarded, so there is nothing to try on. Describe a piece and forge it again.');
			} else if (body.mine) {
				setGenStatus('ok', 'Finished and fit-checked. Try it on below, then add it to the wardrobe or discard it.');
				openReview(body);
			} else {
				setGenStatus('ok', 'This piece is finished and waiting for the person who made it to add it to the wardrobe. If that is you, sign in and reload.');
			}
			return;
		}
		if (body.status === 'failed' || body.error) {
			forgetJob();
			renderStages(null, false);
			// The API's message is already the honest cause (throttle, limit, a
			// fit check the garment failed, an outage) with its next step.
			setGenStatus('err', body.error || 'The job failed for an unknown reason. Nothing was published; try again in a few minutes.');
			return;
		}
		renderStages(body.stage, false);
		setGenStatus('spin', `Working: ${body.stage || 'queued'}… about 7 minutes end to end.`);
		setTimeout(() => pollJob(jobId), POLL_MS);
	} catch (err) {
		// Transient poll failure: keep the saved job and keep polling, because the
		// worker's job state is durable and a blip must never orphan a generation.
		// After MAX_POLL_FAILURES in a row we stop and hand the form back rather
		// than leave the user staring at a disabled generator.
		const next = failures + 1;
		if (next >= MAX_POLL_FAILURES) {
			setGenBusy(false);
			setGenStatus('err', `Lost contact with the forge (${String(err.message || err).slice(0, 80)}). Your job is still saved: reload this page to pick it back up, or forge something new.`);
			return;
		}
		setGenStatus('spin', `Reconnecting (${String(err.message || err).slice(0, 60)})…`);
		setTimeout(() => pollJob(jobId, next), POLL_MS * 2);
	}
}

// Clear the resumable job and unlock the generator. Every terminal path goes
// through here so the two can never drift apart.
function forgetJob() {
	try { localStorage.removeItem(JOB_KEY); } catch { /* storage unavailable */ }
	setGenBusy(false);
}

/* ── Review: try it on, then add or discard ────────────────────────────── */

async function openReview(job) {
	closeReview();
	reviewJob = job;
	const panel = $('gen-review');
	const stage = $('review-stage');
	panel.hidden = false;
	$('review-skeleton').hidden = false;
	setReviewStatus('spin', 'Putting it on an avatar…');
	setReviewBusy(true);
	$('review-meta').textContent = reviewMeta(job, null);
	panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	wireReviewControls();
	try {
		tryOn = await mountTryOn(stage, { glbUrl: job.glb_url, slot: job.slot, occludes: job.occludes || [] });
		$('review-meta').textContent = reviewMeta(job, tryOn.coverage);
		$('review-motion').querySelector('[data-motion="walk"]').disabled = !tryOn.hasWalk;
		setReviewStatus('', '');
		setReviewBusy(false);
	} catch (err) {
		// The editor would refuse it the same way, so it must not be added.
		// Discard stays available so the person can clear it.
		setReviewStatus('err', `This piece cannot be worn: ${err.message || err}. Discard it and describe it again.`);
		setReviewBusy(false);
		$('review-publish').disabled = true;
	} finally {
		$('review-skeleton').hidden = true;
	}
}

function reviewMeta(job, coverage) {
	const parts = [job.slot || 'garment'];
	if (Number.isFinite(job.triangle_count)) parts.push(`${job.triangle_count.toLocaleString()} triangles`);
	const cov = Number.isFinite(coverage) ? coverage : job.coverage;
	if (Number.isFinite(cov)) parts.push(`${Math.round(cov * 100)}% of its skin binds to the body`);
	return parts.join(' · ');
}

function closeReview() {
	tryOn?.dispose();
	tryOn = null;
	reviewJob = null;
	$('gen-review').hidden = true;
	setReviewStatus('', '');
	disarm($('review-discard'), 'Discard');
}

let reviewWired = false;
function wireReviewControls() {
	pressOnly($('review-views'), 'front');
	pressOnly($('review-motion'), 'rest');
	if (reviewWired) return;
	reviewWired = true;
	$('review-views').addEventListener('click', (e) => {
		const btn = e.target.closest('[data-view]');
		if (!btn || !tryOn) return;
		tryOn.setView(btn.dataset.view);
		pressOnly($('review-views'), btn.dataset.view);
	});
	$('review-motion').addEventListener('click', (e) => {
		const btn = e.target.closest('[data-motion]');
		if (!btn || btn.disabled || !tryOn) return;
		tryOn.setMotion(btn.dataset.motion);
		pressOnly($('review-motion'), btn.dataset.motion);
	});
	$('review-publish').addEventListener('click', () => decide('publish'));
	const discard = $('review-discard');
	discard.addEventListener('click', () => {
		if (discard.dataset.armed !== '1') return arm(discard, 'Yes, delete it');
		decide('discard');
	});
	discard.addEventListener('blur', () => disarm(discard, 'Discard'));
}

function pressOnly(group, value) {
	group.querySelectorAll('button').forEach((b) => {
		b.setAttribute('aria-pressed', String((b.dataset.view || b.dataset.motion) === value));
	});
}

async function decide(action) {
	const job = reviewJob;
	if (!job) return;
	setReviewBusy(true);
	setReviewStatus('spin', action === 'publish' ? 'Running the content check and adding it…' : 'Deleting it…');
	const r = await garmentAction(job.job_id, action);
	if (!r.ok) {
		setReviewBusy(false);
		if (r.status === 422) $('review-publish').disabled = true;
		setReviewStatus('err', r.message);
		return;
	}
	closeReview();
	if (action === 'publish') {
		rememberMine(job.job_id, r.body.garment_id);
		setGenStatus('ok', 'Added. It is in the wardrobe and wearable in the editor; Remove on its card takes it out again.');
		await showListed(r.body.garment_id, true);
	} else {
		setGenStatus('ok', 'Discarded. Its files are deleted and nothing was listed.');
	}
}

async function garmentAction(jobId, action) {
	let res;
	try {
		res = await fetch(`/api/garment-forge?job=${encodeURIComponent(jobId)}&action=${action}`, { method: 'POST' });
	} catch (err) {
		return { ok: false, status: 0, message: `Could not reach three.ws (${err.message || err}). Check your connection and try again.` };
	}
	const body = await res.json().catch(() => ({}));
	if (res.ok) return { ok: true, status: res.status, body };
	const fallback = res.status === 401
		? 'Your session ended. Sign in again, then retry.'
		: `The request failed (${res.status}). Try again in a minute.`;
	return { ok: false, status: res.status, message: body.message || fallback };
}

function setReviewBusy(busy) {
	$('review-publish').disabled = busy;
	$('review-discard').disabled = busy;
}

function setReviewStatus(kind, msg) {
	const el = $('review-status');
	el.dataset.kind = kind;
	el.textContent = msg;
}

// Two-step buttons for the two destructive choices: the first press asks,
// the second does it, and leaving the button cancels.
function arm(btn, label) {
	btn.dataset.armed = '1';
	btn.dataset.label = btn.textContent;
	btn.textContent = label;
}

function disarm(btn, label) {
	if (btn.dataset.armed !== '1') return;
	btn.dataset.armed = '';
	btn.textContent = btn.dataset.label || label;
}

/* ── My pieces: Remove ────────────────────────────────────────────────── */

function readMine() {
	try {
		const list = JSON.parse(localStorage.getItem(MINE_KEY) || '[]');
		return Array.isArray(list) ? list.filter((e) => e && e.job && e.id) : [];
	} catch {
		return [];
	}
}

function writeMine(list) {
	try { localStorage.setItem(MINE_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

function mineEntry(id) {
	return readMine().find((e) => e.id === id) || null;
}

function rememberMine(job, id) {
	if (!job || !id) return;
	writeMine([...readMine().filter((e) => e.id !== id), { job, id }]);
}

function wireRemove(btn) {
	btn.addEventListener('click', async () => {
		if (btn.dataset.armed !== '1') return arm(btn, 'Yes, remove it');
		const entry = mineEntry(btn.dataset.remove);
		if (!entry) return;
		btn.disabled = true;
		btn.textContent = 'Removing…';
		const r = await garmentAction(entry.job, 'remove');
		if (!r.ok) {
			btn.disabled = false;
			btn.dataset.armed = '';
			btn.textContent = 'Remove';
			// Not mine after all (another browser, another account) or already
			// gone: stop offering the button rather than failing on every visit.
			if (r.status === 403 || r.status === 404 || r.status === 409) {
				writeMine(readMine().filter((e) => e.id !== entry.id));
				btn.remove();
			}
			setGenStatus('err', r.message);
			return;
		}
		writeMine(readMine().filter((e) => e.id !== entry.id));
		setGenStatus('ok', 'Removed. It is out of the wardrobe; anyone already wearing it keeps their copy until they change.');
		await showListed(entry.id, false);
	});
	btn.addEventListener('blur', () => disarm(btn, 'Remove'));
}

// Re-read the catalog until `id` is listed (present=true) or gone
// (present=false), on a bounded schedule that covers its 60-second cache.
async function showListed(id, present) {
	highlightId = present ? id || null : null;
	const noStore = (u, o) => fetch(u, { ...o, cache: 'no-store' });
	for (let i = 0; i <= LISTING_RETRIES; i++) {
		await refreshWith(noStore);
		const listed = allGarments.some((g) => g.id === id);
		if (!id || listed === present) return;
		if (i < LISTING_RETRIES) {
			setGenStatus('spin', present
				? 'Added. The public catalog refreshes about once a minute, so the card appears shortly…'
				: 'Removed. The public catalog refreshes about once a minute, so the card disappears shortly…');
			await new Promise((r) => setTimeout(r, LISTING_RETRY_MS));
		}
	}
	setGenStatus('ok', present
		? 'Added. The catalog is still serving its cached copy; reload in a minute to see the card.'
		: 'Removed. The catalog is still serving its cached copy; reload in a minute and the card is gone.');
}

function renderStages(current, allDone) {
	const idx = STAGES.indexOf(current);
	$('gen-stages').innerHTML = STAGES.map((s, i) => {
		const state = allDone || i < idx ? 'done' : i === idx ? 'active' : 'todo';
		return `<span class="wd-stage wd-stage--${state}">${s}</span>`;
	}).join('<span class="wd-stage-sep" aria-hidden="true">→</span>');
}

function setGenBusy(busy) {
	$('gen-submit').disabled = busy;
	$('gen-prompt').disabled = busy;
	$('gen-slot').disabled = busy;
}

function setGenStatus(kind, msg) {
	const el = $('gen-status');
	el.dataset.kind = kind;
	el.textContent = msg;
}

boot();
