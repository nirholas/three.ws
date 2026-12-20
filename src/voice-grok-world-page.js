/**
 * /voice/grok/world: talk to Grok and it builds a 3D world around its avatar.
 *
 * The avatar is an <agent-3d> in kiosk mode; Grok Voice realtime runs in
 * world mode (the broker adds the world tools and their speaking rules), and
 * every tool call runs here in the browser through src/voice/world-tools.js:
 * catalog objects from the free studio MCP server appear at once, made objects
 * appear when Forge finishes, and the light changes on request.
 *
 * States, from the broker's own answers, never faked:
 *   grok      configured and signed in: start talking (or type).
 *   signin    configured, signed out: sign-in call to action.
 *   off       not configured (503 grok_voice_not_configured) or unreachable:
 *             the page says the world builder needs Grok Voice; the avatar
 *             still loads so the stage is not empty. A signed-in visitor who
 *             saved their own xAI key gets `grok` on that key (the broker's
 *             status answers per visitor, byok: true; the platform key serves
 *             internal testers only), and the banner points everyone else at
 *             signing in and adding one.
 *
 * Grok can also look things up on X and the web (xAI's own server-side
 * search tools, added by the broker) and move its own body (perform).
 *
 * Share: the scene packs into the link's #w= fragment (src/world/share.js),
 * so a world opens for anyone with the link, whether or not a Grok session is
 * available to them, and they can keep building on it.
 *
 * Walk it: the Walk button (or Grok's walk_to) hands the avatar to
 * src/world/stage-walker.js through <agent-3d>.enterWalk(): WASD or the arrow
 * keys (Shift runs) or the touch pad drive it in third person around every
 * prop, a drag turns the follow camera, and Esc or Exit walk hands the camera
 * back. It needs no Grok session, so a shared link is walkable by anyone.
 *
 * Limits: 12 objects in the scene, 3 new models per session (the studio also
 * enforces 3 per session and 10 generations per account per day), 10 minutes
 * of talk, after which Grok says a fixed goodbye line and the session closes.
 */

import { GrokRealtime } from './voice/grok-realtime.js';
import { StudioMcpClient, WORLD_LIMITS, WORLD_TOOL_SCHEMAS, createWorldTools } from './voice/world-tools.js';
import { WorldRecorder, pickRecordingMime } from './voice/world-recorder.js';
import { ShareError, decodeWorld, encodeWorld, worldFromHash, SHARE_PARAM } from './world/share.js';
import { getMe } from './account.js';
import { createXaiKeyForm } from './voice/xai-key-form.js';
import { GROK_VOICE_PRICE_PER_MINUTE } from '../api/_lib/chat-models.js';

const SESSION_URL = '/api/voice/grok/session';
const AVATAR_LIMIT = 12;
const SESSION_MS = WORLD_LIMITS.sessionMinutes * 60_000;
const GOODBYE_LEAD_MS = 12_000;
const GOODBYE_LINE = 'That is our ten minutes for this session. Start a new one any time and we can keep building.';
const RECORD_MS = 30_000;
const STICK_RADIUS = 44;
// Movement keys, as [x, z] relative to the follow camera (z -1 is away from it).
const WALK_KEYS = {
	KeyW: [0, -1],
	ArrowUp: [0, -1],
	KeyS: [0, 1],
	ArrowDown: [0, 1],
	KeyA: [-1, 0],
	ArrowLeft: [-1, 0],
	KeyD: [1, 0],
	ArrowRight: [1, 0],
};
const SKIES = {
	day: ['#8ec5ff', '#cfe6ff', '#eef4f8'],
	sunset: ['#2b2d5c', '#c0587a', '#ff9a5a', '#ffd08a'],
	night: ['#1b2547', '#0a0f24', '#04060f'],
	studio: ['#3a3f4a', '#1d2026', '#121418'],
};

const $ = (id) => document.getElementById(id);
const el = {
	kicker: $('gw-kicker'),
	banner: $('gw-banner'),
	stage: $('gw-stage'),
	stageMsg: $('gw-stage-msg'),
	state: $('gw-state'),
	timer: $('gw-timer'),
	rec: $('gw-rec'),
	toasts: $('gw-toasts'),
	mode: $('gw-mode'),
	connect: $('gw-connect'),
	hangup: $('gw-hangup'),
	avatar: $('gw-avatar'),
	record: $('gw-record'),
	share: $('gw-share'),
	walk: $('gw-walk'),
	walkHud: $('gw-walkhud'),
	walkExit: $('gw-walk-exit'),
	stick: $('gw-stick'),
	knob: $('gw-knob'),
	talk: $('gw-talk'),
	talkLabel: $('gw-talk-label'),
	talkSub: $('gw-talk-sub'),
	talkHint: $('gw-talk-hint'),
	chips: $('gw-chips'),
	typeForm: $('gw-type'),
	typeInput: $('gw-type-input'),
	typeSend: $('gw-type-send'),
	feed: $('gw-feed'),
	feedEmpty: $('gw-feed-empty'),
	feedCount: $('gw-feed-count'),
	transcript: $('gw-transcript'),
	trEmpty: $('gw-tr-empty'),
	limProps: $('gw-lim-props'),
	limMakes: $('gw-lim-makes'),
	limTime: $('gw-lim-time'),
	announce: $('gw-announce'),
};

const page = {
	status: null,
	statusError: null,
	user: null,
	engine: 'checking', // grok | signin | off
	mode: 'open',
	avatars: [],
	avatar: null,
	agentEl: null,
	ready: false,
	onReady: [],
	replaying: false,
	connecting: false,
	mountToken: 0,
	grok: null,
	tools: null,
	mcp: null,
	releaseLips: null,
	held: false,
	levelRaf: 0,
	assistantEl: null,
	sessionStarted: 0,
	sessionTimer: 0,
	goodbyeTimer: 0,
	endTimer: 0,
	recorder: null,
	mood: 'studio',
	textOnly: false,
	walking: false,
	keys: new Set(),
	stick: null,
};

const userEls = new Map();
const feedItems = new Map();
// Measured on every typed or spoken find: tool call to the prop being in the scene.
window.__gwPlacements = [];

init();

async function init() {
	wireControls();
	const [status, user, avatars] = await Promise.all([loadStatus(), loadUser(), loadAvatars()]);
	page.status = status;
	page.user = user;
	page.avatars = avatars;
	chooseEngine();
	renderAvatarSelect();
	try {
		await import('./element.js');
	} catch (err) {
		showStageMessage(`The 3D viewer could not load (${err?.message || err}). Reload the page to try again.`);
		return;
	}
	const wanted = new URLSearchParams(location.search).get('avatar');
	const first = (wanted && avatars.find((a) => a.id === wanted)) || avatars[0];
	if (wanted && !avatars.some((a) => a.id === wanted)) await loadOneAvatar(wanted);
	else if (first) await mountAvatar(first);
	else showStageMessage('No public avatars are available right now. Reload in a moment, or add ?avatar=<id> to this page.');
	sharedWorldFromLink();
}

// ── shared worlds ──────────────────────────────────────────────────────

// A #w= link: rebuild that world as soon as the avatar stands.
function sharedWorldFromLink() {
	const value = worldFromHash(location.hash);
	if (!value) return;
	let world;
	try {
		world = decodeWorld(value);
	} catch (err) {
		showBanner({ tone: 'warn', title: 'This world link could not be opened', text: err instanceof ShareError ? err.message : String(err?.message || err) });
		return;
	}
	whenStageReady(() => replayWorld(world, { fromLink: true }));
}

function whenStageReady(fn) {
	if (page.ready) return void fn();
	page.onReady.push(fn);
}

// Place every prop of a decoded world in order, then set its light. Catalog
// objects are looked up again by id; a made model loads from its three.ws URL.
async function replayWorld(world, { fromLink = false } = {}) {
	const agent = page.agentEl;
	if (!agent || !world?.props) return;
	const token = page.mountToken;
	const studio = new StudioMcpClient({ url: '/api/mcp-studio' });
	const ids = [];
	let placed = 0;
	const failed = [];
	page.replaying = true;
	syncControls();
	for (const p of world.props) {
		if (token !== page.mountToken) return;
		try {
			let url = p.url;
			let license = null;
			let title = p.title;
			if (p.catalogId) {
				const item = await studio.call('get_catalog_item', { id: p.catalogId });
				url = item.glb_url || item.item?.glb_url || item.item?.url || null;
				license = item.item?.license || null;
				// The catalog's own title, never the link's: titles reach Grok.
				if (item.item?.title) title = String(item.item.title);
				if (!url) throw new Error('it is no longer in the catalog');
			}
			const onTopOf = p.onTopOf != null ? ids[p.onTopOf] || null : null;
			const id = await agent.addProp(url, {
				title: title || 'object',
				slot: onTopOf ? null : p.slot,
				onTopOf,
				size: p.size,
				license,
				source: p.catalogId ? 'catalog' : 'forge',
				meta: { catalog_id: p.catalogId, size: p.size },
			});
			ids.push(id);
			placed++;
		} catch (err) {
			ids.push(null);
			failed.push(`${p.title || 'an object'} (${err?.message || err})`);
		}
	}
	if (token !== page.mountToken) return;
	await agent.setLighting(world.mood).catch(() => {});
	page.replaying = false;
	syncControls();
	renderLimits();
	if (!fromLink) return;
	const parts = [`${placed} object${placed === 1 ? '' : 's'} under ${world.mood} light.`];
	if (failed.length) parts.push(`Not placed: ${failed.join('; ')}.`);
	if (page.engine === 'grok') parts.push('Walk through it, or start talking to keep building on it.');
	else if (page.engine === 'signin') parts.push('Walk through it, or sign in to keep building on it with Grok.');
	else parts.push('Walk through it, turn it with your mouse or finger, and share it again with Share world.');
	const walkAction = { label: 'Walk it', onClick: () => startWalk() };
	const actions =
		page.engine === 'grok' ? [{ label: 'Keep building', onClick: onConnect, primary: true }, walkAction]
		: page.engine === 'signin' ? [{ label: 'Sign in', href: signInHref(), primary: true }, walkAction]
		: [{ ...walkAction, primary: true }];
	showBanner({ tone: failed.length ? 'warn' : 'info', title: 'A world someone built by talking to Grok', text: parts.join(' '), actions });
	announce(`Shared world loaded: ${placed} objects.`);
}

function currentWorld() {
	return { mood: page.mood, props: page.agentEl?.getProps?.() || [] };
}

async function shareWorld() {
	const { value, included, skipped } = encodeWorld(currentWorld());
	if (!included) {
		toast('Nothing in the scene can go in a link yet');
		return;
	}
	const url = new URL(location.href);
	url.hash = `${SHARE_PARAM}=${value}`;
	history.replaceState(null, '', url);
	const copy = () => navigator.clipboard.writeText(url.href);
	let copied = false;
	try {
		await copy();
		copied = true;
	} catch {}
	const note = skipped ? ` ${skipped} object${skipped === 1 ? ' is' : 's are'} hosted outside three.ws and stayed out of the link.` : '';
	showBanner({
		tone: 'info',
		title: copied ? 'World link copied' : 'Your world link is in the address bar',
		text: `Anyone who opens it sees these ${included} object${included === 1 ? '' : 's'} in the same places under the same light, and can keep building.${note}`,
		actions: [{ label: copied ? 'Copy again' : 'Copy link', onClick: () => copy().then(() => toast('Link copied'), () => toast('Copy the link from the address bar')) }],
	});
}

async function loadStatus() {
	try {
		// The answer depends on who is asking (their own key) when the server has
		// none, so it is fetched with the session cookie and never from cache.
		const r = await fetch(SESSION_URL, { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
		const body = await r.json().catch(() => null);
		if (!r.ok || !body) {
			page.statusError = `The Grok voice service answered HTTP ${r.status}.`;
			return null;
		}
		return body;
	} catch (err) {
		page.statusError = `Could not reach the Grok voice service: ${err?.message || err}.`;
		return null;
	}
}

async function loadUser() {
	try {
		return await getMe();
	} catch {
		return null;
	}
}

async function loadAvatars() {
	try {
		const r = await fetch(`/api/avatars/public?category=avatar&limit=${AVATAR_LIMIT}`, { headers: { accept: 'application/json' } });
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const body = await r.json();
		return (body.avatars || []).filter((a) => a.model_url).map(avatarRecord);
	} catch (err) {
		page.avatarError = err.message;
		return [];
	}
}

function avatarRecord(a) {
	return { id: a.id, name: a.name || 'Avatar', model_url: a.model_url, agent_id: a.agent_id || null };
}

async function loadOneAvatar(id) {
	try {
		const r = await fetch(`/api/avatars/${encodeURIComponent(id)}`, { headers: { accept: 'application/json' } });
		if (!r.ok) throw new Error(r.status === 404 ? 'that avatar does not exist or is private' : `HTTP ${r.status}`);
		const rec = (await r.json()).avatar;
		if (!rec?.model_url) throw new Error('that avatar has no model to load');
		const avatar = avatarRecord(rec);
		page.avatars.unshift(avatar);
		renderAvatarSelect();
		await mountAvatar(avatar);
	} catch (err) {
		if (page.avatars[0]) {
			showBanner({ tone: 'warn', title: 'That avatar could not be opened', text: `${err.message}. Showing ${page.avatars[0].name} instead.` });
			await mountAvatar(page.avatars[0]);
		} else showStageMessage(`Could not open avatar ${id}: ${err.message}.`);
	}
}

// ── engine ─────────────────────────────────────────────────────────────

function chooseEngine() {
	if (page.status?.configured && page.user) setEngine('grok');
	else if (page.status?.configured) setEngine('signin');
	else setEngine('off', page.status ? 'not_configured' : 'unreachable');
}

function setEngine(engine, reason = null) {
	page.engine = engine;
	el.kicker.dataset.engine = engine === 'grok' ? 'grok' : engine === 'off' ? 'off' : 'signin';
	el.kicker.textContent =
		engine === 'grok' ? `Grok Voice realtime · ${page.status?.model || ''} · world builder`.trim()
		: engine === 'off' ? (page.status?.byok ? 'Grok Voice realtime · runs on your own xAI key' : 'World builder needs Grok Voice')
		: 'Grok Voice realtime · sign in to start';
	renderEngineBanner(reason);
	syncControls();
}

function renderEngineBanner(reason) {
	if (page.engine === 'grok') return hideBanner();
	if (page.engine === 'signin') {
		return showBanner({
			tone: 'info',
			title: 'Sign in to build with Grok',
			text: 'Voice sessions and the models Grok makes for you belong to your three.ws account, so each one is rate limited and metered. Sign in and you come straight back here.',
			actions: [{ label: 'Sign in', href: signInHref(), primary: true }],
		});
	}
	if (reason === 'unreachable') {
		return showBanner({
			tone: 'error',
			title: 'Grok voice is unreachable right now',
			text: `${page.statusError || 'The Grok voice service did not answer.'} The world builder talks through Grok Voice, so it waits for that service.`,
			actions: [{ label: 'Check again', onClick: recheckStatus }],
		});
	}
	if (page.status?.byok && !page.status.signed_in) {
		return showBanner({
			tone: 'info',
			title: 'Sign in, paste your xAI key, start talking',
			text: `Grok Voice here runs on your own xAI key, billed by xAI at about $${pricePerMinute()} a minute of conversation. Sign in and you come straight back to this page to paste the key. It is stored encrypted on the server; your browser only ever gets a five-minute session secret.`,
			actions: [
				{ label: 'Sign in', href: signInHref(), primary: true },
				{ label: 'How the world builder works', href: '/docs/voice-grok-world' },
			],
		});
	}
	if (page.status?.byok) return showKeyBanner();
	return showBanner({
		tone: 'warn',
		title: 'The world builder needs Grok Voice, which is not enabled on this server yet',
		html: 'The session broker answers <code>503 grok_voice_not_configured</code> until an xAI key is set. Grok is the one who listens, decides what to build and talks back, so there is no stand-in for it here. Ready-made objects are still yours to use on any <code>&lt;agent-3d&gt;</code> with <code>addProp()</code>.',
		actions: [
			{ label: 'How the world builder works', href: '/docs/voice-grok-world' },
			{ label: 'Talk to an avatar instead', href: '/voice/grok' },
		],
	});
}

/**
 * The inline key form. `rejected` is the broker's sentence when xAI just
 * refused the saved key; otherwise this is the visitor's first key.
 */
function showKeyBanner(rejected = null) {
	const form = createXaiKeyForm({ idPrefix: 'gw-key', onSaved: onKeySaved });
	showBanner({
		tone: rejected ? 'error' : 'info',
		title: rejected ? 'xAI did not accept that key' : 'Paste your xAI key to start talking',
		text: rejected
			? `${rejected} Then press Start talking again.`
			: `Grok Voice here runs on your own xAI key, billed by xAI at about $${pricePerMinute()} a minute of conversation. Save it once and the world builder is ready.`,
		node: form,
	});
	form.querySelector('input')?.focus({ preventScroll: true });
}

async function onKeySaved() {
	await recheckStatus();
	if (page.engine !== 'grok') return;
	toast('Key saved. Press Start talking.');
	announce('Your xAI key is saved. Press Start talking.');
	el.connect.focus({ preventScroll: true });
}

function pricePerMinute() {
	const price = Number(page.status?.price_per_minute_usd);
	return (Number.isFinite(price) && price > 0 ? price : GROK_VOICE_PRICE_PER_MINUTE).toFixed(2);
}

async function recheckStatus() {
	page.statusError = null;
	page.status = await loadStatus();
	if (page.status?.configured && !page.user) page.user = await loadUser();
	chooseEngine();
}

function signInHref() {
	return `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

// ── banners, toasts, stage messages ────────────────────────────────────

function showBanner({ tone = 'info', title, text, html, actions = [], node = null }) {
	const b = el.banner;
	b.dataset.tone = tone;
	b.setAttribute('role', tone === 'error' ? 'alert' : 'status');
	b.innerHTML = '';
	const body = document.createElement('div');
	body.className = 'gw-banner-body';
	const h = document.createElement('h2');
	h.textContent = title;
	const p = document.createElement('p');
	if (html) p.innerHTML = html;
	else p.textContent = text;
	body.append(h, p);
	if (node) body.append(node);
	b.append(body);
	if (actions.length) {
		const row = document.createElement('div');
		row.className = 'gw-banner-actions';
		for (const a of actions) {
			const node = a.href ? document.createElement('a') : document.createElement('button');
			node.className = `gw-btn${a.primary ? ' gw-btn-primary' : ''}`;
			node.textContent = a.label;
			if (a.href) {
				node.href = a.href;
				if (a.download) node.download = a.download;
			} else {
				node.type = 'button';
				node.addEventListener('click', a.onClick);
			}
			row.append(node);
		}
		b.append(row);
	}
	b.hidden = false;
}

function hideBanner() {
	el.banner.hidden = true;
	el.banner.innerHTML = '';
}

function toast(text) {
	const t = document.createElement('div');
	t.className = 'gw-toast';
	t.textContent = text;
	el.toasts.append(t);
	while (el.toasts.children.length > 3) el.toasts.firstElementChild.remove();
	setTimeout(() => t.remove(), 4200);
}

function showStageMessage(text) {
	el.stageMsg.hidden = false;
	el.stageMsg.textContent = text;
}

function announce(text) {
	el.announce.textContent = text;
}

// ── avatar and stage ───────────────────────────────────────────────────

function renderAvatarSelect() {
	el.avatar.innerHTML = '';
	if (!page.avatars.length) {
		const o = document.createElement('option');
		o.textContent = page.avatarError ? 'Avatars unavailable' : 'No avatars';
		el.avatar.append(o);
		el.avatar.disabled = true;
		return;
	}
	for (const a of page.avatars) {
		const o = document.createElement('option');
		o.value = a.id;
		o.textContent = a.name;
		el.avatar.append(o);
	}
	if (page.avatar) el.avatar.value = page.avatar.id;
	syncControls();
}

async function mountAvatar(avatar, { carry = null } = {}) {
	const token = ++page.mountToken;
	page.onReady.length = 0;
	page.replaying = false;
	if (carry?.props?.length) page.onReady.push(() => replayWorld(carry));
	page.avatar = avatar;
	page.ready = false;
	el.avatar.value = avatar.id;
	const url = new URL(location.href);
	url.searchParams.set('avatar', avatar.id);
	history.replaceState(null, '', url);
	page.agentEl?.remove();
	setWalking(false);
	el.stageMsg.hidden = false;
	el.stageMsg.innerHTML = '<div class="gw-skeleton" aria-hidden="true"></div>';
	syncControls();
	const agent = document.createElement('agent-3d');
	agent.setAttribute('body', avatar.model_url);
	agent.setAttribute('kiosk', '');
	agent.setAttribute('eager', '');
	agent.setAttribute('brain', 'none');
	agent.setAttribute('background', 'transparent');
	agent.setAttribute('name-plate', 'off');
	agent.setAttribute('environment', 'neutral');
	agent.setAttribute('width', '100%');
	agent.setAttribute('height', '100%');
	agent.setAttribute('responsive', 'false');
	agent.addEventListener('agent:ready', () => {
		if (token !== page.mountToken) return;
		page.ready = true;
		el.stageMsg.hidden = true;
		syncControls();
		renderLimits();
		for (const fn of page.onReady.splice(0)) fn();
	});
	agent.addEventListener('agent:error', (e) => {
		if (token !== page.mountToken || page.ready) return;
		const msg = e.detail?.error?.message || e.detail?.message || 'the model failed to load';
		showStageMessage(`Could not load ${avatar.name}: ${msg}. Pick another avatar.`);
	});
	agent.addEventListener('agent:prop-added', () => {
		renderLimits();
		syncControls();
	});
	agent.addEventListener('agent:prop-removed', () => {
		renderLimits();
		syncControls();
	});
	agent.addEventListener('agent:walk-mode', (e) => {
		if (token === page.mountToken) setWalking(Boolean(e.detail?.active));
	});
	agent.addEventListener('agent:lighting', (e) => {
		page.mood = e.detail.mood;
		el.stage.dataset.mood = e.detail.mood;
	});
	page.agentEl = agent;
	el.stage.prepend(agent);
	el.stage.dataset.mood = 'studio';
	page.mood = 'studio';
}

// ── controls ───────────────────────────────────────────────────────────

function wireControls() {
	for (const b of el.mode.querySelectorAll('button')) b.addEventListener('click', () => setMode(b.dataset.mode));
	el.connect.addEventListener('click', onConnect);
	el.hangup.addEventListener('click', () => endSession('Conversation ended.'));
	el.avatar.addEventListener('change', () => {
		const a = page.avatars.find((x) => x.id === el.avatar.value);
		if (!a || a.id === page.avatar?.id) return;
		// The world moves to the new avatar: same objects, same light.
		const packed = encodeWorld(currentWorld());
		mountAvatar(a, { carry: packed.included ? decodeWorld(packed.value) : null });
	});
	el.record.addEventListener('click', toggleRecording);
	el.share.addEventListener('click', shareWorld);
	el.walk.addEventListener('click', () => (page.walking ? stopWalk() : startWalk()));
	el.walkExit.addEventListener('click', stopWalk);
	wireWalkInput();
	el.typeForm.addEventListener('submit', (e) => {
		e.preventDefault();
		const text = el.typeInput.value.trim();
		if (!text) return;
		if (sendTyped(text)) el.typeInput.value = '';
	});
	for (const chip of el.chips.querySelectorAll('.gw-chip')) chip.addEventListener('click', () => sendTyped(chip.textContent.trim()));
	const press = (e) => {
		if (el.talk.disabled) return;
		e.preventDefault();
		el.talk.setPointerCapture?.(e.pointerId);
		pressTalk();
	};
	const release = () => releaseTalk();
	el.talk.addEventListener('pointerdown', press);
	el.talk.addEventListener('pointerup', release);
	el.talk.addEventListener('pointercancel', release);
	el.talk.addEventListener('lostpointercapture', release);
	el.talk.addEventListener('keydown', (e) => {
		if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
			e.preventDefault();
			pressTalk();
		}
	});
	el.talk.addEventListener('keyup', (e) => {
		if (e.key === ' ' || e.key === 'Enter') releaseTalk();
	});
	document.addEventListener('keydown', (e) => {
		if (e.key !== ' ' || e.repeat || e.target === el.talk || isTyping(e.target) || el.talk.disabled || el.talk.hidden) return;
		e.preventDefault();
		pressTalk();
	});
	document.addEventListener('keyup', (e) => {
		if (e.key === ' ' && e.target !== el.talk && !isTyping(e.target)) releaseTalk();
	});
	addEventListener('pagehide', () => endSession(null));
}

function isTyping(t) {
	return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName));
}

function setMode(mode) {
	page.mode = mode === 'ptt' ? 'ptt' : 'open';
	for (const b of el.mode.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === page.mode));
	page.grok?.setMode(page.mode);
	syncControls();
}

function live() {
	return Boolean(page.grok && page.grok.state !== 'error' && page.grok.state !== 'closed');
}

function syncControls() {
	const isLive = live();
	el.connect.hidden = isLive;
	el.hangup.hidden = !isLive;
	el.connect.disabled = !page.ready || page.connecting || page.engine === 'checking' || page.engine === 'off';
	el.connect.textContent = page.engine === 'signin' ? 'Sign in to start' : 'Start talking';
	el.avatar.disabled = isLive || page.avatars.length === 0 || Boolean(page.recorder?.recording);
	el.record.disabled = !page.ready || !pickRecordingMime();
	el.record.title = pickRecordingMime() ? 'Record the stage and both voices for 30 seconds' : 'This browser cannot record video';
	el.share.disabled = !page.ready || page.replaying || !(page.agentEl?.getProps?.().length > 0);
	el.walk.disabled = !page.ready;
	el.walk.textContent = page.walking ? 'Exit walk' : 'Walk';
	el.walk.dataset.active = String(page.walking);
	const ptt = page.mode === 'ptt' && !page.textOnly;
	el.talk.hidden = !ptt;
	el.talkHint.hidden = !ptt;
	el.talk.disabled = !isLive || !ptt;
	el.talkLabel.textContent = page.held ? 'Listening… release to send' : 'Hold to talk';
	el.talkSub.textContent = isLive ? 'Hold, speak, let go' : 'Start a conversation first';
	for (const b of el.mode.querySelectorAll('button')) b.disabled = page.textOnly;
	el.typeInput.disabled = !isLive;
	el.typeSend.disabled = !isLive;
	el.typeInput.placeholder = isLive ? 'Type instead of talking' : 'Start a conversation to type to Grok';
	for (const c of el.chips.querySelectorAll('.gw-chip')) c.disabled = !isLive;
}

async function onConnect() {
	if (page.engine === 'signin') {
		location.href = signInHref();
		return;
	}
	if (page.engine !== 'grok' || !page.ready) return;
	// One conversation at a time: a second Start (or Keep building on a shared
	// world while one is live) must not open a second Grok on the same mic.
	if (live() || page.connecting) return;
	page.connecting = true;
	try {
		await connectNow();
	} finally {
		page.connecting = false;
		syncControls();
	}
}

async function connectNow() {
	const mic = await micPermission();
	page.textOnly = mic === 'denied' || mic === 'unsupported';
	if (page.textOnly) {
		showBanner({
			tone: 'warn',
			title: mic === 'denied' ? 'The microphone is blocked, so this session is typed' : 'This browser has no microphone access, so this session is typed',
			text: mic === 'denied'
				? 'Type to Grok below and it still answers out loud and builds. To talk instead, allow the microphone in the address bar\'s site settings and start again.'
				: 'Type to Grok below and it still answers out loud and builds.',
		});
	} else if (mic === 'prompt') announce('Your browser will ask for the microphone. Allow it to talk.');
	await startGrok();
}

async function micPermission() {
	if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
	try {
		const p = await navigator.permissions?.query({ name: 'microphone' });
		return p?.state || 'prompt';
	} catch {
		return 'prompt';
	}
}

function pressTalk() {
	if (page.held || !page.grok || page.mode !== 'ptt') return;
	page.grok.pressTalk();
	page.held = true;
	el.talk.dataset.held = 'true';
	syncControls();
}

function releaseTalk() {
	if (!page.held) return;
	page.held = false;
	el.talk.dataset.held = 'false';
	page.grok?.releaseTalk();
	syncControls();
}

function sendTyped(text) {
	if (!page.grok || !live()) return false;
	return page.grok.sendText(text);
}

// ── the Grok session ───────────────────────────────────────────────────

async function startGrok() {
	if (page.grok) endSession(null);
	if (!page.textOnly) hideBanner();
	clearFeed();
	const agent = page.agentEl;
	const mcp = new StudioMcpClient({ url: '/api/mcp-studio' });
	page.mcp = mcp;
	const tools = createWorldTools({
		stage: agent,
		mcp,
		onActivity: renderActivity,
		onMakeDone: onMakeDone,
	});
	page.tools = tools;
	const g = new GrokRealtime({
		sessionUrl: SESSION_URL,
		agentId: page.avatar.agent_id,
		mode: page.textOnly ? 'open' : page.mode,
		mouth: null,
		sessionMode: 'world',
		tools: WORLD_TOOL_SCHEMAS,
		microphone: !page.textOnly,
		onToolCall: (name, args) => {
			// The studio token rides each (re)minted session; read the live one.
			mcp.token = g.session?.studio_token?.token || null;
			return tools.run(name, args);
		},
	});
	page.grok = g;
	g.addEventListener('state', (e) => {
		setState(e.detail.state);
		syncControls();
	});
	g.addEventListener('transcript', (e) => renderTranscript(e.detail));
	g.addEventListener('interrupted', () => {
		page.assistantEl = null;
	});
	g.addEventListener('error', (e) => onGrokError(e.detail));
	g.addEventListener('notice', (e) => toast(e.detail.message));
	if (!page.textOnly) startLevelMeter(() => g.getInputLevel());
	try {
		await g.connect();
	} catch {
		// onGrokError has already rendered the reason from the error event; a
		// session ended while it was connecting says nothing and leaves nothing.
		syncControls();
		return;
	}
	// Ended (End, page hide, ten minutes) while connecting: connect() already
	// released everything, so start nothing on its behalf.
	if (page.grok !== g) return;
	mcp.token = g.session?.studio_token?.token || null;
	page.releaseLips = agent.lipSyncFrom(g.analyser);
	startSessionClock();
	announce(page.textOnly ? 'Connected. Type to Grok.' : page.mode === 'ptt' ? 'Connected. Hold to talk.' : 'Connected. Just talk.');
	syncControls();
	renderLimits();
}

function onMakeDone(e) {
	const g = page.grok;
	if (e.ok) {
		toast(`${capitalize(e.title)} is ready`);
		g?.reportEvent(
			`The make_object job ${e.makeId} finished: "${e.title}" is now in the scene ${e.where} (prop_id ${e.propId}). ` +
				'Tell the person it is ready in one short sentence.',
		);
	} else {
		g?.reportEvent(
			`The make_object job ${e.makeId} for "${e.title}" did not finish: ${e.message} ` +
				'Tell the person plainly in one short sentence and offer a ready-made object instead.',
		);
	}
	renderLimits();
}

function onGrokError({ code, message, status, fatal }) {
	if (!fatal) {
		showBanner({ tone: 'warn', title: 'Grok voice hiccup', text: `${message} (${code}). The session is still open; keep talking.` });
		return;
	}
	if (code === 'grok_voice_not_configured') {
		endSession(null);
		page.status = { ...(page.status || {}), configured: false };
		setEngine('off', 'not_configured');
		return;
	}
	if (code === 'unauthorized' || status === 401) {
		endSession(null);
		page.user = null;
		setEngine('signin');
		return;
	}
	if (code === 'grok_voice_key_rejected' && page.status?.key === 'own') {
		endSession(null);
		setState('idle');
		showKeyBanner(message);
		return;
	}
	endSession(null);
	setState('error');
	const hint =
		code === 'rate_limited' || code === 'grok_voice_rate_limited' || status === 429
			? 'Too many voice sessions in a short time. Wait a minute, then start again.'
			: code === 'no-mic'
				? 'No microphone was found. Plug one in, or start again and type instead.'
				: code === 'permission-denied' || code === 'NotAllowedError'
					? 'The microphone was refused. Start again and the session runs typed.'
					: 'Start again to open a fresh session.';
	showBanner({
		tone: 'error',
		title: 'Grok voice stopped',
		text: `${message} (${code}${status ? `, HTTP ${status}` : ''}). ${hint}`,
		actions: [{ label: 'Start again', onClick: onConnect, primary: true }],
	});
}

function endSession(note) {
	clearTimeout(page.goodbyeTimer);
	clearTimeout(page.endTimer);
	clearInterval(page.sessionTimer);
	page.goodbyeTimer = page.endTimer = page.sessionTimer = 0;
	stopLevelMeter();
	page.held = false;
	el.talk.dataset.held = 'false';
	if (page.recorder?.recording) page.recorder.stop();
	// dispose() reports any make still running as stopped, then no row ticks.
	page.tools?.dispose();
	page.tools = null;
	stopTickers();
	page.releaseLips?.();
	page.releaseLips = null;
	if (page.grok) {
		const g = page.grok;
		page.grok = null;
		g.close();
	}
	page.assistantEl = null;
	el.timer.hidden = true;
	setState('idle');
	syncControls();
	renderLimits();
	if (note) announce(note);
}

function startSessionClock() {
	clearTimeout(page.goodbyeTimer);
	clearTimeout(page.endTimer);
	clearInterval(page.sessionTimer);
	page.sessionStarted = performance.now();
	el.timer.hidden = false;
	const tick = () => {
		const left = Math.max(0, SESSION_MS - (performance.now() - page.sessionStarted));
		const text = clock(left);
		el.timer.textContent = text;
		el.timer.dataset.low = String(left < 60_000);
		el.limTime.textContent = text;
	};
	tick();
	page.sessionTimer = setInterval(tick, 1000);
	page.goodbyeTimer = setTimeout(() => page.grok?.sayVerbatim(GOODBYE_LINE), SESSION_MS - GOODBYE_LEAD_MS);
	page.endTimer = setTimeout(() => {
		endSession('The ten minute session ended.');
		showBanner({
			tone: 'info',
			title: 'That was ten minutes',
			text: 'Each world session runs for ten minutes. Your scene stays as it is; start again to keep building.',
			actions: [{ label: 'Start again', onClick: onConnect, primary: true }],
		});
	}, SESSION_MS);
}

function setState(state) {
	el.state.dataset.state = state;
	el.state.textContent = state;
}

function startLevelMeter(read) {
	stopLevelMeter();
	const tick = () => {
		const v = Math.min(1, Math.max(0, read() || 0) * 2.2).toFixed(3);
		el.talk.style.setProperty('--gw-level', v);
		el.state.style.setProperty('--gw-level', v);
		page.levelRaf = requestAnimationFrame(tick);
	};
	page.levelRaf = requestAnimationFrame(tick);
}

function stopLevelMeter() {
	cancelAnimationFrame(page.levelRaf);
	page.levelRaf = 0;
	el.talk.style.setProperty('--gw-level', '0');
	el.state.style.setProperty('--gw-level', '0');
}

// ── activity feed ──────────────────────────────────────────────────────

const TOOL_VERB = {
	find_object: 'find',
	make_object: 'make',
	place_object: 'move',
	remove_object: 'remove',
	clear_world: 'clear',
	perform: 'move',
	set_lighting: 'light',
	walk_to: 'walk',
};

function stopTickers() {
	for (const item of feedItems.values()) clearInterval(item.ticker);
}

function clearFeed() {
	stopTickers();
	feedItems.clear();
	el.feed.innerHTML = '';
	el.feedEmpty.hidden = false;
	el.feedCount.textContent = '';
}

function renderActivity(a) {
	el.feedEmpty.hidden = true;
	let item = feedItems.get(a.id);
	if (!item) {
		const li = document.createElement('li');
		li.className = 'gw-act';
		const dot = document.createElement('span');
		dot.className = 'gw-act-dot';
		dot.setAttribute('aria-hidden', 'true');
		const title = document.createElement('span');
		title.className = 'gw-act-title';
		const status = document.createElement('span');
		status.className = 'gw-act-status';
		const detail = document.createElement('span');
		detail.className = 'gw-act-detail';
		detail.hidden = true;
		const credit = document.createElement('span');
		credit.className = 'gw-act-credit';
		credit.hidden = true;
		li.append(dot, title, status, detail, credit);
		el.feed.prepend(li);
		item = { li, title, status, detail, credit, started: a.at, data: {} };
		feedItems.set(a.id, item);
	}
	const changed = item.data.status !== a.status;
	Object.assign(item.data, a);
	const d = item.data;
	// The feed is not a live region (its timers would be read out every
	// second); each status change is announced once instead.
	if (changed && d.status) announce(`${TOOL_VERB[d.tool] || d.tool} ${d.title || ''}: ${d.status}`);
	item.li.dataset.status = d.status;
	item.li.dataset.tool = d.tool;
	item.title.innerHTML = '';
	const verb = document.createElement('small');
	verb.textContent = TOOL_VERB[d.tool] || d.tool;
	item.title.append(verb, document.createTextNode(d.title || ''));
	item.title.title = d.title || '';
	item.status.textContent = statusText(d, item);
	if (d.detail) {
		item.detail.hidden = false;
		item.detail.textContent = d.detail;
	}
	if (d.credit) {
		item.credit.hidden = false;
		item.credit.textContent = d.credit;
	}
	clearInterval(item.ticker);
	if (d.status === 'making' || d.status === 'retrying') {
		item.ticker = setInterval(() => (item.status.textContent = statusText(item.data, item)), 1000);
	}
	// A made model announces itself through onMakeDone; a found one here.
	if (d.status === 'placed' && d.tool === 'find_object') {
		toast(`${capitalize(d.title)} placed`);
		if (Number.isFinite(d.ms)) window.__gwPlacements.push({ title: d.title, ms: d.ms });
	}
	el.feedCount.textContent = `${feedItems.size} call${feedItems.size === 1 ? '' : 's'}`;
	renderLimits();
}

function statusText(d, item) {
	if (d.status === 'making' || d.status === 'retrying') {
		const s = Math.round((Date.now() - item.started) / 1000);
		return `${d.status} ${s} s`;
	}
	if (Number.isFinite(d.ms) && d.ms > 0 && d.status !== 'failed') return `${d.status} · ${d.ms < 1000 ? `${d.ms} ms` : `${(d.ms / 1000).toFixed(1)} s`}`;
	return d.status;
}

function renderLimits() {
	const n = page.agentEl?.getProps?.().length || 0;
	el.limProps.textContent = `${n}/${WORLD_LIMITS.maxProps}`;
	el.limMakes.textContent = String(Math.max(0, WORLD_LIMITS.makesPerSession - (page.tools?.makesUsed || 0)));
	if (!page.grok) el.limTime.textContent = clock(SESSION_MS);
}

// ── transcript ─────────────────────────────────────────────────────────

function renderTranscript({ role, text, final, itemId, delta }) {
	el.trEmpty.hidden = true;
	if (role === 'user') {
		const key = itemId || 'user';
		let node = userEls.get(key);
		if (!node) {
			if (!text) return;
			node = bubble('user');
			userEls.set(key, node);
		}
		node.textContent = text;
		node.dataset.final = String(Boolean(final));
		if (final) {
			userEls.delete(key);
			if (!text) node.remove();
		}
	} else if (delta) {
		if (!page.assistantEl || page.assistantEl.dataset.item !== String(itemId)) {
			page.assistantEl = bubble('assistant');
			page.assistantEl.dataset.item = String(itemId);
		}
		page.assistantEl.textContent += text;
		page.assistantEl.dataset.final = 'false';
	} else {
		const node = page.assistantEl && page.assistantEl.dataset.item === String(itemId) ? page.assistantEl : bubble('assistant');
		if (text) node.textContent = text;
		node.dataset.final = 'true';
		page.assistantEl = null;
	}
	el.transcript.scrollTop = el.transcript.scrollHeight;
}

function bubble(role) {
	const node = document.createElement('div');
	node.className = 'gw-msg';
	node.dataset.role = role;
	el.transcript.append(node);
	return node;
}

// ── walk it ────────────────────────────────────────────────────────────

async function startWalk() {
	const agent = page.agentEl;
	if (!agent || !page.ready || page.walking) return;
	let ok = false;
	try {
		ok = await agent.enterWalk();
	} catch (err) {
		showBanner({ tone: 'error', title: 'Walking could not start', text: `${err?.message || err}. Reload the page and press Walk again.` });
		return;
	}
	if (!ok) toast('The avatar is still loading. Press Walk again in a moment.');
}

function stopWalk() {
	page.agentEl?.exitWalk();
}

function setWalking(active) {
	if (page.walking === active) return;
	page.walking = active;
	el.stage.dataset.walking = String(active);
	el.walkHud.hidden = !active;
	if (!active) {
		page.keys.clear();
		releaseStick();
	}
	syncControls();
	if (active) {
		// Off the Walk button, so Space (push to talk) never presses it again.
		el.stage.focus({ preventScroll: true });
		announce('Walk mode. W, A, S and D or the arrow keys walk, Shift runs, drag the stage to look around, Escape leaves.');
	} else {
		announce('Back to the orbit view.');
	}
}

function isTextField(t) {
	return Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)));
}

function pushWalkInput() {
	let x = 0;
	let z = 0;
	for (const code of page.keys) {
		const d = WALK_KEYS[code];
		if (d) {
			x += d[0];
			z += d[1];
		}
	}
	if (page.stick) {
		x += page.stick.x;
		z += page.stick.z;
	}
	page.agentEl?.walkInput(x, z, { run: page.keys.has('ShiftLeft') || page.keys.has('ShiftRight') });
}

function wireWalkInput() {
	// Capture phase: the viewer's canvas turns the orbit camera on arrow keys,
	// and in walk mode those keys walk instead.
	addEventListener(
		'keydown',
		(e) => {
			if (!page.walking) return;
			if (e.key === 'Escape') {
				e.preventDefault();
				stopWalk();
				return;
			}
			if (isTextField(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
			if (WALK_KEYS[e.code]) {
				e.preventDefault();
				e.stopPropagation();
			} else if (e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') return;
			page.keys.add(e.code);
			pushWalkInput();
		},
		true,
	);
	addEventListener(
		'keyup',
		(e) => {
			if (!page.keys.delete(e.code)) return;
			pushWalkInput();
		},
		true,
	);
	addEventListener('blur', () => {
		if (!page.keys.size && !page.stick) return;
		page.keys.clear();
		releaseStick();
	});
	const move = (e) => {
		const r = el.stick.getBoundingClientRect();
		let dx = e.clientX - (r.left + r.width / 2);
		let dy = e.clientY - (r.top + r.height / 2);
		const len = Math.hypot(dx, dy);
		if (len > STICK_RADIUS) {
			dx = (dx / len) * STICK_RADIUS;
			dy = (dy / len) * STICK_RADIUS;
		}
		el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
		page.stick = { id: e.pointerId, x: dx / STICK_RADIUS, z: dy / STICK_RADIUS };
		pushWalkInput();
	};
	el.stick.addEventListener('pointerdown', (e) => {
		if (!page.walking) return;
		e.preventDefault();
		el.stick.setPointerCapture?.(e.pointerId);
		el.stick.dataset.active = 'true';
		move(e);
	});
	el.stick.addEventListener('pointermove', (e) => {
		if (page.stick?.id === e.pointerId) move(e);
	});
	const up = (e) => {
		if (page.stick && e.pointerId !== page.stick.id) return;
		releaseStick();
	};
	el.stick.addEventListener('pointerup', up);
	el.stick.addEventListener('pointercancel', up);
	el.stick.addEventListener('lostpointercapture', up);
}

function releaseStick() {
	el.stick.dataset.active = 'false';
	el.knob.style.transform = '';
	const had = Boolean(page.stick);
	page.stick = null;
	if (had || !page.keys.size) pushWalkInput();
}

// ── recording ──────────────────────────────────────────────────────────

async function toggleRecording() {
	if (page.recorder?.recording) {
		page.recorder.stop();
		return;
	}
	const canvas = page.agentEl?.stageCanvas;
	if (!canvas) return;
	const g = page.grok;
	const rec = new WorldRecorder({
		canvas,
		audioContext: g?.audioContext || null,
		audioNodes: g?.outputNode ? [g.outputNode] : [],
		audioStreams: g?.micStream ? [g.micStream] : [],
		durationMs: RECORD_MS,
		paintBackground: paintSky,
		onTick: ({ remainingMs }) => {
			el.rec.textContent = `REC ${clock(remainingMs)}`;
		},
	});
	page.recorder = rec;
	el.rec.hidden = false;
	el.record.dataset.recording = 'true';
	el.record.textContent = 'Stop recording';
	announce('Recording the stage for 30 seconds.');
	try {
		const recording = rec.start();
		// The canvas being recorded belongs to this avatar: no switching mid-take.
		syncControls();
		const blob = await recording;
		const href = URL.createObjectURL(blob);
		const name = `three-ws-grok-world-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.webm`;
		const a = document.createElement('a');
		a.href = href;
		a.download = name;
		document.body.append(a);
		a.click();
		a.remove();
		showBanner({
			tone: 'info',
			title: 'Your clip is ready',
			text: `${(blob.size / 1_048_576).toFixed(1)} MB WebM${g ? ' with both voices' : ', video only (no conversation was running)'}. It downloaded as ${name}.`,
			actions: [{ label: 'Download again', href, download: name }],
		});
	} catch (err) {
		showBanner({ tone: 'error', title: 'Recording failed', text: `${err?.message || err} Try again, or use your system's screen recorder.` });
	} finally {
		page.recorder = null;
		el.rec.hidden = true;
		el.record.dataset.recording = 'false';
		el.record.textContent = 'Record 30 s';
		syncControls();
	}
}

function paintSky(g, w, h) {
	const stops = SKIES[page.mood] || SKIES.studio;
	const grad = g.createLinearGradient(0, 0, 0, h);
	stops.forEach((c, i) => grad.addColorStop(i / (stops.length - 1), c));
	g.fillStyle = grad;
	g.fillRect(0, 0, w, h);
}

// ── helpers ────────────────────────────────────────────────────────────

function clock(ms) {
	const s = Math.ceil(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function capitalize(s) {
	const t = String(s || '');
	return t.charAt(0).toUpperCase() + t.slice(1);
}
