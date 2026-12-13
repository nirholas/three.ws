// Shared building blocks for the design workspaces (Plants, Models,
// Buildings, Materials, Characters): schema-driven controls, preset grids
// with lazily rendered thumbnails, and library cards.

import { el, rangeRow, selectRow, colorRow, boolRow, group } from './ui.js';
import { getParam } from './species.js';

/** Controls for a schema, grouped by `group`, first two groups open. */
export function paramGroups(schema, params, onChange) {
	const groups = new Map();
	for (const ctrl of schema) {
		const key = ctrl.group || 'Settings';
		if (!groups.has(key)) groups.set(key, []);
		const value = getParam(params, ctrl.key);
		let row;
		if (ctrl.type === 'range') row = rangeRow({ label: ctrl.label, min: ctrl.min, max: ctrl.max, step: ctrl.step, value: value ?? ctrl.min, onInput: (v) => onChange(ctrl.key, v) });
		else if (ctrl.type === 'select') row = selectRow({ label: ctrl.label, options: ctrl.options, value, onChange: (v) => onChange(ctrl.key, v) });
		else if (ctrl.type === 'color') row = colorRow({ label: ctrl.label, value, onInput: (v) => onChange(ctrl.key, v) });
		else row = boolRow({ label: ctrl.label, value, onChange: (v) => onChange(ctrl.key, v) });
		groups.get(key).push(row);
	}
	return [...groups.entries()].map(([g, rows], i) => group(g, i < 2, ...rows));
}

// ── Thumbnails ───────────────────────────────────────────────────────────────

const queue = [];
let busy = false;

/**
 * Renders a thumbnail into `img` when it scrolls into view. `make()` returns
 * a data URL (or a promise of one); `cacheKey` keeps it in localStorage so
 * the next visit shows it instantly.
 */
export function lazyThumb(img, cacheKey, make, root) {
	const cached = cacheKey ? localStorage.getItem(cacheKey) : null;
	if (cached) {
		img.src = cached;
		img.classList.remove('is-loading');
		return;
	}
	const io = new IntersectionObserver(
		(entries) => {
			if (!entries.some((e) => e.isIntersecting)) return;
			io.disconnect();
			queue.push({ img, cacheKey, make });
			pump();
		},
		{ root, rootMargin: '200px' },
	);
	io.observe(img);
}

async function pump() {
	if (busy) return;
	busy = true;
	while (queue.length) {
		const { img, cacheKey, make } = queue.shift();
		if (!img.isConnected) continue;
		// One thumbnail per frame keeps the editor responsive while they fill in.
		await new Promise((r) => requestAnimationFrame(r));
		let url = '';
		try {
			url = await make();
		} catch {
			img.classList.remove('is-loading');
			img.classList.add('is-broken');
			continue;
		}
		img.src = url;
		img.classList.remove('is-loading');
		if (cacheKey && url) {
			try {
				localStorage.setItem(cacheKey, url);
			} catch {
				// Storage full: the thumbnail regenerates next visit, nothing depends on it.
			}
		}
	}
	busy = false;
}

/** A clickable asset card. */
export function card({ name, thumb = null, tag = null, current = false, title, onClick, lazy = null, root = null }) {
	const img = el('img', { class: `fs-thumb${thumb ? '' : ' is-loading'}`, alt: '', width: 160, height: 160, src: thumb || null });
	if (!thumb && lazy) lazyThumb(img, lazy.key, lazy.make, root);
	return el('button', { type: 'button', class: 'fs-card', 'aria-current': current ? 'true' : 'false', title: title || name, onClick }, img, tag ? el('span', { class: 'fs-card-tag', text: tag }) : null, el('span', { class: 'fs-card-name', text: name }));
}

export function grid(cards, emptyNode) {
	return el('div', { class: 'fs-grid' }, ...(cards.length ? cards : [emptyNode]));
}

export function empty(title, text, ...extra) {
	return el('div', { class: 'fs-empty' }, el('strong', { text: title }), text, ...extra);
}

/** The editable name field at the top of an inspector. */
export function nameField(cur, onRename) {
	const input = el('input', { type: 'text', class: 'fs-name-input', value: cur.entry.name, 'aria-label': 'Name', maxlength: 60 });
	input.addEventListener('input', () => {
		cur.entry = { ...cur.entry, name: input.value };
		cur.dirty = true;
		onRename?.(input.value);
	});
	return input;
}

export function sectionLabel(text) {
	return el('p', { class: 'fs-left-label', text });
}
