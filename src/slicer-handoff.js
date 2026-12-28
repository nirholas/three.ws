// "Send to printer": hand a model to a desktop slicer.
//
// Adapted from Modly (https://github.com/lightningpixel/modly), MIT License,
// Copyright (c) 2026 Lightning Pixel. Modly's orcaSlicerLink.ts established the
// contract this follows: OrcaSlicer registers `orcaslicer://open?file=<url>`,
// downloads the http(s) URL it is given, and picks the importer from the URL's
// FINAL path segment, so the file URL must end in a literal `model.stl` with no
// query string and must be percent-encoded as a whole.
//
// Each link was checked against the app's own source or docs before it was
// offered (2026-12-27). `format` is the file the app is sent, because not every
// app opens an STL from a link:
//   OrcaSlicer      orcaslicer://open?file=<url>         any https host
//   Bambu Studio    bambustudio://open?file=<url>        3MF only, any host after
//                   its "not from a trusted site" prompt. The Mac app registers
//                   only bambustudioopen://<url>
//   UltiMaker Cura  cura://open?file=<url>
//   Creality Print  crealityprintlink://open?file=<url>
//   Elegoo Slicer   elegooslicer://open?file=<url>       opened as a project, so 3MF
//   Snapmaker Orca  snapmaker-orca://open?file=<url>
//   Flash Studio    orcaflashforge://open?file=<url>     (Orca-Flashforge 1.7.15)
//   PreForm         preform://open?file=<url>            developer.formlabs.com,
//                   https only, version 3.66 or newer, Windows and Mac
//   Lychee Slicer   lycheeslicer://open/<url>            closed source: the form
//                   Manyfold ships
//   xTool Studio    no documented link, so not listed
//   PrusaSlicer     only opens printables.com and thingiverse.com URLs, so it is
//                   not listed: the STL download is the honest path there
//
// The file itself is served by api/slicer/model.js: Z-up, millimetres, on the
// bed. A browser cannot tell whether a custom scheme has a handler, so the
// handoff watches for the page losing focus (which is what happens when the OS
// switches to the slicer) and, if nothing happens, offers the download and the
// install links instead of leaving the user looking at a button that did nothing.
//
// Multi-color: for a printer with an AMS or MMU the panel can ask for the model
// split into 2 to 8 filaments, or matched to the spools the user actually owns.
// Both slicer buttons then receive a painted 3MF (every triangle already
// assigned to a filament), and the panel shows which color goes in which slot,
// read from the x-slicer-filaments header of the very file the slicer gets.

import { sizeSegmentMm } from './print-units.js';
import { mountPrintSizeField, printSizeFieldHtml } from './print-size-field.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GLB_ID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.web)?\.glb(?:$|[?#])/i;

export const SLICERS = Object.freeze(
	Object.fromEntries(
		[
			{ id: 'orca', name: 'OrcaSlicer', scheme: 'orcaslicer', install: 'https://github.com/SoftFever/OrcaSlicer/releases/latest' },
			{
				id: 'bambu',
				name: 'Bambu Studio',
				scheme: 'bambustudio',
				format: '3mf',
				link: (file, mac) => (mac ? `bambustudioopen://${file}` : `bambustudio://open?file=${file}`),
				install: 'https://bambulab.com/en/download/studio',
			},
			{ id: 'cura', name: 'UltiMaker Cura', scheme: 'cura', install: 'https://ultimaker.com/software/ultimaker-cura/' },
			{ id: 'creality', name: 'Creality Print', scheme: 'crealityprintlink', install: 'https://github.com/CrealityOfficial/CrealityPrint/releases/latest' },
			{ id: 'elegoo', name: 'Elegoo Slicer', scheme: 'elegooslicer', format: '3mf', install: 'https://github.com/ELEGOO-3D/ElegooSlicer/releases/latest' },
			{ id: 'snapmaker', name: 'Snapmaker Orca', scheme: 'snapmaker-orca', install: 'https://github.com/Snapmaker/OrcaSlicer/releases/latest' },
			{ id: 'flash', name: 'Flash Studio', scheme: 'orcaflashforge', install: 'https://github.com/FlashForge/Orca-Flashforge/releases/latest' },
			{
				id: 'lychee',
				name: 'Lychee Slicer',
				scheme: 'lycheeslicer',
				link: (file) => `lycheeslicer://open/${file}`,
				install: 'https://lychee.co/',
			},
			{ id: 'preform', name: 'PreForm', scheme: 'preform', install: 'https://formlabs.com/software/preform/' },
		].map((s) => [s.id, Object.freeze({ format: 'stl', ...s })]),
	),
);

// What to know when an app does not open.
const HINTS = {
	bambu: 'If it asks about an untrusted site, choose Yes.',
	lychee: 'If it asks where to save the file, keep the .stl ending.',
	preform: 'It needs version 3.66 or newer.',
};

export const PRUSA_NOTE =
	'PrusaSlicer only opens links from Printables and Thingiverse, so download the STL and open it from PrusaSlicer instead.';

/** The creation id embedded in a forge storage URL (`.../<uuid>.glb` or `.web.glb`), or null. */
export function creationIdFromGlbUrl(url) {
	const match = GLB_ID_RE.exec(String(url || ''));
	return match ? match[1].toLowerCase() : null;
}

export const MIN_FILAMENTS = 2;
export const MAX_FILAMENTS = 8;

/**
 * The URL path segment for a filament request: `4color` for a count, or the
 * spool colors as dash-joined hex. Null for a single-color file.
 *
 * @param {number|string[]|null|undefined} filaments
 */
export function filamentPathSegment(filaments) {
	if (filaments === null || filaments === undefined || filaments === 1 || filaments === '') return null;
	if (Array.isArray(filaments)) {
		const hex = filaments.map((c) => String(c).replace(/^#/, '').toLowerCase());
		if (hex.length < MIN_FILAMENTS || hex.length > MAX_FILAMENTS || !hex.every((h) => /^[0-9a-f]{6}$/.test(h))) {
			// i18n-exempt: for developers
			throw new TypeError(`a spool palette is ${MIN_FILAMENTS} to ${MAX_FILAMENTS} hex colors`);
		}
		// i18n-exempt: for developers
		if (new Set(hex).size !== hex.length) throw new TypeError('spool colors must be distinct');
		return hex.join('-');
	}
	const n = Number(filaments);
	if (!Number.isInteger(n) || n < MIN_FILAMENTS || n > MAX_FILAMENTS) {
		// i18n-exempt: for developers
		throw new TypeError(`filaments must be ${MIN_FILAMENTS} to ${MAX_FILAMENTS}`);
	}
	return `${n}color`;
}

/**
 * The print-ready file URL for a creation. Path only, ending in `model.<ext>`,
 * because slicers name and parse the download from the last path segment.
 *
 * @param {string} origin  e.g. https://three.ws
 * @param {string} id      creation UUID
 * @param {{ format?: 'stl'|'3mf', sizeMm?: number|null, filaments?: number|string[]|null }} [opts]
 *   `filaments` (3MF only) asks for the multi-color split: a count, or spool colors.
 */
export function slicerModelUrl(origin, id, { format = 'stl', sizeMm = null, filaments = null } = {}) {
	// i18n-exempt: for developers
	if (!UUID_RE.test(String(id || ''))) throw new TypeError('slicerModelUrl needs a creation UUID');
	// i18n-exempt: for developers
	if (format !== 'stl' && format !== '3mf') throw new TypeError('format must be stl or 3mf');
	const base = String(origin || '').replace(/\/+$/, '');
	// A tenth of a millimetre, the precision the route accepts, so a size picked
	// in inches reaches the slicer as picked (2 in is 50.8 mm, not 51).
	const size = sizeMm ? `${sizeSegmentMm(sizeMm)}mm/` : '';
	const segment = filamentPathSegment(filaments);
	// i18n-exempt: for developers
	if (segment && format !== '3mf') throw new TypeError('a filament split is a 3mf file');
	return `${base}/api/slicer/${String(id).toLowerCase()}/${size}${segment ? `${segment}/` : ''}model.${format}`;
}

/**
 * Read the `x-slicer-filaments` header (`HEX:share,HEX:share`, slot order).
 *
 * @returns {Array<{ slot: number, hex: string, share: number }>}
 */
export function parseFilamentHeader(value) {
	if (!value) return [];
	return String(value)
		.split(',')
		.map((part, i) => {
			const [hex, share] = part.split(':');
			return { slot: i + 1, hex: String(hex || '').toUpperCase(), share: Number(share) };
		})
		.filter((f) => /^[0-9A-F]{6}$/.test(f.hex) && Number.isFinite(f.share));
}

/** The deep link that asks `slicer` to download and import `fileUrl`. `mac` matters to Bambu Studio only. */
export function buildSlicerLink(slicer, fileUrl, { mac = false } = {}) {
	const s = typeof slicer === 'string' ? SLICERS[slicer] : slicer;
	// i18n-exempt: for developers
	if (!s?.scheme) throw new TypeError(`unknown slicer: ${slicer}`);
	const url = String(fileUrl || '');
	// i18n-exempt: for developers
	if (!/^https?:\/\//i.test(url)) throw new TypeError('slicers can only download http(s) URLs');
	// i18n-exempt: for developers
	if (/[?#]/.test(url)) throw new TypeError('slicer file URLs must not carry a query string or fragment');
	const file = encodeURIComponent(url);
	return s.link ? s.link(file, mac) : `${s.scheme}://open?file=${file}`;
}

// How long the page waits for the OS to switch to the slicer before it offers
// the fallback. Long enough for a cold app launch to steal focus on a slow
// machine, short enough that the help appears while the user is still looking.
const HANDOFF_WINDOW_MS = 2500;

/**
 * Fire a slicer deep link. Resolves to true when the page lost focus (the
 * slicer, or the browser's "open this app?" prompt, took over) and false when
 * nothing happened in the window, which almost always means no app is
 * registered for the scheme.
 */
export function openInSlicer(slicer, fileUrl) {
	const link = buildSlicerLink(slicer, fileUrl, { mac: isMac() });
	return new Promise((resolve) => {
		let settled = false;
		const finish = (opened) => {
			if (settled) return;
			settled = true;
			window.removeEventListener('blur', onBlur);
			document.removeEventListener('visibilitychange', onHide);
			clearTimeout(timer);
			resolve(opened);
		};
		const onBlur = () => finish(true);
		const onHide = () => {
			if (document.visibilityState === 'hidden') finish(true);
		};
		window.addEventListener('blur', onBlur);
		document.addEventListener('visibilitychange', onHide);
		const timer = setTimeout(() => finish(false), HANDOFF_WINDOW_MS);
		const a = document.createElement('a');
		a.href = link;
		a.rel = 'noopener';
		document.body.appendChild(a);
		a.click();
		a.remove();
	});
}

const COLOR_MODES = [
	['1', 'Single color'],
	...Array.from({ length: MAX_FILAMENTS - 1 }, (_, i) => [String(i + 2), `${i + 2} filaments (auto colors)`]),
	['spools', 'Match my spools'],
];

// Starting spools for "Match my spools": a common two-spool AMS load.
const DEFAULT_SPOOLS = ['#1b2a6b', '#c0392b'];

function injectStyles() {
	if (document.getElementById('slicer-handoff-styles')) return;
	const style = document.createElement('style');
	style.id = 'slicer-handoff-styles';
	style.textContent = `
		.sh { display: flex; flex-direction: column; gap: var(--space-sm, 0.6rem); }
		.sh-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-sm, 0.6rem); }
		.sh-btn {
			display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer; text-decoration: none;
			background: var(--surface-1, #16161d); color: var(--ink, #eee); border: 1px solid var(--stroke, rgba(255,255,255,0.12));
			border-radius: var(--radius-md, 8px); padding: 0.5rem 0.85rem; font: inherit; font-size: var(--text-sm, 0.85rem);
			transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease;
		}
		.sh-btn:hover { border-color: var(--stroke-strong, rgba(255,255,255,0.24)); background: var(--surface-2, rgba(255,255,255,0.06)); }
		.sh-btn:active { transform: translateY(1px); }
		.sh-btn:focus-visible, .sh-size:focus-visible, .sh-help a:focus-visible, .sh-spool input:focus-visible, .sh-spool-x:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.sh-btn:disabled, .sh-btn[aria-disabled='true'] { opacity: 0.5; cursor: not-allowed; }
		.sh-spools { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; }
		.sh-spools[hidden] { display: none; }
		.sh-spool {
			display: inline-flex; align-items: center; gap: 0.2rem; padding: 0.15rem 0.2rem 0.15rem 0.35rem;
			border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px); background: var(--surface-1, #16161d);
			font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999);
		}
		.sh-spool input { width: 1.8rem; height: 1.5rem; padding: 0; border: 0; background: none; cursor: pointer; }
		.sh-spool input:hover { filter: brightness(1.15); }
		.sh-spool-x {
			border: 0; background: none; color: var(--ink-dim, #999); cursor: pointer; font: inherit; line-height: 1;
			padding: 0.2rem 0.35rem; border-radius: var(--radius-sm, 6px);
		}
		.sh-spool-x:hover { color: var(--ink, #eee); background: var(--surface-2, rgba(255,255,255,0.06)); }
		.sh-spool-x:active { transform: translateY(1px); }
		.sh-slots { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0; padding: 0; list-style: none; }
		.sh-slots[hidden] { display: none; }
		.sh-slot {
			display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.55rem;
			border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px);
			font-size: var(--text-xs, 0.78rem); color: var(--ink, #eee); font-variant-numeric: tabular-nums;
		}
		.sh-slot i { width: 0.9rem; height: 0.9rem; border-radius: 50%; border: 1px solid rgba(255,255,255,0.25); flex: none; }
		.sh-slot b { font-weight: 600; }
		.sh-slot.is-skeleton { width: 7.5rem; height: 1.7rem; background: linear-gradient(90deg, var(--surface-1, #16161d), var(--surface-2, rgba(255,255,255,0.08)), var(--surface-1, #16161d)); background-size: 200% 100%; animation: sh-shimmer 1.2s linear infinite; }
		.sh-slot.is-empty { color: var(--ink-dim, #999); }
		@keyframes sh-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
		.sh-btn[aria-busy='true'] { opacity: 0.6; cursor: progress; }
		.sh-btn.is-primary { background: var(--accent, #7c6cff); border-color: var(--accent, #7c6cff); color: var(--bg-0, #0a0a0a); font-weight: 600; }
		.sh-size {
			background: var(--surface-1, #16161d); border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px);
			color: var(--ink, #eee); font: inherit; font-size: var(--text-sm, 0.85rem); padding: 0.45rem 0.6rem;
		}
		.sh-note { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); line-height: 1.5; }
		.sh-help {
			margin: 0; padding: 0.7rem 0.85rem; border-radius: var(--radius-md, 8px); line-height: 1.5;
			border: 1px solid var(--stroke, rgba(255,255,255,0.12)); background: var(--surface-1, #16161d);
			font-size: var(--text-xs, 0.78rem); color: var(--ink, #eee);
			animation: sh-in 0.18s ease;
		}
		.sh-help[hidden] { display: none; }
		.sh-help a { color: var(--accent, #7c6cff); }
		.sp { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-sm, 0.6rem); }
		.sp > .export-item { width: 100%; }
		.sp > .sh-btn { background: var(--accent, #7c6cff); border-color: var(--accent, #7c6cff); color: var(--bg-0, #0a0a0a); font-weight: 600; }
		.sp-menu {
			position: fixed; inset: auto; width: 260px; max-width: calc(100vw - 16px); margin: 0; padding: 0.35rem; box-sizing: border-box; overflow-y: auto;
			background: var(--surface-1, #16161d); background-color: color-mix(in srgb, var(--ink, #eee) 7%, var(--bg-0, #0a0a0a)); color: var(--ink, #eee);
			border: 1px solid var(--stroke-strong, rgba(255,255,255,0.24)); border-radius: var(--radius-md, 8px); box-shadow: 0 12px 32px rgba(0,0,0,0.35);
		}
		.sp-item {
			display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; width: 100%; min-height: 40px; box-sizing: border-box; padding: 0 0.7rem;
			border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; font-size: 0.9rem; text-align: left; text-decoration: none; cursor: pointer;
		}
		.sp-item:hover, .sp-item:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); outline: none; }
		.sp-item:focus-visible { box-shadow: inset 0 0 0 2px var(--accent, #7c6cff); }
		.sp-item small { font-size: 0.75rem; opacity: 0.7; }
		.sp-menu hr { margin: 0.35rem 0; border: 0; border-top: 1px solid var(--stroke, rgba(255,255,255,0.12)); }
		@keyframes sh-in { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
		@media (prefers-reduced-motion: reduce) { .sh-help, .sh-slot.is-skeleton { animation: none; } }
	`;
	document.head.appendChild(style);
}

function esc(s) {
	return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/**
 * Explain a deep link that did nothing, with the file one click away. Shared by
 * the model page block and the forge export menu so both say the same thing.
 */
export function missedHandoffHtml(slicer, fileUrl) {
	const s = typeof slicer === 'string' ? SLICERS[slicer] : slicer;
	const kind = /\.3mf$/i.test(String(fileUrl)) ? '3MF' : 'STL';
	return `${esc(s.name)} did not open. If it is not installed, <a href="${esc(s.install)}" target="_blank" rel="noopener">get ${esc(s.name)}</a>, or <a href="${esc(fileUrl)}" download>download the ${kind}</a> and drag it into any slicer.${HINTS[s.id] ? ` ${HINTS[s.id]}` : ''}`;
}

const LAST_SLICER_KEY = 'threews_slicer';

const isMac = () => /Macintosh/.test(navigator.userAgent);

/** The slicers that exist for this computer, the one used last first. */
function slicerChoices() {
	let last = null;
	try {
		last = localStorage.getItem(LAST_SLICER_KEY);
	} catch {
		/* storage blocked: plain order */
	}
	const list = Object.values(SLICERS).filter((s) => s.id !== 'preform' || /Windows|Macintosh/.test(navigator.userAgent));
	return list.sort((a, b) => (b.id === last) - (a.id === last)).map((slicer) => ({ slicer, last: slicer.id === last }));
}

/**
 * A "Send to printer" button that opens a menu of slicers. Picking one hands it
 * the file; the menu also has the plain download and, when `shipHref` is given,
 * the page that prints and posts it.
 *
 * @param {HTMLElement} host  an empty element the button and its menu go into
 * @param {object} opts
 * @param {(format: 'stl'|'3mf') => string} opts.fileUrl  the file to send, read at click time
 * @param {string} [opts.buttonClass]
 * @param {string} [opts.buttonHtml]
 * @param {string|null} [opts.shipHref]
 * @param {(slicer: object) => string} [opts.sentText]
 * @param {HTMLElement} [opts.help]  where to report; one is added when left out
 * @returns {{ button: HTMLButtonElement, setDisabled: (off: boolean) => void }}
 */
export function mountSendToPrinter(
	host,
	{ fileUrl, buttonClass = 'sh-btn', buttonHtml = 'Send to printer', shipHref = null, sentText = (s) => `Sent to ${s.name}. Large models take a moment to arrive.`, help = null },
) {
	injectStyles();
	host.classList.add('sp');
	host.innerHTML = `
		<button class="${esc(buttonClass)}" type="button" aria-haspopup="menu" aria-expanded="false">${buttonHtml}</button>
		<div class="sp-menu" role="menu" aria-label="Send to printer" popover="auto"></div>`;
	const [button, menu] = host.children;
	button.popoverTargetElement = menu;
	let report = help;
	if (!report) {
		report = document.createElement('p');
		report.className = 'sh-help';
		report.setAttribute('role', 'status');
		report.hidden = true;
		host.append(report);
	}
	let off = false;

	const close = () => menu.matches(':popover-open') && menu.hidePopover();
	const items = () => [...menu.querySelectorAll('[role="menuitem"]')];
	const fill = () => {
		menu.innerHTML = `${slicerChoices()
			.map(({ slicer, last }) => `<button class="sp-item" type="button" role="menuitem" data-slicer="${slicer.id}"${off ? ' disabled' : ''}>${esc(slicer.name)}${last ? '<small>Last used</small>' : ''}</button>`)
			.join('')}
			<hr role="separator">
			${off ? '' : `<a class="sp-item" role="menuitem" href="${esc(fileUrl('stl'))}" download>Download STL<small>Any other app</small></a>`}
			${shipHref ? `<a class="sp-item" role="menuitem" href="${esc(shipHref)}">Print and ship to me</a>` : ''}`;
	};
	// Under the button, or above it when there is more room there.
	const place = () => {
		const r = button.getBoundingClientRect();
		const [below, above] = [innerHeight - r.bottom - 12, r.top - 12];
		const down = below >= 360 || below >= above;
		menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 268))}px`;
		menu.style.top = down ? `${r.bottom + 4}px` : 'auto';
		menu.style.bottom = down ? 'auto' : `${innerHeight - r.top + 4}px`;
		menu.style.maxHeight = `${down ? below : above}px`;
	};

	menu.addEventListener('beforetoggle', (e) => {
		const on = e.newState === 'open';
		for (const type of ['scroll', 'resize']) window[on ? 'addEventListener' : 'removeEventListener'](type, place);
		if (!on) return;
		fill();
		place();
	});
	menu.addEventListener('toggle', (e) => {
		button.setAttribute('aria-expanded', String(e.newState === 'open'));
		if (e.newState === 'open') items()[0]?.focus({ preventScroll: true });
	});
	menu.addEventListener('keydown', (e) => {
		e.stopPropagation(); // the menu this one may sit in has arrow keys too
		const list = items();
		const at = list.indexOf(document.activeElement);
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		list[(to + list.length) % list.length].focus();
	});
	menu.addEventListener('click', async (e) => {
		e.stopPropagation();
		const picked = e.target.closest('[role="menuitem"]');
		if (!picked) return;
		close();
		const slicer = SLICERS[picked.dataset.slicer];
		if (!slicer || button.getAttribute('aria-busy') === 'true') return;
		try {
			localStorage.setItem(LAST_SLICER_KEY, slicer.id);
		} catch {
			/* storage blocked: nothing to remember */
		}
		const url = fileUrl(slicer.format);
		button.setAttribute('aria-busy', 'true');
		report.hidden = false;
		report.textContent = `Opening ${slicer.name}...`;
		const opened = await openInSlicer(slicer, url);
		button.removeAttribute('aria-busy');
		if (opened) report.textContent = sentText(slicer);
		else report.innerHTML = missedHandoffHtml(slicer, url);
	});
	fill();
	return {
		button,
		setDisabled(value) {
			off = value;
			button.disabled = value;
			fill();
		},
	};
}

/**
 * Render the full handoff block: a size picker, a filament picker (single
 * color, an automatic 2 to 8 color split, or the user's own spools), the Send to
 * printer menu, the STL and 3MF downloads, and the PrusaSlicer note.
 *
 * @param {HTMLElement} host
 * @param {{ creationId: string, origin?: string }} opts
 */
export function renderSlicerHandoff(host, { creationId, origin = location.origin } = {}) {
	injectStyles();
	const uid = esc(creationId);
	const sizeField = printSizeFieldHtml(`sh-${uid}`);
	host.innerHTML = `
		<div class="sh">
			<div class="sh-row">
				${sizeField.labelHtml}
				${sizeField.fieldHtml}
				<label class="sh-note" for="sh-colors-${uid}">Colors</label>
				<select class="sh-size" id="sh-colors-${uid}" data-role="colors" aria-describedby="sh-colors-note-${uid}">
					${COLOR_MODES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}
				</select>
			</div>
			${sizeField.noteHtml}
			<div class="sh-spools" data-role="spools" role="group" aria-label="Your spools, in AMS slot order" hidden></div>
			<p class="sh-note" id="sh-colors-note-${uid}" data-role="colors-note" hidden></p>
			<ul class="sh-slots" data-role="slots" aria-live="polite" hidden></ul>
			<div class="sh-row">
				<div data-role="send"></div>
				<a class="sh-btn" data-format="stl" download>Download STL</a>
				<a class="sh-btn" data-format="3mf" download>Download 3MF</a>
			</div>
			<p class="sh-help" role="status" aria-live="polite" hidden></p>
			<p class="sh-note">${esc(PRUSA_NOTE)}</p>
		</div>`;
	const colorSel = host.querySelector('[data-role="colors"]');
	const spoolsEl = host.querySelector('[data-role="spools"]');
	const colorsNote = host.querySelector('[data-role="colors-note"]');
	const slotsEl = host.querySelector('[data-role="slots"]');
	const help = host.querySelector('.sh-help');
	let spools = [...DEFAULT_SPOOLS];
	let preview = null;
	let size = { sizeMm: null, ok: true };

	// The current filament request, or null for a single-color file. Spools that
	// repeat a color are one spool, so they collapse before the request is built.
	const filaments = () => {
		if (colorSel.value === 'spools') {
			const unique = [...new Set(spools.map((c) => c.toLowerCase()))];
			return unique.length >= MIN_FILAMENTS ? unique : null;
		}
		const n = Number(colorSel.value);
		return n >= MIN_FILAMENTS ? n : null;
	};
	const sizeMm = () => size.sizeMm;
	// The menu is usable when the size is one the server will make and
	// no colour split is still being worked out for it.
	const syncButtons = () => {
		send.setDisabled(!size.ok || Boolean(preview));
	};
	const urlFor = (format) =>
		slicerModelUrl(origin, creationId, { format, sizeMm: sizeMm(), filaments: format === '3mf' ? filaments() : null });
	// A slicer gets the painted 3MF for a multi-color print, else the format it opens.
	const send = mountSendToPrinter(host.querySelector('[data-role="send"]'), {
		fileUrl: (format) => urlFor(filaments() ? '3mf' : format),
		shipHref: `/print?creation=${uid}`,
		help,
		sentText: (s) =>
			filaments()
				? `Sent to ${s.name} with every face assigned to a filament. Match the slots above to your AMS, then slice.`
				: `Sent to ${s.name}. It downloads the file itself, so give it a moment on large models.`,
	});

	const renderSpools = () => {
		spoolsEl.innerHTML = `${spools
			.map(
				(c, i) => `<span class="sh-spool">
					<span aria-hidden="true">${i + 1}</span>
					<input type="color" value="${esc(c)}" data-i="${i}" aria-label="Spool ${i + 1} color">
					${spools.length > MIN_FILAMENTS ? `<button class="sh-spool-x" type="button" data-remove="${i}" aria-label="Remove spool ${i + 1}">×</button>` : ''}
				</span>`,
			)
			.join('')}${spools.length < MAX_FILAMENTS ? '<button class="sh-btn" type="button" data-role="add-spool">Add spool</button>' : ''}`;
	};

	const showSlots = (state, list = [], message = '') => {
		slotsEl.hidden = state === 'off';
		if (state === 'loading') {
			const n = Array.isArray(filaments()) ? filaments().length : Number(filaments()) || 2;
			slotsEl.innerHTML = Array.from({ length: n }, () => '<li class="sh-slot is-skeleton" aria-hidden="true"></li>').join('');
			slotsEl.setAttribute('aria-busy', 'true');
			return;
		}
		slotsEl.removeAttribute('aria-busy');
		if (state === 'error') {
			slotsEl.innerHTML = `<li class="sh-slot is-empty">${esc(message)} <button class="sh-spool-x" type="button" data-role="retry">Try again</button></li>`;
			return;
		}
		slotsEl.innerHTML = list
			.map(
				(f) => `<li class="sh-slot${f.share === 0 ? ' is-empty' : ''}" title="${f.share === 0 ? 'The model has no area close to this color; the spool will not be used.' : ''}">
					<i style="background:#${esc(f.hex)}"></i><b>Slot ${f.slot}</b> #${esc(f.hex)} · ${f.share === 0 ? 'unused' : `${Math.max(1, Math.round(f.share * 100))}%`}
				</li>`,
			)
			.join('');
	};

	// Ask the server for the split itself (a HEAD of the exact file the slicer
	// will download), so the swatches are the real slot assignment, and the
	// conversion is already cached by the time the slicer fetches it.
	const refreshSlots = async () => {
		preview?.abort();
		const request = filaments();
		if (!request || !size.ok) {
			preview = null;
			showSlots('off');
			syncButtons();
			return;
		}
		const controller = new AbortController();
		preview = controller;
		showSlots('loading');
		syncButtons();
		try {
			const res = await fetch(urlFor('3mf'), { method: 'HEAD', signal: controller.signal });
			if (controller.signal.aborted) return;
			if (!res.ok) {
				const reason =
					res.status === 422
						? 'This model has no color to split. Use a single color, or paint it in your slicer.'
						: res.status === 429
							? 'Too many conversions just now. Wait a minute, then try again.'
							: `The color split failed (HTTP ${res.status}).`;
				showSlots('error', [], reason);
				return;
			}
			const list = parseFilamentHeader(res.headers.get('x-slicer-filaments'));
			showSlots('ready', list);
			if (!Array.isArray(request) && list.length < request) {
				colorsNote.hidden = false;
				colorsNote.textContent = `This model only has ${list.length} distinct color${list.length === 1 ? '' : 's'}, so it uses ${list.length} spool${list.length === 1 ? '' : 's'}.`;
			}
		} catch (err) {
			if (err?.name === 'AbortError') return;
			showSlots('error', [], 'Could not reach three.ws to split the colors. Check your connection.');
		} finally {
			if (preview === controller) {
				preview = null;
				syncButtons();
			}
		}
	};

	const syncColorNote = () => {
		const mode = colorSel.value;
		spoolsEl.hidden = mode !== 'spools';
		colorsNote.hidden = mode === '1';
		if (mode === 'spools') {
			colorsNote.textContent = filaments()
				? 'Set each color to a spool you have loaded, in slot order. Every part of the model prints with the closest spool.'
				: 'Pick at least two different spool colors for a multi-color print.';
		} else if (mode !== '1') {
			colorsNote.textContent = `The model's colors are reduced to ${mode} filaments for an AMS or MMU. Load them in the slot order below.`;
		}
	};

	const syncLinks = () => {
		for (const a of host.querySelectorAll('a[data-format]')) {
			// An out-of-range size has no file: the link goes inert instead of
			// downloading an error page.
			if (size.ok) {
				a.href = urlFor(a.dataset.format);
				a.removeAttribute('aria-disabled');
				a.removeAttribute('tabindex');
			} else {
				a.removeAttribute('href');
				a.setAttribute('aria-disabled', 'true');
				a.setAttribute('tabindex', '-1');
			}
		}
		syncButtons();
	};
	const onChange = () => {
		syncColorNote();
		syncLinks();
		help.hidden = true;
		refreshSlots();
	};

	mountPrintSizeField(host, {
		id: `sh-${uid}`,
		autoNote:
			'Empty keeps real-world units when the model has them and otherwise makes the longest side 100 mm. The file opens Z-up, on the bed, in millimetres.',
		onChange: (next) => {
			size = next;
			onChange();
		},
	});
	colorSel.addEventListener('change', () => {
		if (colorSel.value === 'spools') renderSpools();
		onChange();
	});
	spoolsEl.addEventListener('change', (e) => {
		const input = e.target.closest('input[type="color"]');
		if (!input) return;
		spools[Number(input.dataset.i)] = input.value;
		onChange();
	});
	spoolsEl.addEventListener('click', (e) => {
		const remove = e.target.closest('[data-remove]');
		if (remove) {
			spools.splice(Number(remove.dataset.remove), 1);
		} else if (e.target.closest('[data-role="add-spool"]')) {
			// A new spool starts white: the most common third filament, and easy to change.
			const next = ['#f5f5f5', '#111111', '#f1c40f', '#27ae60', '#2980b9', '#8e44ad'].find((c) => !spools.includes(c));
			spools.push(next || '#808080');
		} else {
			return;
		}
		renderSpools();
		onChange();
		[...spoolsEl.querySelectorAll('input[type="color"]')].at(-1)?.focus();
	});
	slotsEl.addEventListener('click', (e) => {
		if (e.target.closest('[data-role="retry"]')) refreshSlots();
	});
	syncLinks();
}

/**
 * Add a "Send to printer" row to a forge export menu. It reuses the menu's own
 * `.export-item` markup so arrow-key navigation and styling apply unchanged, and
 * stays hidden until the model has a stored creation id (a file dropped from
 * disk has none, so there is nothing a slicer could download).
 *
 * @param {HTMLElement} menu  the export menu (role="menu")
 * @param {{ isLocalEdit?: () => boolean }} [opts]  true while the viewer shows
 *   an unsaved in-browser edit, which the slicer cannot see
 * @returns {{ setCreation: (id: string|null) => void }}
 */
export function mountSlicerMenuItems(menu, { isLocalEdit = () => false } = {}) {
	const host = document.createElement('div');
	host.setAttribute('role', 'none');
	menu.appendChild(host);
	const setCreation = (id) => {
		const creationId = id && UUID_RE.test(id) ? id.toLowerCase() : null;
		host.replaceChildren();
		if (!creationId) return;
		const { button } = mountSendToPrinter(host, {
			buttonClass: 'export-item',
			buttonHtml: '<span class="fmt">Print</span><span class="blurb">Send to printer: open it in Bambu Studio, OrcaSlicer, Cura and more.</span>',
			fileUrl: (format) => slicerModelUrl(location.origin, creationId, { format }),
			shipHref: `/print?creation=${creationId}`,
			sentText: (s) => (isLocalEdit() ? `Sent the saved model to ${s.name}, without your unsaved edits.` : `Sent to ${s.name}.`),
		});
		button.setAttribute('role', 'menuitem');
	};
	return { setCreation };
}
