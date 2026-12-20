// The release film as a pure function of time: frame = render(t).
// render.mjs calls window.__seek(t) once per frame. The source video is seeked to
// the same second the 3D clip is set to, so the skater and the avatar stay in step
// on every frame, in any order.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BEATS, TYPED, DURATION } from './timeline.js';

const FORMAT = new URLSearchParams(location.search).get('format') === 'portrait' ? 'portrait' : 'landscape';
const P = FORMAT === 'portrait';
const W = P ? 1080 : 1920;
const H = P ? 1920 : 1080;
const pick = (land, port) => (P ? port : land);
const ASSETS = '/marketing/grok-3d-release/assets';
const ACCENT = 'linear-gradient(100deg,#ff9a56,#ff5fa2 55%,#8b6cff)';

/* ---------- easing ---------- */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const prog = (t, a, b) => clamp((t - a) / (b - a));
const outExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const inCubic = (x) => x * x * x;
const inOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const lerp = (a, b, x) => a + (b - a) * x;
// Analytic spring, so any frame can be computed without the ones before it.
function spring(x, zeta = 1, omega = 9) {
	if (x <= 0) return 0;
	if (zeta >= 1) return 1 - (1 + omega * x) * Math.exp(-omega * x);
	const wd = omega * Math.sqrt(1 - zeta * zeta);
	return 1 - Math.exp(-zeta * omega * x) * (Math.cos(wd * x) + ((zeta * omega) / wd) * Math.sin(wd * x));
}

/* ---------- stage ---------- */
const stage = document.getElementById('stage');
stage.style.width = `${W}px`;
stage.style.height = `${H}px`;
const layers = document.getElementById('layers');
const bloom = document.getElementById('bloom');
const grid = document.getElementById('grid');
const MARGIN = pick(160, 90);
const TEXT_W = W - MARGIN * 2;

function el(tag, cls, css = {}, parent = layers) {
	const node = document.createElement(tag);
	if (cls) node.className = cls;
	Object.assign(node.style, css);
	parent.appendChild(node);
	return node;
}
function words(parent, text) {
	return text.split(' ').map((w, i, arr) => {
		const span = el('span', 'word', {}, parent);
		span.textContent = w;
		if (i < arr.length - 1) parent.appendChild(document.createTextNode(' '));
		return span;
	});
}
function lines(parent, list) {
	return list.map((l) => words(el('div', '', { whiteSpace: 'nowrap' }, parent), l));
}
function revealWords(ws, now, start, { stagger = 0.07, dur = 0.55, rise = 46, blur = 12 } = {}) {
	ws.forEach((w, i) => {
		const x = outExpo(prog(now, start + i * stagger, start + i * stagger + dur));
		w.style.opacity = x;
		w.style.transform = `translateY(${(1 - x) * rise}px)`;
		w.style.filter = x < 1 ? `blur(${(1 - x) * blur}px)` : 'none';
	});
}
function revealLines(ls, now, start, gap = 0.26) {
	ls.forEach((ws, i) => revealWords(ws, now, start + i * gap));
}
function chip(html, css) {
	const c = el('div', 'abs chip', { fontSize: `${pick(26, 30)}px`, padding: `${pick(14, 16)}px ${pick(26, 28)}px`, ...css });
	c.innerHTML = `<i style="width:.6em;height:.6em"></i>${html}`;
	return c;
}
// A block shows between tIn and tOut: hidden outside, fades and lifts on the way out.
function block(node, t, tIn, tOut, lift = 40) {
	const out = inCubic(prog(t, tOut - 0.25, tOut + 0.15));
	node.style.visibility = t < tIn || out >= 1 ? 'hidden' : 'visible';
	node.style.opacity = 1 - out;
	node.style.transform = `translateY(${-out * lift}px)`;
}
function popChip(c, t, at, tOut) {
	const e = spring(t - at, 0.55, 20);
	const out = inCubic(prog(t, tOut - 0.25, tOut + 0.15));
	c.style.visibility = t < at || out >= 1 ? 'hidden' : 'visible';
	c.style.opacity = Math.min(1, Math.max(0, (t - at) / 0.1)) * (1 - out);
	c.style.transform = `translateY(${(1 - e) * 24}px) scale(${0.9 + 0.1 * e})`;
	c.style.transformOrigin = '0 50%';
}

/* ---------- corner stamp: the brand is on screen from frame 0 ---------- */
const stamp = el('div', 'abs', { left: `${MARGIN}px`, top: `${pick(58, 200)}px`, display: 'flex', alignItems: 'center', gap: '16px' });
el('img', '', { width: `${pick(40, 46)}px`, height: 'auto' }, stamp).src = '/brand/three-ws-mark.png';
const stampText = el('div', 'mono', { fontSize: `${pick(24, 28)}px`, letterSpacing: '.04em', color: '#cfcfd6' }, stamp);
stampText.textContent = 'three.ws for Grok';

/* ---------- product panels: real screenshots, cropped and pushed in, never redrawn ---------- */
function makePanel(src, shotW, shotH, crop, box) {
	const wrap = el('div', 'abs', { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`, perspective: '2200px' });
	const card = el('div', 'panel', { position: 'absolute', inset: '0', transformOrigin: '50% 50%' }, wrap);
	const scale = box.w / crop.w;
	const view = el('div', '', { position: 'absolute', inset: '0', transformOrigin: '0 0' }, card);
	const img = el('img', '', { width: `${shotW * scale}px`, height: `${shotH * scale}px`, left: `${-crop.x * scale}px`, top: `${-crop.y * scale}px` }, view);
	img.src = src;
	const map = (r) => ({ x: (r.x - crop.x) * scale, y: (r.y - crop.y) * scale, w: r.w * scale, h: r.h * scale });
	return { wrap, card, view, img, map, box };
}
function ring(panel, rect) {
	const r = panel.map(rect);
	const node = el('div', '', {
		position: 'absolute', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`,
		border: '4px solid transparent', borderRadius: '14px', background: `${ACCENT} border-box`, boxShadow: '0 0 40px rgba(255,95,162,.35)',
	}, panel.view);
	node.style.webkitMask = 'linear-gradient(#000 0 0) padding-box, linear-gradient(#000 0 0)';
	node.style.webkitMaskComposite = 'xor';
	node.style.maskComposite = 'exclude';
	return node;
}
// Push the camera into a region of the screenshot: k 0 is the whole crop, 1 frames the region.
function pushTo(panel, rect, k, maxZoom) {
	const r = panel.map(rect);
	const { w, h } = panel.box;
	const z = lerp(1, Math.min(maxZoom, w / r.w, h / r.h), k);
	const cx = r.x + r.w / 2;
	const cy = r.y + r.h / 2;
	const tx = clamp(w / 2 - cx * z, w - w * z, 0);
	const ty = clamp(h / 2 - cy * z, h - h * z, 0);
	panel.view.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`;
}
// Panels enter on a turn that settles, drift, then leave fast.
function panelState(panel, t, tIn, tSettle, tOut, dir) {
	const e = spring((t - tIn) / (tSettle - tIn), 1, 6.2);
	const out = inCubic(prog(t, tOut - 0.35, tOut));
	panel.wrap.style.visibility = t >= tIn && out < 1 ? 'visible' : 'hidden';
	panel.wrap.style.opacity = Math.min(1, Math.max(0, (t - tIn) / 0.18)) * (1 - out);
	const yaw = dir * lerp(16, 3, e) + dir * out * 6;
	const pitch = lerp(5, 1.5, e);
	const z = lerp(-420, 0, e) - out * 200;
	const x = lerp(dir * 140, 0, e) + dir * out * 80;
	const drift = Math.sin((t - tIn) * 0.9) * 0.5;
	panel.card.style.transform = `translate3d(${x}px, ${out * 30}px, ${z}px) rotateY(${yaw - drift * dir}deg) rotateX(${pitch}deg)`;
}
function ringState(node, t, tOn, tOut) {
	const a = outExpo(prog(t, tOn, tOn + 0.5));
	node.style.opacity = a * (1 - prog(t, tOut - 0.4, tOut));
	node.style.transform = `scale(${0.96 + 0.04 * a})`;
}

/* ---------- S1 hook: the real prompt, typed ---------- */
const hook = el('div', 'abs', { left: `${MARGIN}px`, top: `${pick(380, 700)}px`, width: `${TEXT_W}px` });
const typed = el('div', 'mono', { fontSize: `${pick(72, 70)}px`, color: '#e8e8ee', height: `${pick(100, 98)}px`, whiteSpace: 'nowrap' }, hook);
const quoteL = el('span', '', { color: '#5c5c66' }, typed);
quoteL.textContent = '"';
const typedText = el('span', '', {}, typed);
const caret = el('span', '', { display: 'inline-block', width: `${pick(34, 32)}px`, height: `${pick(72, 70)}px`, marginLeft: '6px', verticalAlign: '-10px', background: '#fff' }, typed);
const filmsIt = el('div', 'head', { fontSize: `${pick(196, 170)}px`, marginTop: `${pick(26, 30)}px` }, hook);
const filmsW = lines(filmsIt, P ? ['Grok', 'films it.'] : ['Grok films it.']);
filmsW.flat().slice(-2).forEach((w) => w.classList.add('grad'));

/* ---------- S2 prompt to 3D animation (prompt-to-3d-animation, real run) ---------- */
const anim = makePanel(`${ASSETS}/screens/prompt-to-animation.png`, 1280, 720,
	{ x: 603, y: 74, w: 656, h: 262 },
	pick({ x: 820, y: 290, w: 960, h: 383 }, { x: 90, y: 560, w: 900, h: 359 }));
const animRing = ring(anim, { x: 612, y: 112, w: 638, h: 183 });
const animCap = el('div', 'abs head', { left: `${MARGIN}px`, top: `${pick(290, 1000)}px`, width: `${pick(640, TEXT_W)}px`, fontSize: `${pick(84, 96)}px` });
const animLines = lines(animCap, ['Prompt in.', 'Rigged 3D', 'animation out.']);
animLines[2].forEach((w) => w.classList.add('grad'));
const animChip = chip('Open source · your xAI key', { left: `${MARGIN}px`, top: `${pick(640, 1400)}px` });

/* ---------- S3 video to motion: the real source clip beside its real capture ---------- */
const vidBox = pick({ x: 160, y: 340, w: 880, h: 495 }, { x: 90, y: 680, w: 900, h: 506 });
const vidWrap = el('div', 'abs', { left: `${vidBox.x}px`, top: `${vidBox.y}px`, width: `${vidBox.w}px`, height: `${vidBox.h}px`, perspective: '2200px' });
const vidCard = el('div', 'panel', { position: 'absolute', inset: '0' }, vidWrap);
const video = el('video', '', {}, vidCard);
video.muted = true;
video.playsInline = true;
video.preload = 'auto';
video.src = `${ASSETS}/motion/source-skate.webm`;
const vidTag = el('div', 'mono', { position: 'absolute', left: '16px', top: '16px', fontSize: `${pick(18, 20)}px`, padding: '6px 12px', borderRadius: '8px', background: 'rgba(10,10,11,.72)', color: '#e8e8ee', letterSpacing: '.06em', textTransform: 'uppercase' }, vidCard);
vidTag.textContent = 'Video';
const credit = el('div', 'abs fine', { left: `${vidBox.x}px`, top: `${vidBox.y + vidBox.h + 16}px`, fontSize: `${pick(18, 20)}px`, whiteSpace: 'nowrap' });
credit.textContent = 'Clip: Mixkit stock video #34388, Mixkit License';
const motionCap = el('div', 'abs head', { left: `${MARGIN}px`, top: `${pick(130, 290)}px`, width: `${pick(1500, TEXT_W)}px`, fontSize: `${pick(112, 112)}px` });
const motionLines = lines(motionCap, P ? ['Video in.', 'Motion out.'] : ['Video in. Motion out.']);
motionLines.flat().slice(-2).forEach((w) => w.classList.add('grad'));
const motionChip = chip('motion.three.ws · free · no sign-in', pick({ left: `${MARGIN}px`, top: '905px' }, { left: `${MARGIN}px`, top: '590px' }));
const motionSub = el('div', 'abs', { left: `${MARGIN}px`, top: `${pick(266, 530)}px`, fontSize: `${pick(32, 28)}px`, color: '#9a9aa3', whiteSpace: 'nowrap' });
motionSub.textContent = 'GLB, BVH and loops. Or put it on your own character.';

/* ---------- S4 3D Toolkit (real Grok Build session output) ---------- */
const kit = makePanel(`${ASSETS}/screens/toolkit-why-blank.png`, 1600, 1000,
	{ x: 48, y: 36, w: 1504, h: 884 },
	pick({ x: 780, y: 190, w: 1000, h: 588 }, { x: 90, y: 560, w: 900, h: 529 }));
const kitRing = ring(kit, { x: 934, y: 456, w: 580, h: 82 });
const kitCap = el('div', 'abs head', { left: `${MARGIN}px`, top: `${pick(330, 1180)}px`, width: `${pick(600, TEXT_W)}px`, fontSize: `${pick(116, 112)}px` });
const kitLines = lines(kitCap, ['Eyes for', '3D code.']);
kitLines[1].forEach((w) => w.classList.add('grad'));
const kitChip = chip('npx @three-ws/3d-toolkit', { left: `${MARGIN}px`, top: `${pick(640, 1440)}px` });

/* ---------- S5 the connector (live three.ws/grok, captured) ---------- */
const hub = makePanel(`${ASSETS}/screens/grok-hub.png`, 1920, 1080,
	{ x: 420, y: 32, w: 1080, h: 552 },
	pick({ x: 780, y: 230, w: 1000, h: 511 }, { x: 90, y: 560, w: 900, h: 460 }));
const hubRing = ring(hub, { x: 440, y: 441, w: 1040, h: 124 });
const hubCap = el('div', 'abs head', { left: `${MARGIN}px`, top: `${pick(300, 1100)}px`, width: `${pick(600, TEXT_W)}px`, fontSize: `${pick(96, 100)}px` });
const hubLines = lines(hubCap, P ? ['One connector.', 'A 3D studio', 'inside Grok.'] : ['One', 'connector.', 'A 3D studio', 'inside Grok.']);
hubLines[hubLines.length - 1].forEach((w) => w.classList.add('grad'));
const hubChip = chip('Free account · nothing to pay', { left: `${MARGIN}px`, top: `${pick(740, 1440)}px` });

/* ---------- S6 close ---------- */
const closeBlock = el('div', 'abs', { left: `${MARGIN}px`, top: `${pick(300, 1080)}px`, width: `${pick(980, TEXT_W)}px` });
const closeBrand = el('div', 'head', { fontSize: `${pick(140, 140)}px`, display: 'flex', alignItems: 'center', gap: '26px' }, closeBlock);
const closeMark = el('img', '', { height: `${pick(118, 118)}px`, width: 'auto' }, closeBrand);
closeMark.src = '/brand/three-ws-mark.png';
const closeWord = el('span', 'word', {}, closeBrand);
closeWord.textContent = 'three.ws';
const closeTag = el('div', 'head', { fontSize: `${pick(64, 66)}px`, marginTop: `${pick(34, 30)}px`, color: '#b8b8c2', lineHeight: '1.08' }, closeBlock);
const closeTagW = lines(closeTag, ['Give Grok a 3D studio', 'and a body.']).flat();
const closeUrl = el('div', 'mono', { fontSize: `${pick(52, 54)}px`, marginTop: `${pick(44, 40)}px`, color: '#fff', display: 'inline-block' }, closeBlock);
closeUrl.innerHTML = 'three.ws/<span class="grad">grok</span>';
const closeUnder = el('div', '', { height: '4px', marginTop: '14px', background: ACCENT, transformOrigin: '0 50%', width: `${pick(420, 440)}px` }, closeBlock);
const closeFine = el('div', 'fine', { fontSize: `${pick(22, 24)}px`, marginTop: `${pick(40, 36)}px` }, closeBlock);
closeFine.textContent = 'Built by three.ws. Not made by xAI.';

/* ---------- 3D: the avatar Video to Motion retargeted the clip onto ---------- */
const canvas = document.getElementById('gl');
canvas.width = W;
canvas.height = H;
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(26, W / H, 0.05, 100);
scene.add(new THREE.HemisphereLight(0xbfc4ff, 0x1a1020, 0.7));
const key = new THREE.DirectionalLight(0xffd9bd, 3.0);
key.position.set(2.2, 3.0, 3.4);
scene.add(key);
const rim = new THREE.DirectionalLight(0x8b6cff, 3.4);
rim.position.set(-3.2, 2.2, -2.6);
scene.add(rim);
const rim2 = new THREE.DirectionalLight(0xff5fa2, 1.8);
rim2.position.set(3.4, 1.0, -3.0);
scene.add(rim2);
const pivot = new THREE.Group();
scene.add(pivot);
let mixer = null;
let clipDuration = 1;

async function loadAvatar() {
	const gltf = await new GLTFLoader().loadAsync(`${ASSETS}/motion/avatar-skate.glb`);
	const model = gltf.scene;
	pivot.add(model);
	const clip = gltf.animations.find((c) => c.name === 'capture') || gltf.animations[0];
	mixer = new THREE.AnimationMixer(model);
	mixer.clipAction(clip).play();
	clipDuration = clip.duration;
	// Frame the whole performance, not one pose: union the body's box over the clip
	// (the kick-push lunge is wider than the riding stance), then fix the camera on that.
	const box = new THREE.Box3();
	for (let k = 0; k <= 24; k++) {
		mixer.setTime((k / 24) * clipDuration);
		model.updateMatrixWorld(true);
		box.union(new THREE.Box3().setFromObject(model));
	}
	const size = box.getSize(new THREE.Vector3());
	const center = box.getCenter(new THREE.Vector3());
	model.position.set(-center.x, -center.y, -center.z);
	const fill = pick(0.5, 0.21);
	const dist = size.y / fill / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
	camera.position.set(0, 0, dist);
	camera.lookAt(0, 0, 0);
	window.__avatarClip = { name: clip.name, duration: clip.duration, box: size.toArray() };
}

const POSE_MOTION = pick({ x: 0.3, y: 0.03, s: 1 }, { x: 0, y: 0.237, s: 1 });
const POSE_CLOSE = pick({ x: 0.27, y: 0.0, s: 1.15 }, { x: 0, y: -0.2, s: 1.3 });
function avatarState(t) {
	const place = (pose, e, o) => ({ op: e * (1 - o), x: pose.x, y: pose.y + (1 - e) * 0.08 - o * 0.06, s: pose.s * (0.94 + 0.06 * e) });
	if (t >= BEATS.motionIn && t < BEATS.motionOut + 0.3) {
		return { ...place(POSE_MOTION, outCubic(prog(t, BEATS.motionIn + 0.15, BEATS.motionIn + 0.85)), inCubic(prog(t, BEATS.motionOut - 0.3, BEATS.motionOut + 0.1))), clipT: BEATS.motionClipOffset + (t - BEATS.motionIn) };
	}
	if (t >= BEATS.close) {
		return { ...place(POSE_CLOSE, outCubic(prog(t, BEATS.close, BEATS.close + 0.8)), 0), clipT: Math.min(clipDuration - 0.02, BEATS.closeClipOffset + (t - BEATS.close)) };
	}
	return { op: 0, x: 0, y: 0, s: 1, clipT: 0 };
}
function videoTime(t) {
	return clamp(BEATS.motionClipOffset + (t - BEATS.motionIn), 0, Math.max(0, (video.duration || 10) - 0.05));
}

/* ---------- the frame function ---------- */
function render(t) {
	grid.style.transform = `translate(${-(t * 6) % 64}px, ${-(t * 3) % 64}px)`;
	const av = avatarState(t);
	const bloomSize = pick(980, 1000);
	bloom.style.width = bloom.style.height = `${bloomSize}px`;
	bloom.style.transform = `translate(${W / 2 + av.x * W - bloomSize / 2}px, ${H / 2 + av.y * H - bloomSize / 2}px) scale(${0.85 + 0.15 * av.op})`;
	bloom.style.opacity = av.op * 0.9;
	canvas.style.opacity = av.op;
	canvas.style.visibility = av.op <= 0.001 ? 'hidden' : 'visible';
	if (av.op > 0.001 && mixer) {
		camera.zoom = av.s;
		camera.setViewOffset(W, H, -av.x * W, -av.y * H, W, H);
		camera.updateProjectionMatrix();
		pivot.rotation.y = 0.18 * Math.sin(t * 0.35);
		mixer.setTime(av.clipT);
		renderer.render(scene, camera);
	}

	// S1 hook
	const n = clamp(Math.floor((t - TYPED.start) / TYPED.perChar) + 1, 0, TYPED.text.length);
	const done = n >= TYPED.text.length;
	typedText.textContent = TYPED.text.slice(0, n) + (done ? '"' : '');
	caret.style.opacity = !done ? 1 : Math.floor(t * 2.2) % 2 === 0 ? 1 : 0;
	revealLines(filmsW, t, BEATS.filmsIt, 0.2);
	const hookOut = inCubic(prog(t, BEATS.animIn - 0.35, BEATS.animIn + 0.05));
	hook.style.opacity = 1 - hookOut;
	hook.style.transform = `translateY(${-hookOut * 60}px)`;
	hook.style.visibility = hookOut >= 1 ? 'hidden' : 'visible';

	// S2 prompt to animation
	panelState(anim, t, BEATS.animIn, BEATS.animSettle, BEATS.animOut, +1);
	pushTo(anim, { x: 612, y: 112, w: 638, h: 183 }, inOutCubic(prog(t, BEATS.animSettle + 0.6, BEATS.animOut - 0.4)) * 0.55, 1.6);
	ringState(animRing, t, BEATS.animSettle + 0.2, BEATS.animOut);
	block(animCap, t, BEATS.animIn + 0.1, BEATS.animOut);
	revealLines(animLines, t, BEATS.animIn + 0.2);
	popChip(animChip, t, BEATS.animIn + 1.2, BEATS.animOut);

	// S3 video to motion
	const vIn = spring((t - BEATS.motionIn) / 0.9, 1, 6.2);
	const vOut = inCubic(prog(t, BEATS.motionOut - 0.35, BEATS.motionOut));
	vidWrap.style.visibility = t >= BEATS.motionIn && vOut < 1 ? 'visible' : 'hidden';
	vidWrap.style.opacity = Math.min(1, Math.max(0, (t - BEATS.motionIn) / 0.18)) * (1 - vOut);
	vidCard.style.transform = `translate3d(${lerp(-120, 0, vIn)}px, 0, ${lerp(-380, 0, vIn) - vOut * 200}px) rotateY(${lerp(-14, -3, vIn)}deg)`;
	block(credit, t, BEATS.motionIn + 0.6, BEATS.motionOut);
	credit.style.opacity = Number(credit.style.opacity) * prog(t, BEATS.motionIn + 0.6, BEATS.motionIn + 1.0);
	block(motionCap, t, BEATS.motionIn + 0.1, BEATS.motionOut);
	revealLines(motionLines, t, BEATS.motionIn + 0.25, 0.5);
	block(motionSub, t, BEATS.motionIn + 2.2, BEATS.motionOut);
	motionSub.style.opacity = Number(motionSub.style.opacity) * outCubic(prog(t, BEATS.motionIn + 2.2, BEATS.motionIn + 2.7));
	popChip(motionChip, t, BEATS.motionIn + 1.6, BEATS.motionOut);

	// S4 toolkit
	panelState(kit, t, BEATS.toolkitIn, BEATS.toolkitSettle, BEATS.toolkitOut, +1);
	pushTo(kit, { x: 930, y: 400, w: 600, h: 300 }, inOutCubic(prog(t, BEATS.toolkitSettle + 0.2, BEATS.toolkitSettle + 1.4)), 2.4);
	ringState(kitRing, t, BEATS.toolkitSettle + 1.0, BEATS.toolkitOut);
	block(kitCap, t, BEATS.toolkitIn + 0.1, BEATS.toolkitOut);
	revealLines(kitLines, t, BEATS.toolkitIn + 0.2);
	popChip(kitChip, t, BEATS.toolkitIn + 1.1, BEATS.toolkitOut);

	// S5 connector
	panelState(hub, t, BEATS.hubIn, BEATS.hubSettle, BEATS.hubOut, -1);
	pushTo(hub, { x: 430, y: 300, w: 1060, h: 280 }, inOutCubic(prog(t, BEATS.hubSettle + 0.1, BEATS.hubSettle + 1.3)) * 0.7, 1.8);
	ringState(hubRing, t, BEATS.hubSettle + 0.7, BEATS.hubOut);
	block(hubCap, t, BEATS.hubIn + 0.1, BEATS.hubOut);
	revealLines(hubLines, t, BEATS.hubIn + 0.2, 0.22);
	popChip(hubChip, t, BEATS.hubIn + 1.3, BEATS.hubOut);

	// S6 close
	const showClose = t >= BEATS.close;
	closeBlock.style.visibility = showClose ? 'visible' : 'hidden';
	if (showClose) {
		const m = spring(t - BEATS.close, 0.8, 14);
		closeMark.style.opacity = Math.min(1, (t - BEATS.close) / 0.15);
		closeMark.style.transform = `scale(${0.7 + 0.3 * m}) rotate(${(1 - m) * -40}deg)`;
		revealWords([closeWord], t, BEATS.close + 0.1);
		revealWords(closeTagW, t, BEATS.close + 0.4, { stagger: 0.07 });
		const u = spring(t - BEATS.finalHit, 0.55, 18);
		closeUrl.style.opacity = t >= BEATS.finalHit ? Math.min(1, (t - BEATS.finalHit) / 0.08) : 0;
		closeUrl.style.transform = `translateY(${(1 - u) * 22}px)`;
		closeUnder.style.transform = `scaleX(${outExpo(prog(t, BEATS.finalHit + 0.05, BEATS.finalHit + 0.6))})`;
		closeFine.style.opacity = prog(t, BEATS.finalHit + 0.6, BEATS.finalHit + 1.1);
	}
	return videoTime(t);
}

// Seek the video to the frame's second and wait until that exact frame is decoded.
async function seekVideo(sec) {
	if (Math.abs(video.currentTime - sec) < 1e-4 && video.readyState >= 2) return;
	await new Promise((resolve) => {
		video.addEventListener('seeked', resolve, { once: true });
		video.currentTime = sec;
	});
}

window.__seek = async (t) => {
	const tt = clamp(t, 0, DURATION);
	const vt = render(tt);
	if (tt >= BEATS.motionIn - 0.2 && tt <= BEATS.motionOut + 0.2) await seekVideo(vt);
};
window.__format = { name: FORMAT, W, H };
window.__ready = (async () => {
	await Promise.all([
		document.fonts.load('700 100px "Space Grotesk"'),
		document.fonts.load('500 40px "JetBrains Mono"'),
		document.fonts.load('500 40px "Inter"'),
		...[...document.images].map((i) => (i.complete ? null : i.decode().catch(() => null))),
		new Promise((r) => (video.readyState >= 1 ? r() : video.addEventListener('loadedmetadata', r, { once: true }))),
		loadAvatar(),
	]);
	await document.fonts.ready;
	render(0);
	return true;
})();
