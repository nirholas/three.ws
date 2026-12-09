// /m/<id>/use: the "Use it anywhere" studio. One Forge model, every place it
// can go, organised by destination: websites, social, phones, apps and docs,
// games and print. Every output is real: embed code that runs, share links that
// unfurl, and GIFs, MP4s, wallpapers, stickers, QR codes and USDZ files rendered
// in this browser from the model's own GLB (src/model-use/media.js).
//
// Real endpoints only:
//   GET  /api/forge-creation?id=     (the model; private ones need the manage token)
//   GET  /api/forge/:id/og           (server-rendered card image)
//   GET  /api/ar?src=                (QR target: Scene Viewer / Quick Look)
//   POST /api/forge/export-pptx      (via src/forge-powerpoint.js)
//   POST /api/readme-3d              (via src/readme-3d-copy.js)
//   GET  /api/forge/:id/model.stl    (via src/slicer-handoff.js)
//   POST /api/forge-keep             (pay-to-keep gate on file downloads, src/forge-keep.js)

import {
	DESTINATIONS,
	destinationFromHash,
	useModelIdFromPath,
	modelPageUrl,
	shareLinkUrl,
	modelImageUrl,
	arLaunchUrl,
	EMBED_BACKGROUNDS,
	DEFAULT_EMBED_OPTIONS,
	embedViewerUrl,
	responsiveIframeSnippet,
	reactSnippet,
	vueSnippet,
	svelteSnippet,
	r3fSnippet,
	aframeSnippet,
	SITE_BUILDERS,
	socialTargets,
	VIDEO_FORMATS,
	GIF_SIZES,
	BACKDROPS,
	WALLPAPER_SIZES,
	wallpaperForScreen,
	fileBase,
	markdownCard,
	emailSnippet,
	ENGINES,
} from './lib.js';
import { buildWebComponentSnippet, buildAgentThreeDSnippet, escEmbed as esc } from '../forge-embed-snippets.js';
import { creationName, creationAltText } from '../model-lib.js';
import { manageHeaders } from '../shared/forge-manage-tokens.js';
import { wireShareAnchor } from '../shared/share-targets.js';
import { beaconShareEvent } from '../shared/share-beacon.js';
import { setCanonical } from '../seo-meta.js';
import { saveBlob } from '../forge-powerpoint.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
	id: null,
	creation: null,
	name: '',
	glb: '', // what renders and embeds (web-optimised when there is one)
	original: '', // the original file (downloads)
	host: null, // media stage host, created on first render
	media: null, // the media module, loaded on first render
	embed: { ...DEFAULT_EMBED_OPTIONS, ratio: '16 / 9' },
	snippet: 'iframe',
	builder: SITE_BUILDERS[0].id,
	urls: [], // object URLs to revoke on unload
};

// ── small UI helpers ────────────────────────────────────────────────────────

let toastTimer = null;
function toast(msg, ms = 2600) {
	const el = $('#mu-toast');
	if (!el) return;
	el.textContent = msg;
	el.classList.add('is-on');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => el.classList.remove('is-on'), ms);
}

async function copyText(text, label = 'Copied') {
	try {
		await navigator.clipboard.writeText(text);
		toast(`${label} to clipboard`);
		return true;
	} catch {
		window.prompt('Copy this:', text);
		return false;
	}
}

function objectUrl(blob) {
	const url = URL.createObjectURL(blob);
	state.urls.push(url);
	return url;
}

function formatBytes(n) {
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
	return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Disable a button for the length of `work`, with a busy label. */
async function busy(btn, label, work) {
	if (btn.disabled) return;
	const original = btn.innerHTML;
	btn.disabled = true;
	btn.setAttribute('aria-busy', 'true');
	btn.textContent = label;
	try {
		return await work();
	} finally {
		btn.disabled = false;
		btn.removeAttribute('aria-busy');
		btn.innerHTML = original;
	}
}

async function media() {
	if (!state.media) state.media = await import('./media.js');
	if (!state.host) state.host = state.media.createStageHost(state.glb);
	return state.media;
}

function seg(name, options, current, labelKey = 'label') {
	return `<div class="mu-seg" role="radiogroup" aria-label="${esc(name)}">${options
		.map(
			(o) =>
				`<button type="button" role="radio" class="mu-seg-btn" data-value="${esc(o.id)}" aria-checked="${o.id === current ? 'true' : 'false'}">${esc(o[labelKey])}</button>`,
		)
		.join('')}</div>`;
}

/** Radio-group behaviour for a .mu-seg: click and arrow keys. */
function wireSeg(root, onChange) {
	const btns = $$('.mu-seg-btn', root);
	const select = (btn, focus) => {
		for (const b of btns) b.setAttribute('aria-checked', b === btn ? 'true' : 'false');
		for (const b of btns) b.tabIndex = b === btn ? 0 : -1;
		if (focus) btn.focus();
		onChange(btn.dataset.value);
	};
	btns.forEach((b, i) => {
		b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
		b.addEventListener('click', () => select(b, false));
		b.addEventListener('keydown', (e) => {
			const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
			if (!step) return;
			e.preventDefault();
			select(btns[(i + step + btns.length) % btns.length], true);
		});
	});
	if (!btns.some((b) => b.tabIndex === 0) && btns[0]) btns[0].tabIndex = 0;
}

function swatches(name, current) {
	return `<div class="mu-swatches" role="radiogroup" aria-label="${esc(name)}">${BACKDROPS.map(
		(b) =>
			`<button type="button" role="radio" class="mu-swatch" data-value="${b.id}" aria-checked="${b.id === current ? 'true' : 'false'}" aria-label="${esc(b.label)}" title="${esc(b.label)}" style="background:linear-gradient(180deg,${b.stops.join(',')})"></button>`,
	).join('')}</div>`;
}

function wireSwatches(root, onChange) {
	const btns = $$('.mu-swatch', root);
	btns.forEach((b, i) => {
		b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
		const pick = (focus) => {
			for (const x of btns) {
				x.setAttribute('aria-checked', x === b ? 'true' : 'false');
				x.tabIndex = x === b ? 0 : -1;
			}
			if (focus) b.focus();
			onChange(b.dataset.value);
		};
		b.addEventListener('click', () => pick(false));
		b.addEventListener('keydown', (e) => {
			const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
			if (!step) return;
			e.preventDefault();
			btns[(i + step + btns.length) % btns.length].click();
			btns[(i + step + btns.length) % btns.length].focus();
		});
	});
}

function toggle(id, label, checked, hint = '') {
	return `<label class="mu-toggle" for="${id}"><input type="checkbox" id="${id}"${checked ? ' checked' : ''} /><span class="mu-toggle-ui" aria-hidden="true"></span><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
}

/** A render job's progress line: a real fraction from the encoder loop. */
function progressMarkup(id) {
	return `<div class="mu-progress" id="${id}" hidden><div class="mu-progress-bar"><span></span></div><p class="mu-progress-label" aria-live="polite"></p></div>`;
}

function setProgress(el, frac, label) {
	if (!el) return;
	el.hidden = false;
	$('span', el).style.transform = `scaleX(${Math.max(0, Math.min(1, frac))})`;
	$('.mu-progress-label', el).textContent = label;
}

function shareTitle() {
	return `${state.name} in 3D`;
}

/** Download + (where the OS supports it) native share for a rendered file. */
function resultActions(host, blob, filename) {
	const file = new File([blob], filename, { type: blob.type });
	const canShare = state.media.canShareFile(file);
	host.innerHTML = `
		<div class="mu-result-actions">
			<button type="button" class="mu-btn mu-btn--primary" data-act="save">Download ${esc(filename.split('.').pop().toUpperCase())} · ${formatBytes(blob.size)}</button>
			${canShare ? '<button type="button" class="mu-btn" data-act="share">Share…</button>' : ''}
		</div>`;
	$('[data-act="save"]', host).addEventListener('click', () => {
		saveBlob(blob, filename);
		beaconShareEvent('creation_page', 'action');
	});
	$('[data-act="share"]', host)?.addEventListener('click', async () => {
		try {
			const r = await state.media.shareFile(file, { title: shareTitle(), url: modelPageUrl(state.id) });
			if (r === 'shared') beaconShareEvent('creation_page', 'action');
			if (r === 'unsupported') toast('Sharing files is not supported here. Download it instead.');
		} catch {
			toast('The share sheet could not open. Download the file instead.');
		}
	});
}

function renderFailure(err, fallback) {
	return String(err?.message || fallback);
}

// ── boot ────────────────────────────────────────────────────────────────────

async function boot() {
	state.id = useModelIdFromPath(location.pathname);
	if (!state.id) return renderMessage('missing', 'That link does not point at a model', 'Open a model from the gallery, then choose Use it anywhere.');
	setCanonical(`/m/${state.id}`);

	let body;
	try {
		const res = await fetch(`/api/forge-creation?id=${encodeURIComponent(state.id)}`, {
			credentials: 'include',
			headers: { ...manageHeaders(state.id) },
		});
		if (res.status === 404) return renderMessage('missing', 'This model is not available', 'It may be private, deleted, or still generating. Check the link or forge a new one.');
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		body = await res.json();
	} catch {
		return renderMessage('error', 'Could not load this model', 'Check your connection and try again.', true);
	}
	const c = body?.creation;
	if (!c || !(c.web_glb_url || c.glb_url)) {
		return renderMessage('missing', 'This model has no 3D file yet', 'It may still be generating. Come back in a minute, or open the model page.');
	}
	state.creation = c;
	state.name = creationName(c);
	state.glb = new URL(c.web_glb_url || c.glb_url, location.origin).href;
	state.original = new URL(c.glb_url || c.web_glb_url, location.origin).href;
	document.title = `Use ${state.name} anywhere · three.ws`;
	render();
}

function renderMessage(kind, title, detail, retry = false) {
	const shell = $('#mu-shell');
	shell.setAttribute('aria-busy', 'false');
	shell.innerHTML = `
		<section class="mu-message mu-message--${kind}" role="${kind === 'error' ? 'alert' : 'status'}">
			<h1>${esc(title)}</h1>
			<p>${esc(detail)}</p>
			<div class="mu-message-actions">
				${retry ? '<button type="button" class="mu-btn mu-btn--primary" id="mu-retry">Try again</button>' : ''}
				${state.id ? `<a class="mu-btn" href="/m/${esc(state.id)}">Open the model page</a>` : ''}
				<a class="mu-btn" href="/forge">Forge a model</a>
				<a class="mu-btn" href="/creations">Browse creations</a>
			</div>
		</section>`;
	$('#mu-retry')?.addEventListener('click', () => location.reload());
}

function render() {
	const c = state.creation;
	const shell = $('#mu-shell');
	shell.setAttribute('aria-busy', 'false');
	const active = destinationFromHash(location.hash);
	shell.innerHTML = `
		<a class="mu-back" href="/m/${esc(c.id)}">← Back to the model</a>
		<section class="mu-hero">
			<div class="mu-hero-stage">
				<model-viewer src="${esc(state.glb)}" alt="${esc(creationAltText(c))}" camera-controls auto-rotate
					rotation-per-second="18deg" interaction-prompt="none" shadow-intensity="1" exposure="1.05"
					tone-mapping="aces" environment-image="/environments/gallery/env.hdr"
					poster="${esc(modelImageUrl(c.id).replace('https://three.ws', ''))}"></model-viewer>
			</div>
			<div class="mu-hero-copy">
				<p class="mu-kicker">Use it anywhere</p>
				<h1 class="mu-title">${esc(state.name)}</h1>
				<p class="mu-lede">Put this model on your website, in a post, on your phone, in your slides and in your game. Everything below is ready to copy, download or share, made from the real model in your browser.</p>
				<div class="mu-hero-actions">
					<button type="button" class="mu-btn mu-btn--primary" id="mu-copy-link">Copy link</button>
					<button type="button" class="mu-btn" id="mu-share-link">Share…</button>
					<a class="mu-btn" href="${esc(arLaunchUrl(state.glb, state.name))}" id="mu-ar-direct">View in your room</a>
				</div>
				<p class="mu-hint" id="mu-link-hint">The link unfurls as a live 3D card in Discord, Slack, Notion and iMessage.</p>
			</div>
		</section>

		<nav class="mu-tabs" role="tablist" aria-label="Where to use it">
			${DESTINATIONS.map(
				(d) =>
					`<button type="button" role="tab" class="mu-tab" id="mu-tab-${d.id}" aria-controls="mu-panel-${d.id}" aria-selected="${d.id === active ? 'true' : 'false'}" tabindex="${d.id === active ? 0 : -1}" data-dest="${d.id}"><b>${esc(d.label)}</b><span>${esc(d.blurb)}</span></button>`,
			).join('')}
		</nav>

		${DESTINATIONS.map(
			(d) =>
				`<section class="mu-panel" role="tabpanel" id="mu-panel-${d.id}" aria-labelledby="mu-tab-${d.id}" tabindex="0"${d.id === active ? '' : ' hidden'}></section>`,
		).join('')}
	`;

	wireHero();
	wireTabs();
	renderWebsite($('#mu-panel-website'));
	renderSocial($('#mu-panel-social'));
	renderPhone($('#mu-panel-phone'));
	renderApps($('#mu-panel-apps'));
	renderGames($('#mu-panel-games'));
}

function wireHero() {
	const link = modelPageUrl(state.id);
	$('#mu-copy-link').addEventListener('click', () => {
		copyText(link, 'Link copied');
		beaconShareEvent('creation_page', 'action');
	});
	const shareBtn = $('#mu-share-link');
	if (!navigator.share) shareBtn.hidden = true;
	shareBtn.addEventListener('click', async () => {
		try {
			await navigator.share({ title: shareTitle(), text: `${state.name}, made in 3D on three.ws`, url: link });
			beaconShareEvent('creation_page', 'action');
		} catch (err) {
			if (err?.name !== 'AbortError') toast('The share sheet could not open. Copy the link instead.');
		}
	});
	// AR runs on phones and tablets; on a desktop the Phone tab's QR code is
	// the way in, so the direct launcher would only lead to a dead end.
	const touch = matchMedia('(pointer: coarse)').matches;
	if (!touch) $('#mu-ar-direct').hidden = true;
	else $('#mu-ar-direct').addEventListener('click', () => beaconShareEvent('ar', 'action'));
}

function wireTabs() {
	const tabs = $$('.mu-tab');
	const show = (id, focus) => {
		for (const t of tabs) {
			const on = t.dataset.dest === id;
			t.setAttribute('aria-selected', on ? 'true' : 'false');
			t.tabIndex = on ? 0 : -1;
			if (on && focus) t.focus();
		}
		for (const d of DESTINATIONS) $(`#mu-panel-${d.id}`).hidden = d.id !== id;
		history.replaceState(null, '', `#${id}`);
	};
	tabs.forEach((t, i) => {
		t.addEventListener('click', () => show(t.dataset.dest, false));
		t.addEventListener('keydown', (e) => {
			let next = null;
			if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
			else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
			else if (e.key === 'Home') next = tabs[0];
			else if (e.key === 'End') next = tabs[tabs.length - 1];
			if (!next) return;
			e.preventDefault();
			show(next.dataset.dest, true);
		});
	});
	addEventListener('hashchange', () => show(destinationFromHash(location.hash), false));
}

// ── Website ─────────────────────────────────────────────────────────────────

const SNIPPETS = [
	{ id: 'iframe', label: 'Embed code', note: 'Works on any site or builder that accepts HTML. No scripts on your page.' },
	{ id: 'model-viewer', label: '<model-viewer>', note: 'Inline in your own DOM, styled by your CSS. One script tag per page.' },
	{ id: 'agent-3d', label: '<agent-3d>', note: 'The three.ws web component in viewer mode.' },
	{ id: 'react', label: 'React / Next.js', note: 'Client component; model-viewer loads in the browser only.' },
	{ id: 'vue', label: 'Vue / Nuxt', note: 'Mark model-viewer as a custom element in your Vue config, as the comment shows.' },
	{ id: 'svelte', label: 'Svelte / SvelteKit', note: 'Imported in onMount so SSR never touches it.' },
	{ id: 'r3f', label: 'three.js / R3F', note: 'The raw GLB in your own React Three Fiber scene.' },
	{ id: 'aframe', label: 'A-Frame / WebXR', note: 'A spinning model in an A-Frame scene, VR-ready.' },
	{ id: 'link', label: 'Just a link', note: 'Paste it into Notion, Discord, Slack, Medium or WordPress: it embeds itself.' },
];

const EMBED_RATIOS = [
	{ id: '16 / 9', label: '16:9' },
	{ id: '1 / 1', label: 'Square' },
	{ id: '4 / 5', label: '4:5' },
];

function snippetFor(id) {
	const o = { ...state.embed, title: state.name };
	const sizeId = { '16 / 9': 'wide', '1 / 1': 'square', '4 / 5': 'portrait' }[o.ratio] || 'wide';
	switch (id) {
		case 'model-viewer':
			return buildWebComponentSnippet(state.glb, state.name, sizeId);
		case 'agent-3d':
			return buildAgentThreeDSnippet(state.glb, state.name, sizeId);
		case 'react':
			return reactSnippet(state.glb, o);
		case 'vue':
			return vueSnippet(state.glb, o);
		case 'svelte':
			return svelteSnippet(state.glb, o);
		case 'r3f':
			return r3fSnippet(state.glb);
		case 'aframe':
			return aframeSnippet(state.glb);
		case 'link':
			return shareLinkUrl(state.id);
		default:
			return responsiveIframeSnippet(state.glb, o);
	}
}

function renderWebsite(panel) {
	panel.innerHTML = `
		<div class="mu-grid mu-grid--embed">
			<article class="mu-card">
				<header class="mu-card-head"><h2>Live preview</h2><p>Exactly what visitors will see. Change it, and the code updates.</p></header>
				<div class="mu-embed-frame" id="mu-embed-frame" style="aspect-ratio:${state.embed.ratio}">
					<iframe id="mu-embed-iframe" title="Embed preview: ${esc(state.name)}" allow="xr-spatial-tracking; fullscreen" loading="lazy"></iframe>
				</div>
				<div class="mu-controls">
					<div class="mu-field"><span class="mu-label">Background</span>${seg('Background', EMBED_BACKGROUNDS, state.embed.bg)}</div>
					<div class="mu-field"><span class="mu-label">Shape</span>${seg('Shape', EMBED_RATIOS, state.embed.ratio)}</div>
					<div class="mu-field mu-field--toggles">
						${toggle('mu-opt-rotate', 'Auto-rotate', state.embed.rotate)}
						${toggle('mu-opt-ar', 'AR button on phones', state.embed.ar)}
						${toggle('mu-opt-brand', 'Forged on three.ws badge', state.embed.brand)}
					</div>
				</div>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>Code for your site</h2><p>Pick how your site is built.</p></header>
				<div class="mu-chips" role="tablist" aria-label="Snippet type">
					${SNIPPETS.map((s) => `<button type="button" role="tab" class="mu-chip" data-snippet="${s.id}" aria-selected="${s.id === state.snippet ? 'true' : 'false'}">${esc(s.label)}</button>`).join('')}
				</div>
				<p class="mu-note" id="mu-snippet-note"></p>
				<div class="mu-code">
					<pre><code id="mu-snippet-code"></code></pre>
					<button type="button" class="mu-btn mu-btn--primary mu-code-copy" id="mu-snippet-copy">Copy</button>
				</div>
			</article>
		</div>
		<article class="mu-card">
			<header class="mu-card-head"><h2>Site builders</h2><p>Step by step for the tools people build with.</p></header>
			<div class="mu-builders">
				<div class="mu-chips" role="tablist" aria-label="Site builder">
					${SITE_BUILDERS.map((b) => `<button type="button" role="tab" class="mu-chip" data-builder="${b.id}" aria-selected="${b.id === state.builder ? 'true' : 'false'}">${esc(b.name)}</button>`).join('')}
				</div>
				<div class="mu-builder-body" id="mu-builder-body" aria-live="polite"></div>
			</div>
		</article>`;

	const iframe = $('#mu-embed-iframe', panel);
	const frame = $('#mu-embed-frame', panel);
	const sync = () => {
		iframe.src = embedViewerUrl(state.glb, { ...state.embed, title: state.name }, location.origin);
		frame.style.aspectRatio = state.embed.ratio;
		frame.dataset.bg = state.embed.bg;
		const s = SNIPPETS.find((x) => x.id === state.snippet);
		$('#mu-snippet-note', panel).textContent = s.note;
		$('#mu-snippet-code', panel).textContent = snippetFor(state.snippet);
		renderBuilder();
	};
	const segs = $$('.mu-seg', panel);
	wireSeg(segs[0], (v) => {
		state.embed.bg = v;
		sync();
	});
	wireSeg(segs[1], (v) => {
		state.embed.ratio = v;
		sync();
	});
	for (const [id, key] of [
		['mu-opt-rotate', 'rotate'],
		['mu-opt-ar', 'ar'],
		['mu-opt-brand', 'brand'],
	]) {
		$(`#${id}`, panel).addEventListener('change', (e) => {
			state.embed[key] = e.target.checked;
			sync();
		});
	}
	for (const chip of $$('[data-snippet]', panel)) {
		chip.addEventListener('click', () => {
			state.snippet = chip.dataset.snippet;
			for (const c of $$('[data-snippet]', panel)) c.setAttribute('aria-selected', c === chip ? 'true' : 'false');
			sync();
		});
	}
	$('#mu-snippet-copy', panel).addEventListener('click', () => {
		copyText(snippetFor(state.snippet), state.snippet === 'link' ? 'Link copied' : 'Code copied');
		beaconShareEvent('creation_page', 'action');
	});
	for (const chip of $$('[data-builder]', panel)) {
		chip.addEventListener('click', () => {
			state.builder = chip.dataset.builder;
			for (const c of $$('[data-builder]', panel)) c.setAttribute('aria-selected', c === chip ? 'true' : 'false');
			renderBuilder();
		});
	}

	function renderBuilder() {
		const b = SITE_BUILDERS.find((x) => x.id === state.builder) || SITE_BUILDERS[0];
		const body = $('#mu-builder-body', panel);
		body.innerHTML = `
			<ol class="mu-steps">${b.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
			<div class="mu-builder-actions">
				<button type="button" class="mu-btn mu-btn--primary" data-copy-builder>${b.paste === 'link' ? 'Copy the link' : 'Copy the embed code'}</button>
				${b.link ? `<a class="mu-btn" href="${esc(b.link.href)}">${esc(b.link.label)}</a>` : ''}
			</div>`;
		$('[data-copy-builder]', body).addEventListener('click', () => {
			copyText(b.paste === 'link' ? shareLinkUrl(state.id) : snippetFor('iframe'), b.paste === 'link' ? 'Link copied' : 'Embed code copied');
			beaconShareEvent('creation_page', 'action');
		});
	}

	sync();
}

// ── Social ──────────────────────────────────────────────────────────────────

const POPUP_TARGETS = new Set(['x', 'linkedin', 'teams', 'facebook', 'reddit', 'bluesky', 'threads']);

function renderSocial(panel) {
	const v = { format: VIDEO_FORMATS[0].id, backdrop: 'midnight', watermark: true };
	const g = { size: GIF_SIZES[1].id, backdrop: 'midnight', transparent: false, watermark: true };
	panel.innerHTML = `
		<div class="mu-grid">
			<article class="mu-card">
				<header class="mu-card-head"><h2>Video</h2><p>A six-second 360° turntable, encoded as MP4 at the exact size each app wants.</p></header>
				<div class="mu-field"><span class="mu-label">Format</span>${seg('Video format', VIDEO_FORMATS, v.format)}<small class="mu-hint" id="mu-video-hint"></small></div>
				<div class="mu-field"><span class="mu-label">Backdrop</span>${swatches('Video backdrop', v.backdrop)}</div>
				<div class="mu-field mu-field--toggles">${toggle('mu-video-mark', 'Link caption', true, 'Keeps the way back to your model on reposts')}</div>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-video-go">Render video</button>
				${progressMarkup('mu-video-progress')}
				<div class="mu-output" id="mu-video-out"></div>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>GIF</h2><p>A seamless loop for chats, forums, Slack, Discord and GitHub. Transparent works as an animated sticker.</p></header>
				<div class="mu-field"><span class="mu-label">Size (px)</span>${seg('GIF size', GIF_SIZES, g.size)}</div>
				<div class="mu-field"><span class="mu-label">Backdrop</span>${swatches('GIF backdrop', g.backdrop)}</div>
				<div class="mu-field mu-field--toggles">
					${toggle('mu-gif-transparent', 'Transparent background', false)}
					${toggle('mu-gif-mark', 'Link caption', true)}
				</div>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-gif-go">Render GIF</button>
				${progressMarkup('mu-gif-progress')}
				<div class="mu-output" id="mu-gif-out"></div>
			</article>
		</div>
		<article class="mu-card">
			<header class="mu-card-head"><h2>Post it</h2><p>Every link opens a live 3D page with a rendered preview card. On a phone, render a video or GIF above and use Share to post the file itself.</p></header>
			<div class="mu-share-grid">
				${socialTargets({ id: state.id, title: state.name })
					.map((t) => `<a class="mu-share" data-target="${t.id}" href="${esc(t.href)}" target="_blank" rel="noopener noreferrer">${esc(t.label)}</a>`)
					.join('')}
			</div>
			<div class="mu-linkrow">
				<label class="mu-label" for="mu-share-url">Live-embed link</label>
				<div class="mu-inline-copy"><input id="mu-share-url" readonly value="${esc(shareLinkUrl(state.id))}" /><button type="button" class="mu-btn" data-copy="${esc(shareLinkUrl(state.id))}">Copy</button></div>
				<p class="mu-hint">Want your voice on it? <a href="/m/${esc(state.id)}#hero-clip">Make a hero clip</a> with captions and narration.</p>
			</div>
		</article>`;

	for (const a of $$('.mu-share', panel)) {
		if (POPUP_TARGETS.has(a.dataset.target)) wireShareAnchor(a, a.dataset.target, 'creation_page');
		else a.addEventListener('click', () => beaconShareEvent('creation_page', 'action'));
	}
	for (const b of $$('[data-copy]', panel)) b.addEventListener('click', () => copyText(b.dataset.copy, 'Link copied'));

	// Video
	const segs = $$('.mu-seg', panel);
	const sw = $$('.mu-swatches', panel);
	const videoHint = $('#mu-video-hint', panel);
	const syncHint = () => {
		const f = VIDEO_FORMATS.find((x) => x.id === v.format);
		videoHint.textContent = `${f.width}×${f.height} · ${f.hint}`;
	};
	syncHint();
	wireSeg(segs[0], (val) => {
		v.format = val;
		syncHint();
	});
	wireSwatches(sw[0], (val) => (v.backdrop = val));
	$('#mu-video-mark', panel).addEventListener('change', (e) => (v.watermark = e.target.checked));
	const videoBtn = $('#mu-video-go', panel);
	videoBtn.addEventListener('click', () =>
		busy(videoBtn, 'Rendering…', async () => {
			const out = $('#mu-video-out', panel);
			const prog = $('#mu-video-progress', panel);
			out.innerHTML = '';
			setProgress(prog, 0, 'Loading the model…');
			try {
				const m = await media();
				const f = VIDEO_FORMATS.find((x) => x.id === v.format);
				const blob = await m.renderVideo(state.host, {
					id: state.id,
					width: f.width,
					height: f.height,
					backdrop: v.backdrop,
					watermark: v.watermark,
					onProgress: (p) => setProgress(prog, p, `Encoding frames · ${Math.round(p * 100)}%`),
				});
				prog.hidden = true;
				const url = objectUrl(blob);
				out.innerHTML = `<video class="mu-preview mu-preview--${f.id}" src="${url}" autoplay muted loop playsinline controls aria-label="Rendered video of ${esc(state.name)}"></video><div class="mu-result"></div>`;
				resultActions($('.mu-result', out), blob, `${fileBase(state.name)}-${f.id}.mp4`);
			} catch (err) {
				prog.hidden = true;
				out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(renderFailure(err, 'The video could not be rendered. Try again.'))}</p>${err?.code === 'webcodecs' || err?.code === 'codec' ? '<button type="button" class="mu-btn" data-to-gif>Make a GIF instead</button>' : ''}</div>`;
				$('[data-to-gif]', out)?.addEventListener('click', () => $('#mu-gif-go', panel).click());
			}
		}),
	);

	// GIF
	wireSeg(segs[1], (val) => (g.size = val));
	wireSwatches(sw[1], (val) => (g.backdrop = val));
	const gifBackdrop = sw[1].closest('.mu-field');
	$('#mu-gif-transparent', panel).addEventListener('change', (e) => {
		g.transparent = e.target.checked;
		gifBackdrop.classList.toggle('is-off', g.transparent);
	});
	$('#mu-gif-mark', panel).addEventListener('change', (e) => (g.watermark = e.target.checked));
	const gifBtn = $('#mu-gif-go', panel);
	gifBtn.addEventListener('click', () =>
		busy(gifBtn, 'Rendering…', async () => {
			const out = $('#mu-gif-out', panel);
			const prog = $('#mu-gif-progress', panel);
			out.innerHTML = '';
			setProgress(prog, 0, 'Loading the model…');
			try {
				const m = await media();
				const px = GIF_SIZES.find((x) => x.id === g.size).px;
				const blob = await m.renderGif(state.host, {
					id: state.id,
					px,
					transparent: g.transparent,
					backdrop: g.backdrop,
					watermark: g.watermark,
					onProgress: (p) => setProgress(prog, p, `Painting frames · ${Math.round(p * 100)}%`),
				});
				prog.hidden = true;
				const url = objectUrl(blob);
				out.innerHTML = `<img loading="lazy" decoding="async" class="mu-preview mu-preview--square${g.transparent ? ' mu-checker' : ''}" src="${url}" width="${px}" height="${px}" alt="Animated GIF of ${esc(state.name)}" /><div class="mu-result"></div>`;
				resultActions($('.mu-result', out), blob, `${fileBase(state.name)}-${px}.gif`);
			} catch (err) {
				prog.hidden = true;
				out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(renderFailure(err, 'The GIF could not be rendered. Try again.'))}</p></div>`;
			}
		}),
	);
}

// ── Phone ───────────────────────────────────────────────────────────────────

const QR_MODES = [
	{ id: 'ar', label: 'Place it in AR' },
	{ id: 'page', label: 'Open on phone' },
];

function renderPhone(panel) {
	const screenSize = wallpaperForScreen(screen.width, screen.height, devicePixelRatio);
	const sizes = screenSize ? [screenSize, ...WALLPAPER_SIZES] : [...WALLPAPER_SIZES];
	const w = { size: sizes[0].id, backdrop: 'aurora', watermark: false };
	let qrMode = 'ar';
	panel.innerHTML = `
		<div class="mu-grid">
			<article class="mu-card">
				<header class="mu-card-head"><h2>Scan to see it in your room</h2><p>Point a phone camera at the code. Android opens Scene Viewer and iPhone opens Quick Look, no app needed.</p></header>
				${seg('QR code target', QR_MODES, qrMode)}
				<div class="mu-qr">
					<canvas id="mu-qr" width="240" height="240" role="img" aria-label="QR code"></canvas>
					<div class="mu-qr-side">
						<p class="mu-note" id="mu-qr-note"></p>
						<button type="button" class="mu-btn" id="mu-qr-svg">Download SVG</button>
						<button type="button" class="mu-btn" id="mu-qr-copy">Copy URL</button>
						<p class="mu-hint">Print it on packaging, a poster, a business card or a booth sign.</p>
					</div>
				</div>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>Wallpaper</h2><p>Rendered at your screen’s exact resolution, with room for the lock-screen clock.</p></header>
				<div class="mu-field"><label class="mu-label" for="mu-wall-size">Screen</label>
					<select id="mu-wall-size" class="mu-select">${sizes.map((s) => `<option value="${s.id}">${esc(s.label)} · ${s.width}×${s.height}</option>`).join('')}</select>
				</div>
				<div class="mu-field"><span class="mu-label">Backdrop</span>${swatches('Wallpaper backdrop', w.backdrop)}</div>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-wall-go">Render wallpaper</button>
				${progressMarkup('mu-wall-progress')}
				<div class="mu-output" id="mu-wall-out"></div>
			</article>
		</div>
		<div class="mu-grid">
			<article class="mu-card">
				<header class="mu-card-head"><h2>Sticker pack</h2><p>Four transparent 512×512 stickers from four angles, sized for WhatsApp (under 100 KB each) and Telegram.</p></header>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-stickers-go">Make stickers</button>
				${progressMarkup('mu-stickers-progress')}
				<div class="mu-output" id="mu-stickers-out"></div>
				<details class="mu-how">
					<summary>How to add them</summary>
					<ul>
						<li><b>Telegram:</b> message @Stickers, send /newpack, then upload each file as a document.</li>
						<li><b>WhatsApp:</b> a pack needs 3 or more stickers; import them with a sticker maker app, or send one as an image and long-press it to add.</li>
						<li><b>iMessage and Discord:</b> drag a sticker into the chat, or upload it under Server Settings, Stickers.</li>
						<li>Want it animated? Render a transparent GIF in the Social tab.</li>
					</ul>
				</details>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>iPhone and iPad file (USDZ)</h2><p>Opens in Quick Look from Files, Messages, Mail and Notes, and drops into Keynote and Reality Composer Pro.</p></header>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-usdz-go">Download USDZ</button>
				<p class="mu-hint">Converted from the model in your browser. Large models take a few seconds.</p>
				<div class="mu-output" id="mu-usdz-out"></div>
			</article>
		</div>`;

	// QR
	const qrCanvas = $('#mu-qr', panel);
	const qrUrl = () => (qrMode === 'ar' ? arLaunchUrl(state.glb, state.name) : modelPageUrl(state.id));
	const drawQr = async () => {
		const m = await media();
		await m.drawQr(qrCanvas, qrUrl(), 240);
		qrCanvas.setAttribute('aria-label', qrMode === 'ar' ? `QR code that opens ${state.name} in AR` : `QR code that opens the ${state.name} page`);
		$('#mu-qr-note', panel).textContent =
			qrMode === 'ar' ? 'Scanning drops the model straight into the camera view, life size.' : 'Scanning opens the interactive 3D page with every option on it.';
	};
	wireSeg($('.mu-seg', panel), (val) => {
		qrMode = val;
		drawQr().catch(() => toast('The QR code could not be drawn. Reload to try again.'));
	});
	drawQr().catch(() => toast('The QR code could not be drawn. Reload to try again.'));
	$('#mu-qr-svg', panel).addEventListener('click', async () => {
		const m = await media();
		saveBlob(await m.qrSvgBlob(qrUrl()), `${fileBase(state.name)}-${qrMode === 'ar' ? 'ar' : 'link'}-qr.svg`);
	});
	$('#mu-qr-copy', panel).addEventListener('click', () => copyText(qrUrl(), 'URL copied'));

	// Wallpaper
	$('#mu-wall-size', panel).addEventListener('change', (e) => (w.size = e.target.value));
	wireSwatches($('.mu-swatches', panel), (val) => (w.backdrop = val));
	const wallBtn = $('#mu-wall-go', panel);
	wallBtn.addEventListener('click', () =>
		busy(wallBtn, 'Rendering…', async () => {
			const out = $('#mu-wall-out', panel);
			const prog = $('#mu-wall-progress', panel);
			out.innerHTML = '';
			setProgress(prog, 0.1, 'Loading the model…');
			try {
				const m = await media();
				const s = sizes.find((x) => x.id === w.size);
				const blob = await m.renderWallpaper(state.host, { id: state.id, width: s.width, height: s.height, backdrop: w.backdrop });
				prog.hidden = true;
				const portrait = s.height > s.width;
				out.innerHTML = `<img loading="lazy" decoding="async" class="mu-preview ${portrait ? 'mu-preview--phone' : 'mu-preview--wide'}" src="${objectUrl(blob)}" alt="Wallpaper of ${esc(state.name)}" /><div class="mu-result"></div><p class="mu-hint">${portrait ? 'On iPhone: save it to Photos, then Share, Use as Wallpaper. On Android: open it in Photos, then Use as, Wallpaper.' : 'Set it from your desktop settings, or right-click the downloaded file.'}</p>`;
				resultActions($('.mu-result', out), blob, `${fileBase(state.name)}-wallpaper-${s.width}x${s.height}.png`);
			} catch (err) {
				prog.hidden = true;
				out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(renderFailure(err, 'The wallpaper could not be rendered. Try a smaller size.'))}</p></div>`;
			}
		}),
	);

	// Stickers
	const stickerBtn = $('#mu-stickers-go', panel);
	stickerBtn.addEventListener('click', () =>
		busy(stickerBtn, 'Rendering…', async () => {
			const out = $('#mu-stickers-out', panel);
			const prog = $('#mu-stickers-progress', panel);
			out.innerHTML = '';
			setProgress(prog, 0, 'Loading the model…');
			try {
				const m = await media();
				const stickers = await m.renderStickers(state.host, {
					onProgress: (p) => setProgress(prog, p, `Rendering angles · ${Math.round(p * 100)}%`),
				});
				state.urls.push(...stickers.map((s) => s.url));
				prog.hidden = true;
				const base = fileBase(state.name);
				out.innerHTML = `
					<div class="mu-stickers">${stickers
						.map(
							(s, i) =>
								`<figure class="mu-sticker mu-checker"><img loading="lazy" decoding="async" src="${s.url}" width="512" height="512" alt="${esc(state.name)} sticker, ${esc(s.label)}" /><figcaption>${esc(s.label)} · ${s.ext.toUpperCase()} ${formatBytes(s.blob.size)}${s.fits ? '' : ' (over the WhatsApp limit)'}<button type="button" class="mu-btn mu-btn--sm" data-sticker="${i}">Save</button></figcaption></figure>`,
						)
						.join('')}</div>
					<div class="mu-result-actions"><button type="button" class="mu-btn mu-btn--primary" id="mu-stickers-zip">Download pack (.zip)</button></div>
					${stickers[0]?.ext === 'png' ? '<p class="mu-hint">This browser cannot encode WebP, so these are PNG: fine for Telegram and iMessage. Open the page in Chrome for WhatsApp-ready WebP.</p>' : ''}`;
				for (const b of $$('[data-sticker]', out)) {
					b.addEventListener('click', () => {
						const s = stickers[Number(b.dataset.sticker)];
						saveBlob(s.blob, `${base}-${s.id}.${s.ext}`);
					});
				}
				$('#mu-stickers-zip', out).addEventListener('click', async () => {
					saveBlob(await m.stickerPackZip(stickers, state.name), `${base}-stickers.zip`);
					beaconShareEvent('creation_page', 'action');
				});
			} catch (err) {
				prog.hidden = true;
				out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(renderFailure(err, 'The stickers could not be rendered. Try again.'))}</p></div>`;
			}
		}),
	);

	// USDZ (a copy of the model file, so it goes through the same pay-to-keep
	// gate as Download GLB on the model page).
	const usdzBtn = $('#mu-usdz-go', panel);
	usdzBtn.addEventListener('click', () =>
		busy(usdzBtn, 'Converting…', async () => {
			const out = $('#mu-usdz-out', panel);
			out.innerHTML = '';
			try {
				const { ensureKept } = await import('../forge-keep.js');
				const keep = await ensureKept(state.id, { headers: manageHeaders(state.id) });
				if (!keep.ok) {
					out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(keep.message)}</p></div>`;
					return;
				}
				const m = await media();
				const blob = await m.buildUsdz(state.original);
				saveBlob(blob, `${fileBase(state.name)}.usdz`);
				out.innerHTML = `<p class="mu-success" role="status">Saved ${esc(fileBase(state.name))}.usdz · ${formatBytes(blob.size)}</p>`;
			} catch (err) {
				out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(renderFailure(err, 'The USDZ could not be built. Try again.'))}</p></div>`;
			}
		}),
	);
}

// ── Apps & docs ─────────────────────────────────────────────────────────────

function renderApps(panel) {
	const md = markdownCard({ id: state.id, title: state.name });
	const email = emailSnippet({ id: state.id, title: state.name });
	panel.innerHTML = `
		<div class="mu-grid mu-grid--three">
			<article class="mu-card">
				<header class="mu-card-head"><h2>PowerPoint</h2><p>A slide with the model as a real 3D object you drag to rotate, in PowerPoint and Keynote.</p></header>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-pptx">Download slide (.pptx)</button>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>GitHub README</h2><p>GitHub renders STL blocks as interactive 3D. This copies a block sized for READMEs, issues and PRs.</p></header>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" id="mu-readme">Copy for GitHub</button>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>Notion, Medium, Slack</h2><p>Paste the link: it unfurls as a live viewer through oEmbed. In Notion, choose Embed link.</p></header>
				<button type="button" class="mu-btn mu-btn--primary mu-btn--wide" data-copy="${esc(shareLinkUrl(state.id))}">Copy the link</button>
			</article>
		</div>
		<div class="mu-grid">
			<article class="mu-card">
				<header class="mu-card-head"><h2>Markdown card</h2><p>For docs sites, Discord, Reddit and any Markdown: the rendered image, linking to the live model.</p></header>
				<div class="mu-code mu-code--short"><pre><code>${esc(md)}</code></pre><button type="button" class="mu-btn mu-btn--primary mu-code-copy" data-copy-md>Copy</button></div>
				<img class="mu-card-img" src="${esc(modelImageUrl(state.id).replace('https://three.ws', ''))}" alt="Preview card for ${esc(state.name)}" loading="lazy" />
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>Email and newsletters</h2><p>Email runs no scripts, so the model travels as its image and opens in 3D on click. Works in Gmail, Outlook, Substack and Mailchimp.</p></header>
				<div class="mu-code mu-code--short"><pre><code>${esc(email)}</code></pre><button type="button" class="mu-btn mu-btn--primary mu-code-copy" data-copy-email>Copy HTML</button></div>
				<div class="mu-email-preview">${email}</div>
				<a class="mu-btn" href="${esc(modelImageUrl(state.id).replace('https://three.ws', ''))}" download="${esc(fileBase(state.name))}.png">Download the image</a>
			</article>
		</div>`;

	for (const b of $$('[data-copy]', panel)) b.addEventListener('click', () => copyText(b.dataset.copy, 'Link copied'));
	$('[data-copy-md]', panel).addEventListener('click', () => copyText(md, 'Markdown copied'));
	$('[data-copy-email]', panel).addEventListener('click', () => copyText(email, 'HTML copied'));

	const pptx = $('#mu-pptx', panel);
	pptx.addEventListener('click', () =>
		busy(pptx, 'Building slide…', async () => {
			try {
				const { downloadPptx } = await import('../forge-powerpoint.js');
				const { filename } = await downloadPptx(state.id);
				toast(`Saved ${filename}. Open it and drag the model to rotate it.`, 5000);
			} catch (err) {
				toast(renderFailure(err, 'Could not build the slide. Try again.'), 8000);
			}
		}),
	);
	const readme = $('#mu-readme', panel);
	readme.addEventListener('click', () =>
		busy(readme, 'Converting…', async () => {
			try {
				const { copyReadme3d, describeResult } = await import('../readme-3d-copy.js');
				toast(describeResult(await copyReadme3d(state.original, { name: fileBase(state.name) })), 5000);
			} catch (err) {
				toast(renderFailure(err, 'Could not convert this model. Try again.'), 8000);
			}
		}),
	);
}

// ── Games & print ───────────────────────────────────────────────────────────

function renderGames(panel) {
	panel.innerHTML = `
		<div class="mu-grid">
			<article class="mu-card">
				<header class="mu-card-head"><h2>The model file</h2><p>glTF binary (.glb) with its PBR textures. Every engine and 3D tool below imports it.</p></header>
				<div class="mu-result-actions">
					<button type="button" class="mu-btn mu-btn--primary" id="mu-glb">Download GLB</button>
					<button type="button" class="mu-btn" id="mu-minecraft">Minecraft: Bedrock</button>
				</div>
				<div class="mu-output" id="mu-glb-out"></div>
				<div class="mu-engines">
					${ENGINES.map(
						(e) =>
							`<details class="mu-how"><summary>${esc(e.name)}</summary><ol class="mu-steps">${e.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></details>`,
					).join('')}
				</div>
			</article>
			<article class="mu-card">
				<header class="mu-card-head"><h2>3D print it</h2><p>Print-ready STL or 3MF, Z-up and in millimetres, or straight into your slicer.</p></header>
				<div id="mu-slicer"></div>
				<a class="mu-btn" href="/materialize?creation=${esc(state.id)}">Order a real print, shipped to you</a>
			</article>
		</div>`;

	const glbBtn = $('#mu-glb', panel);
	glbBtn.addEventListener('click', () =>
		busy(glbBtn, 'Preparing…', async () => {
			const out = $('#mu-glb-out', panel);
			out.innerHTML = '';
			try {
				const { releaseDownload } = await import('../forge-keep.js');
				const r = await releaseDownload({
					creationId: state.id,
					url: state.original,
					filename: `${fileBase(state.name)}.glb`,
					headers: manageHeaders(state.id),
				});
				if (!r.ok) out.innerHTML = `<div class="mu-error" role="alert"><p>${esc(r.message)}</p></div>`;
			} catch {
				out.innerHTML = '<div class="mu-error" role="alert"><p>Could not start the download. Check your connection and try again.</p></div>';
			}
		}),
	);
	const mc = $('#mu-minecraft', panel);
	mc.addEventListener('click', async () => {
		try {
			const { openMinecraftPanel } = await import('../forge-minecraft.js');
			openMinecraftPanel({ creationId: state.id, glbUrl: state.original, returnFocus: mc });
		} catch {
			toast('The Minecraft exporter could not load. Reload and try again.');
		}
	});
	import('../slicer-handoff.js')
		.then(({ renderSlicerHandoff }) => renderSlicerHandoff($('#mu-slicer', panel), { creationId: state.id, origin: location.origin }))
		.catch(() => {
			$('#mu-slicer', panel).innerHTML = '<p class="mu-error" role="alert">The print tools could not load. Reload to try again.</p>';
		});
}

// Free the WebGL context when leaving. A page kept in the back-forward cache
// keeps its previews (their object URLs) and rebuilds the stage on next use.
addEventListener('pagehide', (e) => {
	state.host?.dispose();
	state.host = null;
	if (!e.persisted) for (const u of state.urls) URL.revokeObjectURL(u);
});

boot();
