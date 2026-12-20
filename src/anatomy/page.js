// Anatomy page controller: /anatomy (describe + gallery) and /anatomy/:id
// (one machine). A new machine is drawn while it is written: every part that
// finishes streaming is added to the explorer immediately. Claude writes it on
// the server, or Grok writes it in this browser on the visitor's own xAI key
// (src/anatomy/grok.js), and Grok answers questions about any machine while
// the explorer frames the parts it names.

import { AnatomyApiError, fetchDesign, fetchGallery, generateDesign, publishSpec, requestNarration } from './api.js';
import { GrokError, askAboutMachine, costOf, forgetKey, formatUsd, loadKey, normalizeKey, saveKey, writeMachine } from './grok.js';
import { mountAnatomy } from './runtime.js';
import { createVoiceGuide } from './voice-guide.js';
import { GUIDE_VOICE } from './voice-guide-session.js';
import { mountExplorerOrStill } from './still.js';
import { parseSpecText, scanPartialSpec } from './stream.js';
import { showSharePanel } from '../shared/share.js';

const EXAMPLES = [
	'How a big airliner turbofan like the A380\'s makes thrust',
	'A V8 engine: pistons, crankshaft, cams and valves in time',
	'The escapement and balance wheel inside a mechanical watch',
	'A pressurized water reactor, from core to turbine',
	'A tokamak fusion reactor confining plasma with magnets',
	'A steam locomotive: firebox, boiler, cylinders and drive rods',
	'A Stirling engine running on a candle',
	'A liquid rocket engine with its turbopump',
	'A wind turbine nacelle: rotor, gearbox and generator',
	'A centrifugal water pump',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGE_TEXT = {
	writing: 'Writing the machine',
	repairing: 'Fixing the spec',
	saving: 'Saving',
};
const GROK_STAGE_TEXT = {
	writing: 'Grok is writing the machine',
	repairing: 'Grok is fixing the spec',
	saving: 'Saving',
};
const WRITER_KEY = 'anatomy.writer';

const $ = (sel) => document.querySelector(sel);

const state = {
	app: null,
	design: null,
	busy: false,
	abort: null,
	galleryQuery: '',
	galleryToken: 0,
	writer: 'claude',
	// What the last Grok build cost on the visitor's key, shown in the credit.
	buildCost: null,
	ask: { history: [], abort: null, busy: false, cost: 0 },
};

function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	for (const child of children.flat()) {
		if (child == null || child === false) continue;
		node.append(child instanceof Node ? child : document.createTextNode(String(child)));
	}
	return node;
}

let toastTimer = 0;
function toast(message) {
	const node = $('#anpToast');
	node.textContent = message;
	node.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => (node.hidden = true), 2600);
}

function plural(n, word) {
	return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function relativeTime(iso) {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return '';
	const s = Math.max(1, Math.round((Date.now() - t) / 1000));
	if (s < 60) return 'just now';
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 48) return `${h}h ago`;
	return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

async function copyText(text, done) {
	try {
		await navigator.clipboard.writeText(text);
		toast(done);
	} catch {
		toast('Copy failed. Your browser blocked clipboard access.');
	}
}

// ── routing ─────────────────────────────────────────────────────────────────

function routeId() {
	const m = location.pathname.match(/^\/anatomy\/([^/]+)\/?$/);
	return m ? m[1] : null;
}

function navigate(path) {
	history.pushState(null, '', path);
	route();
}

function route() {
	const id = routeId();
	if (id) return openDesign(id);
	showHome();
}

function teardownExplorer() {
	guide.stop();
	state.abort?.abort();
	state.abort = null;
	closeAsk({ reset: true });
	state.app?.dispose();
	state.app = null;
	state.design = null;
}

// ── home ────────────────────────────────────────────────────────────────────

function showHome() {
	teardownExplorer();
	setBusy(false);
	$('#anpDesign').hidden = true;
	$('#anpHome').hidden = false;
	document.title = 'Anatomy · See how any machine works · three.ws';
	const prefill = new URLSearchParams(location.search).get('prompt');
	if (prefill && !$('#anpPrompt').value) $('#anpPrompt').value = prefill.slice(0, 600);
	loadGallery();
}

function renderExamples() {
	const host = $('#anpExamples');
	host.replaceChildren(
		...EXAMPLES.map((text) =>
			el('button', {
				type: 'button',
				class: 'anp-chip',
				text,
				onclick: () => {
					$('#anpPrompt').value = text;
					startGenerate(text);
				},
			}),
		),
	);
}

function setBusy(busy) {
	state.busy = busy;
	const btn = $('#anpSubmit');
	btn.disabled = busy;
	btn.classList.toggle('is-busy', busy);
	for (const chip of document.querySelectorAll('.anp-chip')) chip.disabled = busy;
}

// ── who writes it: Claude on the server, or Grok on the visitor's key ───────

function initialWriter() {
	const asked = new URLSearchParams(location.search).get('writer');
	if (asked === 'grok' || asked === 'claude') return asked;
	try {
		const saved = localStorage.getItem(WRITER_KEY);
		if (saved === 'grok' || saved === 'claude') return saved;
	} catch {
		// Storage blocked: fall through to the default.
	}
	return loadKey().key ? 'grok' : 'claude';
}

function setWriter(writer, { persist = true } = {}) {
	state.writer = writer === 'grok' ? 'grok' : 'claude';
	for (const opt of document.querySelectorAll('.anp-writer__opt')) {
		const on = opt.dataset.writer === state.writer;
		opt.setAttribute('aria-checked', String(on));
		opt.tabIndex = on ? 0 : -1;
	}
	const grok = state.writer === 'grok';
	$('#anpGrokKey').hidden = !grok;
	$('#anpWriterNote').textContent = grok ? 'Grok writes it live in your browser, on your xAI account.' : 'three.ws builds it for you, no key needed.';
	$('#anpSubmit').querySelector('.anp-btn__label').textContent = grok ? 'Build it with Grok' : 'Build it';
	if (persist) {
		try {
			localStorage.setItem(WRITER_KEY, state.writer);
		} catch {
			// Storage blocked: the choice lasts for this page view.
		}
	}
}

/** The key to use: what is typed in the panel if it is valid, else the saved one. */
function currentKey() {
	return normalizeKey($('#anpGrokKeyInput').value) || loadKey().key;
}

function renderKeyState() {
	const typed = $('#anpGrokKeyInput').value.trim();
	const stored = loadKey();
	const node = $('#anpGrokKeyState');
	node.classList.remove('is-bad');
	$('#anpGrokForget').hidden = !stored.key;
	if (typed && !normalizeKey(typed)) {
		node.textContent = 'That does not look like an xAI key. It starts with xai-.';
		node.classList.add('is-bad');
	} else if (stored.key) node.textContent = stored.remembered ? 'Key saved on this device' : 'Key kept for this tab';
	else node.textContent = '';
}

function storeTypedKey() {
	const key = normalizeKey($('#anpGrokKeyInput').value);
	if (key) saveKey(key, $('#anpGrokRemember').checked);
	renderKeyState();
	return key;
}

function initKeyPanel() {
	const input = $('#anpGrokKeyInput');
	const stored = loadKey();
	input.value = stored.key;
	$('#anpGrokRemember').checked = stored.remembered;
	input.addEventListener('input', storeTypedKey);
	$('#anpGrokRemember').addEventListener('change', storeTypedKey);
	$('#anpGrokForget').addEventListener('click', () => {
		forgetKey();
		input.value = '';
		$('#anpAskKeyInput').value = '';
		$('#anpGrokRemember').checked = false;
		renderKeyState();
		toast('Key forgotten. It is no longer stored in this browser.');
		input.focus();
	});
	renderKeyState();

	const opts = [...document.querySelectorAll('.anp-writer__opt')];
	for (const opt of opts) {
		opt.addEventListener('click', () => {
			setWriter(opt.dataset.writer);
			if (state.writer === 'grok' && !currentKey()) input.focus();
		});
		opt.addEventListener('keydown', (e) => {
			if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
			e.preventDefault();
			const next = opts[(opts.indexOf(opt) + 1) % opts.length];
			setWriter(next.dataset.writer);
			next.focus();
		});
	}
	setWriter(initialWriter(), { persist: false });
}

function galleryCard(d) {
	const s = d.stats || {};
	const facts = [plural(s.instances || s.parts || 0, 'part'), s.moving ? `${s.moving} moving` : null, s.effects ? plural(s.effects, 'effect') : null].filter(Boolean);
	return el(
		'a',
		{ class: 'anp-card', href: `/anatomy/${d.id}`, onclick: (e) => onInternalLink(e, `/anatomy/${d.id}`) },
		el('span', { class: 'anp-card__glyph', 'aria-hidden': 'true' }, el('span'), el('span'), el('span')),
		el('span', { class: 'anp-card__title', text: d.title }),
		d.subtitle ? el('span', { class: 'anp-card__subtitle', text: d.subtitle }) : null,
		el('span', { class: 'anp-card__facts' }, ...facts.map((f) => el('span', { text: f })), d.source === 'grok' ? el('span', { class: 'anp-card__grok', text: 'Built by Grok' }) : null),
		el('span', { class: 'anp-card__meta', text: [relativeTime(d.createdAt), d.views ? plural(d.views, 'view') : null].filter(Boolean).join(' · ') }),
	);
}

// The featured row: spotlight picks (saved designs, labelled "Featured") and
// the sourced cutaways that ship in the repo with every figure sourced. Each
// shows its OG card as the thumbnail.
function featuredCard(d) {
	const s = d.stats || {};
	const facts = [plural(s.instances || s.parts || 0, 'part'), s.moving ? `${s.moving} moving` : null, s.flows ? plural(s.flows, 'flow') : null, s.steps ? `${s.steps}-step tour` : null].filter(Boolean);
	return el(
		'a',
		{ class: 'anp-feature', href: `/anatomy/${d.id}`, onclick: (e) => onInternalLink(e, `/anatomy/${d.id}`) },
		el('span', { class: 'anp-feature__media' }, el('img', { src: d.ogImage, alt: '', width: '1200', height: '630', loading: 'lazy', decoding: 'async' })),
		el(
			'span',
			{ class: 'anp-feature__body' },
			el('span', { class: 'anp-feature__badge', text: d.verified ? 'Sourced cutaway' : 'Featured' }),
			el('span', { class: 'anp-card__title', text: d.title }),
			d.subtitle ? el('span', { class: 'anp-card__subtitle', text: d.subtitle }) : null,
			el('span', { class: 'anp-card__facts' }, ...facts.map((f) => el('span', { text: f }))),
		),
	);
}

function renderFeatured(featured = []) {
	$('#anpFeatured').hidden = !featured.length;
	$('#anpFeaturedGrid').replaceChildren(...featured.map(featuredCard));
}

async function loadGallery() {
	const token = ++state.galleryToken;
	const grid = $('#anpGallery');
	const status = $('#anpGalleryStatus');
	status.hidden = true;
	grid.setAttribute('aria-busy', 'true');
	grid.replaceChildren(...Array.from({ length: 6 }, () => el('div', { class: 'anp-card anp-card--skeleton', 'aria-hidden': 'true' }, el('span'), el('span'), el('span'))));
	try {
		const { designs, featured, storage } = await fetchGallery({ q: state.galleryQuery });
		if (token !== state.galleryToken) return;
		renderFeatured(featured);
		grid.replaceChildren(...designs.map(galleryCard));
		if (!designs.length) {
			status.hidden = false;
			status.replaceChildren(
				el('strong', { text: state.galleryQuery ? `Nothing matches "${state.galleryQuery}" yet.` : storage === false ? 'Saved machines are not available on this deployment.' : 'No machines yet.' }),
				el('span', { text: state.galleryQuery ? 'Build it: type it into the box above.' : 'Pick an example above to build the first one.' }),
			);
		}
	} catch (err) {
		if (token !== state.galleryToken) return;
		grid.replaceChildren();
		status.hidden = false;
		status.replaceChildren(
			el('strong', { text: 'The gallery did not load.' }),
			el('span', { text: err.message || 'Check your connection.' }),
			el('button', { type: 'button', class: 'anp-btn', text: 'Try again', onclick: loadGallery }),
		);
	} finally {
		if (token === state.galleryToken) grid.removeAttribute('aria-busy');
	}
}

function onInternalLink(e, path) {
	if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
	e.preventDefault();
	navigate(path);
}

// ── design view ─────────────────────────────────────────────────────────────

function showDesignShell() {
	$('#anpHome').hidden = true;
	$('#anpDesign').hidden = false;
	$('#anpDesignError').hidden = true;
	$('#anpStage').hidden = false;
	$('#anpWarn').hidden = true;
	$('#anpCopyLink').hidden = true;
	$('#anpCopySpec').hidden = true;
	$('#anpSources').hidden = true;
	$('#anpAskOpen').hidden = true;
	setCredit(null);
	setShareState(null);
	window.scrollTo(0, 0);
}

/** "Built by Grok" over the title when Grok wrote the machine. */
function setCredit(design, { building = false } = {}) {
	const node = $('#anpCredit');
	const grok = building || design?.source === 'grok';
	node.hidden = !grok;
	if (!grok) return;
	// "xai:grok-4.20-0309-non-reasoning" reads as "grok-4.20".
	const model = String(design?.model || '')
		.replace(/^xai:/, '')
		.replace(/-\d{4}(-(non-)?reasoning)?$/, '');
	const bits = [building ? 'Grok is building this' : 'Built by Grok', model || null, state.buildCost != null && !building ? `${formatUsd(state.buildCost)} on your xAI key` : null];
	$('#anpCreditText').textContent = bits.filter(Boolean).join(' · ');
}

// Share (X, Ask @grok, Teams, LinkedIn) needs a saved design: a permalink to
// unfurl and real metadata to ask about. Until then the button stays visible,
// focusable and disabled, with the reason as its tooltip.
const SHARE_WAIT = 'Still generating. Sharing unlocks once the machine is saved with its own link.';
const SHARE_UNSAVED = 'Saving is unavailable right now, so this machine has no link to share.';

function setShareState(design) {
	const btn = $('#anpShare');
	btn.hidden = false;
	const ready = !!(design?.id && design.url);
	if (ready) {
		btn.removeAttribute('aria-disabled');
		btn.title = 'Share this machine, or ask @grok about it on X';
	} else {
		btn.setAttribute('aria-disabled', 'true');
		btn.title = design ? SHARE_UNSAVED : SHARE_WAIT;
	}
}

function openShare() {
	const btn = $('#anpShare');
	const design = state.design;
	if (btn.getAttribute('aria-disabled') === 'true' || !design?.id || !design.url) {
		toast(btn.title || SHARE_WAIT);
		return;
	}
	showSharePanel(
		{
			kind: 'anatomy',
			id: design.id,
			title: design.title || 'Machine',
			description: design.subtitle || '',
			shareUrl: design.url,
			shareText: design.shareText || `How a ${design.title || 'machine'} works, as an interactive 3D cutaway on three.ws`,
			previewImage: `${location.origin}${design.ogImage || `/api/anatomy-og?id=${encodeURIComponent(design.id)}`}`,
		},
		btn,
	);
}

function setHeader(title, subtitle, prompt) {
	$('#anpTitle').textContent = title || 'New machine';
	$('#anpSubtitle').textContent = subtitle || '';
	$('#anpSubtitle').hidden = !subtitle;
	const asked = $('#anpAsked');
	asked.hidden = !prompt;
	if (prompt) asked.replaceChildren(el('span', { text: 'Asked for' }), ' ', el('q', { text: prompt }));
	document.title = `${title || 'New machine'} · Anatomy · three.ws`;
}

function setStatus(text) {
	const node = $('#anpStatus');
	node.hidden = !text;
	$('#anpStatusText').textContent = text || '';
}

function ensureExplorer() {
	if (state.app) return state.app;
	const stage = $('#anpStage');
	state.app = mountExplorerOrStill(stage, () =>
		mountAnatomy(stage, null, {
			theme: 'auto',
			narrate: narrateStep,
			guide: { label: 'Talk to Grok', start: () => guide.start() },
			onStep: (i) => guide.onStep(i),
			link: () => state.design?.url,
		}),
	);
	return state.app;
}

// The Grok Voice tour guide (src/anatomy/voice-guide.js): on the visitor's own
// xAI key first, three.ws's anatomy key as the backup.
const guide = createVoiceGuide({ getApp: () => state.app, getDesign: () => state.design });

// The explorer's Listen button. Featured designs are narrated by Grok from
// their verified facts when the server has a key; every saved design can at
// least be read aloud from its own tour text.
function narrateStep(step) {
	const id = state.design?.id;
	if (!id) return Promise.reject(new Error('Narration needs a saved machine. The step text is above.'));
	return requestNarration(id, step).then((out) => ({ ...out, grokVoice: out.voice === GUIDE_VOICE }));
}

function showDesignError(err, { retry } = {}) {
	guide.stop();
	setStatus('');
	state.app?.dispose();
	state.app = null;
	$('#anpStage').hidden = true;
	$('#anpSkeleton').hidden = true;
	$('#anpShare').hidden = true;
	const box = $('#anpDesignError');
	box.hidden = false;
	const notFound = err instanceof AnatomyApiError && err.status === 404;
	box.replaceChildren(
		el('strong', { text: notFound ? 'This machine does not exist.' : 'That did not work.' }),
		el('span', { text: notFound ? 'The link may be mistyped, or the machine was never saved.' : err.message || 'Something went wrong.' }),
		el(
			'div',
			{ class: 'anp-empty__actions' },
			retry ? el('button', { type: 'button', class: 'anp-btn anp-btn--primary', text: 'Try again', onclick: retry }) : null,
			el('a', { class: 'anp-btn', href: '/anatomy', text: 'Back to Anatomy', onclick: (e) => onInternalLink(e, '/anatomy') }),
		),
	);
}

function showDesign(design, warnings = []) {
	state.design = design;
	setHeader(design.title, design.subtitle, design.prompt);
	setStatus('');
	$('#anpSkeleton').hidden = true;
	const app = ensureExplorer();
	app.update(design.spec);
	$('#anpCopySpec').hidden = false;
	$('#anpCopyLink').hidden = !design.url;
	$('#anpSources').hidden = !design.featured;
	$('#anpAskOpen').hidden = false;
	setCredit(design);
	setShareState(design);
	const notes = [];
	if (!design.id) notes.push(design.saveError ? `${design.saveError} Copy the spec to keep this machine.` : 'Saving is unavailable right now, so this machine has no shareable link. Copy the spec to keep it.');
	if (warnings.some((w) => /ran out of room/.test(w))) notes.push('This machine hit the length limit, so a few parts may be missing.');
	$('#anpWarn').hidden = !notes.length;
	$('#anpWarn').textContent = notes.join(' ');
	app.root.focus({ preventScroll: true });
}

async function openDesign(id) {
	teardownExplorer();
	showDesignShell();
	if (!UUID_RE.test(id)) return showDesignError(new AnatomyApiError(404, {}));
	setHeader('Loading machine', '', null);
	$('#anpSkeleton').hidden = false;
	$('#anpSkeletonText').textContent = 'Loading the machine.';
	try {
		const { design } = await fetchDesign(id);
		if (routeId() !== id) return;
		showDesign(design);
	} catch (err) {
		if (routeId() !== id) return;
		showDesignError(err, { retry: () => openDesign(id) });
	}
}

/**
 * Grok writes the machine in this browser, then three.ws saves the finished
 * spec so it gets a permalink. Same events as the server stream: onStage and
 * onText (the whole text so far, '' to clear the stage).
 */
async function buildWithGrok({ prompt, key, signal, onStage, onText }) {
	onStage('writing');
	let written = await writeMachine({ key, prompt, onText, signal });
	let cost = costOf(written.usage) ?? 0;
	let parsed;
	try {
		parsed = parseSpecText(written.text);
	} catch (err) {
		// One repair round, as the server writer does: show Grok what failed.
		onStage('repairing');
		onText('');
		const instruction =
			written.finish === 'length'
				? 'Your answer was cut off before the JSON closed. Write the complete spec again, more compactly: fewer, well-chosen parts (use repeat and parent hierarchies instead of listing copies) and shorter descriptions, so it fits.'
				: `Your answer could not be used: ${err.message} Write the complete spec again as one valid JSON object.`;
		written = await writeMachine({ key, prompt, onText, signal, repair: { text: written.text, instruction } });
		cost += costOf(written.usage) ?? 0;
		try {
			parsed = parseSpecText(written.text);
		} catch {
			throw new GrokError('failed', 'Grok could not produce a working machine for that. Try rephrasing it, or name a specific machine.');
		}
	}
	state.buildCost = cost;
	onStage('saving');
	const model = written.model;
	try {
		const { design, warnings } = await publishSpec({ spec: parsed.spec, prompt, writer: model });
		return { design, warnings: [...parsed.warnings, ...(warnings || [])] };
	} catch (err) {
		// The machine is real and on screen; only the permalink failed.
		const saveError = err instanceof AnatomyApiError && err.status === 429 ? 'Saving is rate limited right now, so this machine has no link yet.' : 'This machine could not be saved, so it has no shareable link.';
		const design = { id: null, url: null, title: parsed.spec.title, subtitle: parsed.spec.subtitle, prompt, spec: parsed.spec, source: 'grok', model: `xai:${model}`, saveError };
		return { design, warnings: parsed.warnings };
	}
}

async function startGenerate(promptIn) {
	const prompt = String(promptIn || '').trim();
	const formError = $('#anpFormError');
	formError.hidden = true;
	if (prompt.length < 3) {
		formError.textContent = 'Describe the machine you want to see, for example "a jet engine".';
		formError.hidden = false;
		$('#anpPrompt').focus();
		return;
	}
	if (state.busy) return;
	const grok = state.writer === 'grok';
	const key = grok ? storeTypedKey() || loadKey().key : '';
	if (grok && !key) {
		formError.textContent = 'Paste your xAI API key to build with Grok, or switch to three.ws.';
		formError.hidden = false;
		$('#anpGrokKeyInput').focus();
		return;
	}
	const stageText = grok ? GROK_STAGE_TEXT : STAGE_TEXT;
	state.buildCost = null;

	teardownExplorer();
	setBusy(true);
	history.pushState(null, '', '/anatomy');
	showDesignShell();
	setHeader('New machine', '', prompt);
	$('#anpSkeleton').hidden = false;
	$('#anpSkeletonText').textContent = grok ? 'Grok is designing the machine. Parts appear here as they are written.' : 'Designing the machine. Parts appear here as they are written.';
	setStatus(stageText.writing);
	if (grok) setCredit(null, { building: true });

	const ctrl = new AbortController();
	state.abort = ctrl;
	let lastCounts = '';
	let pendingText = null;
	let raf = 0;
	let stage = 'writing';

	const render = () => {
		raf = 0;
		if (ctrl.signal.aborted || pendingText == null) return;
		const partial = scanPartialSpec(pendingText);
		const counts = `${partial.parts.length}/${partial.effects.length}/${partial.flows.length}/${partial.steps.length}/${partial.title || ''}`;
		if (counts === lastCounts) return;
		lastCounts = counts;
		if (partial.title) setHeader(partial.title, partial.subtitle, prompt);
		if (partial.parts.length) {
			$('#anpSkeleton').hidden = true;
			ensureExplorer().update(partial, { progressive: true });
		}
		const bits = [partial.parts.length ? plural(partial.parts.length, 'part') : null, partial.effects.length ? plural(partial.effects.length, 'effect') : null, partial.steps.length ? plural(partial.steps.length, 'tour step') : null].filter(Boolean);
		setStatus(`${stageText[stage] || stageText.writing}${bits.length ? ` · ${bits.join(', ')}` : ''}`);
	};

	try {
		const handlers = {
			prompt,
			signal: ctrl.signal,
			onStage: (s) => {
				stage = s;
				setStatus(stageText[s] || stageText.writing);
			},
			onText: (text) => {
				pendingText = text;
				if (!text) {
					lastCounts = '';
					return;
				}
				raf ||= requestAnimationFrame(render);
			},
		};
		const result = grok ? await buildWithGrok({ ...handlers, key }) : await generateDesign(handlers);
		if (ctrl.signal.aborted) return;
		cancelAnimationFrame(raf);
		const { design, warnings } = result;
		if (design.id) history.replaceState(null, '', `/anatomy/${design.id}`);
		showDesign(design, warnings || []);
		$('#anpPrompt').value = '';
	} catch (err) {
		if (ctrl.signal.aborted || err?.name === 'AbortError') return;
		cancelAnimationFrame(raf);
		const msg = err instanceof AnatomyApiError && err.status === 429 ? err.message || 'You are building machines quickly. Try again in a few minutes.' : err.message;
		// A bad key or an empty balance is fixed on the home form, not by retrying.
		const fixOnForm = err instanceof GrokError && (err.code === 'key' || err.code === 'credits');
		if (err instanceof GrokError && err.code === 'key') {
			forgetKey();
			renderKeyState();
		}
		$('#anpPrompt').value = prompt;
		showDesignError(new Error(msg), { retry: err?.status === 429 || fixOnForm ? null : () => startGenerate(prompt) });
	} finally {
		if (state.abort === ctrl) state.abort = null;
		setBusy(false);
	}
}

// ── Ask Grok ────────────────────────────────────────────────────────────────
// Grok answers questions about the machine on screen and names the parts its
// answer is about; the explorer frames those parts and fades the rest.

function askSuggestions(spec) {
	const moving = spec.parts.find((p) => p.motion?.length && p.name);
	const hot = spec.parts.find((p) => p.glow > 0.3 && p.name);
	return [
		'Walk me through how this works, start to finish',
		moving ? `Why does the ${moving.name.toLowerCase()} move like that?` : null,
		hot && hot !== moving ? `What makes the ${hot.name.toLowerCase()} so hot?` : null,
		'What part fails first, and why?',
	].filter(Boolean).slice(0, 3);
}

function partLabel(spec, id) {
	const item = [...spec.parts, ...spec.effects, ...spec.flows].find((x) => x.id === id);
	return item?.name || id;
}

/** Frame and highlight what Grok named; [] or null shows the whole machine. */
function showParts(ids) {
	const app = state.app;
	if (!app?.viewer) return;
	app.setStep(-1);
	app.viewer.setFocus(ids?.length ? ids : null);
}

function renderAskEmpty() {
	const log = $('#anpAskLog');
	const spec = state.app?.spec || state.design?.spec;
	if (!spec || log.childElementCount) return;
	log.append(
		el(
			'div',
			{ class: 'anp-ask__empty' },
			el('p', { text: 'Ask anything about this machine. Grok answers and the model turns to show the parts it is talking about.' }),
			el(
				'div',
				{ class: 'anp-ask__chips' },
				...askSuggestions(spec).map((q) => el('button', { type: 'button', class: 'anp-chip', text: q, onclick: () => ask(q) })),
			),
		),
	);
}

function renderAskKey() {
	const has = !!loadKey().key;
	$('#anpAskKey').hidden = has;
	if (!has) $('#anpAskKeyInput').value = '';
}

function openAsk() {
	const panel = $('#anpAsk');
	// Sit over the explorer's canvas, clear of its side panel and toolbar.
	const host = state.app?.root?.querySelector('.anx-stage') || $('#anpStage');
	if (panel.parentElement !== host) host.append(panel);
	panel.hidden = false;
	$('#anpAskOpen').setAttribute('aria-expanded', 'true');
	renderAskKey();
	renderAskEmpty();
	(loadKey().key ? $('#anpAskInput') : $('#anpAskKeyInput')).focus({ preventScroll: true });
}

function closeAsk({ reset = false } = {}) {
	const panel = $('#anpAsk');
	const ask = state.ask;
	ask.abort?.abort();
	ask.abort = null;
	ask.busy = false;
	panel.hidden = true;
	$('#anpAskOpen').setAttribute('aria-expanded', 'false');
	if (reset) {
		ask.history = [];
		ask.cost = 0;
		$('#anpAskLog').replaceChildren();
		$('#anpAskCost').textContent = '';
		$('#anpAskInput').value = '';
		// Park the panel outside the explorer so disposing it keeps the markup.
		$('#anpDesign').append(panel);
	} else if (state.app?.viewer) state.app.viewer.setFocus(null);
}

function setAskBusy(busy) {
	state.ask.busy = busy;
	$('#anpAskSend').disabled = busy;
	$('#anpAsk').classList.toggle('is-busy', busy);
	for (const chip of $('#anpAskLog').querySelectorAll('.anp-chip')) chip.disabled = busy;
}

async function ask(questionIn) {
	const question = String(questionIn || '').trim();
	const spec = state.app?.spec || state.design?.spec;
	if (!question || !spec || state.ask.busy) return;
	const typedKey = normalizeKey($('#anpAskKeyInput').value);
	if (typedKey) {
		saveKey(typedKey, loadKey().remembered);
		$('#anpGrokKeyInput').value = typedKey;
		renderKeyState();
	}
	const key = typedKey || loadKey().key;
	const log = $('#anpAskLog');
	if (!key) {
		renderAskKey();
		$('#anpAskKey').hidden = false;
		$('#anpAskKeyInput').focus();
		log.querySelector('.anp-ask__msg--error')?.remove();
		log.append(el('p', { class: 'anp-ask__msg anp-ask__msg--error', text: $('#anpAskKeyInput').value.trim() ? 'That does not look like an xAI key. It starts with xai-.' : 'Paste your xAI API key first. Grok answers on your own account.' }));
		return;
	}
	renderAskKey();
	log.querySelector('.anp-ask__empty')?.remove();
	log.querySelector('.anp-ask__msg--error')?.remove();
	$('#anpAskInput').value = '';

	log.append(el('p', { class: 'anp-ask__msg anp-ask__msg--you', text: question }));
	const body = el('p', { class: 'anp-ask__text' });
	const answer = el('div', { class: 'anp-ask__msg anp-ask__msg--grok is-streaming' }, body);
	log.append(answer);
	log.scrollTop = log.scrollHeight;

	const ctrl = new AbortController();
	state.ask.abort = ctrl;
	setAskBusy(true);
	try {
		const result = await askAboutMachine({
			key,
			spec,
			question,
			history: state.ask.history,
			signal: ctrl.signal,
			onText: (prose) => {
				body.textContent = prose;
				log.scrollTop = log.scrollHeight;
			},
		});
		if (ctrl.signal.aborted) return;
		body.textContent = result.prose || 'Grok did not say anything. Try asking another way.';
		state.ask.history.push({ role: 'user', content: question }, { role: 'assistant', content: result.text });
		const ids = result.ids || [];
		showParts(ids);
		if (ids.length) {
			// Copies that share a name (front and rear bearing) are one chip.
			const byName = new Map();
			for (const id of ids) {
				const name = partLabel(spec, id);
				byName.set(name, [...(byName.get(name) || []), id]);
			}
			answer.append(
				el(
					'div',
					{ class: 'anp-ask__parts', 'aria-label': 'Parts in this answer' },
					el('span', { class: 'anp-ask__label', text: 'Showing' }),
					...[...byName].map(([name, group]) =>
						el('button', {
							type: 'button',
							class: 'anp-ask__part',
							text: group.length > 1 ? `${name} ×${group.length}` : name,
							onclick: () => {
								showParts(group);
								if (group.length === 1 && spec.parts.some((p) => p.id === group[0])) state.app?.select?.(group[0]);
							},
						}),
					),
					el('button', { type: 'button', class: 'anp-ask__part anp-ask__part--all', text: 'Whole machine', onclick: () => showParts(null) }),
				),
			);
		}
		const usd = costOf(result.usage);
		if (usd != null) {
			state.ask.cost += usd;
			$('#anpAskCost').textContent = `${formatUsd(state.ask.cost)} on your key`;
		}
	} catch (err) {
		if (ctrl.signal.aborted || err?.name === 'AbortError') return;
		answer.remove();
		log.append(el('p', { class: 'anp-ask__msg anp-ask__msg--error', role: 'alert', text: err.message || 'Grok did not answer. Try again.' }));
		if (err instanceof GrokError && err.code === 'key') {
			forgetKey();
			renderKeyState();
			renderAskKey();
			$('#anpAskKeyInput').focus();
		}
	} finally {
		answer.classList.remove('is-streaming');
		if (state.ask.abort === ctrl) state.ask.abort = null;
		setAskBusy(false);
		log.scrollTop = log.scrollHeight;
		if (!$('#anpAsk').hidden && $('#anpAskKey').hidden) $('#anpAskInput').focus({ preventScroll: true });
	}
}

function initAsk() {
	$('#anpAskOpen').addEventListener('click', () => ($('#anpAsk').hidden ? openAsk() : closeAsk()));
	$('#anpAskClose').addEventListener('click', () => {
		closeAsk();
		$('#anpAskOpen').focus();
	});
	$('#anpAskForm').addEventListener('submit', (e) => {
		e.preventDefault();
		ask($('#anpAskInput').value);
	});
	$('#anpAskKeyInput').addEventListener('keydown', (e) => {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		if (normalizeKey(e.target.value)) $('#anpAskInput').focus();
	});
	$('#anpAsk').addEventListener('keydown', (e) => {
		if (e.key !== 'Escape') return;
		e.stopPropagation();
		closeAsk();
		$('#anpAskOpen').focus();
	});
}

// ── wiring ──────────────────────────────────────────────────────────────────

function init() {
	renderExamples();
	initKeyPanel();
	initAsk();
	const form = $('#anpForm');
	const input = $('#anpPrompt');
	form.addEventListener('submit', (e) => {
		e.preventDefault();
		startGenerate(input.value);
	});
	input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			startGenerate(input.value);
		}
	});
	let searchTimer = 0;
	$('#anpSearchInput').addEventListener('input', (e) => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			state.galleryQuery = e.target.value.trim();
			loadGallery();
		}, 250);
	});
	$('#anpSearch').addEventListener('submit', (e) => e.preventDefault());
	$('#anpShare').addEventListener('click', openShare);
	$('#anpCopyLink').addEventListener('click', () => state.design?.url && copyText(state.design.url, 'Link copied'));
	$('#anpCopySpec').addEventListener('click', () => state.app && copyText(JSON.stringify(state.app.spec, null, 2), 'Spec copied as JSON'));
	for (const link of [$('#anpNew'), document.querySelector('.anp-back')]) {
		link.addEventListener('click', (e) => onInternalLink(e, '/anatomy'));
	}
	window.addEventListener('popstate', route);
	route();
}

init();
