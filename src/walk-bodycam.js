// src/walk-bodycam.js: the bodycam in the walkaround world (/temporary).
//
// Press B (or the header's bodycam button) and the view drops to a camera
// strapped to your avatar's chest: it rides the chest bone, so every step, sway
// and turn the animation makes shakes the footage the way a real body-worn
// camera does. A lens pass gives it the wide barrel distortion, chromatic
// fringing, vignette and sensor grain of a cheap fisheye, and the recorder
// (src/bodycam/) burns the HUD into the file and seals it with a hash chain.
//
// What you see is what is recorded: the chest view takes over the main canvas
// rather than rendering a second view off-screen, so a recording costs one
// extra full-screen pass and no second copy of the scene on the GPU.
//
// Peers see it too: the room's `bodycam` flag lights a blinking red lamp on
// your chest and a REC tag on your nameplate, so nobody is filmed without a
// visible sign.

import {
	HalfFloatType,
	Mesh,
	MeshBasicMaterial,
	OrthographicCamera,
	PlaneGeometry,
	Scene,
	ShaderMaterial,
	SphereGeometry,
	Vector2,
	Vector3,
	WebGLRenderTarget,
} from 'three';
import { startBodycamRecording, requestMicTracks } from './bodycam/bodycam-recorder.js';
import { mountRecPill, openEvidenceSheet, showSealing } from './bodycam/bodycam-ui.js';
import { drawBodycamHud, formatGrid, hudLines, unitIdFor } from './bodycam/bodycam-core.js';
import { log } from './shared/log.js';

const BODYCAM_FOV = 96;
const CHEST_FORWARD_M = 0.16; // in front of the chest so the torso never fills the lens
const CHEST_FALLBACK_RATIO = 0.72; // chest height as a share of body height, for rigs without a chest bone
const PITCH_DOWN_RAD = -0.1;
const MAX_ROLL_RAD = 0.07;

// Bone names in preference order across the rigs the platform loads: VRM
// (J_Bip_C_UpperChest / upperChest), Mixamo (mixamorigSpine2), Ready Player Me
// and Avaturn (Spine2), then progressively lower spine bones.
const CHEST_BONE_PATTERNS = [/upper_?chest$/i, /spine_?2$/i, /chest$/i, /spine_?1$/i, /spine$/i];

export function findChestBone(root) {
	if (!root) return null;
	const bones = [];
	root.traverse((n) => {
		if (n.isBone) bones.push(n);
	});
	for (const re of CHEST_BONE_PATTERNS) {
		const hit = bones.find((b) => re.test(b.name));
		if (hit) return hit;
	}
	return null;
}

const LENS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const LENS_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uResolution;
uniform float uTime;
uniform float uBarrel;
uniform float uFringe;
varying vec2 vUv;

float hash(vec2 p) {
	p = fract(p * vec2(443.897, 441.423));
	p += dot(p, p.yx + 19.19);
	return fract((p.x + p.y) * p.x);
}

vec2 barrel(vec2 uv, float k, float aspect) {
	vec2 p = uv * 2.0 - 1.0;
	vec2 q = vec2(p.x * aspect, p.y);
	float r2 = dot(q, q);
	float corner = aspect * aspect + 1.0;
	// Sample further out the further from centre: edges compress, centre swells.
	// Normalised by the corner radius so the frame corners still land in range.
	p *= (1.0 + k * r2) / (1.0 + k * corner);
	return p * 0.5 + 0.5;
}

void main() {
	float aspect = uResolution.x / max(uResolution.y, 1.0);
	vec2 uvG = barrel(vUv, uBarrel, aspect);
	vec2 uvR = barrel(vUv, uBarrel * (1.0 + uFringe), aspect);
	vec2 uvB = barrel(vUv, uBarrel * (1.0 - uFringe), aspect);
	vec3 col = vec3(
		texture2D(tScene, uvR).r,
		texture2D(tScene, uvG).g,
		texture2D(tScene, uvB).b
	);
	gl_FragColor = vec4(col, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>

	vec3 c = gl_FragColor.rgb;
	// Cheap-sensor grade: a touch desaturated, a touch more contrast.
	float luma = dot(c, vec3(0.299, 0.587, 0.114));
	c = mix(vec3(luma), c, 0.86);
	c = (c - 0.5) * 1.06 + 0.5;
	// Vignette, heavier toward the corners where the lens falls off.
	vec2 v = vUv * 2.0 - 1.0;
	v.x *= aspect * 0.78;
	c *= 1.0 - smoothstep(0.55, 1.55, length(v)) * 0.85;
	// Sensor grain, re-rolled every frame.
	float g = hash(vUv * uResolution + fract(uTime * 7.13) * 97.0) - 0.5;
	c += g * 0.045;
	gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/**
 * @param {object} o
 * @param {import('three').WebGLRenderer} o.renderer
 * @param {import('three').Scene} o.scene
 * @param {import('three').PerspectiveCamera} o.camera the main camera (posed at the chest while on)
 * @param {() => import('three').Object3D|null} o.getAvatar the loaded local avatar model
 * @param {() => import('three').Object3D} o.getRig the local avatar rig (position + yaw root)
 * @param {() => number} o.getYaw facing in radians
 * @param {() => number} o.getHeight body height in metres
 * @param {() => boolean} o.isArActive
 * @param {() => string} o.getName display name, for the unit designation
 * @param {() => string} o.getLocation place name for the HUD
 * @param {(on:boolean) => void} [o.onChange] fired when recording starts/stops (drives the peer flag)
 * @param {(text:string, opts?:object) => void} o.setStatus
 */
export function createWalkBodycam(o) {
	const { renderer, camera } = o;
	let active = false;
	let starting = false;
	let session = null;
	let pill = null;
	let micTracks = [];
	let rt = null;
	let lens = null;
	let chestBone = null;
	let chestBoneOwner = null;
	const bufSize = new Vector2();
	const tmpPos = new Vector3();
	const tmpLook = new Vector3();
	const fwd = new Vector3();
	const right = new Vector3();
	const t0 = performance.now();
	let hud = null; // { canvas, ctx } on-screen HUD while recording
	let unit = '';
	let audioOn = false;

	// The same HUD the file carries, drawn over the live view so the person
	// filming sees exactly what is being burned in. A separate 2D canvas, so it
	// never lands in the WebGL frame the recorder copies (no double HUD).
	function mountHud() {
		const canvas = document.createElement('canvas');
		canvas.className = 'walk-bodycam-hud';
		canvas.setAttribute('aria-hidden', 'true');
		Object.assign(canvas.style, {
			position: 'fixed',
			inset: '0',
			width: '100vw',
			height: '100vh',
			pointerEvents: 'none',
			zIndex: '4',
		});
		document.body.appendChild(canvas);
		hud = { canvas, ctx: canvas.getContext('2d') };
	}
	function drawHud({ elapsedMs, remainingMs }) {
		if (!hud?.ctx) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = Math.round(window.innerWidth * dpr);
		const h = Math.round(window.innerHeight * dpr);
		if (hud.canvas.width !== w || hud.canvas.height !== h) {
			hud.canvas.width = w;
			hud.canvas.height = h;
		}
		hud.ctx.clearRect(0, 0, w, h);
		const lines = hudLines({
			unit,
			now: new Date(),
			elapsedMs,
			location: o.getLocation(),
			grid: grid(),
			audio: audioOn,
			recording: true,
			maxMs: elapsedMs + remainingMs,
		});
		drawBodycamHud(hud.ctx, w, h, lines, { blinkOn: Math.floor(elapsedMs / 500) % 2 === 0 });
	}
	function unmountHud() {
		hud?.canvas.remove();
		hud = null;
	}

	function ensurePipeline() {
		renderer.getDrawingBufferSize(bufSize);
		const w = Math.max(2, Math.floor(bufSize.x));
		const h = Math.max(2, Math.floor(bufSize.y));
		if (!rt) {
			rt = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 4, depthBuffer: true });
			const material = new ShaderMaterial({
				uniforms: {
					tScene: { value: rt.texture },
					uResolution: { value: new Vector2(w, h) },
					uTime: { value: 0 },
					uBarrel: { value: 0.32 },
					uFringe: { value: 0.035 },
				},
				vertexShader: LENS_VERT,
				fragmentShader: LENS_FRAG,
				depthTest: false,
				depthWrite: false,
			});
			const quad = new Mesh(new PlaneGeometry(2, 2), material);
			quad.frustumCulled = false;
			const scene = new Scene();
			scene.add(quad);
			lens = { scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material, quad };
		} else if (rt.width !== w || rt.height !== h) {
			rt.setSize(w, h);
			lens.material.uniforms.uResolution.value.set(w, h);
		}
	}

	function disposePipeline() {
		rt?.dispose();
		rt = null;
		if (lens) {
			lens.material.dispose();
			lens.quad.geometry.dispose();
			lens = null;
		}
	}

	function chestAnchor(out) {
		const avatar = o.getAvatar();
		if (avatar !== chestBoneOwner) {
			chestBoneOwner = avatar;
			chestBone = findChestBone(avatar);
		}
		const rig = o.getRig();
		if (chestBone) {
			// The mixer has just posed the bones' local transforms; world matrices
			// are only refreshed at render time. Refresh this bone's chain now, or
			// the lens trails the body by a frame and, at a run, ends up inside it.
			chestBone.updateWorldMatrix(true, false);
			chestBone.getWorldPosition(out);
			return true;
		}
		out.copy(rig.position);
		out.y += (o.getHeight() || 1.8) * CHEST_FALLBACK_RATIO;
		return false;
	}

	/**
	 * Pose the main camera at the chest. Called each frame after the animation
	 * mixer has posed the skeleton, before nameplates are projected, so labels
	 * and the recording agree on where the camera is.
	 */
	function poseCamera() {
		if (!active) return;
		const yaw = o.getYaw();
		const rig = o.getRig();
		const scale = (o.getHeight() || 1.8) / 1.8;
		fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
		right.set(fwd.z, 0, -fwd.x);
		const hasBone = chestAnchor(tmpPos);
		tmpPos.addScaledVector(fwd, CHEST_FORWARD_M * scale);
		tmpLook.copy(tmpPos).addScaledVector(fwd, 5);
		tmpLook.y += Math.tan(PITCH_DOWN_RAD) * 5;
		camera.position.copy(tmpPos);
		camera.up.set(0, 1, 0);
		camera.lookAt(tmpLook);
		if (hasBone) {
			// The chest swings side to side as the avatar walks; turn that sway into
			// a little roll so the footage rocks with each step.
			const sway = (tmpPos.x - rig.position.x) * right.x + (tmpPos.z - rig.position.z) * right.z;
			const roll = Math.max(-MAX_ROLL_RAD, Math.min(MAX_ROLL_RAD, sway * 0.9));
			camera.rotateZ(roll);
		}
		if (camera.fov !== BODYCAM_FOV) {
			camera.fov = BODYCAM_FOV;
			camera.updateProjectionMatrix();
		}
	}

	/** Render the chest view through the lens. Replaces the main render while on. */
	function render(scene) {
		ensurePipeline();
		lens.material.uniforms.uTime.value = (performance.now() - t0) / 1000;
		const prev = renderer.getRenderTarget();
		renderer.setRenderTarget(rt);
		renderer.render(scene, camera);
		renderer.setRenderTarget(prev);
		renderer.render(lens.scene, lens.camera);
	}

	function grid() {
		const p = o.getRig().position;
		return formatGrid(p.x, p.z);
	}

	async function start() {
		if (active || starting) return;
		if (o.isArActive()) {
			o.setStatus('Bodycam is off while AR passthrough is on', { error: true });
			return;
		}
		if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
			o.setStatus('This browser cannot record video', { error: true });
			return;
		}
		starting = true;
		o.setStatus('Bodycam: allow the microphone to record audio', { sticky: true });
		micTracks = await requestMicTracks();
		starting = false;
		active = true;
		// Put one chest-view frame on the canvas now: the recorder grabs its first
		// frame synchronously, and without this the file would open on the
		// third-person view from before the switch.
		poseCamera();
		render(o.scene);
		const src = renderer.domElement;
		unit = unitIdFor(o.getName());
		audioOn = micTracks.length > 0;
		mountHud();
		try {
			session = startBodycamRecording({
				source: 'world',
				width: src.width,
				height: src.height,
				drawFrame: (ctx, w, h) => ctx.drawImage(src, 0, 0, w, h),
				unit,
				getLocation: o.getLocation,
				getGrid: grid,
				audioTracks: micTracks,
				onTick: (s) => {
					pill?.update(s);
					drawHud(s);
				},
				onStop: finish,
			});
		} catch (err) {
			log.warn('[walk-bodycam] start failed:', err);
			active = false;
			unmountHud();
			stopMic();
			o.setStatus(err?.message || 'Bodycam could not start', { error: true });
			return;
		}
		pill = mountRecPill({ onStop: stop, label: 'Bodycam', shortcut: 'B' });
		pill.setNote(micTracks.length ? 'audio on' : 'no audio');
		o.setStatus(micTracks.length ? 'Bodycam recording' : 'Bodycam recording (no microphone)');
		o.onChange?.(true);
	}

	let unseal = null;
	function stop() {
		if (!active || !session) return;
		session.stop();
		unseal = showSealing();
	}

	function stopMic() {
		for (const t of micTracks) {
			try {
				t.stop();
			} catch {
				/* already stopped */
			}
		}
		micTracks = [];
	}

	function finish(result, err) {
		unseal?.();
		unseal = null;
		pill?.destroy();
		pill = null;
		unmountHud();
		session = null;
		active = false;
		stopMic();
		disposePipeline();
		o.onChange?.(false);
		if (!result) {
			log.warn('[walk-bodycam] recording failed:', err);
			o.setStatus(err?.message || 'Bodycam recording failed', { error: true });
			return;
		}
		openEvidenceSheet(result);
	}

	return {
		get active() {
			return active;
		},
		get busy() {
			return starting;
		},
		toggle() {
			if (active) stop();
			else start();
		},
		start,
		stop,
		poseCamera,
		render,
		dispose() {
			if (session) session.stop();
			stopMic();
			disposePipeline();
		},
	};
}

/**
 * The lamp peers see on someone who is recording: a small emissive red bead on
 * the chest that blinks at 1 Hz. The caller parents `object` to the remote
 * rig (local +Z is the way the avatar faces) and calls `tick` each frame.
 */
export function createRecLamp({ height = 1.8 } = {}) {
	const mat = new MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 1, depthWrite: false });
	const bead = new Mesh(new SphereGeometry(0.035, 12, 8), mat);
	const halo = new Mesh(
		new SphereGeometry(0.07, 12, 8),
		new MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.25, depthWrite: false }),
	);
	bead.add(halo);
	bead.renderOrder = 10;
	bead.position.set(0, height * CHEST_FALLBACK_RATIO, 0.17 * (height / 1.8));
	bead.visible = false;
	let t = 0;
	return {
		object: bead,
		setOn(on) {
			bead.visible = !!on;
		},
		setHeight(h) {
			bead.position.set(0, h * CHEST_FALLBACK_RATIO, 0.17 * (h / 1.8));
		},
		tick(dt) {
			if (!bead.visible) return;
			t += dt;
			const on = Math.floor(t * 2) % 2 === 0;
			mat.opacity = on ? 1 : 0.15;
			halo.visible = on;
		},
		dispose() {
			bead.geometry.dispose();
			mat.dispose();
			halo.geometry.dispose();
			halo.material.dispose();
		},
	};
}
