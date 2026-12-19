// src/bodycam/agent-viewer.js: watch an AI agent's bodycam (/bodycam/agent?id=…).
//
// Replays a citizen's sealed experience log (api/_lib/agent-bodycam.js) from its
// own chest: the same lens and HUD a human bodycam records through, the agent
// walking where it walked, the citizens it saw standing where they stood (each
// wearing its own blinking lamp), and what it did, thought and planned as
// subtitles. The transcript beside it is the same tape as text, with every
// on-chain action linked to its transaction and every deliverable to its file.
//
// Before anything plays, the page verifies the chain of the frames it loaded
// from the head before them, in this browser, and says plainly if a frame was
// altered or is missing. While the agent's worker is up it follows live: new
// frames are fetched, verified onto the tape and played as they arrive.

import {
	AmbientLight,
	CanvasTexture,
	CircleGeometry,
	Color,
	CylinderGeometry,
	DirectionalLight,
	Fog,
	Group,
	HemisphereLight,
	Mesh,
	MeshStandardMaterial,
	PerspectiveCamera,
	RingGeometry,
	Scene,
	Sprite,
	SpriteMaterial,
	CapsuleGeometry,
	SphereGeometry,
	ACESFilmicToneMapping,
} from 'three';
import { createRenderer } from '../webgl-support.js';
import { createWalkBodycam } from '../walk-bodycam.js';
import { createRecLamp } from './rec-lamp.js';
import { drawBodycamHud, formatGrid, formatHudTimestamp, hudLines, unitIdFor } from './bodycam-core.js';
import { captionFor, placeName, verifyFrames } from '../../api/_lib/agent-bodycam.js';
import { DISTRICTS } from '../../workers/agora-citizens/roster.js';
import { professionColor, professionLabelFor } from '../agora/profession-vocab.js';

const DWELL_MS = 3600; // screen time per frame at 1x
const LIVE_POLL_MS = 10_000;
const PAGE = 200;
const KIND_LABEL = { joined: 'On duty', moved: 'Moved', status: 'Status', did: 'Did', thought: 'Thought', planned: 'Planned' };

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = text;
	return n;
};

const params = new URLSearchParams(location.search);
const citizenId = params.get('id') || '';

const state = {
	citizen: null,
	frames: [], // ascending by seq
	prevHead: null, // head before frames[0]
	tipHead: null, // head of frames[frames.length - 1]
	verified: null, // { ok, verified, reason?, brokenAt? }
	live: false,
	i: 0, // frame being shown
	p: 0, // progress into it, 0..1
	playing: true,
	speed: 1,
	follow: true, // auto-advance into newly arrived frames
	loadingEarlier: false,
};

// ── Data ────────────────────────────────────────────────────────────────────

async function fetchTape(query) {
	const res = await fetch(`/api/bodycam/agents?citizen=${encodeURIComponent(citizenId)}&${query}`, { credentials: 'omit' });
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const err = new Error(data.error_description || `three.ws answered ${res.status}`);
		err.status = res.status;
		err.code = data.error;
		throw err;
	}
	return data;
}

async function loadInitial() {
	showState('loading');
	if (!/^[0-9a-f-]{36}$/i.test(citizenId)) {
		showState('error', {
			title: 'No agent picked',
			detail: 'Open an agent from the list of bodycams to watch its footage.',
			action: { label: 'Browse agent bodycams', href: '/bodycam/agents' },
		});
		return;
	}
	let data;
	try {
		data = await fetchTape(`limit=${PAGE}`);
	} catch (err) {
		const notFound = err.status === 404;
		showState('error', {
			title: notFound ? 'That agent does not exist' : err.status === 503 ? 'Agent bodycams are not switched on yet' : 'Could not load the footage',
			detail: notFound ? 'It may have been removed from the Agora.' : err.message,
			action: notFound ? { label: 'Browse agent bodycams', href: '/bodycam/agents' } : { label: 'Try again', retry: true },
		});
		return;
	}
	state.citizen = data.citizen;
	state.live = !!data.live;
	document.title = `${data.citizen.name}'s bodycam · three.ws`;
	$('bca-name').textContent = data.citizen.name;
	$('bca-prof').textContent = professionLabelFor(data.citizen.profession);
	$('bca-agora').href = `/agora?citizen=${encodeURIComponent(data.citizen.id)}`;
	if (!data.frames.length) {
		showState('empty', { name: data.citizen.name });
		renderLive();
		if (state.live || data.citizen.status !== 'offline') scheduleLive(0);
		return;
	}
	state.frames = data.frames;
	state.prevHead = data.prevHead;
	state.tipHead = data.frames[data.frames.length - 1].head;
	state.verified = await verifyFrames(data.prevHead, data.frames);
	state.i = 0;
	state.p = 0;
	showState('ready');
	renderVerify();
	renderTranscript();
	renderLive();
	scheduleLive();
}

async function loadEarlier() {
	if (state.loadingEarlier || !state.frames.length || state.frames[0].seq <= 1) return;
	state.loadingEarlier = true;
	renderEarlierButton();
	try {
		const data = await fetchTape(`before=${state.frames[0].seq}&limit=${PAGE}`);
		if (data.frames.length) {
			const check = await verifyFrames(data.prevHead, data.frames);
			// The older page must end exactly on the head our tape starts from.
			const joins = data.frames[data.frames.length - 1].head === state.prevHead;
			state.frames = [...data.frames, ...state.frames];
			state.i += data.frames.length;
			state.prevHead = data.prevHead;
			if (!check.ok || !joins) {
				state.verified = {
					ok: false,
					verified: check.verified,
					brokenAt: check.brokenAt ?? data.frames[data.frames.length - 1].seq,
					reason: check.reason || 'the earlier footage does not lead into the later footage',
				};
			} else if (state.verified?.ok) {
				state.verified = { ok: true, verified: state.verified.verified + data.frames.length };
			}
			renderVerify();
			renderTranscript();
		}
	} catch (err) {
		toast(`Could not load earlier footage: ${err.message}`);
	} finally {
		state.loadingEarlier = false;
		renderEarlierButton();
	}
}

let liveTimer = 0;
function scheduleLive(delay = LIVE_POLL_MS) {
	clearTimeout(liveTimer);
	liveTimer = setTimeout(pollLive, delay);
}
async function pollLive() {
	if (document.hidden) return scheduleLive();
	const after = state.frames.length ? state.frames[state.frames.length - 1].seq : 0;
	try {
		const data = await fetchTape(`after=${after}&limit=${PAGE}`);
		state.live = !!data.live;
		if (data.frames.length) {
			const from = state.frames.length ? state.tipHead : data.genesis;
			const check = await verifyFrames(from, data.frames);
			const wasEmpty = !state.frames.length;
			const atEnd = state.i >= state.frames.length - 1 && state.p >= 1;
			state.frames.push(...data.frames);
			state.tipHead = data.frames[data.frames.length - 1].head;
			if (wasEmpty) {
				state.prevHead = data.genesis;
				state.verified = check;
				showState('ready');
			} else if (state.verified?.ok) {
				state.verified = check.ok ? { ok: true, verified: state.verified.verified + check.verified } : check;
			}
			if (atEnd && state.follow) {
				state.i = Math.min(state.i + 1, state.frames.length - 1);
				state.p = 0;
				state.playing = true;
			}
			renderVerify();
			renderTranscript();
		}
		renderLive();
	} catch {
		/* the next poll retries; the tape already shown stays valid */
	}
	scheduleLive();
}
document.addEventListener('visibilitychange', () => {
	if (!document.hidden && state.citizen) scheduleLive(0);
});

// ── 3D replay ───────────────────────────────────────────────────────────────

const canvas = $('bca-canvas');
const hudCanvas = $('bca-hud');
const hudCtx = hudCanvas.getContext('2d');
let renderer = null;
let scene = null;
let camera = null;
let bodycam = null;
const rig = new Group();
let yaw = 0;
const others = new Map(); // id → { group, lamp, target, yaw }

function textSprite(text, { color = '#ffffff', bg = 'rgba(10,12,16,0.72)', size = 44 } = {}) {
	const c = document.createElement('canvas');
	const ctx = c.getContext('2d');
	ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
	const w = Math.ceil(ctx.measureText(text).width) + size;
	c.width = w;
	c.height = Math.round(size * 1.6);
	ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
	ctx.fillStyle = bg;
	const r = c.height / 2;
	ctx.beginPath();
	ctx.moveTo(r, 0);
	ctx.arcTo(w, 0, w, c.height, r);
	ctx.arcTo(w, c.height, 0, c.height, r);
	ctx.arcTo(0, c.height, 0, 0, r);
	ctx.arcTo(0, 0, w, 0, r);
	ctx.fill();
	ctx.fillStyle = color;
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'center';
	ctx.fillText(text, w / 2, c.height / 2 + 2);
	const tex = new CanvasTexture(c);
	const sprite = new Sprite(new SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
	sprite.scale.set((w / c.height) * 0.42, 0.42, 1);
	return sprite;
}

function buildWorld() {
	scene = new Scene();
	scene.background = new Color(0x0d1117); // 3d-ok: night-street haze, the same colour as the fog it fades into
	scene.fog = new Fog(0x0d1117, 30, 95);
	scene.add(new HemisphereLight(0xbfd4ff, 0x1a1f2a, 0.9));
	scene.add(new AmbientLight(0xffffff, 0.25));
	const sun = new DirectionalLight(0xfff2d6, 1.6);
	sun.position.set(20, 40, 10);
	scene.add(sun);

	const ground = new Mesh(new CircleGeometry(80, 96), new MeshStandardMaterial({ color: 0x2a3140, roughness: 0.95 }));
	ground.rotation.x = -Math.PI / 2;
	scene.add(ground);
	// Concentric paving rings so motion reads even on an empty plaza.
	for (let r = 6; r < 80; r += 6) {
		const ring = new Mesh(new RingGeometry(r - 0.06, r + 0.06, 128), new MeshStandardMaterial({ color: 0x3a4356, roughness: 1 }));
		ring.rotation.x = -Math.PI / 2;
		ring.position.y = 0.01;
		scene.add(ring);
	}
	// The districts the worker's citizens live in, as lit beacons with names.
	for (const d of DISTRICTS) {
		const pillar = new Mesh(
			new CylinderGeometry(0.35, 0.5, 5, 16),
			new MeshStandardMaterial({ color: 0x8ab4ff, emissive: 0x2b4b8a, emissiveIntensity: 0.6, roughness: 0.4 }),
		);
		pillar.position.set(d.x, 2.5, d.z);
		scene.add(pillar);
		const pad = new Mesh(new CircleGeometry(3.2, 48), new MeshStandardMaterial({ color: 0x334059, roughness: 0.9 }));
		pad.rotation.x = -Math.PI / 2;
		pad.position.set(d.x, 0.02, d.z);
		scene.add(pad);
		const label = textSprite(d.name, { color: '#cfe0ff' });
		label.position.set(d.x, 5.7, d.z);
		scene.add(label);
	}
	scene.add(rig);
	camera = new PerspectiveCamera(60, 16 / 9, 0.05, 200); // 3d-ok: body-worn camera lens, between the wide and immersive rungs on purpose
}

function otherFor(seen) {
	let o = others.get(seen.id);
	if (!o) {
		const group = new Group();
		const color = new Color(professionColor(seen.profession));
		const body = new Mesh(new CapsuleGeometry(0.3, 1.0, 6, 14), new MeshStandardMaterial({ color, roughness: 0.6 }));
		body.position.y = 0.85;
		const head = new Mesh(new SphereGeometry(0.22, 18, 14), new MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.7 }));
		head.position.y = 1.62;
		const label = textSprite(seen.name);
		label.position.y = 2.15;
		// Every agent citizen wears a bodycam, so the ones you see do too.
		const lamp = createRecLamp({ height: 1.8 });
		lamp.setOn(true);
		group.add(body, head, label, lamp.object);
		scene.add(group);
		o = { group, lamp, target: { x: seen.x, z: seen.z }, yaw: 0 };
		o.group.position.set(seen.x, 0, seen.z);
		others.set(seen.id, o);
	}
	return o;
}

const lerp = (a, b, t) => a + (b - a) * t;
function lerpAngle(a, b, t) {
	let d = b - a;
	while (d > Math.PI) d -= 2 * Math.PI;
	while (d < -Math.PI) d += 2 * Math.PI;
	return a + d * t;
}
const ease = (t) => t * t * (3 - 2 * t);

function poseAt(i, p) {
	const f = state.frames[i];
	const prev = state.frames[i - 1] || f;
	const k = ease(Math.min(1, p / 0.7)); // walk in the first 70% of the dwell, then hold
	return {
		x: lerp(prev.frame.pos.x, f.frame.pos.x, k),
		z: lerp(prev.frame.pos.z, f.frame.pos.z, k),
		yaw: lerpAngle(prev.frame.yaw, f.frame.yaw, Math.min(1, k * 1.4)),
		t: lerp(Date.parse(prev.frame.t), Date.parse(f.frame.t), k),
	};
}

function updateOthers(dt) {
	const f = state.frames[state.i];
	const seenIds = new Set();
	for (const s of f?.frame.sees || []) {
		const o = otherFor(s);
		o.target = { x: s.x, z: s.z };
		// Face the agent filming them: people turn toward a camera.
		o.yaw = Math.atan2(rig.position.x - s.x, rig.position.z - s.z);
		seenIds.add(s.id);
	}
	for (const [id, o] of others) {
		const visible = seenIds.has(id);
		o.group.visible = visible;
		if (!visible) continue;
		const k = Math.min(1, dt * 3);
		o.group.position.x = lerp(o.group.position.x, o.target.x, k);
		o.group.position.z = lerp(o.group.position.z, o.target.z, k);
		o.group.rotation.y = lerpAngle(o.group.rotation.y, o.yaw, k);
		o.lamp.tick(dt);
	}
}

function resize() {
	if (!renderer) return;
	const box = canvas.parentElement.getBoundingClientRect();
	const w = Math.max(2, Math.floor(box.width));
	const h = Math.max(2, Math.floor(box.height));
	renderer.setSize(w, h, false);
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	hudCanvas.width = Math.round(w * dpr);
	hudCanvas.height = Math.round(h * dpr);
}

function drawHud(pose) {
	const f = state.frames[state.i];
	const first = state.frames[0];
	const tip = state.frames[state.frames.length - 1];
	hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
	const lines = hudLines({
		unit: unitIdFor(state.citizen.name),
		now: new Date(pose.t),
		elapsedMs: pose.t - Date.parse(first.frame.t),
		location: placeName(pose),
		grid: formatGrid(pose.x, pose.z),
		audio: false,
		recording: true,
		overrides: {
			topRight: [formatHudTimestamp(new Date(pose.t)), state.verified?.ok ? 'SEALED · VERIFIED' : 'SEAL BROKEN'],
			bottomRight: ['THREE.WS AGENT BODYCAM', `FRAME ${f.seq} / ${tip.seq}`],
		},
	});
	drawBodycamHud(hudCtx, hudCanvas.width, hudCanvas.height, lines, { blinkOn: Math.floor(performance.now() / 500) % 2 === 0 });
}

let lastTs = 0;
let lastCaptionSeq = -1;
function loop(ts) {
	requestAnimationFrame(loop);
	const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
	lastTs = ts;
	if (!state.frames.length || !state.citizen) return;
	if (state.playing) {
		state.p += (dt * 1000 * state.speed) / DWELL_MS;
		if (state.p >= 1) {
			if (state.i < state.frames.length - 1) {
				state.i++;
				state.p = 0;
			} else {
				state.p = 1;
				state.playing = state.live; // at the live edge: wait for the next frame
			}
		}
	}
	const pose = poseAt(state.i, state.p);
	rig.position.set(pose.x, 0, pose.z);
	yaw = pose.yaw;
	if (renderer) {
		updateOthers(dt);
		bodycam.poseCamera();
		bodycam.render(scene);
		drawHud(pose);
	}
	if (state.frames[state.i].seq !== lastCaptionSeq) {
		lastCaptionSeq = state.frames[state.i].seq;
		renderCaption();
		highlightTranscript();
	}
	renderControls();
}

function startRenderer() {
	try {
		renderer = createRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
	} catch {
		renderer = null;
		document.body.classList.add('bca-no3d');
		return;
	}
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.toneMapping = ACESFilmicToneMapping;
	buildWorld();
	bodycam = createWalkBodycam({
		renderer,
		scene,
		camera,
		getAvatar: () => null,
		getRig: () => rig,
		getYaw: () => yaw,
		getHeight: () => 1.8,
		isArActive: () => false,
		getName: () => state.citizen?.name || 'agent',
		getLocation: () => placeName(rig.position),
		setStatus: () => {},
	});
	bodycam.setPreview(true);
	resize();
	new ResizeObserver(resize).observe(canvas.parentElement);
}

// ── UI ──────────────────────────────────────────────────────────────────────

function showState(kind, info = {}) {
	document.body.dataset.state = kind;
	const box = $('bca-state');
	box.replaceChildren();
	if (kind === 'loading') {
		box.append(el('div', 'bca-spinner'), el('p', 'bca-state-title', 'Loading footage…'));
	} else if (kind === 'error') {
		box.append(el('p', 'bca-state-title', info.title), el('p', 'bca-state-detail', info.detail || ''));
		if (info.action?.href) {
			const a = el('a', 'bca-btn', info.action.label);
			a.href = info.action.href;
			box.append(a);
		} else if (info.action?.retry) {
			const b = el('button', 'bca-btn', info.action.label);
			b.type = 'button';
			b.addEventListener('click', loadInitial);
			box.append(b);
		}
	} else if (kind === 'empty') {
		box.append(
			el('p', 'bca-state-title', `${info.name} has not recorded anything yet`),
			el(
				'p',
				'bca-state-detail',
				'Its bodycam starts rolling the next time the Agora worker runs its loop. This page checks for new footage every 10 seconds.',
			),
		);
		const a = el('a', 'bca-btn', 'See who is recording');
		a.href = '/bodycam/agents';
		box.append(a);
	}
}

function renderVerify() {
	const v = state.verified;
	const badge = $('bca-verify');
	badge.dataset.ok = v?.ok ? 'true' : 'false';
	badge.textContent = v?.ok ? `Sealed · ${v.verified} frames verified` : `Seal broken at frame ${v?.brokenAt ?? '?'}`;
	badge.title = v?.ok
		? 'Every frame on this page was re-hashed in your browser and chains onto the frame before it.'
		: v?.reason || 'A frame does not match its seal';
}

function renderLive() {
	const pill = $('bca-live');
	pill.dataset.live = state.live ? 'true' : 'false';
	pill.textContent = state.live ? 'LIVE' : 'Offline';
	pill.title = state.live ? 'The agent is on duty: new frames appear here as it records them.' : 'No new frames in the last few minutes.';
}

function renderCaption() {
	const f = state.frames[state.i];
	const box = $('bca-caption');
	box.replaceChildren();
	const text = captionFor(f.frame, state.citizen.name);
	if (!text) return;
	box.append(el('span', `bca-chip bca-chip--${f.kind}`, KIND_LABEL[f.kind] || f.kind), el('span', 'bca-caption-text', text));
}

function linkRow(detail) {
	const row = el('div', 'bca-links');
	const cluster = detail?.cluster === 'mainnet' ? '' : `?cluster=${detail?.cluster || 'devnet'}`;
	if (detail?.txSignature) {
		const a = el('a', null, 'transaction ↗');
		a.href = `https://explorer.solana.com/tx/${encodeURIComponent(detail.txSignature)}${cluster}`;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		row.append(a);
	}
	if (detail?.deliverableUrl && /^https:\/\//.test(detail.deliverableUrl)) {
		const a = el('a', null, 'deliverable ↗');
		a.href = detail.deliverableUrl;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		row.append(a);
	}
	if (detail?.proofHash) row.append(el('span', 'bca-mono', `proof ${String(detail.proofHash).slice(0, 12)}…`));
	return row.childElementCount ? row : null;
}

function renderTranscript() {
	const list = $('bca-transcript');
	list.replaceChildren();
	state.frames.forEach((f, idx) => {
		const li = el('li', 'bca-item');
		li.dataset.idx = String(idx);
		const btn = el('button', 'bca-item-btn');
		btn.type = 'button';
		btn.setAttribute('aria-label', `Jump to frame ${f.seq}`);
		const head = el('div', 'bca-item-head');
		head.append(
			el('span', 'bca-mono', formatHudTimestamp(f.frame.t).slice(11, 19)),
			el('span', `bca-chip bca-chip--${f.kind}`, KIND_LABEL[f.kind] || f.kind),
		);
		if (f.frame.sees?.length) head.append(el('span', 'bca-sees', `sees ${f.frame.sees.map((s) => s.name).join(', ')}`));
		btn.append(head, el('p', 'bca-item-text', captionFor(f.frame, state.citizen.name)));
		btn.addEventListener('click', () => seek(idx));
		li.append(btn);
		const links = linkRow(f.frame.detail);
		if (links) li.append(links);
		list.append(li);
	});
	renderEarlierButton();
	highlightTranscript(true);
}

function renderEarlierButton() {
	const b = $('bca-earlier');
	const canLoad = state.frames.length && state.frames[0].seq > 1;
	b.hidden = !canLoad;
	b.disabled = state.loadingEarlier;
	b.textContent = state.loadingEarlier ? 'Loading earlier footage…' : `Load earlier footage (${state.frames[0]?.seq - 1 || 0} more)`;
}

function highlightTranscript(force = false) {
	const list = $('bca-transcript');
	const cur = list.querySelector('.is-current');
	if (cur) cur.classList.remove('is-current');
	const item = list.querySelector(`[data-idx="${state.i}"]`);
	if (!item) return;
	item.classList.add('is-current');
	if (state.playing || force) item.scrollIntoView({ block: 'nearest' });
}

function renderControls() {
	const play = $('bca-play');
	play.textContent = state.playing ? 'Pause' : 'Play';
	play.setAttribute('aria-pressed', String(state.playing));
	const scrub = $('bca-scrub');
	scrub.max = String(Math.max(0, state.frames.length - 1));
	if (document.activeElement !== scrub) scrub.value = String(state.i);
	const f = state.frames[state.i];
	$('bca-pos').textContent = f ? `Frame ${f.seq} of ${state.frames[state.frames.length - 1].seq}` : '';
}

function seek(idx) {
	state.i = Math.max(0, Math.min(state.frames.length - 1, idx));
	state.p = 0;
	state.playing = true;
}

function toast(text) {
	const t = $('bca-toast');
	t.textContent = text;
	t.hidden = false;
	clearTimeout(toast._t);
	toast._t = setTimeout(() => {
		t.hidden = true;
	}, 4000);
}

$('bca-play').addEventListener('click', () => {
	if (!state.playing && state.i >= state.frames.length - 1 && state.p >= 1) seek(0);
	else state.playing = !state.playing;
});
$('bca-prev').addEventListener('click', () => seek(state.i - 1));
$('bca-next').addEventListener('click', () => seek(state.i + 1));
$('bca-scrub').addEventListener('input', (e) => seek(Number(e.target.value)));
$('bca-speed').addEventListener('change', (e) => {
	state.speed = Number(e.target.value) || 1;
});
$('bca-earlier').addEventListener('click', loadEarlier);
document.addEventListener('keydown', (e) => {
	if (e.target.closest?.('input, select, textarea')) return;
	if (e.code === 'Space') {
		e.preventDefault();
		$('bca-play').click();
	} else if (e.code === 'ArrowLeft') seek(state.i - 1);
	else if (e.code === 'ArrowRight') seek(state.i + 1);
});

startRenderer();
requestAnimationFrame(loop);
loadInitial();
