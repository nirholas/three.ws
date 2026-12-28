/**
 * /mine, "My Creations".
 *
 * The answer to the one question a new creator asks after they build something:
 * "where did it go?". Everything a person has made on three.ws lands in a single
 * newest-first grid: agents, saved 3D avatars, forged models, and saved worlds,
 * with an Open and an Edit path on every card.
 *
 * Data flow (all real, no mocks; every source is optional and failures degrade):
 *   GET /api/auth/me                       → session + username
 *   GET /api/agents                        → agents owned by the session
 *   GET /api/avatars/mine?limit=           → avatars saved to the account
 *   GET /api/forge/mine?include=unfinished → the account's own models, every
 *                                            visibility, any device, paged by
 *                                            nextBefore, plus recent failed and
 *                                            running generations
 *   GET /api/forge-gallery?limit=          → models forged in THIS browser
 *                                            (x-forge-client, works signed out)
 *   GET /api/users/:username/creations     → worlds and restyles made while
 *                                            signed in, from any browser
 *
 * Making a model needs an account now, but models made before that were keyed
 * only to a hashed browser id, so the browser-scoped feed is what rescues those.
 * All feeds are merged and de-duplicated by id (src/mine-sources.js).
 *
 * The owner manages each model in place (src/mine-manage.js): rename it, who
 * can open it, download, copy the link, and delete behind a hold-to-confirm
 * dialog. A rename or a visibility change can be undone from the bar it leaves;
 * a delete cannot, so it asks first.
 */

import { createLogger } from './shared/log.js';
import {
	emptyStateHTML,
	errorStateHTML,
	ensureStateKitStyles,
	attachRetry,
} from './shared/state-kit.js';
import { fetchSession, loadEverything, loadMoreModels, truncate } from './mine-sources.js';
import { deleteModel, MAX_MODEL_NAME, renameModel, setVisibility, VISIBILITY_HINT, VISIBILITY_LABEL } from './mine-manage.js';
import { confirmAction } from './shared/confirm-action.js';
import { resizedImageUrl } from './shared/image-url.js';
import { toast, toastError } from './shared/toast.js';
import { modelMenuButtonHtml, openModelMenu } from './model-menu.js';

const log = createLogger('mine');

const MAX_LIVE_VIEWERS = 6;

const $ = (id) => document.getElementById(id);
const esc = (s) =>
	String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);

const state = {
	items: [],
	filter: 'all',
	query: '',
	signedIn: false,
	loaded: false,
	// nextBefore of the account's model feed: more models exist past this point.
	modelsCursor: null,
	loadingMore: false,
	// The key of the card whose name is being edited, if any.
	renaming: null,
};

// Card posters paint at most ~300 px wide; 512 covers that at 2x and is one of
// the widths /cdn/_v/ keeps (src/shared/cdn-variant.js).
const POSTER_WIDTH = 512;

function relativeTime(iso) {
	const then = new Date(iso).getTime();
	if (!Number.isFinite(then)) return '';
	const secs = Math.max(1, Math.floor((Date.now() - then) / 1000));
	const units = [
		['y', 31536000], ['mo', 2592000], ['w', 604800],
		['d', 86400], ['h', 3600], ['m', 60],
	];
	for (const [label, size] of units) {
		const v = Math.floor(secs / size);
		if (v >= 1) return `${v}${label} ago`;
	}
	return 'just now';
}

// ── Lazy 3D previews ────────────────────────────────────────────────────────
// Each <model-viewer> holds a live WebGL context and browsers cap concurrent
// contexts at ~16, so cards paint a poster and mount a viewer on demand: on
// hover for pointer devices, on tap of the badge for touch. Oldest viewers are
// torn down first once the budget is spent.

/** @type {HTMLElement[]} */
const liveViewers = [];

function mountViewer(thumb) {
	if (thumb.dataset.mounted === '1') return;
	const src = thumb.dataset.model;
	if (!src) return;
	thumb.dataset.mounted = '1';

	while (liveViewers.length >= MAX_LIVE_VIEWERS) {
		const oldest = liveViewers.shift();
		if (oldest && oldest !== thumb) disposeViewer(oldest);
	}

	const mv = document.createElement('model-viewer');
	mv.setAttribute('src', src);
	mv.setAttribute('alt', `${thumb.dataset.name || 'Creation'} in 3D`);
	mv.setAttribute('camera-controls', '');
	mv.setAttribute('auto-rotate', '');
	mv.setAttribute('rotation-per-second', '24deg');
	mv.setAttribute('interaction-prompt', 'none');
	mv.setAttribute('shadow-intensity', '1');
	mv.setAttribute('exposure', '1');
	mv.setAttribute('tone-mapping', 'aces');
	mv.setAttribute('disable-tap', '');
	thumb.appendChild(mv);
	thumb.classList.add('is-live');
	liveViewers.push(thumb);
}

function disposeViewer(thumb) {
	thumb.querySelector('model-viewer')?.remove();
	thumb.classList.remove('is-live');
	thumb.dataset.mounted = '';
	const i = liveViewers.indexOf(thumb);
	if (i !== -1) liveViewers.splice(i, 1);
}

const canHover = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;

// Posterless cards have nothing to show until a viewer mounts, so they mount as
// they scroll into view rather than waiting for an interaction.
const posterlessObserver = new IntersectionObserver(
	(entries) => {
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			mountViewer(/** @type {HTMLElement} */ (entry.target));
			posterlessObserver.unobserve(entry.target);
		}
	},
	{ rootMargin: '200px' },
);

function wireThumb(thumb) {
	if (!thumb.dataset.model) return;
	const hasPoster = thumb.dataset.poster === '1';

	if (canHover) {
		let leaveTimer = 0;
		thumb.addEventListener('pointerenter', () => {
			clearTimeout(leaveTimer);
			mountViewer(thumb);
		});
		thumb.addEventListener('pointerleave', () => {
			if (!hasPoster) return;
			leaveTimer = window.setTimeout(() => disposeViewer(thumb), 240);
		});
	} else {
		thumb.querySelector('.mn-preview-btn')?.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			mountViewer(thumb);
		});
	}

	if (!hasPoster) posterlessObserver.observe(thumb);
}

// ── Rendering ───────────────────────────────────────────────────────────────

const KIND_LABEL = { agent: 'Agent', avatar: 'Avatar', model: '3D model', world: 'World', capture: '360 scene' };

function monogram(title) {
	const ch = String(title || '?').trim().charAt(0).toUpperCase();
	return /[A-Z0-9]/.test(ch) ? ch : '◆';
}

function visibilityControl(item) {
	const options = ['public', 'unlisted', 'private']
		.map((v) => `<option value="${v}"${item.visibility === v ? ' selected' : ''}>${esc(VISIBILITY_LABEL[v])}</option>`)
		.join('');
	return `
		<label class="mn-vis" title="${esc(VISIBILITY_HINT[item.visibility] || '')}">
			<span class="mn-sr-only">Who can open ${esc(item.title)}</span>
			<select class="mn-vis-select" data-vis-key="${esc(item.key)}">${options}</select>
		</label>`;
}

/** A finished model made on three.ws, the kind a print file can be made from. */
const isForgeModel = (item) => item.kind === 'model' && !item.unfinished && item.href === `/m/${encodeURIComponent(item.id)}`;

function actionsHTML(item) {
	if (item.unfinished === 'generating') {
		// No Remove while it runs: the worker still writes its result to this
		// row. A run that stalls turns into a failed card, which can be removed.
		return `<span class="mn-wait">Still generating. Reload in a minute to see it finish.</span>`;
	}
	if (item.unfinished === 'failed') {
		return `${item.editHref ? `<a class="mn-action mn-action--primary" href="${esc(item.editHref)}">Try again</a>` : ''}
			<button type="button" class="mn-action mn-action--quiet" data-delete-key="${esc(item.key)}">Remove</button>`;
	}
	const open = `<a class="mn-action" href="${esc(item.href)}">Open</a>`;
	const edit = item.editHref ? `<a class="mn-action" href="${esc(item.editHref)}">${esc(item.editLabel || 'Edit')}</a>` : '';
	const copy = `<button type="button" class="mn-action" data-copy="${esc(item.href)}" data-copy-key="${esc(item.key)}">Copy link</button>`;
	// Open and Copy link are already on the card, so the menu is about printing.
	const more = isForgeModel(item)
		? modelMenuButtonHtml({ name: item.title, className: 'mn-action mn-action--more', attrs: `data-menu-key="${esc(item.key)}"` })
		: '';
	if (!item.manage) return open + edit + copy + more;
	const download = item.glbUrl
		? `<a class="mn-action" href="${esc(item.glbUrl)}" download aria-label="Download ${esc(item.title)} as GLB">Download</a>`
		: '';
	return `${open}${edit}${copy}${more}
		<div class="mn-manage">
			<button type="button" class="mn-action" data-rename-key="${esc(item.key)}" aria-label="Rename ${esc(item.title)}">Rename</button>
			${visibilityControl(item)}
			${download}
			<button type="button" class="mn-action mn-action--danger" data-delete-key="${esc(item.key)}" aria-label="Delete ${esc(item.title)}">Delete</button>
		</div>`;
}

/** The inline rename form that stands in for a card's name while it is edited. */
function renameFormHTML(item) {
	const inputId = `mn-rename-${esc(item.id)}`;
	return `
		<form class="mn-rename" data-rename-form="${esc(item.key)}" novalidate>
			<label class="mn-sr-only" for="${inputId}">New name for ${esc(item.title)}</label>
			<input id="${inputId}" class="mn-rename-input" name="title" type="text" maxlength="${MAX_MODEL_NAME}"
				value="${esc(item.customTitle || item.defaultTitle || item.title)}"
				placeholder="${esc(item.defaultTitle || 'Name this model')}" autocomplete="off" spellcheck="true"
				aria-describedby="${inputId}-note" enterkeyhint="done" />
			<p class="mn-rename-note" id="${inputId}-note" aria-live="polite">Leave it empty to name it after its prompt again.</p>
			<div class="mn-rename-row">
				<button type="submit" class="mn-action mn-action--primary">Save name</button>
				<button type="button" class="mn-action mn-action--quiet" data-rename-cancel>Cancel</button>
			</div>
		</form>`;
}

function bodyHTML(item) {
	if (state.renaming === item.key) return renameFormHTML(item);
	const meta = [item.sub, item.createdAt ? relativeTime(item.createdAt) : '']
		.filter(Boolean)
		.map((t) => `<span>${esc(t)}</span>`)
		.join('');
	const flag = item.flag ? `<span class="mn-flag" data-flag="${esc(item.flag)}">${esc(item.flag)}</span>` : '';
	const name = item.href
		? `<a class="mn-name" href="${esc(item.href)}" title="${esc(item.title)}">${esc(item.title)}</a>`
		: `<span class="mn-name" title="${esc(item.title)}">${esc(item.title)}</span>`;
	return `${name}
			<div class="mn-meta">${meta}${flag}</div>`;
}

function cardHTML(item) {
	const posterHTML = item.poster
		? `<img src="${esc(resizedImageUrl(item.poster, POSTER_WIDTH))}" alt="" loading="lazy" decoding="async" data-mn-poster data-mn-original="${esc(item.poster)}" />`
		: `<span class="mn-mono" aria-hidden="true">${esc(item.mono || monogram(item.title))}</span>`;
	const previewBtn = item.model
		? `<button type="button" class="mn-preview-btn">3D</button>`
		: '';
	// A failed or running generation has no model yet, so nothing to link to.
	const thumbTag = item.href ? 'a' : 'div';
	const thumbAttrs = item.href ? `href="${esc(item.href)}" aria-label="Open ${esc(item.title)}"` : '';

	return `
	<article class="mn-card" data-kind="${esc(item.kind)}" data-key="${esc(item.key)}"${item.unfinished ? ` data-unfinished="${esc(item.unfinished)}"` : ''}>
		<${thumbTag} class="mn-thumb" ${thumbAttrs}
			${item.model ? `data-model="${esc(item.model)}"` : ''}
			data-poster="${item.poster ? '1' : '0'}" data-name="${esc(item.title)}">
			${posterHTML}
			<span class="mn-kind">${esc(KIND_LABEL[item.kind] || item.kind)}</span>
			${previewBtn}
		</${thumbTag}>
		<div class="mn-body">
			${bodyHTML(item)}
		</div>
		<div class="mn-actions">${actionsHTML(item)}</div>
	</article>`;
}

function skeletons(n = 8) {
	return Array.from(
		{ length: n },
		() => `
		<div class="mn-skel" aria-hidden="true">
			<div class="mn-skel-thumb"></div>
			<div class="mn-skel-body">
				<div class="mn-skel-line"></div>
				<div class="mn-skel-line mn-skel-line--short"></div>
			</div>
		</div>`,
	).join('');
}

function visibleItems() {
	const q = state.query.trim().toLowerCase();
	return state.items.filter((item) => {
		if (state.filter !== 'all' && item.kind !== state.filter) return false;
		if (!q) return true;
		// A renamed model is still found by the words it was forged from.
		return `${item.title} ${item.sub} ${item.prompt || ''}`.toLowerCase().includes(q);
	});
}

function emptyHTML() {
	if (!state.items.length) {
		return state.signedIn
			? emptyStateHTML({
					title: 'Nothing here yet',
					body: 'Build an agent, forge a 3D model, or make an avatar and it shows up here the moment it saves.',
					actions: [
						{ label: 'Create an agent', href: '/create-agent', primary: true },
						{ label: 'Forge a 3D model', href: '/forge' },
					],
				})
			: emptyStateHTML({
					title: 'Nothing found in this browser',
					body: 'Sign in to see the agents and avatars saved to your account, or make something new.',
					actions: [
						{ label: 'Sign in', href: '/login?next=%2Fmine', primary: true },
						{ label: 'Forge a 3D model', href: '/forge' },
					],
				});
	}
	return emptyStateHTML({
		title: 'No matches',
		body: 'Nothing in this view matches that filter. Clear the search or switch back to All.',
		actions: [{ label: 'Show everything', id: 'mn-clear', primary: true }],
	});
}

function render() {
	const grid = $('mn-grid');
	const items = visibleItems();

	// innerHTML detaches the previous cards, so drop the observer and viewer
	// bookkeeping that still points at them. Without this a few filter switches
	// leave the budget spent on nodes that are no longer on the page.
	posterlessObserver.disconnect();
	while (liveViewers.length) disposeViewer(liveViewers[liveViewers.length - 1]);

	if (!items.length) {
		grid.dataset.state = 'empty';
		grid.innerHTML = emptyHTML();
		grid.removeAttribute('aria-busy');
		return;
	}

	grid.dataset.state = 'list';
	grid.innerHTML = items.map(cardHTML).join('');
	grid.removeAttribute('aria-busy');
	grid.querySelectorAll('.mn-thumb').forEach((thumb) => wireThumb(/** @type {HTMLElement} */ (thumb)));
	renderMore();
}

/** The Load older models button: shown while the account feed has more pages
 *  and the view can show models (All or 3D models). */
function renderMore() {
	const wrap = $('mn-more');
	if (!wrap) return;
	const relevant = state.filter === 'all' || state.filter === 'model';
	wrap.hidden = !state.modelsCursor || !relevant;
	const btn = $('mn-more-btn');
	btn.disabled = state.loadingMore;
	btn.textContent = state.loadingMore ? 'Loading older models' : 'Load older models';
	btn.setAttribute('aria-busy', state.loadingMore ? 'true' : 'false');
}

async function loadOlderModels() {
	if (!state.modelsCursor || state.loadingMore) return;
	state.loadingMore = true;
	renderMore();
	try {
		const page = await loadMoreModels(state.modelsCursor);
		const known = new Set(state.items.map((i) => i.key));
		const fresh = page.items.filter((i) => !known.has(i.key));
		state.items = state.items.concat(fresh);
		state.modelsCursor = page.modelsCursor;
		state.loadingMore = false;
		renderCounts();
		render();
		toast(fresh.length ? `Loaded ${fresh.length} older model${fresh.length === 1 ? '' : 's'}` : 'No older models');
	} catch (err) {
		log.warn('load more failed', err?.message || err);
		state.loadingMore = false;
		renderMore();
		toastError('Could not load older models. Check your connection and try again.');
	}
}

function renderCounts() {
	const count = (kind) => state.items.filter((i) => i.kind === kind).length;
	// Worlds are rare and share the model filter's mental model ("things I forged"),
	// so the tile counts them with models rather than adding a fourth column.
	$('mn-stat-agents').textContent = String(count('agent'));
	$('mn-stat-avatars').textContent = String(count('avatar'));
	$('mn-stat-models').textContent = String(count('model') + count('world'));
	// The scenes tile only appears once the account has a capture, so the row
	// stays three wide for everyone who never used /capture.
	const captures = count('capture');
	$('mn-stat-captures').textContent = String(captures);
	$('mn-stat-captures').closest('.mn-stat').hidden = captures === 0;
}

function setFilter(next) {
	state.filter = next;
	document.querySelectorAll('.mn-chip').forEach((chip) => {
		const on = chip.dataset.filter === next;
		chip.classList.toggle('is-on', on);
		chip.setAttribute('aria-selected', on ? 'true' : 'false');
	});
	render();
}

// ── Owner actions ───────────────────────────────────────────────────────────

function itemByKey(key) {
	return key ? state.items.find((i) => i.key === key) || null : null;
}

let undoTimer = 0;

/** A bar at the foot of the page that names what just changed and offers to
 *  put it back. One at a time; a newer change replaces it. */
function showUndo(message, onUndo) {
	const bar = $('mn-undo');
	clearTimeout(undoTimer);
	$('mn-undo-msg').textContent = message;
	const btn = $('mn-undo-btn');
	btn.hidden = !onUndo;
	btn.onclick = onUndo
		? () => {
				bar.hidden = true;
				onUndo();
			}
		: null;
	bar.hidden = false;
	placeAboveConsent(bar);
	armUndoTimer();
}

const UNDO_MS = 10_000;

function armUndoTimer() {
	clearTimeout(undoTimer);
	undoTimer = window.setTimeout(() => {
		$('mn-undo').hidden = true;
	}, UNDO_MS);
}

// Someone reaching for Undo gets all the time they need: the bar stays while
// the pointer or keyboard focus is on it, and counts down again after.
function wireUndoBar() {
	const bar = $('mn-undo');
	if (!bar) return;
	const hold = () => clearTimeout(undoTimer);
	const release = () => {
		if (!bar.hidden && !bar.matches(':hover') && !bar.contains(document.activeElement)) armUndoTimer();
	};
	bar.addEventListener('pointerenter', hold);
	bar.addEventListener('focusin', hold);
	bar.addEventListener('pointerleave', release);
	bar.addEventListener('focusout', () => requestAnimationFrame(release));
}

/** The cookie banner (src/shared/cookie-consent.js) is pinned to the same
 *  bottom edge until it is answered; lift the bar above it so Undo stays
 *  reachable on a first visit. */
function placeAboveConsent(bar) {
	const banner = document.querySelector('.tw-consent');
	const rect = banner && banner.getClientRects().length ? banner.getBoundingClientRect() : null;
	bar.style.bottom = rect && rect.height ? `${Math.round(window.innerHeight - rect.top + 12)}px` : '';
}

window.addEventListener('threews:consent', () => {
	const bar = $('mn-undo');
	// The banner closes in the same tick the choice is announced; measure after.
	if (bar && !bar.hidden) requestAnimationFrame(() => placeAboveConsent(bar));
});

async function changeVisibility(key, next, select, { undo = true } = {}) {
	const item = itemByKey(key);
	if (!item || item.visibility === next) return;
	const previous = item.visibility;
	if (select) select.disabled = true;
	const out = await setVisibility(item.id, next);
	if (select) select.disabled = false;

	if (out.outcome === 'saved' || out.outcome === 'pending') {
		item.visibility = out.visibility;
		render();
		const label = `${truncateTitle(item.title)}: ${out.message}`;
		showUndo(label, undo && previous ? () => changeVisibility(key, previous, null, { undo: false }) : null);
		return;
	}
	if (out.outcome === 'not_yours') {
		// The server no longer knows it as this visitor's: drop it from the view.
		state.items = state.items.filter((i) => i.key !== key);
		renderCounts();
		render();
	} else if (select) {
		select.value = previous;
	}
	toastError(out.outcome === 'sign_in' ? `${out.message} Use Sign in at the top of the page.` : out.message);
}

// ── Rename ──────────────────────────────────────────────────────────────────

function cardFor(key) {
	return [...document.querySelectorAll('.mn-card')].find((c) => c.dataset.key === key) || null;
}

/** Swap one card's name for the rename form (or back) without re-rendering the
 *  grid, so live 3D previews elsewhere on the page keep running. */
function refreshCardBody(key) {
	const item = itemByKey(key);
	const body = cardFor(key)?.querySelector('.mn-body');
	if (item && body) body.innerHTML = bodyHTML(item);
	return body;
}

function startRename(key) {
	const item = itemByKey(key);
	if (!item?.manage) return;
	if (state.renaming && state.renaming !== key) cancelRename(state.renaming, { focus: false });
	state.renaming = key;
	const input = refreshCardBody(key)?.querySelector('.mn-rename-input');
	if (input) {
		input.focus();
		input.select();
	}
}

function cancelRename(key, { focus = true } = {}) {
	if (state.renaming !== key) return;
	state.renaming = null;
	refreshCardBody(key);
	if (focus) cardFor(key)?.querySelector('[data-rename-key]')?.focus();
}

/** Apply a saved name to the item: its own name, or back to the fallback. */
function applyName(item, saved) {
	item.customTitle = saved || '';
	item.title = truncate(saved || item.defaultTitle || 'Forged model', 60);
}

async function submitRename(key, form) {
	const item = itemByKey(key);
	if (!item) return;
	const input = form.querySelector('.mn-rename-input');
	const note = form.querySelector('.mn-rename-note');
	const wanted = input.value.replace(/\s+/g, ' ').trim();
	// Typing back the name it already falls back to is the same as clearing it.
	const next = wanted === item.defaultTitle && !item.customTitle ? '' : wanted;
	if (next === item.customTitle) {
		cancelRename(key);
		return;
	}
	if ([...next].length > MAX_MODEL_NAME) {
		note.textContent = `Use at most ${MAX_MODEL_NAME} characters.`;
		note.dataset.tone = 'error';
		input.focus();
		return;
	}
	const previous = item.customTitle;
	form.setAttribute('aria-busy', 'true');
	form.querySelectorAll('input, button').forEach((el) => (el.disabled = true));
	note.textContent = 'Saving the name';
	note.dataset.tone = '';
	const out = await renameModel(item.id, next);
	if (out.outcome === 'saved') {
		applyName(item, out.title);
		state.renaming = null;
		render();
		cardFor(key)?.querySelector('[data-rename-key]')?.focus();
		showUndo(out.message, () => undoRename(key, previous));
		return;
	}
	if (out.outcome === 'not_yours') {
		state.renaming = null;
		state.items = state.items.filter((i) => i.key !== key);
		renderCounts();
		render();
		toastError(out.message);
		return;
	}
	// Rejected, too long, session ended or the server could not save: the form
	// stays open with what they typed, and says why.
	form.removeAttribute('aria-busy');
	form.querySelectorAll('input, button').forEach((el) => (el.disabled = false));
	note.textContent = out.outcome === 'sign_in' ? `${out.message} Use Sign in at the top of the page.` : out.message;
	note.dataset.tone = 'error';
	input.focus();
}

async function undoRename(key, previous) {
	const item = itemByKey(key);
	if (!item) return;
	const out = await renameModel(item.id, previous);
	if (out.outcome === 'saved') {
		applyName(item, out.title);
		render();
		showUndo(out.title ? `Name restored to "${truncateTitle(out.title)}".` : 'Name restored. It is named after its prompt again.', null);
		return;
	}
	toastError(out.message);
}

function truncateTitle(title) {
	const t = String(title || '');
	return t.length > 40 ? `${t.slice(0, 39)}…` : t;
}

async function confirmAndDelete(key, trigger) {
	const item = itemByKey(key);
	if (!item) return;
	const unfinished = Boolean(item.unfinished);
	const ok = await confirmAction({
		title: unfinished ? `Remove "${truncateTitle(item.title)}"?` : `Delete "${truncateTitle(item.title)}"?`,
		message: unfinished
			? 'This attempt has no model. Removing it clears it from your library for good.'
			: 'The model, its files, its thumbnails and its share link are removed for good. Anyone who opens the link sees that it was removed. This cannot be undone.',
		confirmLabel: unfinished ? 'Remove' : 'Delete model',
		tone: 'danger',
		hold: !unfinished,
	});
	if (!ok) {
		trigger?.focus();
		return;
	}
	if (trigger) trigger.disabled = true;
	const out = await deleteModel(item.id);
	if (out.outcome === 'deleted' || out.outcome === 'gone') {
		state.items = state.items.filter((i) => i.key !== key);
		renderCounts();
		render();
		showUndo(out.message, null);
		return;
	}
	if (trigger) trigger.disabled = false;
	toastError(out.message);
}

// ── Boot ────────────────────────────────────────────────────────────────────

async function boot() {
	ensureStateKitStyles();
	const grid = $('mn-grid');
	grid.innerHTML = skeletons();

	const user = await fetchSession();
	state.signedIn = !!user;
	$('mn-anon-note').hidden = state.signedIn;

	let result;
	try {
		result = await loadEverything(user);
	} catch (err) {
		log.error('load failed', err);
		grid.dataset.state = 'error';
		grid.innerHTML = errorStateHTML({
			title: 'Could not load your creations',
			body: 'The request did not complete. Your work is safe. This is only the view.',
			scope: 'mine',
		});
		grid.removeAttribute('aria-busy');
		return;
	}

	state.items = result.items;
	state.modelsCursor = result.modelsCursor || null;
	state.loaded = true;

	// Every source down (and there was at least one to try) is an error, not an
	// empty account: telling someone their creations are gone when the API is
	// merely unreachable is the worst thing this page could do.
	if (result.sources > 0 && result.failures === result.sources && !state.items.length) {
		grid.dataset.state = 'error';
		grid.innerHTML = errorStateHTML({
			title: 'Could not reach your creations',
			body: 'Nothing loaded. Your work is safe. This is only the view. Try again in a moment.',
			scope: 'mine',
		});
		grid.removeAttribute('aria-busy');
		return;
	}

	renderCounts();
	$('mn-stats').hidden = !state.items.length;
	$('mn-controls').hidden = state.items.length < 2;
	// Most accounts have never made a 360 scene; the chip appears once one exists.
	const captureChip = document.querySelector('.mn-chip[data-filter="capture"]');
	if (captureChip) captureChip.hidden = !state.items.some((i) => i.kind === 'capture');
	$('mn-elsewhere').hidden = false;
	render();
}

function wireControls() {
	const grid = $('mn-grid');

	document.querySelectorAll('.mn-chip').forEach((chip) => {
		chip.addEventListener('click', () => setFilter(chip.dataset.filter));
	});

	document.querySelectorAll('[data-stat-filter]').forEach((tile) => {
		tile.addEventListener('click', (e) => {
			e.preventDefault();
			setFilter(tile.dataset.statFilter);
			grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
		});
	});

	let debounce = 0;
	$('mn-search-input').addEventListener('input', (e) => {
		clearTimeout(debounce);
		const value = e.target.value;
		debounce = window.setTimeout(() => {
			state.query = value;
			render();
		}, 140);
	});

	grid.addEventListener('click', async (e) => {
		const clear = e.target.closest('[data-sk-action="mn-clear"]');
		if (clear) {
			$('mn-search-input').value = '';
			state.query = '';
			setFilter('all');
			return;
		}

		const more = e.target.closest('[data-menu-key]');
		if (more) {
			const item = itemByKey(more.dataset.menuKey);
			if (item) openModelMenu(more, { creationId: item.id, isPrivate: item.visibility === 'private' });
			return;
		}

		const rename = e.target.closest('[data-rename-key]');
		if (rename) {
			e.preventDefault();
			startRename(rename.dataset.renameKey);
			return;
		}

		const cancel = e.target.closest('[data-rename-cancel]');
		if (cancel) {
			e.preventDefault();
			const form = cancel.closest('[data-rename-form]');
			if (form) cancelRename(form.dataset.renameForm);
			return;
		}

		const del = e.target.closest('[data-delete-key]');
		if (del) {
			e.preventDefault();
			await confirmAndDelete(del.dataset.deleteKey, del);
			return;
		}

		const copy = e.target.closest('[data-copy]');
		if (!copy) return;
		e.preventDefault();
		const url = new URL(copy.dataset.copy, location.origin).href;
		const copied = itemByKey(copy.dataset.copyKey);
		try {
			await navigator.clipboard.writeText(url);
			// A private model's link opens for its owner only; say so at the moment
			// someone is about to send it to another person.
			if (copied?.visibility === 'private') toast('Link copied. It is private, so only you can open it.', { duration: 3600 });
			const original = copy.textContent;
			copy.textContent = 'Copied';
			copy.classList.add('is-done');
			setTimeout(() => {
				copy.textContent = original;
				copy.classList.remove('is-done');
			}, 1400);
		} catch {
			// Clipboard blocked (permission, insecure context): fall back to
			// selecting the URL so the person can copy it by hand.
			window.prompt('Copy this link', url);
		}
	});

	// A poster that 404s (thumbnail purged, avatar never rendered one) must not
	// leave a broken-image glyph in the card; swap it for the monogram tile.
	grid.addEventListener(
		'error',
		(e) => {
			const img = e.target;
			if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-mn-poster')) return;
			// The card-sized copy failed (resizer refused the host, variant not
			// made yet): try the original once before giving up on a poster.
			const original = img.dataset.mnOriginal;
			if (original && img.getAttribute('src') !== original) {
				img.src = original;
				return;
			}
			const thumb = img.closest('.mn-thumb');
			const name = thumb?.dataset.name || '';
			const span = document.createElement('span');
			span.className = 'mn-mono';
			span.setAttribute('aria-hidden', 'true');
			span.textContent = monogram(name);
			img.replaceWith(span);
			if (thumb) thumb.dataset.poster = '0';
		},
		true,
	);

	grid.addEventListener('submit', (e) => {
		const form = e.target.closest('[data-rename-form]');
		if (!form) return;
		e.preventDefault();
		submitRename(form.dataset.renameForm, form);
	});

	grid.addEventListener('keydown', (e) => {
		if (e.key !== 'Escape') return;
		const form = e.target.closest?.('[data-rename-form]');
		if (!form || form.getAttribute('aria-busy') === 'true') return;
		e.preventDefault();
		cancelRename(form.dataset.renameForm);
	});

	grid.addEventListener('change', (e) => {
		const select = e.target.closest('[data-vis-key]');
		if (select) changeVisibility(select.dataset.visKey, select.value, select);
	});

	$('mn-more-btn')?.addEventListener('click', loadOlderModels);
	wireUndoBar();

	attachRetry(grid, () => {
		grid.dataset.state = 'list';
		grid.innerHTML = skeletons();
		grid.setAttribute('aria-busy', 'true');
		boot();
	});
}

wireControls();
boot();
