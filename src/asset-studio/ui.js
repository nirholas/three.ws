// Small DOM helpers for the Foliage Studio inspector. Every control is a
// real <input>/<select> with a <label>, so keyboard and screen readers work
// without extra wiring.

let uid = 0;

/** replaceChildren that skips the null/false slots conditional sections leave. */
export const fill = (host, ...nodes) => host.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));

export function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k === 'html') throw new Error('el(): html is not allowed; build nodes instead.');
		else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
		else if (k === 'dataset') Object.assign(node.dataset, v);
		else if (v === true) node.setAttribute(k, '');
		else node.setAttribute(k, String(v));
	}
	for (const c of children.flat()) {
		if (c == null || c === false) continue;
		node.append(c instanceof Node ? c : document.createTextNode(String(c)));
	}
	return node;
}

function fmt(v, step) {
	if (typeof v !== 'number') return String(v);
	const decimals = step >= 1 ? 0 : Math.min(4, Math.max(0, Math.ceil(-Math.log10(step))));
	return v.toFixed(decimals);
}

/** label | slider | value. `onInput(value)` fires live while dragging. */
export function rangeRow({ label, min, max, step, value, onInput, onCommit, title }) {
	const id = `fs-c${++uid}`;
	const input = el('input', { type: 'range', id, min, max, step, value });
	const out = el('output', { for: id, text: fmt(Number(value), step) });
	input.addEventListener('input', () => {
		const v = Number(input.value);
		out.textContent = fmt(v, step);
		onInput?.(v);
	});
	input.addEventListener('change', () => onCommit?.(Number(input.value)));
	const row = el('div', { class: 'fs-row', title }, el('label', { for: id, text: label }), input, out);
	row.set = (v) => {
		input.value = v;
		out.textContent = fmt(Number(v), step);
	};
	return row;
}

export function selectRow({ label, options, value, onChange }) {
	const id = `fs-c${++uid}`;
	const select = el(
		'select',
		{ id },
		options.map((o) => el('option', { value: o.id, text: o.label, selected: o.id === value })),
	);
	select.addEventListener('change', () => onChange(select.value));
	const row = el('div', { class: 'fs-row' }, el('label', { for: id, text: label }), select);
	row.set = (v) => (select.value = v);
	return row;
}

export function colorRow({ label, value, onInput }) {
	const id = `fs-c${++uid}`;
	const input = el('input', { type: 'color', id, value: value || '#000000' });
	input.addEventListener('input', () => onInput(input.value));
	return el('div', { class: 'fs-row' }, el('label', { for: id, text: label }), input);
}

export function boolRow({ label, value, onChange }) {
	const id = `fs-c${++uid}`;
	const input = el('input', { type: 'checkbox', id, checked: !!value });
	input.addEventListener('change', () => onChange(input.checked));
	const row = el('div', { class: 'fs-row fs-row-wide' }, el('label', { for: id, text: label }), input);
	row.set = (v) => (input.checked = !!v);
	return row;
}

export function section(title, ...children) {
	return el('section', { class: 'fs-section' }, el('h2', { text: title }), ...children);
}

export function group(title, open, ...children) {
	return el('details', { class: 'fs-group', open }, el('summary', { text: title }), ...children);
}

export function button(text, onClick, { variant = '', title, disabled, pressed } = {}) {
	return el('button', { type: 'button', class: `fs-btn ${variant}`.trim(), title, disabled, 'aria-pressed': pressed == null ? null : String(pressed), onClick }, text);
}

const toastHost = () => document.getElementById('fs-toasts');

/** A short message in the corner. Errors stay until dismissed or replaced. */
export function toast(message, tone = 'info', ms = 4200) {
	const host = toastHost();
	if (!host) return;
	const node = el('div', { class: 'fs-toast', role: tone === 'error' ? 'alert' : 'status', dataset: { tone } }, el('span', { text: message }));
	host.append(node);
	while (host.children.length > 3) host.firstChild.remove();
	const life = tone === 'error' ? Math.max(ms, 9000) : ms;
	setTimeout(() => node.remove(), life);
}

export function progress(text) {
	return el('div', { class: 'fs-progress', role: 'status' }, el('span', { class: 'fs-spinner', 'aria-hidden': 'true' }), el('span', { text }));
}
