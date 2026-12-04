// The Hub (/hub): one workspace for every three.ws surface.
//
// Layout, left to right: a domain rail (3D, Agents, Trade, Markets, DeFi,
// Wallet, Play, Explore, Build), the tool list for the chosen domain, a tabbed
// stage, and a docked assistant. Each tab frames a real same-origin page; the
// frame is named `tws-os:...`, which is the signal public/nav.js already uses to
// drop a page's own header and footer, so a tool fills the stage with no
// duplicate chrome. Nothing here is a copy of a tool: the menu comes from
// /nav-data.js at runtime and the pages are the live ones.
//
// Pure rules live beside this file and are unit tested (tests/hub.test.js):
// domains.js (what belongs where, search), tabs.js (tab state, restore, deep
// links), assist.js (what the assistant may open), gallery.js (the wall of real
// creations on Home). See docs/hub.md.

import { icon, registerGlyph } from '../desktop/icons.js';
import { cleanTitle } from '../desktop/layout.js';
import { DOMAINS, buildCatalog, domainById, extraPages, groupsFor, pathOnly, searchCatalog } from './domains.js';
import { MAX_TABS, activateTab, closeTab, hashPath, isFramablePath, liveTabIds, openTab, restore, serialize, tabKey, updateTab } from './tabs.js';
import { assistantApps } from './assist.js';
import { WALL_FETCH, WALL_SIZE, wallTiles } from './gallery.js';

registerGlyph('wallet', '<path d="M17 8V6a1 1 0 0 0-1-1H6a2 2 0 0 0 0 4h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V7"/><path d="M16.5 14h.01"/>');
registerGlyph('code', '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>');
registerGlyph('sidebar', '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>');

const STORE = 'tws-hub:v1';
// Pins and recents are shared with /everything, so a tool pinned there is pinned here.
const FAV_KEY = 'tws:fav';
const RECENT_KEY = 'tws:recent';
const RECENT_LIMIT = 6;
const NEW_WINDOW_DAYS = 45;
const NEW_LIMIT = 8;
const CARD_LINKS = 4;
const SLOW_MS = 15000;
const NAV_DATA = '/nav-data.js';
const FEATURES = '/features.json';
const GALLERY = `/api/forge-gallery?scope=community&limit=${WALL_FETCH}`;
const PLACE = 'the three.ws Hub';
const FRAME_ALLOW = 'clipboard-read; clipboard-write; fullscreen; microphone; camera; xr-spatial-tracking; web-share';
const NARROW = matchMedia('(max-width: 900px)');

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const app = $('hub');
const railList = $('hub-rail');
const listBody = $('hub-list-body');
const listToggle = $('hub-list-toggle');
const tabsEl = $('hub-tabs');
const tabTools = $('hub-tab-tools');
const stage = $('hub-stage');
const home = $('hub-home');
const cardsEl = $('hub-domain-cards');
const newEl = $('hub-new');
const madeEl = $('hub-made');
const wallEl = $('hub-wall');
const dock = $('hub-assist');
const assistBtn = $('hub-assist-btn');
const scrim = $('hub-scrim');
const toastEl = $('hub-toast');
const searchInput = $('hub-q');
const resultsEl = $('hub-results');

// ---------- storage ----------
function readJson(key) {
	try {
		return JSON.parse(localStorage.getItem(key) || 'null');
	} catch {
		return null;
	}
}
function writeJson(key, value) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		/* storage blocked: the workspace lasts for this visit */
	}
}
const readList = (key) => {
	const v = readJson(key);
	return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
};

// ---------- state ----------
const saved = readJson(STORE);
let state = restore(saved);
const ui = {
	domain: saved && (saved.domain === 'home' || domainById(saved.domain)) ? saved.domain : 'home',
	list: !saved || saved.list !== false,
	assist: !!saved && saved.assist === true,
};
let catalog = null;
let catalogFailed = false;
let extras = [];
let favs = readList(FAV_KEY);
let recents = readList(RECENT_KEY);
/** tab id -> { wrap, frame, skel, slow, reverts } */
const frames = new Map();

function save() {
	writeJson(STORE, { ...serialize(state), domain: ui.domain, list: ui.list, assist: ui.assist });
}

function prettyPath(path) {
	const words = pathOnly(path).replace(/^\//, '').replace(/[/_-]+/g, ' ').trim();
	return words ? words[0].toUpperCase() + words.slice(1) : 'three.ws';
}

/** The menu (or page index) entry for a path, or a stand-in built from the path. */
function lookup(path) {
	const key = tabKey(path);
	const hit = (catalog || []).find((it) => tabKey(it.href) === key) || extras.find((it) => tabKey(it.href) === key);
	return hit || { href: path, title: prettyPath(path), desc: '', badge: '' };
}

const activeTab = () => state.tabs.find((t) => t.id === state.active) || null;

// ---------- toast ----------
let toastTimer = 0;
function toast(message) {
	toastEl.textContent = message;
	toastEl.classList.add('in');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => toastEl.classList.remove('in'), 4500);
}

// ---------- opening tools ----------
function remember(path) {
	const key = tabKey(path);
	recents = [key, ...recents.filter((p) => p !== key)].slice(0, RECENT_LIMIT);
	writeJson(RECENT_KEY, recents);
}

function open(path, title) {
	if (!isFramablePath(path)) return;
	const before = state.tabs.map((t) => t.id);
	state = openTab(state, { path, title: title || lookup(path).title });
	if (before.some((id) => !state.tabs.some((t) => t.id === id))) {
		toast(`The Hub keeps ${MAX_TABS} tabs open, so the one you used longest ago was closed.`);
	}
	remember(path);
	setSheet(false);
	paint();
	frames.get(state.active)?.frame.focus({ preventScroll: true });
}

function goHome() {
	state = activateTab(state, null);
	ui.domain = 'home';
	setSheet(false);
	paint();
}

function togglePin(path) {
	const key = tabKey(path);
	const pinned = favs.includes(key);
	favs = pinned ? favs.filter((p) => p !== key) : [key, ...favs];
	writeJson(FAV_KEY, favs);
	toast(pinned ? `Unpinned ${lookup(path).title}.` : `Pinned ${lookup(path).title}. Find it under Home.`);
	paint();
}

// ---------- rail ----------
function renderRail() {
	const entries = [{ id: 'home', label: 'Home', title: 'Home', icon: 'home' }, ...DOMAINS];
	railList.innerHTML = entries
		.map((d) => `<li><button type="button" class="hub-rail-btn" data-domain="${d.id}" title="${esc(d.title)}">${icon(d.icon, 20)}<span>${esc(d.label)}</span></button></li>`)
		.join('');
}
function paintRail() {
	for (const b of railList.querySelectorAll('[data-domain]')) {
		if (b.dataset.domain === ui.domain) b.setAttribute('aria-current', 'true');
		else b.removeAttribute('aria-current');
	}
}
railList.addEventListener('click', (e) => {
	const b = e.target.closest('[data-domain]');
	if (!b) return;
	if (b.dataset.domain === 'home') return goHome();
	selectDomain(b.dataset.domain);
});

function selectDomain(id) {
	if (!domainById(id)) return;
	ui.domain = id;
	ui.list = true;
	setSheet(true);
	paint();
	if (NARROW.matches) listBody.querySelector('a, button')?.focus({ preventScroll: true });
}

// ---------- tool list ----------
function rowHtml(it) {
	const key = tabKey(it.href);
	const pinned = favs.includes(key);
	const isOpen = state.tabs.some((t) => tabKey(t.path) === key);
	const current = activeTab() && tabKey(activeTab().path) === key;
	return (
		`<li class="hub-row${isOpen ? ' is-open' : ''}"${current ? ' data-current="true"' : ''}>` +
		`<a class="hub-item" href="${esc(it.href)}" data-open data-title="${esc(it.title)}" data-fk="i:${esc(key)}"${current ? ' aria-current="page"' : ''}>` +
		`<span class="hub-item-t">${esc(it.title)}${it.badge ? `<em class="hub-badge">${esc(it.badge)}</em>` : ''}</span>` +
		(it.desc ? `<span class="hub-item-d">${esc(it.desc)}</span>` : '') +
		`</a>` +
		`<button type="button" class="hub-pin-btn" data-pin="${esc(it.href)}" data-fk="p:${esc(key)}" aria-pressed="${pinned}" aria-label="${pinned ? 'Unpin' : 'Pin'} ${esc(it.title)}" title="${pinned ? 'Unpin' : 'Pin'}">${icon('pin', 15)}</button>` +
		`</li>`
	);
}
const sectionHtml = (label, body) => `<section class="hub-group"><h3 class="hub-group-h">${esc(label)}</h3>${body}</section>`;
const rowsHtml = (items) => `<ul class="hub-rows" role="list">${items.map(rowHtml).join('')}</ul>`;

function listHtml() {
	if (ui.domain === 'home') {
		const pins = favs.map(lookup);
		const recent = recents.filter((p) => !favs.includes(p)).map(lookup);
		return (
			`<header class="hub-list-head"><h2>Your shortcuts</h2><p>Tools you pinned and the ones you opened last.</p></header>` +
			sectionHtml('Pinned', pins.length ? rowsHtml(pins) : `<p class="hub-empty">Nothing pinned yet. Open a domain on the left and press the pin beside any tool to keep it here.</p>`) +
			sectionHtml('Recent', recent.length ? rowsHtml(recent) : `<p class="hub-empty">Tools you open show up here so you can jump back in.</p>`)
		);
	}
	const d = domainById(ui.domain);
	const head = `<header class="hub-list-head"><h2>${icon(d.icon, 18)}${esc(d.title)}</h2><p>${esc(d.blurb)}</p></header>`;
	if (catalogFailed) {
		return `${head}<div class="hub-error" role="alert"><p>The tool list did not load. Your open tabs still work.</p><button type="button" class="hub-btn" data-retry-catalog>Try again</button></div>`;
	}
	if (!catalog) return `${head}<div class="hub-skel-list" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span></div>`;
	return head + groupsFor(catalog, d.id).map((g) => sectionHtml(g.label, rowsHtml(g.items))).join('');
}

function paintList() {
	const focused = document.activeElement?.closest?.('#hub-list-body') ? document.activeElement.dataset.fk : null;
	const scroll = listBody.scrollTop;
	listBody.innerHTML = listHtml();
	listBody.setAttribute('aria-busy', String(!catalog && !catalogFailed && ui.domain !== 'home'));
	listBody.scrollTop = scroll;
	if (focused) listBody.querySelector(`[data-fk="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
let listDomain = ui.domain;

listBody.addEventListener('click', (e) => {
	const pin = e.target.closest('[data-pin]');
	if (pin) return togglePin(pin.dataset.pin);
	if (e.target.closest('[data-retry-catalog]')) loadCatalog();
});

function setList(on) {
	ui.list = on;
	paintChrome();
	save();
}
listToggle.innerHTML = icon('sidebar', 18);
listToggle.addEventListener('click', () => (NARROW.matches ? setSheet(app.dataset.sheet !== 'on') : setList(!ui.list)));

/** Under 900px the tool list is a sheet over the stage instead of a column. */
function setSheet(on) {
	const show = on && NARROW.matches;
	app.dataset.sheet = show ? 'on' : 'off';
	scrim.hidden = !show;
}
scrim.addEventListener('click', () => setSheet(false));
NARROW.addEventListener('change', () => {
	setSheet(false);
	paintChrome();
});

// ---------- tabs ----------
function paintTabs() {
	const hadFocus = tabsEl.contains(document.activeElement);
	const homeOn = state.active === null;
	tabsEl.innerHTML =
		`<div class="hub-tab hub-tab-home"><button type="button" role="tab" id="hub-tab-home" data-tab="home" aria-controls="hub-home" aria-selected="${homeOn}" tabindex="${homeOn ? 0 : -1}">${icon('home', 15)}<span>Home</span></button></div>` +
		state.tabs
			.map((t) => {
				const on = t.id === state.active;
				return (
					`<div class="hub-tab">` +
					`<button type="button" role="tab" id="hub-tab-${t.id}" data-tab="${t.id}" aria-controls="hub-panel-${t.id}" aria-selected="${on}" tabindex="${on ? 0 : -1}" aria-keyshortcuts="Delete" title="${esc(t.title)}"><span>${esc(t.title)}</span></button>` +
					`<button type="button" class="hub-tab-x" data-close="${t.id}" tabindex="-1" aria-label="Close ${esc(t.title)}" title="Close">${icon('close', 12)}</button>` +
					`</div>`
				);
			})
			.join('');
	const current = tabsEl.querySelector('[aria-selected="true"]');
	if (hadFocus) current?.focus({ preventScroll: true });
	current?.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function activate(id) {
	state = activateTab(state, id === 'home' ? null : id);
	paint();
}
function close(id) {
	state = closeTab(state, id);
	paint();
}
tabsEl.addEventListener('click', (e) => {
	const x = e.target.closest('[data-close]');
	if (x) return close(x.dataset.close);
	const t = e.target.closest('[data-tab]');
	if (t) activate(t.dataset.tab);
});
tabsEl.addEventListener('auxclick', (e) => {
	const t = e.target.closest('[data-tab]');
	if (e.button === 1 && t && t.dataset.tab !== 'home') {
		e.preventDefault();
		close(t.dataset.tab);
	}
});
tabsEl.addEventListener('keydown', (e) => {
	const t = e.target.closest('[data-tab]');
	if (!t) return;
	const ids = ['home', ...state.tabs.map((x) => x.id)];
	const i = ids.indexOf(t.dataset.tab);
	let next = null;
	if (e.key === 'ArrowRight') next = ids[(i + 1) % ids.length];
	else if (e.key === 'ArrowLeft') next = ids[(i - 1 + ids.length) % ids.length];
	else if (e.key === 'Home') next = ids[0];
	else if (e.key === 'End') next = ids[ids.length - 1];
	else if ((e.key === 'Delete' || e.key === 'Backspace') && t.dataset.tab !== 'home') {
		e.preventDefault();
		close(t.dataset.tab);
		return;
	}
	if (next) {
		e.preventDefault();
		activate(next);
	}
});

// ---------- frames ----------
function armSlow(f) {
	clearTimeout(f.slow);
	f.skel.querySelector('.hub-frame-slow').hidden = true;
	f.slow = setTimeout(() => {
		f.skel.querySelector('.hub-frame-slow').hidden = false;
	}, SLOW_MS);
}

function createFrame(tab) {
	const wrap = document.createElement('div');
	wrap.className = 'hub-frame';
	wrap.id = `hub-panel-${tab.id}`;
	wrap.setAttribute('role', 'tabpanel');
	wrap.setAttribute('aria-labelledby', `hub-tab-${tab.id}`);
	wrap.setAttribute('aria-busy', 'true');
	const skel = document.createElement('div');
	skel.className = 'hub-frame-skel';
	skel.innerHTML =
		`<div class="hub-frame-bones" aria-hidden="true"><span></span><span></span><span></span></div>` +
		`<div class="hub-frame-slow" role="status" hidden><p>This tool is taking longer than usual to load.</p>` +
		`<div><button type="button" class="hub-btn" data-frame-reload>Reload</button><a class="hub-btn" href="${esc(tab.path)}" target="_blank" rel="noopener">Open as a full page</a></div></div>`;
	const frame = document.createElement('iframe');
	// The `tws-os:` name is what tells a framed page (public/nav.js) to hide its own header and footer.
	frame.name = `tws-os:hub-${tab.id}`;
	frame.title = tab.title;
	frame.allow = FRAME_ALLOW;
	const f = { wrap, frame, skel, slow: 0, reverts: 0 };
	frame.addEventListener('load', () => onFrameLoad(tab.id));
	skel.querySelector('[data-frame-reload]').addEventListener('click', () => reload(tab.id));
	wrap.append(skel, frame);
	stage.append(wrap);
	frames.set(tab.id, f);
	armSlow(f);
	frame.src = tab.path;
	return f;
}

function dropFrame(id) {
	const f = frames.get(id);
	if (!f) return;
	clearTimeout(f.slow);
	f.wrap.remove();
	frames.delete(id);
}

function reload(id) {
	const f = frames.get(id);
	const tab = state.tabs.find((t) => t.id === id);
	if (!f || !tab) return;
	f.skel.hidden = false;
	f.wrap.setAttribute('aria-busy', 'true');
	armSlow(f);
	f.frame.src = tab.path;
}

function onFrameLoad(id) {
	const f = frames.get(id);
	const tab = state.tabs.find((t) => t.id === id);
	if (!f || !tab) return;
	clearTimeout(f.slow);
	f.skel.hidden = true;
	f.wrap.setAttribute('aria-busy', 'false');
	try {
		const loc = f.frame.contentWindow.location;
		if (loc.origin !== location.origin) return;
		const next = loc.pathname + loc.search + loc.hash;
		if (!isFramablePath(next)) {
			// The page left for the Hub or the desktop, which must not nest inside a tab.
			if (f.reverts++ < 1) return reload(id);
			toast(`${tab.title} sends you back to the home page, so it cannot stay in a tab.`);
			return close(id);
		}
		f.reverts = 0;
		const title = cleanTitle(f.frame.contentDocument.title, tab.title);
		f.frame.title = title;
		state = updateTab(state, id, { path: next, title });
	} catch {
		/* a cross-origin page: keep the tab's own title and path */
	}
	paintTabs();
	paintChrome();
	save();
}

function syncFrames() {
	const live = new Set(liveTabIds(state));
	for (const id of [...frames.keys()]) if (!live.has(id)) dropFrame(id);
	const tab = activeTab();
	if (tab && !frames.has(tab.id)) createFrame(tab);
	for (const [id, f] of frames) f.wrap.hidden = id !== state.active;
	home.hidden = state.active !== null;
}

// ---------- chrome: tab tools, list visibility, url ----------
$('hub-reload').innerHTML = icon('reload', 16);
$('hub-pin').innerHTML = icon('pin', 16);
$('hub-popout').innerHTML = icon('external', 16);
$('hub-reload').addEventListener('click', () => state.active && reload(state.active));
$('hub-pin').addEventListener('click', () => activeTab() && togglePin(activeTab().path));

function paintChrome() {
	const tab = activeTab();
	tabTools.hidden = !tab;
	if (tab) {
		const pinned = favs.includes(tabKey(tab.path));
		$('hub-pin').setAttribute('aria-pressed', String(pinned));
		$('hub-pin').setAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${tab.title}`);
		$('hub-popout').href = tab.path;
	}
	const listShown = NARROW.matches ? app.dataset.sheet === 'on' : ui.list;
	app.dataset.list = ui.list ? 'on' : 'off';
	listToggle.setAttribute('aria-expanded', String(listShown));
	listToggle.setAttribute('aria-label', listShown ? 'Hide the tool list' : 'Show the tool list');
	document.title = tab ? `${tab.title} · Hub · three.ws` : 'Hub · three.ws';
	const want = tab ? `#${encodeURI(tab.path)}` : '';
	if (location.hash !== want) history.replaceState(null, '', `${location.pathname}${location.search}${want}`);
}

function paint() {
	if (listDomain !== ui.domain) {
		listBody.scrollTop = 0;
		listDomain = ui.domain;
	}
	paintRail();
	paintList();
	paintTabs();
	syncFrames();
	paintChrome();
	save();
}

// ---------- links that open in a tab ----------
document.addEventListener('click', (e) => {
	if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	const a = e.target.closest('a');
	if (!a || !app.contains(a)) return;
	if (a.hasAttribute('data-hub-home')) {
		e.preventDefault();
		return goHome();
	}
	if (!a.hasAttribute('data-open')) return;
	const href = a.getAttribute('href');
	if (!isFramablePath(href)) return;
	e.preventDefault();
	open(href, a.dataset.title);
});
addEventListener('hashchange', () => {
	const path = hashPath(location.hash);
	if (path && (!activeTab() || tabKey(activeTab().path) !== tabKey(path))) open(path);
});
addEventListener('storage', (e) => {
	if (e.key !== FAV_KEY && e.key !== RECENT_KEY) return;
	favs = readList(FAV_KEY);
	recents = readList(RECENT_KEY);
	paintList();
	paintChrome();
});

// ---------- home: domain cards ----------
function cardHtml(d) {
	const items = groupsFor(catalog, d.id).flatMap((g) => g.items);
	const start = items.find((it) => pathOnly(it.href) === d.start);
	const picks = [start, ...items.filter((it) => it !== start && !it.advanced)].filter(Boolean).slice(0, CARD_LINKS);
	return (
		`<article class="hub-card">` +
		`<header><span class="hub-card-ico">${icon(d.icon, 18)}</span><div><h3>${esc(d.title)}</h3><p>${esc(d.blurb)}</p></div></header>` +
		`<ul role="list">${picks.map((it) => `<li><a href="${esc(it.href)}" data-open data-title="${esc(it.title)}">${esc(it.title)}${it.badge ? `<em class="hub-badge">${esc(it.badge)}</em>` : ''}</a></li>`).join('')}</ul>` +
		`<button type="button" class="hub-card-all" data-domain="${d.id}">All ${items.length} tools${icon('chevron', 13)}</button>` +
		`</article>`
	);
}
function paintCards() {
	if (catalogFailed) {
		cardsEl.innerHTML = `<div class="hub-error" role="alert"><p>The tool list did not load, so the Hub cannot show its domains yet.</p><button type="button" class="hub-btn" data-retry-catalog>Try again</button></div>`;
	} else if (catalog) {
		cardsEl.innerHTML = DOMAINS.map(cardHtml).join('');
	}
	cardsEl.setAttribute('aria-busy', String(!catalog && !catalogFailed));
}
cardsEl.addEventListener('click', (e) => {
	if (e.target.closest('[data-retry-catalog]')) return loadCatalog();
	const b = e.target.closest('[data-domain]');
	if (b) selectDomain(b.dataset.domain);
});

// ---------- home: the wall of real creations ----------
// Real output is the only decoration on Home (docs/research/3d-product-design-notes-2026-12.md).
// A tile opens the model page in a tab; "Use this prompt" puts its prompt in the box above.
let wall = [];
let wallPool = [];
const wallSkeleton = () => `<div class="hub-skel-wall" aria-hidden="true">${'<span></span>'.repeat(WALL_SIZE)}</div>`;
const tileHtml = (t, i) =>
	`<article class="hub-tile" data-tile="${t.id}">` +
	`<a class="hub-tile-open" href="${esc(t.href)}" data-open data-title="${esc(t.tab)}">` +
	`<img src="${esc(t.img)}" alt="" loading="${i < 3 ? 'eager' : 'lazy'}" decoding="async" />` +
	`<span class="hub-tile-title">${esc(t.title)}</span></a>` +
	`<button type="button" class="hub-tile-use" data-use-prompt="${t.id}" aria-label="Use this prompt: ${esc(t.title)}">Use this prompt</button>` +
	`</article>`;
function renderWall() {
	wallEl.dataset.count = String(wall.length);
	wallEl.innerHTML = wall.length
		? wall.map(tileHtml).join('')
		: `<div class="hub-empty hub-wall-empty"><p>Nothing has been shared to the public gallery yet. Describe a model in the box above and choose Make it in 3D to put the first one here.</p><button type="button" class="hub-btn" data-focus-prompt>Write a prompt</button></div>`;
}
async function paintWall() {
	madeEl.hidden = false;
	wallEl.setAttribute('aria-busy', 'true');
	wallEl.dataset.count = '';
	wallEl.innerHTML = wallSkeleton();
	try {
		const r = await fetch(GALLERY, { credentials: 'same-origin', headers: { accept: 'application/json' } });
		if (!r.ok) throw new Error(`gallery ${r.status}`);
		const payload = await r.json();
		// The public gallery can be switched off on the server. Then there is nothing to show or to fix.
		if (payload?.enabled === false) madeEl.hidden = true;
		wallPool = wallTiles(payload, WALL_FETCH);
		wall = wallPool.slice(0, WALL_SIZE);
		renderWall();
	} catch {
		wall = wallPool = [];
		wallEl.dataset.count = '';
		wallEl.innerHTML = `<div class="hub-error" role="alert"><p>The gallery did not load. Every 3D tool is still one click away on the rail.</p><button type="button" class="hub-btn" data-retry-wall>Try again</button></div>`;
	}
	wallEl.setAttribute('aria-busy', 'false');
}
// A preview that no longer exists leaves a hole: drop it and bring in the next creation.
wallEl.addEventListener(
	'error',
	(e) => {
		const tile = e.target instanceof HTMLImageElement ? e.target.closest('[data-tile]') : null;
		if (!tile) return;
		wallPool = wallPool.filter((t) => t.id !== tile.dataset.tile);
		wall = wallPool.slice(0, WALL_SIZE);
		renderWall();
	},
	true,
);
wallEl.addEventListener('click', (e) => {
	if (e.target.closest('[data-retry-wall]')) return paintWall();
	if (e.target.closest('[data-focus-prompt]')) return focusPrompt();
	const use = e.target.closest('[data-use-prompt]');
	const tile = use && wall.find((t) => t.id === use.dataset.usePrompt);
	if (!tile) return;
	promptInput.value = tile.prompt;
	syncPrompt();
	focusPrompt();
	toast('Prompt added. Edit it, then choose Make it in 3D.');
});

// ---------- data: the menu, then the full page index ----------
let catalogReady = null;
function loadCatalog() {
	catalogFailed = false;
	cardsEl.innerHTML = `<div class="hub-skel-cards" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span><span></span></div>`;
	paintCards();
	catalogReady = import(/* @vite-ignore */ NAV_DATA)
		.then((mod) => {
			// A menu entry for a shell (the desktop, the Hub itself) can never be a tab inside the Hub.
			catalog = buildCatalog(mod.NAV_GROUPS).filter((it) => isFramablePath(it.href));
			if (!catalog.length) throw new Error('empty menu');
		})
		.catch(() => {
			catalog = null;
			catalogFailed = true;
		})
		.then(() => {
			paintCards();
			paint();
		});
	return catalogReady;
}

let featuresRequest = null;
function loadFeatures() {
	if (!featuresRequest) {
		featuresRequest = fetch(FEATURES, { credentials: 'same-origin' })
			.then((r) => {
				if (!r.ok) throw new Error(`features ${r.status}`);
				return r.json();
			})
			.catch((err) => {
				featuresRequest = null;
				throw err;
			});
	}
	return featuresRequest;
}

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
function newPages(features) {
	const now = Date.now();
	const out = [];
	for (const s of features.sections || []) {
		for (const p of s.pages || []) {
			if (!p?.job || !p.added || !isFramablePath(p.path)) continue;
			const at = new Date(p.added).getTime();
			const age = (now - at) / 86400000;
			if (age >= 0 && age <= NEW_WINDOW_DAYS) out.push({ ...p, at });
		}
	}
	return out.sort((a, b) => b.at - a.at).slice(0, NEW_LIMIT);
}
async function paintNew() {
	newEl.setAttribute('aria-busy', 'true');
	newEl.innerHTML = `<div class="hub-skel-cards hub-skel-cards-sm" aria-hidden="true"><span></span><span></span><span></span><span></span></div>`;
	try {
		const features = await loadFeatures();
		await catalogReady;
		extras = extraPages(features, catalog || []);
		const fresh = newPages(features);
		newEl.innerHTML = fresh.length
			? fresh
					.map(
						(p) =>
							`<a class="hub-new-card" href="${esc(p.path)}" data-open data-title="${esc(p.title)}"><span class="hub-new-date">Added ${esc(dateFmt.format(p.at))}</span><b>${esc(p.title)}</b><span>${esc(p.description || '')}</span></a>`,
					)
					.join('')
			: `<p class="hub-empty">Nothing shipped in the last ${NEW_WINDOW_DAYS} days. <a href="/everything" data-open data-title="Browse by goal">Browse everything by goal</a> instead.</p>`;
		paintList();
	} catch {
		newEl.innerHTML = `<div class="hub-error" role="alert"><p>The list of new pages did not load. Search still covers every tool in the menu.</p><button type="button" class="hub-btn" data-retry-new>Try again</button></div>`;
	}
	newEl.setAttribute('aria-busy', 'false');
}
newEl.addEventListener('click', (e) => {
	if (e.target.closest('[data-retry-new]')) paintNew();
});

// ---------- search ----------
let options = [];
let cursor = 0;
let indexNote = '';

function searchOptions(query) {
	const hits = searchCatalog(query, [...(catalog || []), ...extras], 8).map((it) => ({ kind: 'tool', it }));
	return [...hits, { kind: 'ask', query }, { kind: 'make', query }];
}
function optionHtml(o, i) {
	const on = i === cursor;
	const attrs = `role="option" id="hub-opt-${i}" data-opt="${i}" aria-selected="${on}"`;
	if (o.kind === 'tool') {
		const d = domainById(o.it.domain);
		return `<div class="hub-opt" ${attrs}><span class="hub-opt-ico">${icon(d ? d.icon : 'grid', 16)}</span><span class="hub-opt-main"><b>${esc(o.it.title)}</b><small>${esc(o.it.desc || o.it.href)}</small></span><span class="hub-opt-tag">${esc(d ? d.label : 'Page')}</span></div>`;
	}
	const label = o.kind === 'ask' ? 'Ask the assistant' : 'Make it in 3D';
	return `<div class="hub-opt hub-opt-action" ${attrs}><span class="hub-opt-ico">${icon(o.kind === 'ask' ? 'sparkle' : 'cube', 16)}</span><span class="hub-opt-main"><b>${label}</b><small>${esc(o.query)}</small></span></div>`;
}
function paintResults() {
	const query = searchInput.value.trim();
	if (!query) return closeResults();
	options = searchOptions(query);
	cursor = Math.min(cursor, options.length - 1);
	const tools = options.filter((o) => o.kind === 'tool').length;
	resultsEl.innerHTML =
		(tools ? '' : `<p class="hub-results-empty">No tool or page matches "${esc(query)}". You can still hand it to the assistant or Forge.</p>`) +
		options.map(optionHtml).join('') +
		(indexNote ? `<p class="hub-results-note" role="status">${esc(indexNote)}</p>` : '');
	resultsEl.hidden = false;
	searchInput.setAttribute('aria-expanded', 'true');
	searchInput.setAttribute('aria-activedescendant', `hub-opt-${cursor}`);
	resultsEl.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function closeResults() {
	resultsEl.hidden = true;
	options = [];
	cursor = 0;
	searchInput.setAttribute('aria-expanded', 'false');
	searchInput.removeAttribute('aria-activedescendant');
}
function runOption(o) {
	if (!o) return;
	searchInput.value = '';
	closeResults();
	searchInput.blur();
	if (o.kind === 'tool') open(o.it.href, o.it.title);
	else if (o.kind === 'ask') openAssist(o.query);
	else makeIn3d(o.query);
}
const makeIn3d = (prompt) => open(`/forge?prompt=${encodeURIComponent(prompt)}`, 'Text to 3D');

searchInput.addEventListener('focus', () => {
	// The menu is searchable at once; the full page index arrives on first use.
	if (!extras.length && !featuresRequest) {
		indexNote = 'Loading every page...';
		loadFeatures()
			.then((features) => {
				extras = extraPages(features, catalog || []);
				indexNote = '';
			})
			.catch(() => {
				indexNote = 'Only menu tools are searchable right now: the full page index did not load.';
			})
			.then(() => !resultsEl.hidden && paintResults());
	}
	if (searchInput.value.trim()) paintResults();
});
searchInput.addEventListener('input', () => {
	cursor = 0;
	paintResults();
});
searchInput.addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		if (resultsEl.hidden) searchInput.blur();
		else closeResults();
		return;
	}
	if (resultsEl.hidden) return;
	if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
		e.preventDefault();
		cursor = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
		paintResults();
	} else if (e.key === 'Enter' && !e.isComposing) {
		e.preventDefault();
		runOption(options[cursor]);
	}
});
resultsEl.addEventListener('mousedown', (e) => e.preventDefault());
resultsEl.addEventListener('click', (e) => {
	const o = e.target.closest('[data-opt]');
	if (o) runOption(options[Number(o.dataset.opt)]);
});
document.addEventListener('pointerdown', (e) => {
	if (!resultsEl.hidden && !e.target.closest('.hub-search')) closeResults();
});

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
$('hub-kbd').textContent = isMac ? '⌘ K' : 'Ctrl K';
document.addEventListener('keydown', (e) => {
	if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
		e.preventDefault();
		searchInput.focus();
		searchInput.select();
	} else if (e.key === 'Escape' && app.dataset.sheet === 'on') {
		setSheet(false);
		paintChrome();
	}
});

// ---------- the prompt on Home ----------
const promptForm = $('hub-prompt');
const promptInput = $('hub-prompt-input');
const promptButtons = [...promptForm.querySelectorAll('[data-intent]')];
const promptText = () => promptInput.value.trim();
function focusPrompt() {
	promptForm.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	promptInput.focus({ preventScroll: true });
}
function runIntent(intent) {
	const text = promptText();
	if (!text) return;
	if (intent === 'make') makeIn3d(text);
	else if (intent === 'find') {
		searchInput.value = text;
		searchInput.focus();
		paintResults();
		return;
	} else openAssist(text);
	promptInput.value = '';
	syncPrompt();
}
function syncPrompt() {
	for (const b of promptButtons) b.disabled = !promptText();
	promptInput.style.height = 'auto';
	promptInput.style.height = `${Math.min(promptInput.scrollHeight, 220)}px`;
}
promptInput.addEventListener('input', syncPrompt);
promptInput.addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
		e.preventDefault();
		runIntent('ask');
	}
});
promptForm.addEventListener('submit', (e) => {
	e.preventDefault();
	runIntent('ask');
});
promptForm.addEventListener('click', (e) => {
	const b = e.target.closest('button[data-intent]');
	if (b && b.type === 'button') runIntent(b.dataset.intent);
});

// ---------- assistant dock ----------
let assistModule = null;
let paneOpen = false;
let assistApps = [];
function showDock(on) {
	ui.assist = on;
	app.dataset.assist = on ? 'on' : 'off';
	dock.hidden = !on;
	assistBtn.setAttribute('aria-expanded', String(on));
	save();
}
const assistCtx = () => ({
	root: dock,
	anchor: assistBtn,
	apps: assistApps,
	place: PLACE,
	launchId: (id) => {
		const target = assistApps.find((a) => a.id === id);
		if (target) open(target.href, target.title);
	},
	onClose: () => {
		paneOpen = false;
		showDock(false);
	},
});
/** Open the docked assistant; with `prompt`, send it as the visitor's message. */
async function openAssist(prompt) {
	showDock(true);
	if (!paneOpen) dock.innerHTML = `<div class="hub-assist-skel" aria-hidden="true"><span></span><span></span><span></span></div>`;
	try {
		assistModule ||= import('../desktop/assistant/index.js');
		const [mod] = await Promise.all([assistModule, catalogReady]);
		assistApps = assistantApps(catalog || []);
		const ctx = assistCtx();
		if (prompt) mod.askAssistant(ctx, prompt);
		else if (!paneOpen) mod.toggleAssistant(ctx);
		paneOpen = true;
		dock.querySelector('.hub-assist-skel')?.remove();
	} catch {
		assistModule = null;
		paneOpen = false;
		showDock(false);
		toast('The assistant did not load. Check your connection, then try again.');
	}
}
assistBtn.addEventListener('click', async () => {
	if (!paneOpen) return openAssist();
	(await assistModule).closeAssistant();
});

// ---------- credits ----------
const creditsEl = $('hub-credits');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
async function loadCredits() {
	try {
		const r = await fetch('/api/credits?limit=1', { credentials: 'same-origin' });
		if (!r.ok) return;
		const j = await r.json();
		if (typeof j.balance_usd !== 'number') return;
		creditsEl.textContent = `${usd.format(j.balance_usd)} credits`;
		creditsEl.title = 'Your prepaid credit balance. Open Credits to top up.';
		creditsEl.hidden = false;
	} catch {
		/* the balance chip is optional chrome: without it Credits is still one click away under Wallet */
	}
}
const account = $('hub-account');
const watchAuth = () => {
	if (account.hidden) creditsEl.hidden = true;
	else if (creditsEl.hidden) loadCredits();
};
new MutationObserver(watchAuth).observe(account, { attributes: true, attributeFilter: ['hidden'] });

// ---------- boot ----------
renderRail();
const linked = hashPath(location.hash);
if (linked) {
	state = openTab(state, { path: linked, title: prettyPath(linked) });
	remember(linked);
}
paint();
syncPrompt();
window.initNavAuth?.(document);
watchAuth();
loadCatalog().then(() => {
	// A deep-linked or restored tab opened before the menu arrived: give it its real name.
	for (const t of state.tabs) {
		if (t.title === prettyPath(t.path)) state = updateTab(state, t.id, { title: lookup(t.path).title });
	}
	paintTabs();
	paintChrome();
});
paintNew();
paintWall();
if (ui.assist && !NARROW.matches) openAssist();
else showDock(false);
