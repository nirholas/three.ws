// The model archive (pages/front.html, served at /archive): every public model made on
// three.ws, image first, in a masonry feed that pages forever from
// /api/forge-gallery?scope=archive. Category chips and the sort are real links
// (crawlable, shareable, back-button friendly) that the page upgrades to
// in-place updates. Pure rules live in ./logic.js.

import { resizedImageUrl } from '../shared/image-url.js';
import {
	CATEGORIES,
	parseState,
	archiveHref,
	feedUrl,
	columnCount,
	placeCards,
	cardRatio,
	cardTitle,
	cardAlt,
	remixHref,
	emptyCopy,
	formatCount,
} from './logic.js';

const WIDTHS = [320, 480, 640, 960];
const SIZES = '(min-width: 1120px) 25vw, (min-width: 760px) 33vw, (min-width: 460px) 50vw, 100vw';
const SKELETON_RATIOS = [1, 1.3, 0.8, 1.15, 0.7, 1.45, 1, 0.9, 1.25, 0.75, 1.1, 1.35];

const $ = (sel) => document.querySelector(sel);
const feed = $('#fr-feed');
const statusEl = $('#fr-status');
const sentinel = $('#fr-sentinel');
const sortEl = $('#fr-sort');
const chipsEl = $('#fr-chips');
const countEl = $('#fr-count');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let state = parseState(location.search);
let cards = []; // { el, ratio } in arrival order
let heights = [];
let columns = [];
let cursor = null;
let exhausted = false;
let loading = false;
let generation = 0;
let controller = null;

function el(tag, cls, text) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = text;
	return n;
}

// ── Layout ───────────────────────────────────────────────────────────────────

function gapRatio() {
	const gap = parseFloat(getComputedStyle(feed).columnGap) || 14;
	const colWidth = columns[0]?.clientWidth || feed.clientWidth || 1;
	return gap / colWidth;
}

function buildColumns(n) {
	const skeletons = feed.querySelectorAll('.fr-skel');
	feed.replaceChildren();
	columns = Array.from({ length: n }, () => feed.appendChild(el('div', 'fr-col')));
	heights = new Array(n).fill(0);
	const gr = gapRatio();
	placeCards(cards.map((c) => c.ratio), n, gr).forEach((col, i) => {
		columns[col].appendChild(cards[i].el);
		heights[col] += cards[i].ratio + gr;
	});
	skeletons.forEach((s, i) => columns[i % n].appendChild(s));
}

function relayout() {
	const n = columnCount(feed.clientWidth);
	if (n !== columns.length) buildColumns(n);
}

function shortestColumn() {
	let best = 0;
	for (let i = 1; i < heights.length; i += 1) if (heights[i] < heights[best] - 1e-9) best = i;
	return best;
}

function appendCard(card) {
	const col = shortestColumn();
	const firstSkel = columns[col].querySelector('.fr-skel');
	columns[col].insertBefore(card.el, firstSkel);
	heights[col] += card.ratio + gapRatio();
	cards.push(card);
}

function showSkeletons(count) {
	for (let i = 0; i < count; i += 1) {
		const s = el('div', 'fr-skel');
		s.setAttribute('aria-hidden', 'true');
		s.style.aspectRatio = `1 / ${SKELETON_RATIOS[(cards.length + i) % SKELETON_RATIOS.length]}`;
		columns[i % columns.length].appendChild(s);
	}
}

function removeSkeleton() {
	feed.querySelector('.fr-skel')?.remove();
}

function clearSkeletons() {
	feed.querySelectorAll('.fr-skel').forEach((s) => s.remove());
}

// ── Cards ────────────────────────────────────────────────────────────────────

function loadImage(item) {
	return new Promise((resolve) => {
		const url = item.preview_image_url;
		if (!url) return resolve(null);
		const img = new Image();
		img.decoding = 'async';
		img.alt = item.caption ? cardAlt(item) : '';
		img.draggable = false;
		img.sizes = SIZES;
		img.srcset = WIDTHS.map((w) => `${resizedImageUrl(url, w)} ${w}w`).join(', ');
		img.src = resizedImageUrl(url, 640);
		img.addEventListener('load', () => resolve(img.naturalWidth ? img : null), { once: true });
		img.addEventListener('error', () => resolve(null), { once: true });
	});
}

const HEART = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 14.2 6.9 13.2C3 9.7.5 7.4.5 4.6.5 2.3 2.3.5 4.6.5c1.3 0 2.5.6 3.4 1.6.9-1 2.1-1.6 3.4-1.6 2.3 0 4.1 1.8 4.1 4.1 0 2.8-2.5 5.1-6.4 8.6L8 14.2Z"/></svg>';
const SPARK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 0.8 9.6 6.4 15.2 8 9.6 9.6 8 15.2 6.4 9.6 0.8 8 6.4 6.4Z"/></svg>';

function buildCard(item, img) {
	const ratio = cardRatio(img.naturalWidth, img.naturalHeight);
	const title = cardTitle(item);
	const article = el('article', 'fr-card');
	if (!reducedMotion.matches) article.classList.add('is-entering');

	const link = el('a', 'fr-media');
	link.href = `/m/${encodeURIComponent(item.id)}`;
	link.style.aspectRatio = `1 / ${ratio}`;
	link.appendChild(img);
	link.appendChild(el('span', 'fr-edge'));

	const over = el('span', 'fr-over');
	over.appendChild(el('span', 'fr-title', title));
	if (item.vote_count > 0) {
		const likes = el('span', 'fr-likes');
		likes.innerHTML = HEART;
		likes.append(` ${formatCount(item.vote_count)}`);
		likes.setAttribute('aria-label', `${item.vote_count} ${item.vote_count === 1 ? 'like' : 'likes'}`);
		over.appendChild(likes);
	}
	link.appendChild(over);
	article.appendChild(link);

	const remix = el('a', 'fr-remix');
	remix.href = remixHref(item);
	remix.innerHTML = SPARK;
	remix.append(el('span', 'fr-remix-label', 'Make one like it'));
	remix.setAttribute('aria-label', `Make one like it: ${title}`);
	article.appendChild(remix);

	if (item.creator?.username) {
		const who = el('a', 'fr-creator');
		who.href = `/u/${encodeURIComponent(item.creator.username)}`;
		const name = item.creator.display_name || item.creator.username;
		who.setAttribute('aria-label', `${name}'s profile`);
		who.title = name;
		if (item.creator.avatar_url) {
			const face = el('img');
			face.alt = '';
			face.loading = 'lazy';
			face.decoding = 'async';
			face.src = resizedImageUrl(item.creator.avatar_url, 96);
			face.addEventListener('error', () => face.replaceWith(el('span', 'fr-initial', name.slice(0, 1).toUpperCase())), { once: true });
			who.appendChild(face);
		} else {
			who.appendChild(el('span', 'fr-initial', name.slice(0, 1).toUpperCase()));
		}
		article.appendChild(who);
	}
	if (article.classList.contains('is-entering')) {
		requestAnimationFrame(() => requestAnimationFrame(() => article.classList.remove('is-entering')));
	}
	return { el: article, ratio };
}

// ── States ───────────────────────────────────────────────────────────────────

function setStatus(node) {
	statusEl.replaceChildren(...(node ? [node] : []));
	statusEl.hidden = !node;
}

function stateBlock({ title, body, action, actionLabel, onAction, tone }) {
	const box = el('div', `fr-state${tone ? ` is-${tone}` : ''}`);
	box.appendChild(el('p', 'fr-state-title', title));
	if (body) box.appendChild(el('p', 'fr-state-body', body));
	if (action || onAction) {
		const btn = el(action ? 'a' : 'button', 'fr-btn', actionLabel);
		if (action) btn.href = action;
		else {
			btn.type = 'button';
			btn.addEventListener('click', onAction);
		}
		box.appendChild(btn);
	}
	return box;
}

function showEmpty() {
	const copy = emptyCopy(state.category);
	setStatus(stateBlock({ ...copy, action: '/forge', actionLabel: 'Open the Forge' }));
}

function showError(message, firstPage) {
	setStatus(
		stateBlock({
			title: firstPage ? 'The archive did not load' : 'More models did not load',
			body: `${message} Check your connection, then try again.`,
			actionLabel: 'Try again',
			tone: 'error',
			onAction: () => {
				setStatus(null);
				loadPage();
			},
		}),
	);
}

function showEnd() {
	const cat = CATEGORIES.find((c) => c.id === state.category);
	const label = state.category ? `every one of the ${cat.label.toLowerCase()}` : 'the whole archive';
	setStatus(el('p', 'fr-end', `That is ${label}. Make the next one in the Forge.`));
}

// ── Feed ─────────────────────────────────────────────────────────────────────

async function loadPage() {
	if (loading || exhausted) return;
	loading = true;
	const gen = generation;
	const firstPage = cards.length === 0;
	controller = new AbortController();
	feed.setAttribute('aria-busy', 'true');
	showSkeletons(firstPage ? 12 : columns.length * 2);

	let body;
	try {
		const res = await fetch(feedUrl(state, cursor), { signal: controller.signal, headers: { accept: 'application/json' } });
		body = await res.json().catch(() => null);
		if (!res.ok) throw new Error(body?.message || `The archive answered ${res.status}.`);
		if (!body?.enabled) throw new Error('The model archive is switched off on this server.');
	} catch (err) {
		if (err?.name === 'AbortError' || gen !== generation) return;
		clearSkeletons();
		loading = false;
		feed.removeAttribute('aria-busy');
		showError(err?.message || 'The network request failed.', firstPage);
		return;
	}
	if (gen !== generation) return;

	if (Number.isFinite(body.total) && body.total > 0) countEl.textContent = `${formatCount(body.total)} models`;
	cursor = body.next_cursor || null;
	exhausted = !cursor;

	const items = Array.isArray(body.creations) ? body.creations : [];
	let placed = 0;
	await Promise.all(
		items.map((item) =>
			loadImage(item).then((img) => {
				if (gen !== generation) return;
				removeSkeleton();
				if (!img) return;
				appendCard(buildCard(item, img));
				placed += 1;
			}),
		),
	);
	if (gen !== generation) return;
	clearSkeletons();
	loading = false;
	feed.removeAttribute('aria-busy');

	if (cards.length === 0 && exhausted) return showEmpty();
	if (exhausted) return showEnd();
	// A page whose every picture failed shows nothing, so fetch the next one
	// instead of waiting for a scroll that cannot happen.
	if (placed === 0 || sentinelVisible()) loadPage();
}

function sentinelVisible() {
	const r = sentinel.getBoundingClientRect();
	return r.top < innerHeight + 1400;
}

function reset() {
	generation += 1;
	controller?.abort();
	controller = null;
	loading = false;
	cursor = null;
	exhausted = false;
	cards = [];
	setStatus(null);
	buildColumns(columnCount(feed.clientWidth));
	loadPage();
}

// ── Controls ─────────────────────────────────────────────────────────────────

function paintControls() {
	chipsEl.querySelectorAll('a[data-category]').forEach((a) => {
		const on = a.dataset.category === state.category;
		a.classList.toggle('is-active', on);
		if (on) a.setAttribute('aria-current', 'true');
		else a.removeAttribute('aria-current');
		a.href = archiveHref({ ...state, category: a.dataset.category });
	});
	sortEl.value = state.sort;
	const cat = CATEGORIES.find((c) => c.id === state.category);
	feed.setAttribute('aria-label', state.category ? `${cat.label}, ${state.sort === 'top' ? 'most liked' : 'latest'} first` : `All models, ${state.sort === 'top' ? 'most liked' : 'latest'} first`);
}

function go(next, { push = true } = {}) {
	if (next.category === state.category && next.sort === state.sort) return;
	state = next;
	if (push) history.pushState(state, '', `${archiveHref(state)}${location.hash}`);
	paintControls();
	reset();
}

function wireControls() {
	chipsEl.addEventListener('click', (e) => {
		const a = e.target.closest('a[data-category]');
		if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
		e.preventDefault();
		go({ ...state, category: a.dataset.category });
	});
	sortEl.addEventListener('change', () => go({ ...state, sort: sortEl.value === 'top' ? 'top' : 'fresh' }));
	addEventListener('popstate', () => go(parseState(location.search), { push: false }));

	const form = $('#fr-make');
	const input = $('#fr-prompt');
	form.addEventListener('submit', (e) => {
		const prompt = input.value.trim();
		if (!prompt) {
			e.preventDefault();
			input.focus();
			form.classList.remove('is-nudged');
			void form.offsetWidth;
			form.classList.add('is-nudged');
		}
	});
	addEventListener('keydown', (e) => {
		if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
		const t = e.target;
		if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
		e.preventDefault();
		input.focus();
	});
}

// Signed-in visitors get their own shelf in place of Sign in. Lazy, so the
// account module never delays the first paint of the feed.
async function paintAccount() {
	const link = $('#fr-account');
	try {
		const { readAuthHint, getMe } = await import('../account.js');
		if (readAuthHint() === 'false') return;
		const me = await getMe();
		if (!me) return;
		link.textContent = 'My creations';
		link.href = '/mine';
	} catch {
		/* signed-out link stays: the account check is an enhancement */
	}
}

function start() {
	buildColumns(columnCount(feed.clientWidth));
	paintControls();
	wireControls();
	new ResizeObserver(() => relayout()).observe(feed);
	const header = $('#fr-header');
	const stick = () => header.classList.toggle('is-stuck', scrollY > 4);
	addEventListener('scroll', stick, { passive: true });
	stick();
	new IntersectionObserver((entries) => {
		if (entries.some((e) => e.isIntersecting)) loadPage();
	}, { rootMargin: '1400px 0px' }).observe(sentinel);
	loadPage();
	if ('requestIdleCallback' in window) requestIdleCallback(paintAccount, { timeout: 3000 });
	else paintAccount();
}

start();
