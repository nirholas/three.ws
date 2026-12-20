// Film stage for the multilingual Grok lip sync demo. render.mjs opens this
// page in headless Chromium, calls setupStage(plan) once, then renderAt(t) for
// every frame and screenshots the result. Nothing here reads a clock: every
// frame is a pure function of t, so a frame is the same however slowly the
// machine renders it.
//
// The mouth is the shipped code path, unchanged: timelineForClip turns Grok's
// character timestamps into a viseme timeline (src/voice/timed-visemes.js),
// sampleVisemes reads it at t, and AvatarMouthTarget writes the morphs, exactly
// as <agent-3d voice-provider="grok"> does in the browser. Only the idle life
// (blinks, breathing, head motion) and the two performed speech tags ([laugh]
// and <whisper>) are added here, because the product leaves those to the page.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { timelineForClip } from '/src/voice/timed-visemes.js';
import { sampleVisemes } from '/src/voice/viseme-fallback.js';
import { AvatarMouthTarget } from '/src/voice/avatar-morph-target.js';

const $ = (id) => document.getElementById(id);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => {
	const k = clamp01((x - a) / (b - a));
	return k * k * (3 - 2 * k);
};
// Rises over `inS` after `from`, holds, falls over `outS` before `to`.
const window01 = (t, from, to, inS = 0.25, outS = 0.25) => Math.min(smooth(from, from + inS, t), 1 - smooth(to - outS, to, t));

const SPEECH_TAG = /\[[a-z]+(?:-[a-z]+)*\]|<\/?[a-z]+(?:-[a-z]+)*>/g;

const state = {
	renderer: null, scene: null, camera: null, mouth: null,
	morphMeshes: [], bones: {}, rest: {}, plan: null, segments: [],
	headY: 1.6, headZ: 0,
};

function morph(name, value) {
	for (const mesh of state.morphMeshes) {
		const i = mesh.morphTargetDictionary[name];
		if (i !== undefined) mesh.morphTargetInfluences[i] = value;
	}
}
function addMorph(name, value) {
	for (const mesh of state.morphMeshes) {
		const i = mesh.morphTargetDictionary[name];
		if (i !== undefined) mesh.morphTargetInfluences[i] = clamp01(mesh.morphTargetInfluences[i] + value);
	}
}

// Spans of the speech tags in one take, in seconds, from the same timestamps.
function tagSpans(chars, times) {
	const offsets = [];
	let joined = '';
	chars.forEach((ch) => { offsets.push(joined.length); joined += ch; });
	const spans = [];
	for (const m of joined.matchAll(SPEECH_TAG)) {
		const first = offsets.findIndex((o) => o >= m.index);
		let last = first;
		while (last + 1 < offsets.length && offsets[last + 1] < m.index + m[0].length) last++;
		spans.push({ tag: m[0], first, last, start: times[first][0], end: times[last][1] });
	}
	return spans;
}

// Caption tokens: one per spoken character, one per performed tag. Wrapping
// tags (<whisper>) are not shown; inline ones ([laugh]) show as "(laughs)".
const TAG_WORDS = { '[laugh]': '(laughs)', '[pause]': '', '[breath]': '' };
function captionTokens(chars, times, spans) {
	const tokens = [];
	for (let i = 0; i < chars.length; i++) {
		const span = spans.find((s) => i >= s.first && i <= s.last);
		if (span) {
			if (i === span.first && TAG_WORDS[span.tag]) tokens.push({ kind: 'tag', text: TAG_WORDS[span.tag], start: span.start, end: span.end });
			continue;
		}
		tokens.push({ kind: 'ch', text: chars[i], start: times[i][0], end: times[i][1] });
	}
	// Collapse the double space a removed wrapping tag leaves behind.
	return tokens.filter((tok, i) => !(tok.text === ' ' && tokens[i - 1]?.text === ' '));
}

function buildCaption(seg) {
	const native = $('native');
	native.textContent = '';
	seg.tokenEls = seg.tokens.map((tok) => {
		const el = document.createElement('span');
		el.className = tok.kind;
		el.textContent = tok.text;
		native.appendChild(el);
		return el;
	});
	$('gloss').textContent = seg.gloss || '';
	$('lang-name').textContent = seg.label;
	$('lang-code').textContent = seg.language;
}

// Deterministic blink times: roughly every 2.6 to 4.4 s, from a fixed seed.
function blinkTimes(total) {
	let seed = 7;
	const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	const out = [];
	for (let t = 1.1; t < total; t += 2.6 + rand() * 1.8) out.push(t);
	return out;
}

window.setupStage = async (plan) => {
	state.plan = plan;
	const canvas = $('gl');
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
	renderer.setPixelRatio(1);
	renderer.setSize(plan.width, plan.height, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.0;
	state.renderer = renderer;

	const scene = new THREE.Scene();
	const pmrem = new THREE.PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	scene.environmentIntensity = 0.55;
	state.scene = scene;

	const key = new THREE.DirectionalLight(0xfff1e2, 2.4);
	key.position.set(-1.2, 2.4, 2.2);
	const rim = new THREE.DirectionalLight(0x9fc4ff, 2.2);
	rim.position.set(1.6, 2.0, -1.6);
	const fill = new THREE.HemisphereLight(0xdfe8ff, 0x1a1410, 0.55);
	scene.add(key, rim, fill);

	const loader = new GLTFLoader();
	loader.setMeshoptDecoder(MeshoptDecoder);
	const gltf = await loader.loadAsync(plan.avatar);
	const avatar = gltf.scene;
	scene.add(avatar);
	avatar.traverse((o) => {
		if (o.isMesh && o.morphTargetDictionary) state.morphMeshes.push(o);
		if (o.isBone) state.bones[o.name] = o;
		if (o.isMesh) o.frustumCulled = false;
	});
	for (const name of ['Head', 'Neck', 'Spine2', 'Spine1', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftEye', 'RightEye', 'LeftShoulder', 'RightShoulder']) {
		if (state.bones[name]) state.rest[name] = state.bones[name].quaternion.clone();
	}
	state.mouth = new AvatarMouthTarget();
	state.mouth.attach(avatar);

	// Lower the arms from whatever the bind pose is (T-pose or A-pose): turn each
	// upper arm so it points down and slightly out, in world space, and keep
	// that as its rest.
	avatar.updateMatrixWorld(true);
	for (const [arm, fore] of [['LeftArm', 'LeftForeArm'], ['RightArm', 'RightForeArm']]) {
		const a = state.bones[arm];
		const f = state.bones[fore];
		if (!a || !f) continue;
		const from = f.getWorldPosition(new THREE.Vector3()).sub(a.getWorldPosition(new THREE.Vector3())).normalize();
		const to = new THREE.Vector3(Math.sign(from.x) * 0.2, -1, 0.06).normalize();
		const turn = new THREE.Quaternion().setFromUnitVectors(from, to);
		const parentWorld = a.parent.getWorldQuaternion(new THREE.Quaternion());
		const world = a.getWorldQuaternion(new THREE.Quaternion());
		a.quaternion.copy(parentWorld.clone().invert().multiply(turn.multiply(world)));
		state.rest[arm] = a.quaternion.clone();
		a.updateMatrixWorld(true);
	}
	const head = new THREE.Vector3();
	state.bones.Head.getWorldPosition(head);
	state.headY = head.y;
	state.headZ = head.z;

	const camera = new THREE.PerspectiveCamera(20, plan.width / plan.height, 0.05, 20);
	state.camera = camera;

	// Segments: the viseme timeline through the shipped code, caption tokens,
	// and tag spans, all from the same Grok timestamps.
	state.segments = plan.segments.map((seg) => {
		const { timeline, exact } = timelineForClip({ text: seg.text, timing: { chars: seg.chars, times: seg.times }, duration: seg.duration });
		const spans = tagSpans(seg.chars, seg.times);
		return { ...seg, timeline, exact, spans, tokens: captionTokens(seg.chars, seg.times, spans) };
	});
	state.blinks = blinkTimes(plan.total);

	const langs = $('langs');
	langs.textContent = '';
	state.dots = plan.segments.filter((s) => s.dot).map(() => {
		const li = document.createElement('li');
		langs.appendChild(li);
		return li;
	});
	$('outro-count').textContent = String(plan.languageCount);
	state.captionFor = null;
	return {
		exact: state.segments.map((s) => ({ id: s.id, exact: s.exact, keys: s.timeline.keys.length })),
		morphs: state.mouth.describe ? state.mouth.describe() : null,
	};
};

function segmentAt(t) {
	const segs = state.segments;
	let current = null;
	for (const seg of segs) if (t >= seg.start - 0.35) current = seg;
	return current;
}

function setBone(name, euler) {
	const bone = state.bones[name];
	if (!bone || !state.rest[name]) return;
	bone.quaternion.copy(state.rest[name]).multiply(new THREE.Quaternion().setFromEuler(euler));
}

window.renderAt = (t) => {
	const { plan } = state;
	const seg = segmentAt(t);
	const local = seg ? t - seg.start : -1;
	const speaking = seg && local >= 0 && local <= seg.duration + 0.1;

	// Mouth: the shipped path.
	const shape = speaking ? sampleVisemes(seg.timeline, local) : { open: 0, wide: 0, round: 0 };
	let laugh = 0;
	let whisper = 0;
	if (seg && local >= 0) {
		for (const span of seg.spans) {
			if (span.tag === '[laugh]') laugh = Math.max(laugh, window01(local, span.start - 0.05, span.end + 0.25, 0.18, 0.35));
			if (span.tag === '<whisper>') {
				const close = seg.spans.find((s) => s.tag === '</whisper>');
				whisper = Math.max(whisper, window01(local, span.start - 0.1, (close ? close.end : seg.duration) + 0.6, 0.35, 0.6));
			}
		}
	}
	const scale = 1 - 0.22 * whisper;
	state.mouth.setMouthShape({ open: shape.open * scale, wide: shape.wide, round: shape.round });

	// Face life.
	for (const name of ['eyeBlinkLeft', 'eyeBlinkRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekSquintLeft', 'cheekSquintRight', 'eyeSquintLeft', 'eyeSquintRight', 'mouthDimpleLeft', 'mouthDimpleRight']) morph(name, 0);
	let blink = 0;
	for (const b of state.blinks) {
		const d = t - b;
		if (d >= 0 && d < 0.16) blink = Math.max(blink, d < 0.07 ? d / 0.07 : 1 - (d - 0.07) / 0.09);
	}
	morph('eyeBlinkLeft', blink);
	morph('eyeBlinkRight', blink);
	// A brow lift as each new language starts, and a soft one in the whisper.
	const lift = seg ? window01(local, -0.15, 0.9, 0.2, 0.5) * 0.32 : 0;
	morph('browInnerUp', lift + whisper * 0.35);
	morph('browOuterUpLeft', lift * 0.6);
	morph('browOuterUpRight', lift * 0.6);
	// A resting warmth in the face, and the laugh.
	addMorph('mouthSmileLeft', 0.12 + laugh * 0.62);
	addMorph('mouthSmileRight', 0.12 + laugh * 0.62);
	morph('cheekSquintLeft', laugh * 0.55);
	morph('cheekSquintRight', laugh * 0.55);
	morph('eyeSquintLeft', laugh * 0.5);
	morph('eyeSquintRight', laugh * 0.5);
	morph('mouthDimpleLeft', laugh * 0.3);
	morph('mouthDimpleRight', laugh * 0.3);
	if (laugh > 0) addMorph('jawOpen', laugh * (0.16 + 0.16 * Math.max(0, Math.sin(2 * Math.PI * 4.6 * t))));

	// Body life: breathing, a slow drift of the head, a nod that follows speech.
	const talk = speaking ? sampleVisemes(seg.timeline, Math.max(0, local - 0.09)).open : 0;
	const breath = Math.sin((2 * Math.PI * t) / 4.2);
	setBone('Spine2', new THREE.Euler(0.012 * breath - 0.03 * whisper, 0, 0));
	setBone('Neck', new THREE.Euler(0.02 * Math.sin(0.53 * t + 0.5) + 0.06 * whisper, 0.035 * Math.sin(0.37 * t), 0.015 * Math.sin(0.29 * t + 2)));
	setBone('Head', new THREE.Euler(
		0.03 * talk - 0.05 * laugh * (0.6 + 0.4 * Math.sin(2 * Math.PI * 2.3 * t)) + 0.015 * Math.sin(1.1 * t + 1),
		0.025 * Math.sin(0.61 * t + 1.3),
		0.018 * Math.sin(0.43 * t) + 0.03 * whisper,
	));
	// The lowered arms rise a touch with each breath.
	setBone('LeftArm', new THREE.Euler(0, 0, 0.012 * breath));
	setBone('RightArm', new THREE.Euler(0, 0, -0.012 * breath));
	// Eyes hold a point, then move to the next one: small saccades, never a stare.
	const gazeStep = Math.floor(t / 1.7);
	const gx = 0.05 * Math.sin(gazeStep * 2.1);
	const gy = 0.03 * Math.cos(gazeStep * 1.3);
	setBone('LeftEye', new THREE.Euler(gy, gx, 0));
	setBone('RightEye', new THREE.Euler(gy, gx, 0));

	// Camera: a slow push in over the film, a little closer for the whisper.
	const push = smooth(0, plan.total, t);
	const dist = 1.95 - 0.2 * push - 0.18 * whisper;
	const cam = state.camera;
	cam.position.set(0.04 * Math.sin(t * 0.21), state.headY + 0.02, state.headZ + dist);
	cam.lookAt(0, state.headY - 0.02, state.headZ);

	// Overlays.
	const outro = smooth(plan.outroStart, plan.outroStart + 0.6, t);
	$('outro').style.opacity = String(outro);
	if (seg && seg !== state.captionFor) {
		buildCaption(seg);
		state.captionFor = seg;
	}
	const show = seg ? window01(local, -0.3, seg.duration + seg.tail, 0.22, 0.28) * (1 - outro) : 0;
	$('captions').style.opacity = String(show);
	$('lang-card').style.opacity = String(show);
	$('proof').style.opacity = String(1 - outro);
	if (seg) {
		seg.tokens.forEach((tok, i) => {
			const el = seg.tokenEls[i];
			const said = local >= tok.end;
			const now = local >= tok.start && local < tok.end;
			el.className = `${tok.kind}${said ? ' said' : ''}${now ? ' now' : ''}`;
		});
	}
	const dotSegs = state.segments.filter((s) => s.dot);
	dotSegs.forEach((s, i) => {
		const li = state.dots[i];
		const isNow = seg && (seg === s || (seg.dotOf === s.id));
		li.className = isNow ? 'now' : t >= s.start ? 'done' : '';
	});

	state.renderer.render(state.scene, state.camera);
	return true;
};
