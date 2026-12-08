// Scene kit page (/forge/kit). One idea in, a matched set of 3D objects out.
//
//   1. The idea goes to POST /api/scene-kit?action=propose, which answers 4-12
//      proposals (name, prompt, size in meters) and a shared style line.
//   2. The visitor edits, removes and adds objects, then starts the kit:
//      POST /api/forge-batch with kit fields. The server runs one object at a
//      time and yields to every visitor waiting for a single model.
//   3. The page polls the kit (each poll moves it forward), shows each object's
//      real job state, and resumes the latest kit after a reload.
//   4. Deliveries come from GET /api/scene-kit?batch=&deliver=zip|blender|usd.
//
// Every state (loading, empty, editing, running, partial failure, errors) is
// rendered from `state`; nothing is shown that the server did not say.

import {
	MIN_OBJECTS,
	MAX_OBJECTS,
	DEFAULT_OBJECTS,
	IDEA_MAX,
	STYLE_MAX,
	NAME_MAX,
	PROMPT_MAX,
	SIZE_MIN_M,
	SIZE_MAX_M,
	kitPrompt,
	squash,
	remainingSeconds,
} from './kit-rules.js';

const POLL_MS = 4000;
const POLL_MAX_BACKOFF_MS = 30_000;
const USD_POLL_MS = 5000;
const DRAFT_KEY = 'scene-kit:draft';
const EXAMPLES = ['A pirate cove at dusk', 'A cozy reading nook in a treehouse', 'A sci-fi cargo bay', 'A medieval blacksmith workshop'];
const ACTIVE = new Set(['pending', 'waiting', 'queued', 'running']);

// The same anonymous browser handle /forge uses, so kit objects land in the
// same "My creations" list as models made on /forge.
const CLIENT_ID = (() => {
	try {
		let id = localStorage.getItem('forge:cid');
		if (!id) {
			id = crypto.randomUUID();
			localStorage.setItem('forge:cid', id);
		}
		return id;
	} catch {
		return crypto.randomUUID();
	}
})();
// `x-witness: handled`: every error these endpoints answer has a designed state here.
const HEADERS = { 'x-forge-client': CLIENT_ID, 'x-witness': 'handled' };

const app = document.getElementById('sk-app');

const state = {
	mode: 'loading', // loading | idea | proposals | run
	signedIn: null,
	idea: '',
	count: DEFAULT_OBJECTS,
	proposing: false,
	proposeError: null,
	draft: null, // { idea, style, objects: [{ id, name, prompt, size_m }], provider, model, nvidia, dropped }
	estimate: null,
	estimateFor: 0,
	starting: false,
	startError: null,
	kit: null, // the batch view from /api/forge-batch
	pollError: null,
	remainingEstimate: null,
	resumeError: null,
	usd: null, // { status, objects, message, ready }
	delivering: null, // 'zip' | 'blender' | null
	deliverError: null,
};

// ── tiny DOM helper ─────────────────────────────────────────

function h(tag, props = {}, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props || {})) {
		if (v == null || v === false) continue;
		if (k === 'class') el.className = v;
		else if (k === 'dataset') Object.assign(el.dataset, v);
		else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
		else if (k in el && typeof v !== 'string') el[k] = v;
		else el.setAttribute(k, v === true ? '' : v);
	}
	for (const c of children.flat(Infinity)) {
		if (c == null || c === false) continue;
		el.append(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return el;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function duration(seconds) {
	const s = Math.max(0, Math.round(Number(seconds) || 0));
	if (s < 90) return `${Math.max(1, s)} s`;
	const m = Math.round(s / 60);
	if (m < 90) return `${m} min`;
	const hrs = Math.floor(m / 60);
	const rest = m % 60;
	return rest ? `${hrs} h ${rest} min` : `${hrs} h`;
}

function announce(text) {
	const live = document.getElementById('sk-live');
	if (live) live.textContent = text;
}

// ── network ─────────────────────────────────────────────────

async function api(url, init = {}) {
	let res;
	try {
		res = await fetch(url, { credentials: 'include', ...init, headers: { ...HEADERS, ...(init.headers || {}) } });
	} catch {
		return { res: null, data: { error: 'network', message: 'No connection to three.ws. Check your network and try again.' } };
	}
	const type = res.headers.get('content-type') || '';
	const data = type.includes('json') ? await res.json().catch(() => ({})) : {};
	return { res, data };
}

const signInHref = () => `/login?next=${encodeURIComponent(location.pathname)}`;

// ── draft (before the kit starts, the edit list lives in this browser) ──

let nextId = 1;
const withId = (o) => ({ id: nextId++, name: o.name || '', prompt: o.prompt || '', size_m: Number(o.size_m) || 1 });

function saveDraft() {
	try {
		if (state.draft) localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...state.draft, objects: state.draft.objects.map(({ id, ...o }) => o) }));
		else localStorage.removeItem(DRAFT_KEY);
	} catch {
		/* storage full or blocked: the draft simply does not survive a reload */
	}
}

function loadDraft() {
	try {
		const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
		if (!raw || !Array.isArray(raw.objects) || !raw.objects.length) return null;
		return { ...raw, objects: raw.objects.slice(0, MAX_OBJECTS).map(withId) };
	} catch {
		return null;
	}
}

// ── propose ─────────────────────────────────────────────────

async function propose(idea) {
	state.idea = squash(idea).slice(0, IDEA_MAX);
	if (state.idea.length < 3) {
		state.proposeError = { message: 'Describe the scene in a few words first, for example "a pirate cove at dusk".' };
		return render();
	}
	state.proposing = true;
	state.proposeError = null;
	render();
	const { res, data } = await api('/api/scene-kit?action=propose', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ idea: state.idea, count: state.count }),
	});
	state.proposing = false;
	if (!res?.ok || !Array.isArray(data.objects)) {
		state.proposeError = {
			code: data.error,
			message: data.message || `The proposals did not load (${res?.status ?? 'offline'}). Try again.`,
			categories: data.categories || null,
		};
		return render();
	}
	state.draft = {
		idea: data.idea,
		style: data.style,
		objects: data.objects.map(withId),
		provider: data.provider,
		model: data.model,
		nvidia: data.nvidia,
		dropped: data.dropped?.length || 0,
	};
	state.estimate = data.estimate || null;
	state.estimateFor = data.objects.length;
	state.mode = 'proposals';
	saveDraft();
	render();
	announce(`${plural(data.objects.length, 'object')} proposed. Edit them, then start the kit.`);
	document.querySelector('.sk-obj-name')?.focus();
}

let estimateTimer = null;
function refreshEstimate(count) {
	clearTimeout(estimateTimer);
	estimateTimer = setTimeout(async () => {
		if (!count) return;
		const { res, data } = await api(`/api/scene-kit?estimate=${count}`);
		if (!res?.ok) return;
		if (state.mode === 'proposals') {
			state.estimate = data;
			state.estimateFor = count;
			const el = document.getElementById('sk-estimate');
			if (el) el.replaceWith(estimateLine(data, count));
		} else if (state.mode === 'run') {
			state.remainingEstimate = data;
			const el = document.getElementById('sk-remaining');
			if (el) el.replaceWith(remainingLine());
		}
	}, 350);
}

function draftProblems(draft) {
	const problems = [];
	const n = draft.objects.length;
	if (n < MIN_OBJECTS) problems.push(`A kit needs at least ${MIN_OBJECTS} objects; add ${MIN_OBJECTS - n} more.`);
	if (n > MAX_OBJECTS) problems.push(`A kit holds at most ${MAX_OBJECTS} objects.`);
	if (squash(draft.style).length < 3) problems.push('Write a style line so every object matches.');
	const seen = new Set();
	draft.objects.forEach((o, i) => {
		const name = squash(o.name);
		if (name.length < 2) problems.push(`Object ${i + 1} needs a name.`);
		else if (seen.has(name.toLowerCase())) problems.push(`Two objects are both called "${name}".`);
		seen.add(name.toLowerCase());
		if (squash(o.prompt).length < 10) problems.push(`Describe ${name || `object ${i + 1}`} in a few more words.`);
		const s = Number(o.size_m);
		if (!Number.isFinite(s) || s < SIZE_MIN_M || s > SIZE_MAX_M) problems.push(`${name || `Object ${i + 1}`} needs a size from ${SIZE_MIN_M} to ${SIZE_MAX_M} m.`);
	});
	return problems;
}

// ── start, poll, cancel, retry ──────────────────────────────

async function startKit() {
	const draft = state.draft;
	if (!draft || draftProblems(draft).length) return render();
	state.starting = true;
	state.startError = null;
	render();
	const style = squash(draft.style);
	const objects = draft.objects.map((o) => ({ name: squash(o.name), prompt: squash(o.prompt), size_m: Number(o.size_m) }));
	const { res, data } = await api('/api/forge-batch', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			items: objects.map((o) => ({ prompt: kitPrompt(o, style) })),
			kit: { idea: draft.idea, style, objects: objects.map(({ name, size_m }) => ({ name, size_m })) },
		}),
	});
	state.starting = false;
	if (!res?.ok || !data.batch_id) {
		state.startError = { status: res?.status ?? 0, code: data.error, message: data.message || `The kit could not start (${res?.status ?? 'offline'}).`, batchId: data.batch_id || null };
		return render();
	}
	state.draft = null;
	saveDraft();
	showKit(data);
	announce(`Kit started: ${plural(data.items.length, 'object')}, one at a time.`);
}

let pollTimer = null;
let pollDelay = POLL_MS;
let lastRemainingFetch = 0;

function showKit(view) {
	state.kit = view;
	state.mode = 'run';
	state.pollError = null;
	state.usd = null;
	state.deliverError = null;
	render();
	schedulePoll(POLL_MS);
	maybeRefreshRemaining(true);
}

function kitActive(view) {
	return Boolean(view?.items?.some((i) => ACTIVE.has(i.status)));
}

function schedulePoll(ms) {
	clearTimeout(pollTimer);
	if (!kitActive(state.kit)) return;
	pollTimer = setTimeout(poll, ms);
}

async function poll() {
	if (!state.kit) return;
	if (document.hidden) return schedulePoll(POLL_MS * 2);
	const { res, data } = await api(`/api/forge-batch?batch=${encodeURIComponent(state.kit.batch_id)}`);
	if (!res?.ok || !data.batch_id) {
		pollDelay = Math.min(POLL_MAX_BACKOFF_MS, pollDelay * 2);
		state.pollError = { message: data.message || 'The kit could not be checked.', retryIn: Math.round(pollDelay / 1000), status: res?.status ?? 0 };
		if (res?.status === 404) {
			state.pollError = { message: 'This kit is no longer on your account (kits are kept for 24 hours).', gone: true };
			renderRun();
			return;
		}
		renderRun();
		return schedulePoll(pollDelay);
	}
	pollDelay = POLL_MS;
	const before = state.kit;
	state.kit = data;
	state.pollError = null;
	announceChanges(before, data);
	renderRun();
	maybeRefreshRemaining();
	schedulePoll(POLL_MS);
}

function announceChanges(before, after) {
	for (const item of after.items) {
		const prev = before?.items?.[item.index];
		if (prev?.status === item.status) continue;
		if (item.status === 'done') announce(`${item.name} is ready.`);
		else if (item.status === 'failed') announce(`${item.name} failed: ${item.message || 'no reason given'}.`);
	}
	if (kitActive(before) && !kitActive(after)) announce('The kit has finished.');
}

function maybeRefreshRemaining(force = false) {
	const left = state.kit?.items?.filter((i) => i.status === 'pending' || i.status === 'waiting').length || 0;
	const running = state.kit?.items?.some((i) => i.status === 'queued' || i.status === 'running') ? 1 : 0;
	const count = left + running;
	if (!count) {
		state.remainingEstimate = null;
		return;
	}
	if (!force && Date.now() - lastRemainingFetch < 30_000) return;
	lastRemainingFetch = Date.now();
	refreshEstimate(Math.min(MAX_OBJECTS, count));
}

async function kitAction(action, item = null) {
	const q = item == null ? '' : `&item=${item}`;
	const { res, data } = await api(`/api/forge-batch?batch=${encodeURIComponent(state.kit.batch_id)}&action=${action}${q}`, { method: 'POST' });
	if (!res?.ok || !data.batch_id) {
		state.pollError = { message: data.message || `That did not go through (${res?.status ?? 'offline'}). Try again.` };
		return renderRun();
	}
	state.kit = data;
	state.pollError = null;
	renderRun();
	schedulePoll(POLL_MS);
}

async function openRunningKit() {
	const { res, data } = await api('/api/forge-batch?latest=1&kind=kit');
	if (res?.ok && data.batch_id) return showKit(data);
	state.startError = { message: 'Your running work is a plain batch, not a kit. Let it finish on the Workbench or cancel it there, then start this kit.' };
	render();
}

function newKit() {
	clearTimeout(pollTimer);
	state.kit = null;
	state.usd = null;
	state.mode = 'idea';
	render();
	document.getElementById('sk-idea')?.focus();
}

// ── delivery ────────────────────────────────────────────────

function saveBlob(blob, filename) {
	const url = URL.createObjectURL(blob);
	const a = h('a', { href: url, download: filename });
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function filenameFrom(res, fallback) {
	const m = /filename="?([^";]+)"?/i.exec(res.headers.get('content-disposition') || '');
	return m ? m[1] : fallback;
}

async function download(kind) {
	state.delivering = kind;
	state.deliverError = null;
	renderRun();
	const url = `/api/scene-kit?batch=${encodeURIComponent(state.kit.batch_id)}&deliver=${kind === 'usd' ? 'usd&download=1' : kind}`;
	try {
		const res = await fetch(url, { credentials: 'include', headers: HEADERS });
		if (!res.ok) {
			const data = await res.json().catch(() => ({}));
			throw new Error(data.message || `The download failed (${res.status}).`);
		}
		const fallback = { zip: 'scene-kit.zip', blender: 'import_kit.py', usd: 'scene-kit-usd.zip' }[kind];
		saveBlob(await res.blob(), filenameFrom(res, fallback));
		announce('Download ready.');
	} catch (err) {
		state.deliverError = err.message === 'Failed to fetch' ? 'No connection to three.ws. Check your network and try again.' : err.message;
	} finally {
		state.delivering = null;
		renderRun();
	}
}

let usdTimer = null;
async function prepareUsd() {
	clearTimeout(usdTimer);
	state.usd = { ...(state.usd || {}), status: state.usd?.status || 'starting', error: null };
	renderRun();
	const { res, data } = await api(`/api/scene-kit?batch=${encodeURIComponent(state.kit.batch_id)}&deliver=usd`);
	if (!res?.ok) {
		state.usd = { status: 'error', error: data.message || `The OpenUSD export could not start (${res?.status ?? 'offline'}).` };
		return renderRun();
	}
	state.usd = data;
	renderRun();
	if (data.status === 'running') usdTimer = setTimeout(prepareUsd, USD_POLL_MS);
}

// ── render ──────────────────────────────────────────────────

function render() {
	app.dataset.state = state.mode;
	app.setAttribute('aria-busy', state.mode === 'loading' || state.proposing || state.starting ? 'true' : 'false');
	const head = app.querySelector('.sk-head');
	app.replaceChildren(head, h('div', { id: 'sk-live', class: 'sk-sr-only', 'aria-live': 'polite' }));
	if (state.mode === 'idea') app.append(ideaView());
	else if (state.mode === 'proposals') app.append(ideaView({ compact: true }), proposalsView());
	else if (state.mode === 'run') app.append(h('div', { id: 'sk-run' }));
	if (state.mode === 'run') renderRun();
}

function ideaView({ compact = false } = {}) {
	const err = state.proposeError;
	const textarea = h('textarea', {
		id: 'sk-idea',
		class: 'sk-input sk-idea',
		rows: compact ? 2 : 3,
		maxLength: IDEA_MAX,
		placeholder: 'A pirate cove at dusk',
		'aria-describedby': 'sk-idea-help',
		disabled: state.proposing,
		value: state.idea,
		oninput: (e) => {
			state.idea = e.target.value;
		},
		onkeydown: (e) => {
			if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) propose(e.target.value);
		},
	});
	const count = h(
		'select',
		{
			id: 'sk-count',
			class: 'sk-input sk-count',
			disabled: state.proposing,
			onchange: (e) => {
				state.count = Number(e.target.value);
			},
		},
		Array.from({ length: MAX_OBJECTS - MIN_OBJECTS + 1 }, (_, i) => {
			const n = MIN_OBJECTS + i;
			return h('option', { value: String(n), selected: n === state.count }, `${n} objects`);
		}),
	);
	const form = h(
		'form',
		{
			class: `sk-card sk-idea-card${compact ? ' is-compact' : ''}`,
			onsubmit: (e) => {
				e.preventDefault();
				propose(textarea.value);
			},
		},
		h('label', { for: 'sk-idea', class: 'sk-label' }, compact ? 'Idea' : 'Describe one scene'),
		textarea,
		h(
			'p',
			{ id: 'sk-idea-help', class: 'sk-help' },
			'Name a place or a theme. Nemotron on NVIDIA NIM proposes the objects that belong in it, each with a size in meters and one shared style. Nothing is generated until you start the kit.',
		),
		!compact &&
			h(
				'div',
				{ class: 'sk-examples', role: 'group', 'aria-label': 'Example ideas' },
				EXAMPLES.map((ex) =>
					h(
						'button',
						{
							type: 'button',
							class: 'sk-chip',
							disabled: state.proposing,
							onclick: () => {
								state.idea = ex;
								textarea.value = ex;
								textarea.focus();
							},
						},
						ex,
					),
				),
			),
		h(
			'div',
			{ class: 'sk-row' },
			h('label', { for: 'sk-count', class: 'sk-sr-only' }, 'Number of objects'),
			count,
			h(
				'button',
				{ type: 'submit', class: 'sk-btn sk-btn-primary', disabled: state.proposing },
				state.proposing ? h('span', { class: 'sk-spinner', 'aria-hidden': 'true' }) : null,
				state.proposing ? 'Proposing objects' : compact ? 'Propose again' : 'Propose objects',
			),
		),
		err && proposeErrorView(err),
	);
	const wrap = h('section', { class: 'sk-section', 'aria-labelledby': 'sk-idea-title' }, h('h2', { id: 'sk-idea-title', class: 'sk-sr-only' }, 'Idea'));
	if (!compact && state.resumeError) {
		wrap.append(
			h(
				'div',
				{ class: 'sk-alert is-warn', role: 'status' },
				h('p', {}, `${state.resumeError} If you started a kit earlier, it is still building on your account.`),
				h('button', { type: 'button', class: 'sk-btn sk-btn-small', onclick: () => boot() }, 'Check again'),
			),
		);
	}
	wrap.append(form);
	if (state.proposing && !compact) wrap.append(proposalSkeleton(state.count));
	if (!compact && !state.proposing && state.signedIn === false) {
		wrap.append(
			h(
				'p',
				{ class: 'sk-note' },
				'You can try proposals without an account. Building the kit needs a free account so your objects are saved: ',
				h('a', { href: signInHref() }, 'sign in'),
				'.',
			),
		);
	}
	return wrap;
}

function proposeErrorView(err) {
	const lines = [err.message];
	if (err.code === 'unsafe_idea') lines.push('Reword the idea and try again.');
	return h(
		'div',
		{ class: 'sk-alert is-error', role: 'alert' },
		h('strong', {}, err.code === 'unsafe_idea' ? 'This idea was refused' : err.code === 'rate_limited' ? 'Too many proposals' : 'No proposals this time'),
		h('p', {}, lines.join(' ')),
	);
}

function proposalSkeleton(n) {
	return h(
		'div',
		{ class: 'sk-card sk-skel-list', 'aria-hidden': 'true' },
		Array.from({ length: n }, () => h('div', { class: 'sk-skel-row' }, h('div', { class: 'sk-skel sk-skel-name' }), h('div', { class: 'sk-skel sk-skel-text' }))),
	);
}

function estimateLine(est, count) {
	if (!est) return h('p', { id: 'sk-estimate', class: 'sk-estimate' }, 'Reading the current pace of the free lane...');
	const basis =
		est.basis?.job === 'measured'
			? `measured from the last ${plural(est.basis.job_samples, 'finished model')}`
			: "from the lane's published time, since too few models finished today to measure";
	const waiting = est.people_waiting ? ` ${est.people_waiting === 1 ? '1 person is' : `${est.people_waiting} people are`} waiting for a single model right now and go first.` : '';
	return h(
		'p',
		{ id: 'sk-estimate', class: 'sk-estimate' },
		h('strong', {}, `About ${duration(est.seconds)} for ${plural(count, 'object')}`),
		` at the current pace (about ${duration(est.per_object_seconds)} each, ${basis}).${waiting} The kit always yields to visitors, so a busy hour makes it slower, never them.`,
	);
}

function proposalsView() {
	const draft = state.draft;
	const n = draft.objects.length;
	const problems = draftProblems(draft);
	const changed = () => {
		saveDraft();
		const p = document.getElementById('sk-problems');
		if (p) p.replaceWith(problemsView(draftProblems(state.draft)));
		const start = document.getElementById('sk-start');
		if (start) start.disabled = state.starting || draftProblems(state.draft).length > 0;
	};
	const list = h(
		'ol',
		{ class: 'sk-objects' },
		draft.objects.map((o, i) =>
			h(
				'li',
				{ class: 'sk-obj', dataset: { id: String(o.id) } },
				h('span', { class: 'sk-obj-num', 'aria-hidden': 'true' }, String(i + 1)),
				h(
					'div',
					{ class: 'sk-obj-fields' },
					h(
						'div',
						{ class: 'sk-obj-top' },
						h('label', { class: 'sk-sr-only', for: `sk-name-${o.id}` }, `Object ${i + 1} name`),
						h('input', {
							id: `sk-name-${o.id}`,
							class: 'sk-input sk-obj-name',
							value: o.name,
							maxLength: NAME_MAX,
							placeholder: 'Object name',
							oninput: (e) => {
								o.name = e.target.value;
								changed();
							},
						}),
						h(
							'label',
							{ class: 'sk-size' },
							h('span', { class: 'sk-sr-only' }, `${o.name || `Object ${i + 1}`} size in meters`),
							h('input', {
								class: 'sk-input sk-size-input',
								type: 'number',
								inputMode: 'decimal',
								min: String(SIZE_MIN_M),
								max: String(SIZE_MAX_M),
								step: '0.05',
								value: String(o.size_m),
								oninput: (e) => {
									o.size_m = Number(e.target.value);
									changed();
								},
							}),
							h('span', { class: 'sk-unit', 'aria-hidden': 'true' }, 'm'),
						),
						h(
							'button',
							{
								type: 'button',
								class: 'sk-icon-btn',
								'aria-label': `Remove ${o.name || `object ${i + 1}`}`,
								title: 'Remove',
								onclick: () => {
									draft.objects = draft.objects.filter((x) => x.id !== o.id);
									saveDraft();
									render();
									refreshEstimate(draft.objects.length);
								},
							},
							'×',
						),
					),
					h('label', { class: 'sk-sr-only', for: `sk-prompt-${o.id}` }, `${o.name || `Object ${i + 1}`} description`),
					h('textarea', {
						id: `sk-prompt-${o.id}`,
						class: 'sk-input sk-obj-prompt',
						rows: 2,
						maxLength: PROMPT_MAX,
						value: o.prompt,
						placeholder: 'What it looks like: shape, materials, details',
						oninput: (e) => {
							o.prompt = e.target.value;
							changed();
						},
					}),
				),
			),
		),
	);
	const add = h(
		'button',
		{
			type: 'button',
			class: 'sk-btn sk-btn-ghost',
			disabled: n >= MAX_OBJECTS,
			title: n >= MAX_OBJECTS ? `A kit holds at most ${MAX_OBJECTS} objects` : null,
			onclick: () => {
				draft.objects.push(withId({ name: '', prompt: '', size_m: 1 }));
				saveDraft();
				render();
				refreshEstimate(draft.objects.length);
				document.querySelector('.sk-obj:last-child .sk-obj-name')?.focus();
			},
		},
		'+ Add object',
	);
	const source = draft.nvidia
		? `Proposed by ${draft.model} on NVIDIA NIM.`
		: `NVIDIA NIM did not answer in time, so ${draft.model || 'a fallback model'} (${draft.provider}) proposed these.`;
	const se = state.startError;
	return h(
		'section',
		{ class: 'sk-section', 'aria-labelledby': 'sk-proposals-title' },
		h(
			'div',
			{ class: 'sk-card' },
			h('div', { class: 'sk-card-head' }, h('h2', { id: 'sk-proposals-title' }, `${plural(n, 'object')} for "${draft.idea}"`), h('p', { class: 'sk-help' }, source)),
			h('label', { for: 'sk-style', class: 'sk-label' }, 'Shared style'),
			h('input', {
				id: 'sk-style',
				class: 'sk-input',
				value: draft.style,
				maxLength: STYLE_MAX,
				oninput: (e) => {
					draft.style = e.target.value;
					changed();
				},
			}),
			h('p', { class: 'sk-help' }, 'Added to every object prompt so the set matches. Sizes are the longest dimension in meters; the stage and the Blender script use them.'),
			list,
			n === 0 && h('p', { class: 'sk-empty' }, `The list is empty. Add at least ${MIN_OBJECTS} objects, or propose again.`),
			h('div', { class: 'sk-row' }, add, h('span', { class: 'sk-help' }, `${n} of ${MAX_OBJECTS}`)),
			problemsView(problems),
			estimateLine(state.estimateFor === n ? state.estimate : null, n),
			h(
				'div',
				{ class: 'sk-row sk-actions' },
				h(
					'button',
					{ id: 'sk-start', type: 'button', class: 'sk-btn sk-btn-primary', disabled: state.starting || problems.length > 0, onclick: startKit },
					state.starting ? h('span', { class: 'sk-spinner', 'aria-hidden': 'true' }) : null,
					state.starting ? 'Starting the kit' : `Build ${plural(n, 'object')}`,
				),
				h(
					'button',
					{
						type: 'button',
						class: 'sk-btn sk-btn-ghost',
						onclick: () => {
							state.draft = null;
							state.mode = 'idea';
							saveDraft();
							render();
						},
					},
					'Discard',
				),
			),
			se && startErrorView(se),
		),
	);
}

function problemsView(problems) {
	if (!problems.length) return h('div', { id: 'sk-problems', hidden: true });
	return h('ul', { id: 'sk-problems', class: 'sk-problems', 'aria-live': 'polite' }, problems.slice(0, 4).map((p) => h('li', {}, p)));
}

function startErrorView(err) {
	const body = [h('p', {}, err.message)];
	if (err.status === 401) body.push(h('a', { class: 'sk-btn sk-btn-primary', href: signInHref() }, 'Sign in to build the kit'));
	if (err.status === 409) body.push(h('button', { type: 'button', class: 'sk-btn', onclick: openRunningKit }, 'Open my running kit'));
	return h('div', { class: 'sk-alert is-error', role: 'alert' }, h('strong', {}, err.status === 401 ? 'Sign in first' : 'The kit did not start'), ...body);
}

// The run view is re-rendered on every poll, so it keeps each finished model's
// <model-viewer> element instead of rebuilding it (a rebuild reloads the GLB).
const viewers = new Map();

function remainingLine() {
	const est = state.remainingEstimate;
	if (!est || !kitActive(state.kit)) return h('p', { id: 'sk-remaining', hidden: true });
	return h('p', { id: 'sk-remaining', class: 'sk-help' }, `About ${duration(remainingSeconds(est, state.kit.items))} left at the current pace.`);
}

function statusText(item, ahead) {
	switch (item.status) {
		case 'pending':
			return ahead ? `In the kit, ${plural(ahead, 'object')} ahead` : 'Next up';
		case 'waiting':
			return item.yielding ? 'Yielding to visitors' : 'Waiting for the lane';
		case 'queued':
			return 'Queued on the GPU';
		case 'running':
			return 'Generating';
		case 'done':
			return 'Ready';
		case 'failed':
			return 'Not generated';
		case 'cancelled':
			return 'Cancelled';
		default:
			return item.status;
	}
}

function tile(item, ahead) {
	const done = item.status === 'done' && item.glb_url;
	let media;
	if (done) {
		let mv = viewers.get(item.glb_url);
		if (!mv) {
			mv = h('model-viewer', {
				src: item.glb_url,
				alt: `3D model: ${item.name}`,
				'camera-controls': true,
				'auto-rotate': true,
				'shadow-intensity': '0.6',
				loading: 'lazy',
				'interaction-prompt': 'none',
			});
			viewers.set(item.glb_url, mv);
		}
		media = mv;
	} else if (item.status === 'failed' || item.status === 'cancelled') {
		media = h('div', { class: 'sk-tile-blank' }, item.status === 'failed' ? '!' : '-');
	} else {
		media = h('div', { class: `sk-skel sk-tile-skel${item.status === 'running' ? ' is-running' : ''}` });
	}
	const detail =
		item.status === 'waiting' || item.status === 'failed'
			? h('p', { class: 'sk-tile-msg' }, item.message || (item.status === 'failed' ? 'No reason was given.' : ''))
			: null;
	const actions = [];
	if (done) {
		actions.push(h('a', { class: 'sk-btn sk-btn-small', href: item.glb_url, download: `${item.name}.glb` }, 'GLB'));
		if (item.creation_id) actions.push(h('a', { class: 'sk-btn sk-btn-small sk-btn-ghost', href: `/forge?share=${encodeURIComponent(item.creation_id)}` }, 'Open in Forge'));
	}
	if (item.status === 'failed' && item.retryable) actions.push(h('button', { type: 'button', class: 'sk-btn sk-btn-small', onclick: () => kitAction('retry', item.index) }, 'Retry'));
	if (item.status === 'pending' || item.status === 'waiting') {
		actions.push(h('button', { type: 'button', class: 'sk-btn sk-btn-small sk-btn-ghost', 'aria-label': `Cancel ${item.name}`, onclick: () => kitAction('cancel', item.index) }, 'Cancel'));
	}
	return h(
		'li',
		{ class: `sk-tile is-${item.status}` },
		h('div', { class: 'sk-tile-media' }, media),
		h(
			'div',
			{ class: 'sk-tile-body' },
			h('div', { class: 'sk-tile-title' }, h('strong', {}, item.name), h('span', { class: 'sk-tile-size' }, `${item.size_m} m`)),
			h('p', { class: `sk-status is-${item.status}` }, statusText(item, ahead)),
			detail,
			actions.length ? h('div', { class: 'sk-tile-actions' }, actions) : null,
		),
	);
}

function deliveryView(kit) {
	const ready = kit.items.filter((i) => i.status === 'done').length;
	const failed = kit.items.filter((i) => i.status === 'failed').map((i) => i.name);
	const busy = Boolean(state.delivering);
	const usd = state.usd;
	const usdPanel = usd
		? h(
				'div',
				{ class: 'sk-usd', 'aria-live': 'polite' },
				usd.status === 'error' || usd.status === 'unavailable' || usd.status === 'failed'
					? h('p', { class: 'sk-alert is-error' }, usd.error || usd.message || 'The OpenUSD export failed for every object. Try again in a few minutes.')
					: null,
				Array.isArray(usd.objects)
					? h(
							'ul',
							{ class: 'sk-usd-list' },
							usd.objects.map((o) =>
								h(
									'li',
									{ class: `is-${o.status}` },
									h('span', {}, o.name),
									h(
										'span',
										{ class: 'sk-help' },
										o.status === 'not_generated'
											? 'Not generated, left out'
											: o.status === 'done'
												? 'Converted'
												: o.status === 'error' || o.status === 'failed'
													? o.error || 'Failed'
													: `${o.stage || 'Converting'}${o.progress != null ? ` ${Math.round(o.progress * 100)}%` : ''}`,
									),
								),
							),
						)
					: h('p', { class: 'sk-help' }, 'Starting one OpenUSD export per object...'),
				usd.ready
					? h(
							'button',
							{ type: 'button', class: 'sk-btn sk-btn-primary', disabled: busy, onclick: () => download('usd') },
							state.delivering === 'usd' ? 'Packing the stage' : 'Download the OpenUSD stage',
						)
					: null,
			)
		: null;
	return h(
		'section',
		{ class: 'sk-card sk-deliver', 'aria-labelledby': 'sk-deliver-title' },
		h('h2', { id: 'sk-deliver-title' }, 'Take it with you'),
		ready
			? h(
					'p',
					{ class: 'sk-help' },
					`${plural(ready, 'object')} ready.`,
					failed.length ? ` Every download names what was not generated: ${failed.join(', ')}.` : '',
					kitActive(kit) ? ' Objects still building join the downloads when they finish.' : '',
				)
			: h('p', { class: 'sk-help' }, 'Downloads open as soon as the first object is ready.'),
		h(
			'div',
			{ class: 'sk-row sk-deliver-btns' },
			h('button', { type: 'button', class: 'sk-btn', disabled: !ready || busy, onclick: () => download('zip') }, state.delivering === 'zip' ? 'Zipping' : 'Zip of GLBs'),
			h('button', { type: 'button', class: 'sk-btn', disabled: !ready || busy, onclick: () => download('blender') }, state.delivering === 'blender' ? 'Writing' : 'Blender script'),
			h(
				'button',
				{ type: 'button', class: 'sk-btn', disabled: !ready || busy || usd?.status === 'running' || usd?.status === 'starting', onclick: prepareUsd },
				usd?.status === 'running' || usd?.status === 'starting' ? 'Converting to OpenUSD' : usd?.ready ? 'Refresh OpenUSD' : 'OpenUSD stage',
			),
		),
		h(
			'p',
			{ class: 'sk-help' },
			'The zip holds every GLB, a manifest and import_kit.py. The OpenUSD stage is one scene.usda (Z up, meters) that references each object on a ground plane at its size, with the validator report. In Blender, open the Scripting tab and run import_kit.py.',
		),
		state.deliverError ? h('p', { class: 'sk-alert is-error', role: 'alert' }, state.deliverError) : null,
		usdPanel,
	);
}

function renderRun() {
	const host = document.getElementById('sk-run');
	if (!host || !state.kit) return;
	const kit = state.kit;
	const s = kit.summary || {};
	const total = kit.items.length;
	const finished = (s.done || 0) + (s.failed || 0) + (s.cancelled || 0);
	const active = kitActive(kit);
	const cancellable = kit.items.some((i) => i.status === 'pending' || i.status === 'waiting');
	let ahead = 0;
	const tiles = kit.items.map((item) => {
		const t = tile(item, ahead);
		if (ACTIVE.has(item.status)) ahead += 1;
		return t;
	});
	const statusWord = active
		? 'Building'
		: s.done === total
			? 'Finished'
			: s.done
				? 'Finished with gaps'
				: s.cancelled === total
					? 'Cancelled'
					: 'Not generated';
	const pe = state.pollError;
	host.replaceChildren(
		h(
			'section',
			{ class: 'sk-card sk-run-head', 'aria-labelledby': 'sk-run-title' },
			h(
				'div',
				{ class: 'sk-run-top' },
				h('div', {}, h('p', { class: 'sk-kicker' }, statusWord), h('h2', { id: 'sk-run-title' }, kit.kit?.idea || 'Scene kit'), kit.kit?.style ? h('p', { class: 'sk-help' }, `Style: ${kit.kit.style}`) : null),
				h(
					'div',
					{ class: 'sk-row' },
					cancellable ? h('button', { type: 'button', class: 'sk-btn sk-btn-ghost', onclick: () => kitAction('cancel') }, 'Cancel the rest') : null,
					!active ? h('button', { type: 'button', class: 'sk-btn sk-btn-primary', onclick: newKit }, 'New kit') : null,
				),
			),
			h(
				'div',
				{ class: 'sk-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(finished), 'aria-label': 'Kit progress' },
				h('span', { style: `width:${total ? (finished / total) * 100 : 0}%` }),
			),
			h(
				'p',
				{ class: 'sk-help' },
				`${s.done || 0} of ${total} ready`,
				s.failed ? `, ${s.failed} not generated` : '',
				s.cancelled ? `, ${s.cancelled} cancelled` : '',
				active ? '. One object at a time, always behind anyone waiting for a single model. You can close this page; the kit is kept on your account for 24 hours.' : '.',
			),
			remainingLine(),
			pe ? h('p', { class: 'sk-alert is-error', role: 'alert' }, pe.message, pe.retryIn ? ` Checking again in ${pe.retryIn} s.` : '') : null,
		),
		h('ol', { class: 'sk-tiles', 'aria-label': 'Objects in this kit' }, tiles),
		deliveryView(kit),
	);
}

// ── boot ────────────────────────────────────────────────────

async function boot() {
	const { res, data } = await api('/api/forge-batch?latest=1&kind=kit');
	state.signedIn = res?.ok ? data.signed_in !== false : null;
	if (res?.ok && data.batch_id) {
		state.kit = data;
		state.mode = 'run';
		render();
		schedulePoll(POLL_MS);
		maybeRefreshRemaining(true);
		return;
	}
	const draft = loadDraft();
	if (draft) {
		state.draft = draft;
		state.idea = draft.idea || '';
		state.mode = 'proposals';
		render();
		refreshEstimate(draft.objects.length);
		return;
	}
	state.mode = 'idea';
	state.resumeError = res?.ok ? null : data.message || 'Your latest kit could not be checked.';
	render();
}

document.addEventListener('visibilitychange', () => {
	if (!document.hidden && state.mode === 'run' && kitActive(state.kit)) schedulePoll(200);
});

boot();
