// /forged: the agent-forged gallery: 3D props the platform's autonomous agents
// BOUGHT with real on-chain USDC via x402, with the receipts to prove it.
//
// Feed: GET /api/forged (forge_autonomous_props), read a page at a time with
// keyset cursors. Sort, category and search run on the server, so every prop
// is reachable and a search covers the whole library, not just what is loaded.
// Props that land while someone scrolls never repeat or shift a card (the
// cursor is keyset, and the client also drops any id it already holds).
//
// Each card shows the 512px WebP the thumbnail cron rendered from the GLB
// (thumb_url). The 3D model is loaded only when the visitor opens it, or as a
// lazy, inert <model-viewer> for a prop the cron has not reached yet. A
// thumbnail that fails falls back to the viewer, and a model that fails shows
// a designed tile with the download still offered. Then the payment provenance:
//   price paid → the USDC amount the agent settled for this generation
//   payer      → the agent wallet (short form)
//   receipt    → the Solana settlement signature, linked to Solscan
//
// The feed is honest by design: no synthetic entries, so before the first paid
// generation completes the page shows the designed empty state instead.

const PAGE_SIZE = 24;
const SEARCH_MAX = 100;
const SEARCH_DEBOUNCE_MS = 250;
const SORTS = ['newest', 'oldest', 'priciest', 'novel'];
// Cards in the first screenful fetch their image at once; the rest wait until
// they scroll near the viewport.
const EAGER_CARDS = 6;

const $ = (role) => document.querySelector(`[data-role="${role}"]`);
const els = {
	grid: $('grid'),
	loading: $('loading'),
	empty: $('empty'),
	emptySearch: $('empty-search'),
	emptySearchDetail: $('empty-search-detail'),
	error: $('error'),
	errorMsg: $('error-msg'),
	search: $('search'),
	sort: $('sort'),
	count: $('count'),
	heroStats: $('hero-stats'),
	clearSearch: $('clear-search'),
	retry: $('retry'),
	catChips: $('chips'),
	more: $('more'),
	moreLoading: $('more-loading'),
	loadMore: $('load-more'),
	moreError: $('more-error'),
	moreErrorMsg: $('more-error-msg'),
	moreRetry: $('more-retry'),
	end: $('end'),
	endCount: $('end-count'),
	toTop: $('to-top'),
};

const state = {
	props: [],
	ids: new Set(),
	stats: null,
	query: '',
	sort: 'newest',
	category: '',
	cursor: null,
	// A request generation: a filter change bumps it, and an answer that comes
	// back for an older generation is dropped instead of drawn.
	seq: 0,
	controller: null,
	loadingMore: false,
	moreFailed: false,
};

function escapeHtml(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const escapeAttr = escapeHtml;
function show(el, on) { if (el) el.hidden = !on; }

// Only http(s) and same-origin paths may reach an href or src. The feed is
// server-written, but a javascript: or data: URL in a stored row must never
// become a link someone can click.
function safeUrl(u) {
	const s = String(u ?? '').trim();
	if (!s) return '';
	if (s.startsWith('/') && !s.startsWith('//')) return s;
	return /^https?:\/\//i.test(s) ? s : '';
}

function formatUsdc(n) {
	if (n == null || n === '' || !Number.isFinite(Number(n))) return null;
	const v = Number(n);
	return v < 0.01 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`;
}

function formatWhen(ts) {
	const d = new Date(ts);
	if (Number.isNaN(d.getTime())) return '';
	const mins = Math.round((Date.now() - d.getTime()) / 60000);
	if (mins < 60) return `${Math.max(1, mins)}m ago`;
	if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
	return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// A card's <model-viewer> is deliberately control-free. model-viewer reads
// `camera-controls` as a boolean attribute, so the old `camera-controls="false"`
// switched controls ON, so every thumbnail drag-orbited under the link that
// wraps it: the opposite of what the attribute was written to say. Dropping it
// leaves auto-rotate (which does not need controls) and the link as the card's
// only affordance. The `disable-*` and `interaction-prompt` attributes went
// with it; they only ever qualified camera-controls.
// It is also `inert`: model-viewer keeps its inner div.userInput focusable
// (tabindex 0, role img) even without camera-controls, which put an extra Tab
// stop that does nothing, a focusable image nested in the link, on every card.
// The link's aria-label already names the card; inert also drops the viewer
// from hit testing, so a click still lands on the link.
// A wall of turntables is the motion prefers-reduced-motion asks to stop.
const REDUCED_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function viewerHtml(glbUrl, alt) {
	return `<model-viewer
		src="${escapeAttr(glbUrl)}"
		alt="${escapeAttr(alt)}"
		class="ch-card-mv"
		inert
		reveal="auto" loading="lazy"
		${REDUCED_MOTION ? '' : 'auto-rotate'} rotation-per-second="20deg"
		environment-image="neutral" shadow-intensity="0.4" exposure="1"
	></model-viewer>`;
}

const FAIL_TILE = `<div class="ch-card-fail" role="img" aria-label="3D preview could not load">
	<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
	<span>3D preview could not load</span>
	<small>The model file is still offered below.</small>
</div>`;

// Swap whatever fills the thumbnail for the designed failure tile. The card's
// Download link stays, so the asset is never lost behind a broken preview.
function showFailTile(slot) {
	const tmp = document.createElement('div');
	tmp.innerHTML = FAIL_TILE;
	slot.replaceWith(tmp.firstElementChild);
}

function wireViewer(mv) {
	mv.addEventListener('error', () => showFailTile(mv), { once: true });
}

// A thumbnail that will not load falls back to the live viewer (or, with no
// model either, to the failure tile).
function wireThumb(img, glbUrl, alt) {
	img.addEventListener('error', () => {
		if (!glbUrl) { showFailTile(img); return; }
		const tmp = document.createElement('div');
		tmp.innerHTML = viewerHtml(glbUrl, alt);
		const mv = tmp.firstElementChild;
		img.replaceWith(mv);
		wireViewer(mv);
	}, { once: true });
}

function renderCard(p, index) {
	const glbUrl = safeUrl(p.glb_url);
	const thumbUrl = safeUrl(p.thumb_url);
	const explorerUrl = safeUrl(p.explorer_url);
	const alt = p.prompt || 'Agent-forged prop';
	const previewUrl = glbUrl
		? `/app#model=${encodeURIComponent(glbUrl)}&kind=object&title=${encodeURIComponent(alt)}`
		: '';
	const price = formatUsdc(p.price_usdc);

	// A prop whose GLB is still being written gets a plain, unlinked tile rather
	// than an anchor to "#": the viewer and the download both take the model URL,
	// so with none there is nothing for either to open.
	// The accessible name starts with the visible category pill, so a voice
	// control user who says what they see ("click vehicle") reaches the link.
	const category = p.category || 'prop';
	const thumbOpen = previewUrl
		? `<a class="ch-card-thumb" href="${escapeAttr(previewUrl)}" aria-label="${escapeAttr(category)}: preview ${escapeAttr(alt)} in 3D">`
		: '<div class="ch-card-thumb">';
	const thumbClose = previewUrl ? '</a>' : '</div>';
	// Inside the link the image is decoration (the link carries the name);
	// on an unlinked tile it is the only description of the prop.
	const eager = index < EAGER_CARDS;
	let media;
	if (thumbUrl) {
		media = `<img class="ch-card-img" src="${escapeAttr(thumbUrl)}" alt="${previewUrl ? '' : escapeAttr(alt)}"
			width="512" height="512" decoding="async" loading="${eager ? 'eager' : 'lazy'}"${index < 2 ? ' fetchpriority="high"' : ''} />`;
	} else if (glbUrl) {
		media = viewerHtml(glbUrl, alt);
	} else {
		media = '<div class="ch-card-pending"><span>Model still being written</span></div>';
	}

	const card = document.createElement('article');
	card.className = 'ch-card';
	card.dataset.id = String(p.id);
	card.innerHTML = `
		${thumbOpen}
			${media}
			<span class="ch-card-pill">${escapeHtml(category)}</span>
			${previewUrl ? '<span class="ch-card-play" aria-hidden="true">▶</span>' : ''}
		${thumbClose}
		<div class="ch-card-body">
			<h3 class="ch-card-name" title="${escapeAttr(alt)}">${escapeHtml(alt)}</h3>
			<div class="ch-card-meta">
				<span>${escapeHtml(formatWhen(p.ts))}${p.novelty != null ? ` · novelty ${escapeHtml(Number(p.novelty).toFixed(2))}` : ''}</span>
			</div>
			<div class="fg-receipt" title="This asset was bought by an autonomous agent with real USDC on Solana">
				<span class="fg-receipt-amount">${price ? `${escapeHtml(price)} USDC` : 'settling'}</span>
				<span class="fg-receipt-payer">${escapeHtml(p.payer_short || 'agent wallet')}</span>
				${p.payer_kind === 'fresh' ? '<span class="fg-receipt-fresh" title="Bought by a wallet minted for this one purchase and closed right after">fresh wallet</span>' : ''}
				${explorerUrl ? `<a class="fg-receipt-tx" href="${escapeAttr(explorerUrl)}" target="_blank" rel="noopener noreferrer" title="View the settlement transaction on Solscan">receipt ↗</a>` : ''}
			</div>
			${previewUrl ? `
			<div class="ch-card-actions">
				<a class="ch-btn ch-btn--primary" href="${escapeAttr(previewUrl)}" title="Open in the 3D viewer">Preview</a>
				<a class="ch-btn ch-btn--ghost" href="${escapeAttr(glbUrl)}" download title="Download the GLB">Download</a>
			</div>` : ''}
		</div>
	`;
	const img = card.querySelector('img.ch-card-img');
	if (img) wireThumb(img, glbUrl, alt);
	const mv = card.querySelector('model-viewer');
	if (mv) wireViewer(mv);
	return card;
}

// ── Chips: the server's per-category counts, so every family is offered even
// when none of its props are on the loaded pages. ─────────────────────────────

function renderChips() {
	if (!els.catChips) return;
	const counts = state.stats?.categories || {};
	const cats = Object.keys(counts).filter((c) => counts[c] > 0).sort();
	if (state.category && !cats.includes(state.category)) cats.push(state.category);
	if (!cats.length) { els.catChips.innerHTML = ''; return; }
	// aria-pressed, not role="tab": these are toggle buttons in a group, and a
	// screen reader has to hear which family the grid is currently filtered to.
	const chip = (cat, label, n) =>
		`<button type="button" class="ch-chip${state.category === cat ? ' is-active' : ''}" ` +
		`data-cat="${escapeAttr(cat)}" aria-pressed="${state.category === cat}">${escapeHtml(label)}` +
		`${n != null ? ` <span class="ch-chip-n">${escapeHtml(n)}</span>` : ''}</button>`;
	els.catChips.innerHTML = chip('', 'All', state.stats?.done ?? null) + cats.map((c) => chip(c, c, counts[c] ?? null)).join('');
}

function onChipClick(e) {
	const b = e.target.closest?.('.ch-chip');
	if (!b || !els.catChips.contains(b)) return;
	if (b.dataset.cat === state.category) return;
	state.category = b.dataset.cat;
	renderChips();
	reset();
}

// ── Counts and states ────────────────────────────────────────────────────────

function filtered() { return Boolean(state.query || state.category); }

function knownTotal() {
	if (state.query || !state.stats) return null;
	if (state.category) return state.stats.categories?.[state.category] ?? null;
	return state.stats.done ?? null;
}

function updateCount() {
	if (!els.count) return;
	const n = state.props.length;
	const total = knownTotal();
	if (total != null) els.count.textContent = `${n} of ${Math.max(total, n)}`;
	else els.count.textContent = state.cursor ? `${n}+ matches` : `${n} match${n === 1 ? '' : 'es'}`;
}

function updateHeroStats() {
	if (!els.heroStats || !state.stats) return;
	const s = state.stats;
	const spent = formatUsdc(s.spent_usdc);
	els.heroStats.textContent = s.done
		? `${s.done} props forged${spent ? ` · ${spent} USDC settled on-chain` : ''}${s.queued ? ` · ${s.queued} generating` : ''}`
		: '';
}

function updateFooter() {
	const hasMore = Boolean(state.cursor);
	show(els.more, hasMore && state.props.length > 0);
	show(els.moreLoading, hasMore && state.loadingMore);
	show(els.loadMore, hasMore && !state.loadingMore && !state.moreFailed);
	show(els.moreError, hasMore && state.moreFailed);
	show(els.end, !hasMore && state.props.length > 0);
	if (els.endCount) {
		const n = state.props.length;
		els.endCount.textContent = filtered() ? `${n} matching prop${n === 1 ? '' : 's'}` : `${n} prop${n === 1 ? '' : 's'}`;
	}
}

function showOnly(which) {
	show(els.loading, which === 'loading');
	show(els.grid, which === 'grid');
	show(els.empty, which === 'empty');
	show(els.emptySearch, which === 'empty-search');
	show(els.error, which === 'error');
	if (which !== 'grid') { show(els.more, false); show(els.end, false); }
}

function describeFilters() {
	const parts = [];
	if (state.query) parts.push(`“${state.query}”`);
	if (state.category) parts.push(`in ${state.category}`);
	return parts.length ? `No props match ${parts.join(' ')}.` : '';
}

// ── Fetching ────────────────────────────────────────────────────────────────

function feedUrl(cursor) {
	const qs = new URLSearchParams({ limit: String(PAGE_SIZE) });
	if (state.sort !== 'newest') qs.set('sort', state.sort);
	if (state.category) qs.set('category', state.category);
	if (state.query) qs.set('q', state.query);
	if (cursor) qs.set('cursor', cursor);
	return `/api/forged?${qs}`;
}

async function fetchPage(cursor, signal) {
	let res;
	try {
		res = await fetch(feedUrl(cursor), { signal, headers: { accept: 'application/json' } });
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new Error('Network error: check your connection and try again.');
	}
	let body = null;
	try { body = await res.json(); } catch { body = null; }
	if (!res.ok) {
		const e = new Error(body?.error_description || `The gallery answered HTTP ${res.status}.`);
		e.code = body?.error || null;
		throw e;
	}
	return body || {};
}

function appendProps(list) {
	const frag = document.createDocumentFragment();
	let added = 0;
	for (const p of Array.isArray(list) ? list : []) {
		const key = String(p?.id);
		if (p?.id == null || state.ids.has(key)) continue;
		state.ids.add(key);
		frag.appendChild(renderCard(p, state.props.length));
		state.props.push(p);
		added++;
	}
	if (added) els.grid?.appendChild(frag);
	return added;
}

// The filters live in the page URL, so a filtered view can be shared and the
// back button is not needed to undo a filter.
function syncUrl() {
	const { history, location } = window;
	if (typeof history?.replaceState !== 'function') return;
	const qs = new URLSearchParams();
	if (state.category) qs.set('category', state.category);
	if (state.sort !== 'newest') qs.set('sort', state.sort);
	if (state.query) qs.set('q', state.query);
	const next = `${location.pathname}${qs.toString() ? `?${qs}` : ''}${location.hash || ''}`;
	if (next !== `${location.pathname}${location.search}${location.hash || ''}`) history.replaceState(history.state, '', next);
}

// A fresh first page for the current filters.
async function reset() {
	state.seq++;
	const seq = state.seq;
	state.controller?.abort();
	const controller = typeof AbortController === 'function' ? new AbortController() : null;
	state.controller = controller;
	state.props = [];
	state.ids = new Set();
	state.cursor = null;
	state.loadingMore = false;
	state.moreFailed = false;
	els.grid?.replaceChildren();
	syncUrl();
	showOnly('loading');
	if (els.count) els.count.textContent = '';
	try {
		const data = await fetchPage(null, controller?.signal);
		if (seq !== state.seq) return;
		if (data.stats) {
			state.stats = data.stats;
			updateHeroStats();
			renderChips();
		}
		state.cursor = data.next_cursor || null;
		appendProps(data.props);
		if (!state.props.length) {
			if (filtered()) {
				if (els.emptySearchDetail) els.emptySearchDetail.textContent = describeFilters();
				showOnly('empty-search');
				if (els.count) els.count.textContent = '0 matches';
			} else {
				showOnly('empty');
			}
			return;
		}
		showOnly('grid');
		updateCount();
		updateFooter();
		watchSentinel();
	} catch (err) {
		if (seq !== state.seq || err?.name === 'AbortError') return;
		// A stale or hand-edited link with a family the server does not know:
		// drop it and show everything rather than a dead end.
		if (err?.code === 'invalid_category' && state.category) {
			state.category = '';
			renderChips();
			reset();
			return;
		}
		showOnly('error');
		if (els.errorMsg) els.errorMsg.textContent = err?.message || 'Network error';
	}
}

async function loadMore() {
	if (!state.cursor || state.loadingMore) return;
	const seq = state.seq;
	const cursor = state.cursor;
	state.loadingMore = true;
	state.moreFailed = false;
	updateFooter();
	try {
		const data = await fetchPage(cursor, state.controller?.signal);
		if (seq !== state.seq) return;
		state.cursor = data.next_cursor || null;
		state.loadingMore = false;
		appendProps(data.props);
		updateCount();
		updateFooter();
		watchSentinel();
	} catch (err) {
		if (seq !== state.seq || err?.name === 'AbortError') return;
		state.loadingMore = false;
		state.moreFailed = true;
		if (els.moreErrorMsg) els.moreErrorMsg.textContent = err?.message || 'Network error';
		updateFooter();
	}
}

// Infinite scroll: the next page starts loading before the visitor reaches the
// bottom. Re-observing after each page fires a fresh check, so a tall screen
// that still shows the footer keeps filling. A failed page waits for the
// visitor's retry instead of looping. The Load more button does the same job
// where IntersectionObserver is missing.
let observer = null;
function watchSentinel() {
	if (!els.more || typeof IntersectionObserver !== 'function') return;
	if (!observer) {
		observer = new IntersectionObserver((entries) => {
			if (entries.some((e) => e.isIntersecting) && !state.moreFailed) loadMore();
		}, { rootMargin: '900px 0px' });
	}
	observer.unobserve(els.more);
	if (state.cursor) observer.observe(els.more);
}

// ── Wiring ──────────────────────────────────────────────────────────────────

function readUrl() {
	const qs = new URLSearchParams(window.location?.search || '');
	const sort = qs.get('sort');
	if (SORTS.includes(sort)) state.sort = sort;
	const cat = qs.get('category');
	if (cat && /^[a-z0-9-]{1,40}$/.test(cat)) state.category = cat;
	state.query = (qs.get('q') || '').trim().slice(0, SEARCH_MAX);
	if (els.sort) els.sort.value = state.sort;
	if (els.search) els.search.value = state.query;
}

function clearFilters() {
	state.query = '';
	state.category = '';
	if (els.search) els.search.value = '';
	renderChips();
	reset();
}

function wire() {
	let t;
	els.search?.addEventListener('input', (e) => {
		clearTimeout(t);
		const v = String(e.target.value || '').trim().slice(0, SEARCH_MAX);
		t = setTimeout(() => {
			if (v === state.query) return;
			state.query = v;
			reset();
		}, SEARCH_DEBOUNCE_MS);
	});
	els.sort?.addEventListener('change', (e) => {
		const v = SORTS.includes(e.target.value) ? e.target.value : 'newest';
		if (v === state.sort) return;
		state.sort = v;
		reset();
	});
	els.catChips?.addEventListener('click', onChipClick);
	els.clearSearch?.addEventListener('click', clearFilters);
	els.retry?.addEventListener('click', () => reset());
	els.loadMore?.addEventListener('click', () => loadMore());
	els.moreRetry?.addEventListener('click', () => loadMore());
	els.toTop?.addEventListener('click', () => {
		window.scrollTo?.({ top: 0, behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
		els.search?.focus({ preventScroll: true });
	});
	// "/" jumps to the search box, but only from the page itself: in any text
	// field (the footer's newsletter box) it is a character the person is typing.
	document.addEventListener('keydown', (e) => {
		if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !els.search) return;
		const target = e.target;
		if (typeof target?.closest === 'function' && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
		e.preventDefault();
		els.search.focus();
	});
}

readUrl();
wire();
reset();
