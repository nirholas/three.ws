// "OpenUSD (simulation-ready)": export a stored Forge creation as a validated
// OpenUSD package for NVIDIA Omniverse and Isaac Sim (POST/GET
// /api/forge/export-usd, run by workers/usd-export). The package carries
// CoACD collision hulls and a rigid body with mass from volume times a category
// density (buildings, trees and terrain get a static collider on the exact mesh
// instead), semantic labels and, for rigged avatars, UsdSkel skeletons and
// animations. Every file passes OpenUSD's usdchecker and the NVIDIA asset
// validator before it is offered.
//
// The export is a real server job (10 to 60 s of convex decomposition), so the
// row shows each stage as the worker reports it, then opens a small result
// panel with the files and what was measured. Like the PowerPoint row it works
// from the stored creation, so an unsaved in-browser edit is refused with a
// message instead of quietly exporting the unedited model.
//
// Once the files are ready, the panel also shows the simulation check
// (workers/sim-validate via the job's `simulation` field): the asset dropped in
// NVIDIA ovphysx and in Newton, and looked at by an NVIDIA ovrtx camera ring.
// It is a separate step that never holds the files back, so the panel keeps
// polling while it is pending and shows passed, failed, pending, unavailable
// and error as their own designed states.

export const USD_ENDPOINT = '/api/forge/export-usd';
const POLL_MS = 2_000;
const TIMEOUT_MS = 6 * 60_000;
// The simulation check runs on a GPU service that scales to zero: a cold start
// plus two engines and a camera ring is minutes, not seconds.
const SIM_POLL_MS = 5_000;
const SIM_WAIT_MS = 12 * 60_000;

export class UsdExportError extends Error {
	constructor(message, code) {
		super(message);
		this.name = 'UsdExportError';
		this.code = code;
	}
}

/** What to tell the user for a failed request, by status and server body. */
export function usdErrorMessage(status, body = {}) {
	const server = body.error_description || body.error_message;
	// The sign-in refusal (api/_lib/creator-account.js) puts its sentence in `message`.
	if (status === 401) return body.message || server || 'Sign in to export a model to OpenUSD. A three.ws account is free.';
	if (status === 404 && body.error === 'job_not_found') return 'The export expired. Start it again.';
	if (status === 404)
		return 'This model is private or no longer available. Only public and unlisted models export to OpenUSD: make it unlisted, then try again.';
	if (status === 429) return 'Too many OpenUSD exports this hour. Try again later.';
	if (status === 503) return 'OpenUSD export is not available on this server right now.';
	if (status === 400 && server) return server;
	if (status >= 500) return 'The OpenUSD exporter is not answering right now. Try again in a minute.';
	return server || `The export failed (${status}). Try again.`;
}

async function request(url, init) {
	let res;
	try {
		res = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init?.headers || {}) } });
	} catch {
		throw new UsdExportError('Could not reach three.ws. Check your connection and try again.', 'network');
	}
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new UsdExportError(usdErrorMessage(res.status, body), body.error || `http_${res.status}`);
	return body;
}

/**
 * Export a creation (or a public GLB) and resolve with the finished job
 * ({ files, summary, ... }). `onProgress(job)` sees every poll.
 * `isCancelled()` stops polling quietly when the model on screen changes.
 */
export async function exportUsd(target, { onProgress = () => {}, isCancelled = () => false } = {}) {
	if (!target) throw new UsdExportError('Save the model first, then export it.', 'no_creation');
	// A creation id, or a request body naming any public GLB ({ src, label, size_m }).
	const body = typeof target === 'string' ? { id: target } : target;
	let job = await request(USD_ENDPOINT, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	const deadline = Date.now() + TIMEOUT_MS;
	while (job.status !== 'done' && job.status !== 'error') {
		onProgress(job);
		if (isCancelled()) return null;
		if (Date.now() > deadline)
			throw new UsdExportError('The export is taking longer than expected. Try again in a few minutes.', 'timeout');
		await new Promise((r) => setTimeout(r, POLL_MS));
		if (isCancelled()) return null;
		job = await request(`${USD_ENDPOINT}?job=${encodeURIComponent(job.job)}`);
	}
	if (job.status === 'error') throw new UsdExportError(job.error || 'The export failed. Try again.', 'export_failed');
	onProgress(job);
	return job;
}

function fmtMass(kg) {
	if (kg == null) return null;
	if (kg >= 1000) return `${(kg / 1000).toFixed(kg >= 10000 ? 0 : 1)} t`;
	if (kg >= 1) return `${kg.toFixed(kg >= 100 ? 0 : 1)} kg`;
	return `${Math.round(kg * 1000)} g`;
}

function fmtSize(size) {
	if (!Array.isArray(size)) return null;
	return size.map((v) => (v >= 1 ? v.toFixed(2) : v.toFixed(3))).join(' x ') + ' m';
}

/** "3 hinged doors", "1 hinged door", "2 hinged parts" from an export summary, or null. */
export function hingedText(s = {}) {
	const n = Number(s.articulated) || 0;
	if (!n) return null;
	const labels = Array.isArray(s.articulated_labels) ? s.articulated_labels : [];
	const noun = labels.length === 1 ? labels[0] : 'part';
	return `${n} hinged ${noun}${n === 1 ? '' : 's'}`;
}

function countFindings(validation, key) {
	let n = 0;
	for (const kind of ['usd', 'usdz']) {
		for (const tool of Object.values(validation?.[kind] || {})) n += tool?.[key] || 0;
	}
	return n;
}

const ENGINE_NAMES = { ovphysx: 'ovphysx', newton: 'Newton' };
const CAUSE_WORDS = {
	did_not_fall: 'did not fall',
	exploded: 'gained energy',
	penetrated_floor: 'sank into the floor',
	did_not_settle: 'never came to rest',
	mass_not_imported: 'mass not read',
	label_missing: 'label not seen',
	no_frames: 'no frames',
	asset_has_no_label: 'no label',
	renderer_ignores_usd_semantics: 'renderer reads only the legacy label',
};

function causeWords(causes = []) {
	return causes.map((c) => CAUSE_WORDS[c] || c.replace(/_/g, ' ')).join(', ');
}

function engineChips(physics = {}, sensors = {}) {
	const chips = [];
	if (physics.status === 'not_applicable') {
		chips.push({ label: 'Physics', value: 'not dropped', ok: null, title: physics.reason || '' });
	}
	for (const [id, e] of Object.entries(physics.engines || {})) {
		const label = ENGINE_NAMES[id] || id;
		if (e.status === 'ran') {
			chips.push({
				label,
				value: `${e.drops_passed}/${e.drops} drops`,
				ok: !!e.passed,
				title: e.passed
					? `${label} ${e.version || ''}: fell, came to rest, stayed above the floor and never gained energy in every drop`
					: `${label} ${e.version || ''}: ${causeWords(e.causes)}`,
			});
		} else {
			chips.push({ label, value: e.status === 'error' ? 'error' : 'not run', ok: null, title: e.reason || '' });
		}
	}
	if (sensors.status === 'passed' || sensors.status === 'failed') {
		chips.push({
			label: 'Cameras',
			value: `${sensors.views_with_label}/${sensors.views} saw "${sensors.expected_label}"`,
			ok: sensors.status === 'passed',
			title: `ovrtx semantic segmentation from ${sensors.views} cameras around the asset`,
		});
	} else if (sensors.status && sensors.status !== 'not_applicable') {
		chips.push({ label: 'Cameras', value: sensors.status === 'error' ? 'error' : 'not run', ok: null, title: sensors.reason || '' });
	}
	return chips;
}

function passedText(physics = {}, sensors = {}) {
	const parts = [];
	const ran = Object.entries(physics.engines || {}).filter(([, e]) => e.status === 'ran');
	if (physics.status === 'passed' && ran.length) {
		const names = ran.map(([id]) => ENGINE_NAMES[id] || id).join(' and ');
		parts.push(
			`Dropped ${ran[0][1].drops} times in ${names}: it fell, came to rest, stayed above the floor and never gained energy.`,
		);
	} else if (physics.status === 'not_applicable') {
		parts.push(`Not dropped: ${physics.reason}.`);
	}
	if (sensors.status === 'passed') {
		parts.push(`Its label "${sensors.expected_label}" came back in the segmentation from ${sensors.views_with_label} of ${sensors.views} cameras.`);
	}
	return parts.join(' ');
}

/**
 * What the simulation section shows for a job's `simulation` field, or null
 * when the job has none. `timedOut` marks a check still pending after the
 * panel stopped waiting. Pure, so every state is testable.
 */
export function simulationView(sim, { timedOut = false } = {}) {
	if (!sim) return null;
	if (sim.status === 'pending') {
		return timedOut
			? {
					tone: 'pending',
					title: 'Simulation check still running',
					text: 'The files are ready now. Export this model again later to see the check: it picks up the finished result.',
					busy: false,
				}
			: {
					tone: 'pending',
					title: 'Simulation check',
					text: `${sim.stage_label || 'Queued for simulation'}. The files above are ready; this runs on its own.`,
					busy: true,
					progress: Math.max(0.04, sim.progress || 0),
				};
	}
	if (sim.status === 'error') {
		return {
			tone: 'error',
			title: 'Simulation check could not run',
			text: `${sim.message || 'The physics check could not run on this file. The export itself is complete and valid.'} Export it again in ten minutes to retry the check.`,
			detail: sim.detail || null,
		};
	}
	const physics = sim.physics || {};
	const sensors = sim.sensors || {};
	const chips = engineChips(physics, sensors);
	const advice = [...(physics.advice || []), ...(sensors.advice || [])];
	const frames = (sensors.frames || []).filter((f) => f && f.color).slice(0, 4);
	if (sim.status === 'unavailable') {
		return {
			tone: 'muted',
			title: 'Simulation check not run',
			text: sim.message || 'No simulation engine could run this check right now. The export itself is complete and valid.',
			chips,
			report: sim.report || null,
		};
	}
	const passed = sim.status === 'passed';
	return {
		tone: passed ? 'passed' : 'failed',
		title: passed ? 'Simulation check passed' : 'Simulation check failed',
		text: passed
			? passedText(physics, sensors)
			: 'The files still download. What the simulators saw, and what to change:',
		chips,
		advice,
		disagree: physics.agreement === false,
		frames,
		report: sim.report || null,
	};
}

// The status column is narrow; the full stage label goes to the progress bar's
// aria-valuetext and tooltip instead.
const STAGE_WORDS = {
	queued: 'queued',
	fetching: 'downloading',
	converting: 'converting',
	physics: 'collision',
	packaging: 'packaging',
	validating: 'validating',
	uploading: 'publishing',
};

const STYLE = `
	.usd-row { display: block; }
	.usd-row .export-item .fmt { flex-shrink: 0; }
	.usd-row .usd-bar {
		display: block; height: 3px; margin: 0.35rem 0.7rem 0; border-radius: 2px;
		background: var(--surface-3, rgba(255,255,255,0.08)); overflow: hidden;
	}
	.usd-row .usd-bar > i {
		display: block; height: 100%; width: 0; border-radius: 2px;
		background: var(--accent, #7c6cff); transition: width 0.4s ease;
	}
	.usd-result {
		margin: 0.25rem 0.45rem 0.4rem; padding: 0.55rem 0.65rem;
		border: 1px solid var(--border, rgba(255,255,255,0.12)); border-radius: 9px;
		font-size: 0.76rem; line-height: 1.4;
	}
	.usd-result .usd-facts { opacity: 0.82; margin: 0 0 0.45rem; }
	.usd-result .usd-files { display: flex; flex-wrap: wrap; gap: 0.35rem; }
	.usd-result a.usd-file {
		display: inline-flex; align-items: center; padding: 0.28rem 0.55rem;
		border: 1px solid var(--border, rgba(255,255,255,0.16)); border-radius: 7px;
		color: inherit; text-decoration: none; font-weight: 600; font-size: 0.74rem;
		transition: background 0.12s ease, border-color 0.12s ease;
	}
	.usd-result a.usd-file:hover { background: var(--surface-3, rgba(255,255,255,0.08)); }
	.usd-result a.usd-file:active { transform: translateY(1px); }
	.usd-result a.usd-file:focus-visible, .usd-result .usd-more a:focus-visible {
		outline: 2px solid var(--accent, #7c6cff); outline-offset: 1px;
	}
	.usd-result .usd-more { margin-top: 0.45rem; opacity: 0.72; }
	.usd-result .usd-more a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
	.usd-result .usd-more a:hover { opacity: 1; }
	.usd-sim {
		margin-top: 0.55rem; padding: 0.5rem 0.55rem; border-radius: 8px;
		border: 1px solid var(--border, rgba(255,255,255,0.12));
		background: var(--surface-2, rgba(255,255,255,0.03));
		animation: usd-sim-in 0.2s ease;
	}
	.usd-sim[data-tone="passed"] { border-color: color-mix(in srgb, var(--success) 45%, transparent); }
	.usd-sim[data-tone="failed"] { border-color: color-mix(in srgb, var(--warn) 55%, transparent); }
	.usd-sim[data-tone="error"] { border-color: color-mix(in srgb, var(--danger) 50%, transparent); }
	.usd-sim .usd-sim-title { display: flex; align-items: center; gap: 0.4rem; font-weight: 700; margin: 0 0 0.25rem; }
	.usd-sim .usd-sim-dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; flex-shrink: 0; background: rgba(255,255,255,0.35); }
	.usd-sim[data-tone="passed"] .usd-sim-dot { background: var(--success); }
	.usd-sim[data-tone="failed"] .usd-sim-dot { background: var(--warn); }
	.usd-sim[data-tone="error"] .usd-sim-dot { background: var(--danger); }
	.usd-sim[data-tone="pending"][aria-busy="true"] .usd-sim-dot { background: var(--accent, #7c6cff); animation: usd-sim-pulse 1.2s ease-in-out infinite; }
	.usd-sim .usd-sim-text { margin: 0; opacity: 0.85; }
	.usd-sim .usd-sim-detail { margin: 0.25rem 0 0; opacity: 0.65; font-family: ui-monospace, monospace; font-size: 0.7rem; word-break: break-word; }
	.usd-sim .usd-bar { margin: 0.4rem 0 0; }
	.usd-sim .usd-sim-chips { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.4rem 0 0; padding: 0; list-style: none; }
	.usd-sim .usd-sim-chips li {
		display: inline-flex; gap: 0.3rem; align-items: baseline; padding: 0.16rem 0.45rem; border-radius: 999px;
		border: 1px solid var(--border, rgba(255,255,255,0.14)); font-size: 0.7rem; cursor: default;
		transition: background 0.12s ease;
	}
	.usd-sim .usd-sim-chips li:hover, .usd-sim .usd-sim-chips li:focus-visible { background: var(--surface-3, rgba(255,255,255,0.08)); }
	.usd-sim .usd-sim-chips li:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 1px; }
	.usd-sim .usd-sim-chips li b { font-weight: 700; }
	.usd-sim .usd-sim-chips li[data-ok="true"] { border-color: color-mix(in srgb, var(--success) 45%, transparent); }
	.usd-sim .usd-sim-chips li[data-ok="false"] { border-color: color-mix(in srgb, var(--warn) 60%, transparent); }
	.usd-sim .usd-sim-advice { margin: 0.4rem 0 0; padding-left: 1rem; }
	.usd-sim .usd-sim-advice li { margin: 0.15rem 0; }
	.usd-sim .usd-sim-advice li span { opacity: 0.75; }
	.usd-sim .usd-sim-frames { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.3rem; margin-top: 0.45rem; }
	.usd-sim .usd-sim-frames a { display: block; border-radius: 6px; overflow: hidden; border: 1px solid var(--border, rgba(255,255,255,0.12)); transition: border-color 0.12s ease, transform 0.12s ease; }
	.usd-sim .usd-sim-frames a:hover { border-color: var(--accent, #7c6cff); }
	.usd-sim .usd-sim-frames a:active { transform: scale(0.98); }
	.usd-sim .usd-sim-frames a:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 1px; }
	.usd-sim .usd-sim-frames img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: rgba(255,255,255,0.04); }
	.usd-sim .usd-more { margin-top: 0.4rem; }
	@keyframes usd-sim-in { from { opacity: 0; transform: translateY(2px); } to { opacity: 1; transform: none; } }
	@keyframes usd-sim-pulse { 50% { opacity: 0.35; } }
	@media (prefers-reduced-motion: reduce) {
		.usd-row .usd-bar > i { transition: none; }
		.usd-sim, .usd-sim .usd-sim-dot { animation: none !important; }
	}
`;

/**
 * The OpenUSD row in the Forge export menu. Hidden until a stored model is on
 * screen, like the slicer, Minecraft and PowerPoint rows.
 */
export function mountOpenUsdMenuItem(menu, { isLocalEdit = () => false } = {}) {
	if (!document.getElementById('forge-openusd-style')) {
		const style = document.createElement('style');
		style.id = 'forge-openusd-style';
		style.textContent = STYLE;
		document.head.appendChild(style);
	}

	let creationId = null;
	let epoch = 0;
	let busy = false;

	const row = document.createElement('div');
	row.className = 'usd-row';
	row.hidden = true;

	const item = document.createElement('button');
	item.type = 'button';
	item.className = 'export-item';
	item.setAttribute('role', 'menuitem');
	item.dataset.format = 'openusd';
	item.innerHTML = `
		<span class="fmt">OpenUSD</span>
		<span class="blurb">Simulation-ready for Omniverse and Isaac Sim: collision, mass, labels and skeletons. Validated.</span>
		<span class="status" aria-live="polite"></span>`;
	const status = item.querySelector('.status');

	const bar = document.createElement('span');
	bar.className = 'usd-bar';
	bar.hidden = true;
	bar.setAttribute('role', 'progressbar');
	bar.setAttribute('aria-label', 'OpenUSD export progress');
	bar.setAttribute('aria-valuemin', '0');
	bar.setAttribute('aria-valuemax', '100');
	bar.innerHTML = '<i></i>';
	const fill = bar.firstElementChild;

	const result = document.createElement('div');
	result.className = 'usd-result';
	result.hidden = true;

	row.append(item, bar, result);
	menu.appendChild(row);

	let simBox = null;

	function reset() {
		simBox = null;
		status.textContent = '';
		status.classList.remove('is-error');
		bar.hidden = true;
		fill.style.width = '0';
		result.hidden = true;
		result.replaceChildren();
	}

	function showProgress(job) {
		const pct = Math.max(4, Math.round((job.progress || 0) * 100));
		bar.hidden = false;
		fill.style.width = `${pct}%`;
		bar.setAttribute('aria-valuenow', String(pct));
		bar.setAttribute('aria-valuetext', job.stage_label || job.stage || 'working');
		bar.title = job.stage_label || '';
		const ids = (job.stages || []).map((st) => st.id);
		const step = ids.indexOf(job.stage);
		status.innerHTML = '<span class="export-spinner" aria-hidden="true"></span> ';
		status.append(
			document.createTextNode(
				`${STAGE_WORDS[job.stage] || 'working'}${step >= 0 ? ` ${step + 1}/${ids.length}` : ''}`,
			),
		);
	}

	function showResult(job) {
		const s = job.summary || {};
		const facts = [
			s.label,
			fmtSize(s.size_m),
			fmtMass(s.mass_kg),
			s.rigged
				? `${s.joints} joints, kinematic`
				: s.static_body
					? ['static collider on the exact mesh', hingedText(s)].filter(Boolean).join(', ')
					: s.hulls
						? `${s.hulls} collision hulls`
						: null,
			`${countFindings(s.validation, 'errors')} validator errors, ${countFindings(s.validation, 'warnings')} warnings`,
		].filter(Boolean);
		const p = document.createElement('p');
		p.className = 'usd-facts';
		p.textContent = facts.join(' · ');

		const files = document.createElement('div');
		files.className = 'usd-files';
		for (const [key, label, title] of [
			['usdz', '.usdz', 'Single file with textures. Drag into Omniverse or Isaac Sim.'],
			['zip', '.usd + textures', 'Binary USD and its textures folder, zipped'],
			['usda', '.usda', 'Text USD, readable and diff-able'],
		]) {
			if (!job.files?.[key]) continue;
			const a = document.createElement('a');
			a.className = 'usd-file';
			a.href = job.files[key];
			a.textContent = label;
			a.title = title;
			a.setAttribute('download', '');
			a.rel = 'noopener';
			files.appendChild(a);
		}
		const more = document.createElement('p');
		more.className = 'usd-more';
		more.innerHTML = 'Mass method, every validator finding and the class used: ';
		const report = document.createElement('a');
		report.href = job.files?.report || '#';
		report.target = '_blank';
		report.rel = 'noopener';
		report.textContent = 'report.json';
		const docs = document.createElement('a');
		docs.href = '/docs/openusd-export';
		docs.textContent = 'how it works';
		more.append(report, document.createTextNode(' · '), docs);
		simBox = null;
		result.replaceChildren(p, files, more);
		result.hidden = false;
		renderSimulation(simulationView(job.simulation));
		// The menu scrolls when it is taller than the screen; bring the files
		// into its view without moving the page underneath.
		const box = menu.getBoundingClientRect();
		const end = result.getBoundingClientRect().bottom;
		if (end > box.bottom) menu.scrollTop += end - box.bottom + 6;
	}

	function renderSimulation(view) {
		if (!view) {
			simBox?.remove();
			simBox = null;
			return;
		}
		const box = document.createElement('section');
		box.className = 'usd-sim';
		box.dataset.tone = view.tone;
		box.setAttribute('aria-label', 'Simulation check');
		box.setAttribute('aria-live', 'polite');
		if (view.busy) box.setAttribute('aria-busy', 'true');

		const title = document.createElement('p');
		title.className = 'usd-sim-title';
		const dot = document.createElement('span');
		dot.className = 'usd-sim-dot';
		dot.setAttribute('aria-hidden', 'true');
		title.append(dot, document.createTextNode(view.title));
		const text = document.createElement('p');
		text.className = 'usd-sim-text';
		text.textContent = view.text;
		box.append(title, text);

		if (view.detail) {
			const detail = document.createElement('p');
			detail.className = 'usd-sim-detail';
			detail.textContent = view.detail;
			box.appendChild(detail);
		}
		if (view.busy) {
			const simBar = document.createElement('span');
			simBar.className = 'usd-bar';
			simBar.setAttribute('role', 'progressbar');
			simBar.setAttribute('aria-label', 'Simulation check progress');
			simBar.setAttribute('aria-valuemin', '0');
			simBar.setAttribute('aria-valuemax', '100');
			const pct = Math.round(view.progress * 100);
			simBar.setAttribute('aria-valuenow', String(pct));
			const i = document.createElement('i');
			i.style.width = `${pct}%`;
			simBar.appendChild(i);
			box.appendChild(simBar);
		}
		if (view.chips?.length) {
			const ul = document.createElement('ul');
			ul.className = 'usd-sim-chips';
			for (const chip of view.chips) {
				const li = document.createElement('li');
				li.tabIndex = 0;
				if (chip.ok !== null) li.dataset.ok = String(chip.ok);
				li.title = chip.title || '';
				const b = document.createElement('b');
				b.textContent = chip.label;
				li.append(b, document.createTextNode(chip.value));
				ul.appendChild(li);
			}
			box.appendChild(ul);
		}
		if (view.disagree) {
			const note = document.createElement('p');
			note.className = 'usd-sim-text';
			note.textContent = 'ovphysx and Newton disagree on this asset. Both verdicts are kept in the report.';
			box.appendChild(note);
		}
		if (view.advice?.length) {
			const ul = document.createElement('ul');
			ul.className = 'usd-sim-advice';
			for (const a of view.advice) {
				const li = document.createElement('li');
				const what = document.createElement('b');
				what.textContent = a.what;
				const fix = document.createElement('span');
				fix.textContent = ` ${a.try}`;
				li.append(what, fix);
				ul.appendChild(li);
			}
			box.appendChild(ul);
		}
		if (view.frames?.length) {
			const grid = document.createElement('div');
			grid.className = 'usd-sim-frames';
			view.frames.forEach((f, n) => {
				const a = document.createElement('a');
				a.href = f.semantic || f.color;
				a.target = '_blank';
				a.rel = 'noopener';
				a.title = `Camera ${n + 1}: open what the segmentation saw`;
				const img = document.createElement('img');
				img.src = f.color;
				img.alt = `Camera ${n + 1} view of the asset`;
				img.loading = 'lazy';
				img.decoding = 'async';
				a.appendChild(img);
				grid.appendChild(a);
			});
			box.appendChild(grid);
		}
		const more = document.createElement('p');
		more.className = 'usd-more';
		if (view.report) {
			more.append(document.createTextNode('Every drop, threshold and camera: '));
			const link = document.createElement('a');
			link.href = view.report;
			link.target = '_blank';
			link.rel = 'noopener';
			link.textContent = 'simulation.json';
			more.append(link, document.createTextNode(' · '));
		}
		const docs = document.createElement('a');
		docs.href = '/docs/openusd-export#simulation-check';
		docs.textContent = 'what is checked';
		more.appendChild(docs);
		box.appendChild(more);

		if (simBox) simBox.replaceWith(box);
		else result.appendChild(box);
		simBox = box;
	}

	// Keep asking while the check is pending. The files are already offered, so
	// this never blocks the row; a new export or model (epoch change) stops it.
	async function followSimulation(job, mine) {
		let sim = job.simulation;
		const deadline = Date.now() + SIM_WAIT_MS;
		while (sim?.status === 'pending' && mine === epoch) {
			if (Date.now() > deadline) {
				renderSimulation(simulationView(sim, { timedOut: true }));
				return;
			}
			await new Promise((r) => setTimeout(r, SIM_POLL_MS));
			if (mine !== epoch) return;
			try {
				sim = (await request(`${USD_ENDPOINT}?job=${encodeURIComponent(job.job)}`)).simulation;
			} catch (err) {
				// A dropped connection is retried until the deadline; anything else ends the wait.
				if (err?.code === 'network') continue;
				if (mine === epoch) renderSimulation({ tone: 'error', title: 'Simulation check', text: err.message });
				return;
			}
			if (mine === epoch) renderSimulation(simulationView(sim));
		}
	}

	item.addEventListener('click', async () => {
		if (busy || !creationId) return;
		reset();
		if (isLocalEdit()) {
			status.textContent = 'exports the saved model only: reset your mesh edits first';
			status.classList.add('is-error');
			return;
		}
		busy = true;
		const mine = ++epoch;
		item.setAttribute('aria-disabled', 'true');
		item.setAttribute('aria-busy', 'true');
		status.innerHTML = '<span class="export-spinner" aria-hidden="true"></span> starting';
		try {
			const job = await exportUsd(creationId, {
				onProgress: (j) => mine === epoch && showProgress(j),
				isCancelled: () => mine !== epoch,
			});
			if (!job || mine !== epoch) return;
			bar.hidden = true;
			status.textContent = 'ready ✓';
			showResult(job);
			followSimulation(job, mine);
		} catch (err) {
			if (mine !== epoch) return;
			bar.hidden = true;
			status.textContent = err?.message || 'The export failed. Try again.';
			status.classList.add('is-error');
		} finally {
			if (mine === epoch) {
				busy = false;
				item.removeAttribute('aria-disabled');
				item.removeAttribute('aria-busy');
			}
		}
	});

	return {
		setCreation(id) {
			epoch += 1;
			busy = false;
			item.removeAttribute('aria-disabled');
			item.removeAttribute('aria-busy');
			creationId = id || null;
			row.hidden = !creationId;
			item.hidden = !creationId;
			reset();
		},
	};
}
