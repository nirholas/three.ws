// Forge: Stylize panel (browser client).
//
// One-click geometric stylization layered onto the forge result viewer. When a
// model becomes available (forge.js dispatches `forge:model-ready`), this panel
// reveals a gallery of filters; clicking one runs a real geometry pass on
// workers/stylize via /api/forge-stylize, polls to completion, and swaps the
// live <model-viewer> to the stylized GLB. A density slider re-applies the
// active filter. Nothing fakes progress: the only timer is an honest elapsed
// counter.
//
// Every finished look joins a history strip (Original, then each look) the user
// can step through without another worker call, and the same filter at the same
// density steps back to the look it already made. The panel's download and the
// page's main Download both hand out the model on screen.
//
// The worker is the one part that can be slow, gone or switched off. A poll
// that keeps failing ends in a plain message after a few tries instead of
// spinning for the whole budget, a rate-limited poll waits the time it was
// given, and every failure points at Restyle materials (src/forge-materials.js),
// whose preset looks run on this device and need no server.
//
// The worker fetches the mesh by URL, so Stylize always works from the last
// saved model. A `blob:` src in the viewer is a tab-local edit by another tool
// (a Materials look, Refine, the Optimize mesh tools); the server cannot read
// it, so the src observer ignores those, and a model that only exists in the
// tab gets a note instead of a request that would fail.

import { STYLIZE_FILTERS, STYLIZE_FILTER_BY_KEY } from './shared/stylize-filters.js';
import { forgeCopyError, forgeErrorFromResponse, forgeErrorMessage, forgeJobFailedError } from './forge-errors.js';
import { loadForgeTools, toolUnavailable } from './forge-tool-availability.js';

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_MS = 3 * 60 * 1000;
/** Status polls in a row that may fail (5xx, no answer) before the job is called lost. */
const MAX_POLL_FAILURES = 4;
/** Longest single wait a rate-limited status poll is allowed to ask for. */
const MAX_POLL_WAIT_MS = 30_000;
/** Looks kept in the history strip before the oldest is dropped. */
const HISTORY_MAX = 12;
const LOCAL_ONLY_NOTE =
	'Stylize works on a saved model, and this one only exists in this tab. Save it to your account or generate it on three.ws, then pick a filter.';
const UNCHANGED = 'The model on screen is unchanged.';

const isTabLocal = (url) => typeof url === 'string' && url.startsWith('blob:');

const panel = document.getElementById('stylize-panel');
const viewer = document.getElementById('viewer');
if (panel && viewer) {
	injectStyles();
	const gallery = document.getElementById('stylize-gallery');
	const controls = document.getElementById('stylize-controls');
	const slider = document.getElementById('stylize-res');
	const resLabel = document.getElementById('stylize-res-label');
	const resVal = document.getElementById('stylize-res-val');
	const applyBtn = document.getElementById('stylize-apply');
	const downloadBtn = document.getElementById('stylize-download');
	const revertBtn = document.getElementById('stylize-revert');
	const status = document.getElementById('stylize-status');
	const mainDownload = document.getElementById('download');

	const historyHost = document.createElement('div');
	historyHost.className = 'stylize-history';
	historyHost.id = 'stylize-history';
	historyHost.setAttribute('role', 'group');
	historyHost.setAttribute('aria-label', 'Stylized looks you have made');
	historyHost.hidden = true;
	controls.after(historyHost);

	const offerBtn = document.createElement('button');
	offerBtn.type = 'button';
	offerBtn.className = 'btn btn--ghost btn--sm stylize-offer';
	offerBtn.id = 'stylize-offer';
	offerBtn.textContent = 'Try Restyle materials instead';
	offerBtn.title = 'Preset looks that change the surface on this device, with no server';
	offerBtn.hidden = true;
	status.after(offerBtn);

	// entries: [{ kind: 'original'|'look', url, label, style?, resolution?, faces? }]
	let entries = [];
	let active = null;
	let baseLabel = '';
	let activeKey = '';
	let runToken = 0; // bumped on each apply/step to abort stale polls
	let elapsedTimer = null;
	let unconfigured = false;
	// The server's catalog said the stylize worker is not deployed: the panel is
	// not offered at all, rather than shown with filters that can only fail.
	let notOffered = false;
	let localOnly = false; // the current model has no URL the worker can fetch
	let sourceDownload = null; // the page Download as it was for the source model

	const originalUrl = () => entries[0]?.url || '';
	const entryFor = (url) => entries.find((e) => e.url === url) || null;
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

	function setStatus(text, kind = '') {
		status.textContent = text || '';
		status.dataset.kind = kind;
	}

	function stopElapsed() {
		if (elapsedTimer) {
			clearInterval(elapsedTimer);
			elapsedTimer = null;
		}
	}

	function startElapsed(label) {
		stopElapsed();
		const t0 = performance.now();
		const tick = () => {
			const s = Math.floor((performance.now() - t0) / 1000);
			setStatus(`${label}, ${s}s`, 'busy');
		};
		tick();
		elapsedTimer = setInterval(tick, 1000);
	}

	function setBusy(busy) {
		for (const card of gallery.querySelectorAll('.stylize-card')) card.disabled = busy;
		for (const step of historyHost.querySelectorAll('.stylize-step')) step.disabled = busy;
		applyBtn.disabled = busy;
		slider.disabled = busy;
		revertBtn.disabled = busy;
		panel.dataset.busy = busy ? 'true' : 'false';
	}

	// ── presets offer ────────────────────────────────────────────────────────
	// Restyle materials lives in src/forge-materials.js and builds its own button
	// and panel. The offer appears only when that panel is on this page.
	const materialsButton = () => document.getElementById('forge-materials-btn');

	function hideOffer() {
		offerBtn.hidden = true;
	}

	/** Show a failure and, where the presets exist, offer them. */
	function showFailure(message) {
		const text = /unchanged/i.test(message) ? message : `${message} ${UNCHANGED}`;
		const presets = Boolean(materialsButton());
		setStatus(presets ? `${text} Restyle materials changes the surface on this device right now.` : text, 'error');
		offerBtn.hidden = !presets;
	}

	function openMaterials() {
		const button = materialsButton();
		const materials = document.getElementById('materials-panel');
		if (!button || !materials) return;
		if (materials.classList.contains('is-hidden')) button.click();
		materials.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
		materials.querySelector('.materials-look:not(:disabled)')?.focus?.({ preventScroll: true });
		hideOffer();
	}

	// ── downloads ────────────────────────────────────────────────────────────
	function fileNameFor(entry) {
		const base = (baseLabel || 'forge').replace(/[^a-z0-9]+/gi, '-').slice(0, 40).replace(/^-|-$/g, '') || 'forge';
		return `${base}-${entry.style}-${entry.resolution}.glb`;
	}

	function captureSourceDownload() {
		sourceDownload = mainDownload
			? { href: mainDownload.getAttribute('href'), name: mainDownload.getAttribute('download') || 'forge.glb' }
			: null;
	}

	// Called before the viewer's src changes, so a tool that reacts to the swap
	// (Restyle materials hands the page Download back when another tool shows a
	// model) sees the Download already pointing at what is about to be shown.
	function pointDownloads(entry) {
		const onOriginal = entry.kind === 'original';
		downloadBtn.hidden = onOriginal;
		revertBtn.hidden = onOriginal;
		if (!onOriginal) {
			downloadBtn.href = entry.url;
			downloadBtn.setAttribute('download', fileNameFor(entry));
		}
		if (!mainDownload || !sourceDownload) return;
		if (onOriginal) {
			if (sourceDownload.href) mainDownload.setAttribute('href', sourceDownload.href);
			else mainDownload.removeAttribute('href');
			mainDownload.setAttribute('download', sourceDownload.name);
		} else {
			mainDownload.setAttribute('href', entry.url);
			mainDownload.setAttribute('download', fileNameFor(entry));
		}
	}

	// ── history ──────────────────────────────────────────────────────────────
	function renderHistory() {
		historyHost.replaceChildren();
		if (entries.length < 2) {
			historyHost.hidden = true;
			return;
		}
		historyHost.hidden = false;
		const busy = panel.dataset.busy === 'true';
		for (const entry of entries) {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'stylize-step';
			b.dataset.kind = entry.kind;
			b.textContent = entry.label;
			b.title =
				entry.kind === 'original'
					? 'The model before stylizing'
					: `${entry.label}${entry.faces ? `, ${entry.faces.toLocaleString()} faces` : ''}`;
			if (entry === active) b.setAttribute('aria-current', 'true');
			b.disabled = busy;
			b.addEventListener('click', () => {
				step(entry);
				setStatus(entry.kind === 'original' ? 'Showing the original model.' : `Showing ${entry.label}.`);
			});
			historyHost.appendChild(b);
		}
	}

	function markActiveCard(key) {
		activeKey = key;
		for (const card of gallery.querySelectorAll('.stylize-card')) {
			card.setAttribute('aria-pressed', String(card.dataset.style === key));
		}
	}

	/** Put an entry on screen: downloads first, then the viewer. */
	function show(entry) {
		active = entry;
		pointDownloads(entry);
		viewer.setAttribute('src', entry.url);
		viewer.setAttribute('alt', entry.kind === 'original' ? baseLabel || '3D model' : `${baseLabel || '3D model'}: ${entry.label} stylization`);
		markActiveCard(entry.kind === 'look' ? entry.style : '');
		renderHistory();
	}

	/** A history step: abandons any running job, then shows the entry. */
	function step(entry) {
		runToken++;
		stopElapsed();
		setBusy(false);
		hideOffer();
		if (entry.kind === 'look') syncSlider(entry.style, entry.resolution);
		show(entry);
	}

	function pushLook(entry) {
		entries.push(entry);
		while (entries.length > HISTORY_MAX + 1) entries.splice(1, 1);
		show(entry);
	}

	// ── gallery ──────────────────────────────────────────────────────────────
	// Build the filter gallery once. Cards are real buttons, keyboard reachable,
	// with hover/active/focus states defined in the page stylesheet.
	function buildGallery() {
		gallery.innerHTML = '';
		for (const f of STYLIZE_FILTERS) {
			const card = document.createElement('button');
			card.type = 'button';
			card.className = 'stylize-card';
			card.dataset.style = f.key;
			card.setAttribute('aria-pressed', 'false');
			card.title = f.blurb;
			card.innerHTML =
				`<span class="stylize-thumb" aria-hidden="true">${f.icon}</span>` +
				`<span class="stylize-name">${f.name}</span>` +
				`<span class="stylize-blurb">${f.blurb}</span>`;
			card.addEventListener('click', () => selectFilter(f.key));
			gallery.appendChild(card);
		}
	}

	function syncSlider(key, value) {
		const spec = STYLIZE_FILTER_BY_KEY[key].resolution;
		slider.min = String(spec.min);
		slider.max = String(spec.max);
		slider.step = '1';
		slider.value = String(value ?? spec.def);
		resLabel.textContent = spec.label;
		resVal.textContent = slider.value;
		controls.classList.remove('is-hidden');
	}

	function selectFilter(key) {
		if (unconfigured || !STYLIZE_FILTER_BY_KEY[key]) return;
		if (localOnly) {
			setStatus(LOCAL_ONLY_NOTE, 'error');
			return;
		}
		// A different filter starts at its default density; the active one keeps
		// the density the user set.
		syncSlider(key, key === activeKey ? Number(slider.value) : undefined);
		markActiveCard(key);
		runStylize(key, Number(slider.value));
	}

	// ── worker calls ─────────────────────────────────────────────────────────
	function unconfiguredError() {
		const e = forgeCopyError('Stylize is off', 'Stylize is off on this site right now, so nothing was changed.');
		e.kind = 'unconfigured';
		return e;
	}

	async function startJob(meshUrl, style, resolution) {
		const res = await fetch('/api/forge-stylize', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mesh_url: meshUrl, style, resolution }),
		});
		const data = await res.json().catch(() => ({}));
		if (res.status === 503 || data.error === 'unconfigured') throw unconfiguredError();
		if (res.status === 429 || data.error === 'rate_limited') {
			throw forgeErrorFromResponse(429, data);
		}
		if (!res.ok || !data.job_id) {
			throw forgeErrorFromResponse(res.status, res.ok ? { error: 'stylize_failed' } : data);
		}
		return data;
	}

	function retryAfterMs(res, data) {
		const fromBody = Number(data?.retry_after);
		const fromHeader = Number(res.headers?.get?.('retry-after'));
		const secs = fromBody > 0 ? fromBody : fromHeader > 0 ? fromHeader : 10;
		return Math.min(MAX_POLL_WAIT_MS, Math.max(POLL_INTERVAL_MS, secs * 1000));
	}

	async function pollUntilDone(jobId, token) {
		const deadline = performance.now() + MAX_POLL_MS;
		let failures = 0;
		let wait = POLL_INTERVAL_MS;
		while (token === runToken && performance.now() < deadline) {
			await sleep(wait);
			if (token !== runToken) return null;
			wait = POLL_INTERVAL_MS;
			let res;
			let data = {};
			try {
				res = await fetch(`/api/forge-stylize?job=${encodeURIComponent(jobId)}`);
				data = await res.json().catch(() => ({}));
			} catch {
				res = null;
			}
			if (token !== runToken) return null;
			if (res && (res.status === 429 || data.error === 'rate_limited')) {
				wait = retryAfterMs(res, data);
				continue;
			}
			if (data.error === 'unconfigured') throw unconfiguredError();
			if (data.status === 'done' && data.result_url) return data;
			if (data.status === 'failed') throw forgeJobFailedError(data.error, 'stylize_failed');
			if (res && res.ok && typeof data.status === 'string') {
				failures = 0;
				continue;
			}
			failures += 1;
			if (failures >= MAX_POLL_FAILURES) {
				throw res ? forgeErrorFromResponse(502, { error: 'stylize_status_failed' }) : forgeErrorFromResponse(0, {});
			}
		}
		if (token !== runToken) return null;
		throw forgeCopyError('Stylize is taking too long', 'Stylizing took too long and was stopped. Try again at a lower resolution.');
	}

	async function runStylize(style, resolution) {
		if (!originalUrl() || localOnly) return;
		const filter = STYLIZE_FILTER_BY_KEY[style];
		const made = entries.find((e) => e.kind === 'look' && e.style === style && e.resolution === resolution);
		if (made) {
			step(made);
			setStatus(`Showing ${made.label}, made earlier. Change the ${filter.resolution.label.toLowerCase()} to make a new one.`, 'done');
			return;
		}
		const token = ++runToken;
		hideOffer();
		setBusy(true);
		startElapsed(`Stylizing: ${filter.name}`);
		try {
			const job = await startJob(originalUrl(), style, resolution);
			const done = await pollUntilDone(job.job_id, token);
			if (token !== runToken || !done) return; // superseded or stepped away
			stopElapsed();
			const faces = Number(done.face_count) > 0 ? Number(done.face_count) : 0;
			setBusy(false);
			pushLook({ kind: 'look', url: done.result_url, label: `${filter.name} ${resolution}`, style, resolution, faces });
			const facesText = faces ? `, ${faces.toLocaleString()} faces` : '';
			setStatus(
				`${filter.name} applied${facesText}. Adjust ${filter.resolution.label.toLowerCase()} and re-apply, or step back to any look above.`,
				'done',
			);
		} catch (err) {
			if (token !== runToken) return;
			stopElapsed();
			if (err.kind === 'unconfigured') {
				unconfigured = true;
				panel.dataset.state = 'unconfigured';
				showFailure(err.message);
				// Permanently disable the gallery (nothing to apply) without leaving
				// the thumbs in the busy spin state. History steps stay usable.
				setBusy(false);
				for (const card of gallery.querySelectorAll('.stylize-card')) card.disabled = true;
				applyBtn.disabled = true;
				slider.disabled = true;
				markActiveCard(active?.kind === 'look' ? active.style : '');
				return;
			}
			setBusy(false);
			markActiveCard(active?.kind === 'look' ? active.style : '');
			showFailure(forgeErrorMessage(err, 'stylize_failed'));
		}
	}

	// A new source model became available (freshly forged or opened from the
	// gallery): reset the panel to its idle gallery state for that mesh.
	function onNewSource(glbUrl, label) {
		if (!glbUrl) return;
		const known = entryFor(glbUrl);
		if (known) {
			// Re-announced or re-shown by another tool: follow the screen.
			if (known !== active) step(known);
			return;
		}
		localOnly = isTabLocal(glbUrl);
		baseLabel = label || '';
		runToken++; // abort polls tied to the previous model
		stopElapsed();
		captureSourceDownload();
		const original = { kind: 'original', url: localOnly ? '' : glbUrl, label: 'Original' };
		entries = localOnly ? [] : [original];
		active = localOnly ? null : original;
		controls.classList.add('is-hidden');
		downloadBtn.hidden = true;
		revertBtn.hidden = true;
		hideOffer();
		markActiveCard('');
		renderHistory();
		if (localOnly) setStatus(LOCAL_ONLY_NOTE, '');
		else if (unconfigured) showFailure('Stylize is off on this site right now.');
		else setStatus('Pick a filter to restyle this model.', '');
		if (!unconfigured) setBusy(false);
		panel.hidden = notOffered;
	}

	// Wiring -------------------------------------------------------------------
	slider.addEventListener('input', () => {
		resVal.textContent = slider.value;
	});
	applyBtn.addEventListener('click', () => {
		if (activeKey) runStylize(activeKey, Number(slider.value));
	});
	revertBtn.addEventListener('click', () => {
		if (!entries.length) return;
		step(entries[0]);
		setStatus('Showing the original model. Your looks are still in the history.');
	});
	offerBtn.addEventListener('click', openMaterials);

	// The catalog's `stylize` flag is the same gate POST /api/forge-stylize
	// applies. An unreadable catalog leaves the panel offered, and the endpoint's
	// own 503 still lands as the honest "off on this site" note.
	loadForgeTools().then((tools) => {
		if (!toolUnavailable(tools, 'stylize')) return;
		notOffered = true;
		unconfigured = true;
		panel.dataset.state = 'unconfigured';
		panel.hidden = true;
	});

	// Primary signal: forge.js announces the model explicitly.
	document.addEventListener('forge:model-ready', (e) => {
		onNewSource(e.detail?.glbUrl, e.detail?.label);
	});

	// Resilient fallback: watch the live viewer's `src` directly so the panel
	// reveals whenever a model loads, even if the explicit event isn't emitted.
	// Our own looks and the original are recognized from the history, and other
	// tools' tab-local edits are ignored: the worker could not fetch them.
	const srcObserver = new MutationObserver(() => {
		const url = viewer.getAttribute('src');
		if (!url || isTabLocal(url)) return;
		const known = entryFor(url);
		if (known) {
			if (known !== active) step(known);
			return;
		}
		onNewSource(url, document.getElementById('result-label')?.textContent?.trim() || '');
	});
	srcObserver.observe(viewer, { attributes: true, attributeFilter: ['src'] });

	buildGallery();

	// Pick up a model that was already shown before this module finished loading.
	if (viewer.getAttribute('src')) {
		onNewSource(viewer.getAttribute('src'), document.getElementById('result-label')?.textContent?.trim() || '');
	}
}

function injectStyles() {
	if (document.getElementById('forge-stylize-styles')) return;
	const style = document.createElement('style');
	style.id = 'forge-stylize-styles';
	style.textContent = `
		.stylize-history {
			display: flex;
			gap: 0.35rem;
			overflow-x: auto;
			margin-top: var(--space-sm, 0.6rem);
			padding: 0.5rem 0;
			border-top: 1px dashed var(--stroke);
			border-bottom: 1px dashed var(--stroke);
			scrollbar-width: thin;
		}
		.stylize-history[hidden] { display: none; }
		.stylize-step {
			flex: none;
			max-width: 12rem;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			padding: 0.3rem 0.65rem;
			border: 1px solid var(--stroke);
			border-radius: var(--radius-sm, 8px);
			background: transparent;
			color: var(--ink-dim);
			font-family: var(--font-mono, inherit);
			font-size: var(--text-xs, 0.78rem);
			cursor: pointer;
			transition: border-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
		}
		.stylize-step:hover:not(:disabled) { border-color: var(--stroke-strong, var(--accent)); color: var(--ink); }
		.stylize-step:active:not(:disabled) { transform: scale(0.97); }
		.stylize-step:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
		.stylize-step[aria-current='true'] { border-color: var(--accent); color: var(--ink); background: var(--accent-soft, transparent); }
		.stylize-step:disabled { opacity: 0.5; cursor: not-allowed; }
		.stylize-offer { margin-top: 0.4rem; }
		.stylize-offer[hidden] { display: none; }
		@media (max-width: 520px) {
			.stylize-step { min-height: 40px; }
			.stylize-offer { width: 100%; justify-content: center; }
		}
		@media (prefers-reduced-motion: reduce) {
			.stylize-step { transition: none; }
		}
	`;
	document.head.appendChild(style);
}
