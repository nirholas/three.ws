// "Open in OrcaSlicer" and friends: hand a stored creation to a desktop slicer.
//
// Adapted from Modly (https://github.com/lightningpixel/modly), MIT License,
// Copyright (c) 2026 Lightning Pixel. Modly's orcaSlicerLink.ts established the
// contract this follows: OrcaSlicer registers `orcaslicer://open?file=<url>`,
// downloads the http(s) URL it is given, and picks the importer from the URL's
// FINAL path segment, so the file URL must end in a literal `model.stl` with no
// query string and must be percent-encoded as a whole.
//
// Verified against each slicer's own source before a button was offered:
//   OrcaSlicer     orcaslicer://open?file=<encoded url>   any https host
//   Bambu Studio   bambustudio://open?file=<encoded url>  any host, after the
//                  app's own "not from a trusted site" confirmation
//   PrusaSlicer    prusaslicer://open?file=...            only printables.com
//                  and thingiverse.com URLs are accepted, so no button: the STL
//                  download is the honest path there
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

export const SLICERS = Object.freeze({
	orca: Object.freeze({
		id: 'orca',
		name: 'OrcaSlicer',
		scheme: 'orcaslicer',
		install: 'https://github.com/SoftFever/OrcaSlicer/releases/latest',
	}),
	bambu: Object.freeze({
		id: 'bambu',
		name: 'Bambu Studio',
		scheme: 'bambustudio',
		install: 'https://bambulab.com/en/download/studio',
	}),
});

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
			throw new TypeError(`a spool palette is ${MIN_FILAMENTS} to ${MAX_FILAMENTS} hex colors`);
		}
		if (new Set(hex).size !== hex.length) throw new TypeError('spool colors must be distinct');
		return hex.join('-');
	}
	const n = Number(filaments);
	if (!Number.isInteger(n) || n < MIN_FILAMENTS || n > MAX_FILAMENTS) {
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
	if (!UUID_RE.test(String(id || ''))) throw new TypeError('slicerModelUrl needs a creation UUID');
	if (format !== 'stl' && format !== '3mf') throw new TypeError('format must be stl or 3mf');
	const base = String(origin || '').replace(/\/+$/, '');
	// A tenth of a millimetre, the precision the route accepts, so a size picked
	// in inches reaches the slicer as picked (2 in is 50.8 mm, not 51).
	const size = sizeMm ? `${sizeSegmentMm(sizeMm)}mm/` : '';
	const segment = filamentPathSegment(filaments);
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

/** The deep link that asks `slicer` to download and import `fileUrl`. */
export function buildSlicerLink(slicer, fileUrl) {
	const s = typeof slicer === 'string' ? SLICERS[slicer] : slicer;
	if (!s?.scheme) throw new TypeError(`unknown slicer: ${slicer}`);
	const url = String(fileUrl || '');
	if (!/^https?:\/\//i.test(url)) throw new TypeError('slicers can only download http(s) URLs');
	if (/[?#]/.test(url)) throw new TypeError('slicer file URLs must not carry a query string or fragment');
	return `${s.scheme}://open?file=${encodeURIComponent(url)}`;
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
	const link = buildSlicerLink(slicer, fileUrl);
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
	return `${esc(s.name)} did not open. If it is not installed, <a href="${esc(s.install)}" target="_blank" rel="noopener">get ${esc(s.name)}</a>, or <a href="${esc(fileUrl)}" download>download the ${kind}</a> and drag it into any slicer. In Bambu Studio, accept the "open from an untrusted site" prompt.`;
}

/**
 * Render the full handoff block: a size picker, a filament picker (single
 * color, an automatic 2 to 8 color split, or the user's own spools), one button
 * per supported slicer, the STL and 3MF downloads, and the PrusaSlicer note.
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
				${Object.values(SLICERS)
					.map((s, i) => `<button class="sh-btn${i === 0 ? ' is-primary' : ''}" type="button" data-slicer="${s.id}">Open in ${esc(s.name)}</button>`)
					.join('')}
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
	const slicerButtons = [...host.querySelectorAll('[data-slicer]')];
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
	// A slicer button is usable when the size is one the server will make and
	// no colour split is still being worked out for it.
	const syncButtons = () => {
		for (const b of slicerButtons) b.disabled = !size.ok || Boolean(preview);
	};
	const urlFor = (format) =>
		slicerModelUrl(origin, creationId, { format, sizeMm: sizeMm(), filaments: format === '3mf' ? filaments() : null });
	// What a slicer button sends: the painted 3MF for a multi-color print, the STL otherwise.
	const handoffUrl = () => (filaments() ? urlFor('3mf') : urlFor('stl'));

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

	for (const btn of slicerButtons) {
		btn.addEventListener('click', async () => {
			if (btn.getAttribute('aria-busy') === 'true' || btn.disabled) return;
			const slicer = SLICERS[btn.dataset.slicer];
			const fileUrl = handoffUrl();
			btn.setAttribute('aria-busy', 'true');
			help.hidden = false;
			help.textContent = `Opening ${slicer.name}…`;
			const opened = await openInSlicer(slicer, fileUrl);
			btn.removeAttribute('aria-busy');
			if (opened) {
				help.textContent = filaments()
					? `Sent to ${slicer.name} with every face assigned to a filament. Match the slots above to your AMS, then slice.`
					: `Sent to ${slicer.name}. It downloads the file itself, so give it a moment on large models.`;
			} else {
				help.innerHTML = missedHandoffHtml(slicer, fileUrl);
			}
		});
	}
}

/**
 * Add "Open in <slicer>" rows to a forge export menu. The rows reuse the menu's
 * own `.export-item` markup so arrow-key navigation and styling apply to them
 * unchanged, and stay hidden until the model has a stored creation id (a file
 * dropped from disk has none, so there is nothing a slicer could download).
 *
 * @param {HTMLElement} menu  the export menu (role="menu")
 * @param {{ isLocalEdit?: () => boolean }} [opts]  true while the viewer shows
 *   an unsaved in-browser edit, which the slicer cannot see
 * @returns {{ setCreation: (id: string|null) => void }}
 */
export function mountSlicerMenuItems(menu, { isLocalEdit = () => false } = {}) {
	let creationId = null;
	const rows = Object.values(SLICERS).map((slicer) => {
		const item = document.createElement('button');
		item.type = 'button';
		item.className = 'export-item';
		item.setAttribute('role', 'menuitem');
		item.dataset.slicer = slicer.id;
		item.hidden = true;
		item.innerHTML = `
			<span class="fmt">${slicer.id === 'orca' ? 'Orca' : 'Bambu'}</span>
			<span class="blurb">Open in ${esc(slicer.name)}: print-ready STL, Z-up, on the bed, in millimetres.</span>
			<span class="status" aria-live="polite"></span>`;
		const status = item.querySelector('.status');
		item.addEventListener('click', async () => {
			if (!creationId || item.getAttribute('aria-disabled') === 'true') return;
			const fileUrl = slicerModelUrl(location.origin, creationId);
			item.setAttribute('aria-disabled', 'true');
			status.classList.remove('is-error');
			status.textContent = 'opening';
			const opened = await openInSlicer(slicer, fileUrl);
			item.removeAttribute('aria-disabled');
			if (opened) {
				status.textContent = isLocalEdit() ? 'sent (saved model, not your edits)' : 'sent ✓';
			} else {
				status.innerHTML = `not installed? <a class="export-again" href="${esc(fileUrl)}" download>download STL</a> or <a class="export-again" href="${esc(slicer.install)}" target="_blank" rel="noopener">get it</a>`;
			}
		});
		menu.appendChild(item);
		return { item, status };
	});
	return {
		setCreation(id) {
			creationId = id && UUID_RE.test(id) ? id.toLowerCase() : null;
			for (const { item, status } of rows) {
				item.hidden = !creationId;
				status.textContent = '';
				status.classList.remove('is-error');
			}
		},
	};
}
