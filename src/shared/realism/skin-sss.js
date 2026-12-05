/**
 * Screen-space subsurface scattering for skin (WebGL2, postprocessing chain).
 *
 * Technique: separable SSS after Jimenez, Whelan, Sundstedt and Gutierrez,
 * "Separable Subsurface Scattering" (2015), with the skin diffusion profile of
 * d'Eon and Luebke, "Advanced Techniques for Realistic Real-Time Skin
 * Rendering" (GPU Gems 3, ch. 14): a sum of six Gaussians whose per-channel
 * weights make red travel furthest under the skin and blue the least.
 *
 * Pipeline per frame:
 *   1. Mask. Only meshes on SKIN_MASK_LAYER are drawn, with a flat white
 *      override material, into a target that owns a depth texture. Skinning and
 *      morph targets deform the mask because the real meshes draw it.
 *   2. Horizontal blur of the lit colour, then vertical blur, each a 7 tap
 *      kernel fitted to the profile. The tap spacing is derived from the linear
 *      depth and the projection, so the scattering width stays constant in
 *      world space as the camera moves.
 *   3. A pixel counts as skin only when the mask depth matches the scene depth
 *      (a strand of hair in front of the face is not skin), and a tap that is
 *      not skin, or sits across a depth step, falls back to the centre colour.
 *      That keeps the blur off the background, the hair line and the neck
 *      behind the jaw.
 *
 * Specular stays sharp: the blur sees colour clamped at `knee`, and whatever is
 * above the knee (highlights) is added back unblurred.
 *
 * The thin-feature term (backlit ears and nostrils) is a separate material
 * patch, `skinTranslucencyFeature`, registered in features.js.
 */

import {
	DepthTexture,
	MeshBasicMaterial,
	NearestFilter,
	ShaderMaterial,
	Vector2,
	Vector4,
	WebGLRenderTarget,
	RGBAFormat,
	UnsignedByteType,
} from 'three';
import { Pass } from 'postprocessing';
import { SKIN_MASK_LAYER } from './skin-mask.js';
import { addMaterialPatch, removeMaterialPatch } from './material-hooks.js';

export const SSS_TAPS = 7;

/** d'Eon and Luebke skin profile: [variance in mm^2, r, g, b weight]. */
const SKIN_GAUSSIANS = [
	[0.0064, 0.233, 0.455, 0.649],
	[0.0484, 0.1, 0.336, 0.344],
	[0.187, 0.118, 0.198, 0.0],
	[0.567, 0.113, 0.007, 0.007],
	[1.99, 0.358, 0.004, 0.0],
	[7.41, 0.078, 0.0, 0.0],
];

/** Per-channel spread of the profile (red reaches furthest) and blend strength, after Jimenez. */
export const SKIN_FALLOFF = Object.freeze([1.0, 0.37, 0.3]);
export const SKIN_STRENGTH = Object.freeze([0.48, 0.41, 0.28]);

function gaussian(variance, r, falloff) {
	const rr = r / (0.001 + falloff);
	return Math.exp(-(rr * rr) / (2 * variance)) / (2 * Math.PI * variance);
}

function profile(r) {
	const out = [0, 0, 0];
	for (const [variance, wr, wg, wb] of SKIN_GAUSSIANS) {
		const w = [wr, wg, wb];
		for (let c = 0; c < 3; c++) out[c] += w[c] * gaussian(variance, r, SKIN_FALLOFF[c]);
	}
	return out;
}

/**
 * Build the separable kernel. Entry 0 is the centre tap (offset 0). Each entry
 * is `{ weight: [r, g, b], offset }` with the offset in units of the scattering
 * width. Each channel's weights sum to 1, so the blur preserves energy.
 *
 * @param {number} [taps] odd tap count
 * @param {readonly number[]} [strength] per-channel blend toward the blur
 */
export function buildSkinKernel(taps = SSS_TAPS, strength = SKIN_STRENGTH) {
	const range = taps > 20 ? 3 : 2;
	const exponent = 2;
	const step = (2 * range) / (taps - 1);
	const raw = [];
	for (let i = 0; i < taps; i++) {
		const o = -range + i * step;
		const sign = o < 0 ? -1 : 1;
		raw.push({ offset: (range * sign * Math.abs(o) ** exponent) / range ** exponent, weight: [0, 0, 0] });
	}
	for (let i = 0; i < taps; i++) {
		const w0 = i > 0 ? Math.abs(raw[i].offset - raw[i - 1].offset) : 0;
		const w1 = i < taps - 1 ? Math.abs(raw[i].offset - raw[i + 1].offset) : 0;
		const area = (w0 + w1) / 2;
		raw[i].weight = profile(raw[i].offset).map((v) => v * area);
	}
	// Centre tap first, so the shader can seed its accumulator with it.
	const mid = (taps / 2) | 0;
	[raw[0], raw[mid]] = [raw[mid], raw[0]];

	const sum = [0, 0, 0];
	for (const k of raw) for (let c = 0; c < 3; c++) sum[c] += k.weight[c];
	for (const k of raw) for (let c = 0; c < 3; c++) k.weight[c] /= sum[c];
	for (let c = 0; c < 3; c++) {
		raw[0].weight[c] = 1 - strength[c] + strength[c] * raw[0].weight[c];
		for (let i = 1; i < taps; i++) raw[i].weight[c] *= strength[c];
	}
	return raw;
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDiffuse;
uniform sampler2D tOriginal;
uniform sampler2D tMask;
uniform sampler2D tMaskDepth;
uniform sampler2D tDepth;
uniform vec2 dir;
uniform vec4 kernel[SSS_TAPS];
uniform vec2 projScale;
uniform float isOrtho;
uniform float nearPlane;
uniform float farPlane;
uniform float widthWorld;
uniform float depthTol;
uniform float knee;
varying vec2 vUv;

float lin(float d) {
	return isOrtho > 0.5
		? -orthographicDepthToViewZ(d, nearPlane, farPlane)
		: -perspectiveDepthToViewZ(d, nearPlane, farPlane);
}

// Skin only where the skin-only render is the nearest surface in the scene.
bool skinAt(vec2 uv, out float z) {
	z = lin(texture2D(tDepth, uv).r);
	if (texture2D(tMask, uv).r < 0.5) return false;
	return abs(lin(texture2D(tMaskDepth, uv).r) - z) < depthTol;
}

void main() {
	vec4 c = texture2D(tDiffuse, vUv);
	float zc;
	bool skin = skinAt(vUv, zc);
	#ifdef PASS_V
		vec4 orig = texture2D(tOriginal, vUv);
		if (!skin) { gl_FragColor = orig; return; }
		vec3 centre = c.rgb;
	#else
		vec3 centre = min(c.rgb, vec3(knee));
		if (!skin) { gl_FragColor = vec4(centre, c.a); return; }
	#endif

	vec2 stepUv = dir * widthWorld * 0.5 * projScale / (isOrtho > 0.5 ? 1.0 : zc);
	vec3 acc = centre * kernel[0].rgb;
	for (int i = 1; i < SSS_TAPS; i++) {
		vec2 uv = vUv + kernel[i].a * stepUv;
		float zt;
		vec3 tap = centre;
		if (skinAt(uv, zt) && abs(zt - zc) < depthTol) {
			tap = texture2D(tDiffuse, uv).rgb;
			#ifndef PASS_V
				tap = min(tap, vec3(knee));
			#endif
		}
		acc += tap * kernel[i].rgb;
	}
	#ifdef PASS_V
		gl_FragColor = vec4(acc + max(orig.rgb - vec3(knee), vec3(0.0)), orig.a);
	#else
		gl_FragColor = vec4(acc, c.a);
	#endif
}
`;

/** Scattering width as a fraction of the model's bounding diagonal (about 6 mm on a 2 m figure). */
export const SSS_WIDTH_FRACTION = 0.003;

function makeBlurMaterial(vertical, kernel) {
	return new ShaderMaterial({
		defines: { SSS_TAPS, ...(vertical ? { PASS_V: '' } : {}) },
		uniforms: {
			tDiffuse: { value: null },
			tOriginal: { value: null },
			tMask: { value: null },
			tMaskDepth: { value: null },
			tDepth: { value: null },
			dir: { value: vertical ? new Vector2(0, 1) : new Vector2(1, 0) },
			kernel: { value: kernel.map((k) => new Vector4(k.weight[0], k.weight[1], k.weight[2], k.offset)) },
			projScale: { value: new Vector2(1, 1) },
			isOrtho: { value: 0 },
			nearPlane: { value: 0.1 },
			farPlane: { value: 1000 },
			widthWorld: { value: 0.006 },
			depthTol: { value: 0.01 },
			knee: { value: 0.85 },
		},
		vertexShader: VERT,
		fragmentShader: FRAG,
		toneMapped: false,
		depthWrite: false,
		depthTest: false,
	});
}

function makePassthrough() {
	return new ShaderMaterial({
		uniforms: { tDiffuse: { value: null } },
		vertexShader: VERT,
		fragmentShader:
			'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }',
		toneMapped: false,
		depthWrite: false,
		depthTest: false,
	});
}

export class SkinSSSPass extends Pass {
	/**
	 * @param {import('three').Scene} scene
	 * @param {import('three').Camera} camera
	 * @param {{ maskScale?: number }} [opts]
	 */
	constructor(scene, camera, { maskScale = 1 } = {}) {
		super('SkinSSSPass');
		this.needsSwap = true;
		this.sceneRef = scene;
		this.cameraRef = camera;
		this.maskScale = maskScale;
		this.contentSize = 2;
		this._depthTexture = null;
		// Postprocessing asks passes whether they need the scene depth texture.
		Object.defineProperty(this, 'needsDepthTexture', { get: () => true, configurable: true });

		const kernel = buildSkinKernel();
		this._blurH = makeBlurMaterial(false, kernel);
		this._blurV = makeBlurMaterial(true, kernel);
		this._maskMaterial = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
		this._passthrough = null;
		this._maskTarget = null;
		this._tmpTarget = null;
		this._size = new Vector2(1, 1);
		this.fullscreenMaterial = this._blurH;
	}

	setDepthTexture(texture) {
		this._depthTexture = texture;
	}

	setContentSize(size) {
		if (size > 0 && isFinite(size)) this.contentSize = size;
	}

	setCamera(camera) {
		this.cameraRef = camera;
	}

	setSize(width, height) {
		this._size.set(width, height);
		this._maskTarget?.setSize(
			Math.max(1, Math.round(width * this.maskScale)),
			Math.max(1, Math.round(height * this.maskScale)),
		);
		this._tmpTarget?.setSize(width, height);
	}

	initialize(renderer, alpha, frameBufferType) {
		const mw = Math.max(1, Math.round(this._size.x * this.maskScale));
		const mh = Math.max(1, Math.round(this._size.y * this.maskScale));
		this._maskTarget = new WebGLRenderTarget(mw, mh, {
			format: RGBAFormat,
			type: UnsignedByteType,
			minFilter: NearestFilter,
			magFilter: NearestFilter,
			depthBuffer: true,
			depthTexture: new DepthTexture(mw, mh),
		});
		this._tmpTarget = new WebGLRenderTarget(this._size.x, this._size.y, {
			format: RGBAFormat,
			type: frameBufferType ?? UnsignedByteType,
			depthBuffer: false,
		});
	}

	_renderMask(renderer) {
		const scene = this.sceneRef;
		const camera = this.cameraRef;
		const prevTarget = renderer.getRenderTarget();
		const prevAutoClear = renderer.autoClear;
		const prevShadowAuto = renderer.shadowMap.autoUpdate;
		const prevClearAlpha = renderer.getClearAlpha();
		const prevBackground = scene.background;
		const prevOverride = scene.overrideMaterial;
		const prevMask = camera.layers.mask;
		const prevFog = scene.fog;

		renderer.shadowMap.autoUpdate = false;
		renderer.autoClear = true;
		renderer.setClearAlpha(0);
		scene.background = null;
		scene.fog = null;
		scene.overrideMaterial = this._maskMaterial;
		camera.layers.set(SKIN_MASK_LAYER);
		renderer.setRenderTarget(this._maskTarget);
		try {
			renderer.render(scene, camera);
		} finally {
			camera.layers.mask = prevMask;
			scene.overrideMaterial = prevOverride;
			scene.background = prevBackground;
			scene.fog = prevFog;
			renderer.setClearAlpha(prevClearAlpha);
			renderer.autoClear = prevAutoClear;
			renderer.shadowMap.autoUpdate = prevShadowAuto;
			renderer.setRenderTarget(prevTarget);
		}
	}

	_syncUniforms(material) {
		const u = material.uniforms;
		const cam = this.cameraRef;
		const p = cam.projectionMatrix.elements;
		u.projScale.value.set(p[0], p[5]);
		u.isOrtho.value = cam.isOrthographicCamera ? 1 : 0;
		u.nearPlane.value = cam.near;
		u.farPlane.value = cam.far;
		u.widthWorld.value = this.contentSize * SSS_WIDTH_FRACTION;
		u.depthTol.value = this.contentSize * 0.004;
		u.tMask.value = this._maskTarget.texture;
		u.tMaskDepth.value = this._maskTarget.depthTexture;
		u.tDepth.value = this._depthTexture;
	}

	render(renderer, inputBuffer, outputBuffer) {
		const finalTarget = this.renderToScreen ? null : outputBuffer;
		if (!this._depthTexture || !this._maskTarget) {
			// No scene depth to test against: pass the frame through untouched.
			this._passthrough ??= makePassthrough();
			this._passthrough.uniforms.tDiffuse.value = inputBuffer.texture;
			this.fullscreenMaterial = this._passthrough;
			renderer.setRenderTarget(finalTarget);
			renderer.render(this.scene, this.camera);
			return;
		}
		this._renderMask(renderer);

		this._syncUniforms(this._blurH);
		this._blurH.uniforms.tDiffuse.value = inputBuffer.texture;
		this.fullscreenMaterial = this._blurH;
		renderer.setRenderTarget(this._tmpTarget);
		renderer.render(this.scene, this.camera);

		this._syncUniforms(this._blurV);
		this._blurV.uniforms.tDiffuse.value = this._tmpTarget.texture;
		this._blurV.uniforms.tOriginal.value = inputBuffer.texture;
		this.fullscreenMaterial = this._blurV;
		renderer.setRenderTarget(finalTarget);
		renderer.render(this.scene, this.camera);
	}

	dispose() {
		super.dispose();
		this._maskTarget?.depthTexture?.dispose();
		this._maskTarget?.dispose();
		this._tmpTarget?.dispose();
		this._blurH.dispose();
		this._blurV.dispose();
		this._maskMaterial.dispose();
		this._passthrough?.dispose();
		this._maskTarget = null;
		this._tmpTarget = null;
	}
}

/* ------------------------------------------------------------------ */
/* Thin-feature translucency (backlit ears, nostrils, fingers)         */
/* ------------------------------------------------------------------ */

export const TRANSLUCENCY_STRENGTH = 0.35;
export const TRANSLUCENCY_PATCH_ID = 'skin-translucency';

/**
 * A view-dependent transmittance term for a MeshPhysicalMaterial. Light that
 * arrives from behind the surface (relative to the camera) and leaves near the
 * silhouette, where skin is thin, is tinted blood-red by the skin's own
 * albedo. No baked thickness map is needed: the grazing term stands in for
 * thickness, which is what a GLB without a thickness texture can offer.
 */
export function skinTranslucencyPatch(strength = TRANSLUCENCY_STRENGTH) {
	const s = strength.toFixed(3);
	return {
		id: TRANSLUCENCY_PATCH_ID,
		key: `${TRANSLUCENCY_PATCH_ID}:v1:${s}`,
		apply(shader) {
			shader.fragmentShader = shader.fragmentShader.replace(
				'#include <lights_fragment_end>',
				/* glsl */ `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
	{
		float thinSkin = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 1.5);
		vec3 transmitted = vec3(0.0);
		for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
			float behind = pow(saturate(dot(geometryViewDir, -directionalLights[i].direction)), 3.0);
			transmitted += directionalLights[i].color * behind;
		}
		reflectedLight.directDiffuse += transmitted * thinSkin * material.diffuseColor * vec3(1.0, 0.32, 0.18) * ${s};
	}
#endif`,
			);
		},
	};
}

/** Registry descriptor: features.js registers it, applyRealismFeatures drives it. */
export const skinTranslucencyFeature = {
	id: TRANSLUCENCY_PATCH_ID,
	key: 'sss',
	classes: ['skin'],
	backends: ['webgl'],
	apply(material) {
		if (!material.isMeshPhysicalMaterial && !material.isMeshStandardMaterial) return;
		addMaterialPatch(material, skinTranslucencyPatch());
	},
	remove(material) {
		removeMaterialPatch(material, TRANSLUCENCY_PATCH_ID);
	},
};
