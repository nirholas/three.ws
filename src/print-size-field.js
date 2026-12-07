// The print size field: a length the buyer types, in millimetres or inches.
//
// One control for every place a model is sized for printing (the slicer
// hand-off and the Craftcloud price panel), so a buyer sees the same field,
// the same presets, the same range and the same wording wherever they are.
// The conversion itself lives in print-units.js; this file is only the DOM.

import { PRINT_UNITS, checkPrintSize, formatLength, fromMm, parseLength } from './print-units.js';

const UNIT_KEY = 'three.ws:print-unit';
const PRESETS = { mm: [50, 80, 100, 150, 200], in: [2, 3, 4, 6, 8] };
const NOTIFY_DELAY_MS = 350;

function storedUnit() {
	try {
		const u = localStorage.getItem(UNIT_KEY);
		if (u && PRINT_UNITS[u]) return u;
	} catch {
		/* storage blocked: fall through to the locale default */
	}
	const lang = typeof navigator !== 'undefined' ? navigator.language || '' : '';
	return /^en-(US|LR)$|^my\b/i.test(lang) ? 'in' : 'mm';
}

function rememberUnit(unit) {
	try {
		localStorage.setItem(UNIT_KEY, unit);
	} catch {
		/* storage blocked: the choice lasts for this page only */
	}
}

function injectStyles() {
	if (document.getElementById('print-size-field-styles')) return;
	const style = document.createElement('style');
	style.id = 'print-size-field-styles';
	style.textContent = `
		.psf { display: inline-flex; align-items: stretch; border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px); background: var(--surface-1, #16161d); transition: border-color 0.15s ease; }
		.psf:hover { border-color: var(--stroke-strong, rgba(255,255,255,0.24)); }
		.psf:focus-within { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.psf.is-invalid { border-color: var(--danger, #ff6b6b); }
		.psf-input, .psf-unit { background: none; border: 0; color: var(--ink, #eee); font: inherit; font-size: var(--text-sm, 0.85rem); padding: 0.45rem 0.6rem; }
		.psf-input { width: 6.5rem; font-variant-numeric: tabular-nums; }
		.psf-input::placeholder { color: var(--ink-dim, #999); }
		.psf-input:focus, .psf-unit:focus { outline: none; }
		.psf-unit { border-left: 1px solid var(--stroke, rgba(255,255,255,0.12)); cursor: pointer; padding-right: 0.4rem; }
		.psf-unit:hover { background: var(--surface-2, rgba(255,255,255,0.06)); }
		.psf-unit:active { background: var(--surface-2, rgba(255,255,255,0.1)); }
		.psf-unit option { background: var(--surface-1, #16161d); color: var(--ink, #eee); }
		.psf-note { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); line-height: 1.5; }
		.psf-note.is-error { color: var(--danger, #ff6b6b); }
	`;
	document.head.appendChild(style);
}

/**
 * The size field's markup. Put `labelHtml` where the label belongs, `fieldHtml`
 * in the control row, and `noteHtml` below it, then call mountPrintSizeField.
 *
 * @param {string} id  unique within the page, already HTML-safe
 */
export function printSizeFieldHtml(id) {
	const unit = storedUnit();
	return {
		labelHtml: `<label class="psf-label sh-note" for="psf-${id}">Print size</label>`,
		fieldHtml: `<span class="psf" data-psf="${id}">
				<input class="psf-input" id="psf-${id}" type="text" inputmode="decimal" autocomplete="off" spellcheck="false"
					placeholder="Auto" list="psf-list-${id}" aria-describedby="psf-note-${id}">
				<select class="psf-unit" aria-label="Size unit">
					${Object.values(PRINT_UNITS)
						.map((u) => `<option value="${u.id}"${u.id === unit ? ' selected' : ''}>${u.label}</option>`)
						.join('')}
				</select>
				<datalist id="psf-list-${id}"></datalist>
			</span>`,
		noteHtml: `<p class="psf-note" id="psf-note-${id}" aria-live="polite"></p>`,
	};
}

/**
 * Wire a field rendered from printSizeFieldHtml.
 *
 * @param {HTMLElement} root  an ancestor of the field and its note
 * @param {{ id: string, autoNote: string, onChange?: (state: {sizeMm: number|null, ok: boolean, unit: string}) => void }} opts
 */
export function mountPrintSizeField(root, { id, autoNote, onChange = () => {} }) {
	injectStyles();
	const box = root.querySelector(`[data-psf="${CSS.escape(id)}"]`);
	const input = box.querySelector('.psf-input');
	const unitSel = box.querySelector('.psf-unit');
	const list = box.querySelector('datalist');
	const note = root.querySelector(`#psf-note-${CSS.escape(id)}`);
	let timer = null;
	let lastUnit = unitSel.value;

	const read = () => {
		const text = input.value.trim();
		if (!text) return { sizeMm: null, ok: true, unit: unitSel.value, message: autoNote, error: false };
		const parsed = parseLength(text, unitSel.value);
		if (!parsed) {
			return {
				sizeMm: null,
				ok: false,
				unit: unitSel.value,
				message: `Type a length such as ${unitSel.value === 'in' ? '3 or 80 mm' : '80 or 3 in'}, or clear the field for the automatic size.`,
				error: true,
			};
		}
		const check = checkPrintSize(parsed.mm, parsed.unit);
		if (!check.ok) return { sizeMm: null, ok: false, unit: parsed.unit, message: check.message, error: true };
		const other = parsed.unit === 'in' ? 'mm' : 'in';
		return {
			sizeMm: parsed.mm,
			ok: true,
			unit: parsed.unit,
			message: `Longest side ${formatLength(parsed.mm, parsed.unit)} (${formatLength(parsed.mm, other)}). Volume and price scale with it.`,
			error: false,
		};
	};

	const render = () => {
		const s = read();
		note.textContent = s.message;
		note.classList.toggle('is-error', s.error);
		box.classList.toggle('is-invalid', s.error);
		input.setAttribute('aria-invalid', s.error ? 'true' : 'false');
		return s;
	};

	const fillPresets = () => {
		list.innerHTML = PRESETS[unitSel.value].map((v) => `<option value="${v}">${v} ${unitSel.value}</option>`).join('');
	};

	const notify = () => {
		clearTimeout(timer);
		timer = null;
		const { sizeMm, ok, unit } = read();
		onChange({ sizeMm, ok, unit });
	};

	input.addEventListener('input', () => {
		render();
		clearTimeout(timer);
		timer = setTimeout(notify, NOTIFY_DELAY_MS);
	});
	input.addEventListener('change', () => {
		render();
		notify();
	});
	unitSel.addEventListener('change', () => {
		// Switching unit keeps the size and rewrites the number, so "80" in mm
		// becomes "3.15" in inches rather than an 80 inch print.
		const before = parseLength(input.value.trim(), lastUnit);
		lastUnit = unitSel.value;
		if (before && /^[\s0-9.,]+$/.test(input.value)) {
			const u = PRINT_UNITS[unitSel.value];
			input.value = String(Math.round(fromMm(before.mm, u.id) * 10 ** u.decimals) / 10 ** u.decimals);
		}
		rememberUnit(unitSel.value);
		fillPresets();
		render();
		notify();
	});

	fillPresets();
	render();

	return {
		/** The current state, read now (no wait for the input to settle). */
		state: () => {
			const { sizeMm, ok, unit } = read();
			return { sizeMm, ok, unit };
		},
		focus: () => input.focus(),
	};
}
