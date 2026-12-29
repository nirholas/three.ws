// Impostors: a plant rendered from N directions around its vertical axis
// into one atlas, then drawn far away as a single camera-facing quad per
// instance that picks the atlas frame matching the view angle.

import * as THREE from 'three';
import { ENV } from './materials.js';
import { partsToGroup } from './plant.js';
import { dilateRgba, pixelsToCanvas } from './textures.js';

export const IMPOSTOR_FRAMES = 8;

let srgbLut = null;

/** In-place linear → sRGB on RGBA bytes (alpha untouched). */
export function linearBytesToSrgb(pixels, gain = 1) {
	if (!srgbLut || srgbLut.gain !== gain) {
		srgbLut = new Uint8Array(256);
		srgbLut.gain = gain;
		for (let i = 0; i < 256; i++) {
			const v = Math.min(1, (i / 255) * gain);
			srgbLut[i] = Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
		}
	}
	for (let i = 0; i < pixels.length; i += 4) {
		pixels[i] = srgbLut[pixels[i]];
		pixels[i + 1] = srgbLut[pixels[i + 1]];
		pixels[i + 2] = srgbLut[pixels[i + 2]];
	}
	return pixels;
}

/**
 * Runs `draw` into a new render target with wind, snow, light through leaves
 * and tone mapping off, and returns the pixels (bottom row first, linear light,
 * alpha not premultiplied). The renderer gets its previous target, clear colour
 * and tone mapping back, also after an error.
 */
function renderPixels(renderer, width, height, draw) {
	const limit = renderer.capabilities?.maxTextureSize ?? 16384;
	if (!(width >= 1 && height >= 1 && width <= limit && height <= limit)) throw new RangeError(`Cannot render ${width} x ${height} pixels; this GPU allows ${limit}.`);
	const target = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
	const prevTarget = renderer.getRenderTarget();
	const prevClear = renderer.getClearColor(new THREE.Color());
	const prevAlpha = renderer.getClearAlpha();
	const prevTone = renderer.toneMapping;
	const prevWind = ENV.uWindStrength.value;
	const prevSnow = ENV.uSnow.value;
	const prevTranslucency = ENV.uTranslucency.value;
	try {
		ENV.uWindStrength.value = 0;
		// The impostor shader adds snow itself, so none may be baked in.
		ENV.uSnow.value = 0;
		// This light depends on where the user's camera looks.
		ENV.uTranslucency.value = 0;
		renderer.toneMapping = THREE.NoToneMapping;
		renderer.setRenderTarget(target);
		renderer.setClearColor(0x000000, 0);
		renderer.clear();
		draw(target);
		const pixels = new Uint8Array(width * height * 4);
		renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
		// Antialiasing mixed the edges with the black clear colour; undo that.
		for (let i = 0; i < pixels.length; i += 4) {
			const a = pixels[i + 3];
			if (a > 0 && a < 255) for (let k = 0; k < 3; k++) pixels[i + k] = Math.min(255, Math.round((pixels[i + k] * 255) / a));
		}
		return pixels;
	} finally {
		renderer.setRenderTarget(prevTarget);
		renderer.setClearColor(prevClear, prevAlpha);
		renderer.toneMapping = prevTone;
		ENV.uWindStrength.value = prevWind;
		ENV.uSnow.value = prevSnow;
		ENV.uTranslucency.value = prevTranslucency;
		target.dispose();
	}
}

/** A square, transparent PNG data URL of parts, framed to fit `m`. Needs a page, not a worker. */
export function renderThumbnail(renderer, parts, m, size = 160) {
	const scene = new THREE.Scene();
	scene.add(new THREE.HemisphereLight(0xdfeaff, 0x3a3a2a, 1.3));
	const key = new THREE.DirectionalLight(0xfff2e0, 2.2);
	key.position.set(3, 6, 4);
	scene.add(key, partsToGroup(parts, 'thumbnail'));
	const fov = 30;
	const cam = new THREE.PerspectiveCamera(fov, 1, 0.01, 2000);
	const h = m.height;
	const span = Math.max(h, m.radius * 2) * 1.08;
	const dist = span / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
	cam.position.set(dist * 0.62, h * 0.5 + dist * 0.22, dist * 0.78);
	cam.far = dist * 4 + m.radius * 2;
	cam.updateProjectionMatrix();
	cam.lookAt(0, h * 0.47, 0);
	const pixels = renderPixels(renderer, size, size, () => renderer.render(scene, cam));
	return pixelsToCanvas(linearBytesToSrgb(pixels, 1.15), size, size).toDataURL('image/png');
}

/**
 * Bakes an atlas (frames side by side) for parts measured by `m` (see
 * measureParts). Needs a WebGLRenderer. Lighting is soft and neutral; the
 * impostor shader scales it by IMPOSTOR_LIGHT.
 */
export function bakeImpostor(renderer, parts, m, { frames = IMPOSTOR_FRAMES, size = 256 } = {}) {
	if (!Number.isInteger(frames) || frames < 1) throw new RangeError('frames must be a whole number of at least 1.');
	const scene = new THREE.Scene();
	scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 1.0));
	const key = new THREE.DirectionalLight(0xffffff, 1.2);
	scene.add(key, partsToGroup(parts, 'impostor-source'));

	const halfW = Math.max(m.radius, 0.05) * 1.04;
	const h = m.height * 1.02;
	const dist = halfW * 4 + 2;
	const cam = new THREE.OrthographicCamera(-halfW, halfW, h, 0, 0.01, halfW * 8 + 10);
	const pixels = renderPixels(renderer, size * frames, size, (target) => {
		for (let i = 0; i < frames; i++) {
			const a = (i / frames) * Math.PI * 2;
			cam.position.set(Math.cos(a) * dist, 0, Math.sin(a) * dist);
			cam.lookAt(0, 0, 0);
			cam.updateMatrixWorld();
			key.position.set(Math.cos(a + 0.6) * dist, dist * 1.2, Math.sin(a + 0.6) * dist);
			target.viewport.set(i * size, 0, size, size);
			target.scissor.set(i * size, 0, size, size);
			target.scissorTest = true;
			renderer.setRenderTarget(target);
			renderer.render(scene, cam);
		}
	});

	// three.js writes linear light into render targets; store it sRGB-encoded
	// so 8 bits keep their precision in the shadows, then dilate the edges.
	linearBytesToSrgb(pixels);
	dilateRgba(pixels, size * frames, size, 4);
	return { texture: atlasTexture(pixels, size * frames, size), frames, width: halfW * 2, height: h, pixels, size };
}

function atlasTexture(pixels, width, height) {
	const tex = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.generateMipmaps = true;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.needsUpdate = true;
	return tex;
}

const VERT = /* glsl */ `
uniform vec2 uSize;
uniform float uFrames;
varying vec2 vUv;
#include <common>
#include <fog_pars_vertex>
void main() {
	mat4 m = modelMatrix * instanceMatrix;
	vec3 origin = m[3].xyz;
	float scale = length(m[0].xyz);
	vec3 toCam = cameraPosition - origin;
	toCam.y = 0.0;
	toCam = length(toCam) > 1e-4 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
	vec3 right = normalize(cross(-toCam, vec3(0.0, 1.0, 0.0)));
	// The instance's yaw, so the frame matches the plant's own rotation.
	float yaw = atan(-m[0].z, m[0].x);
	float ang = atan(toCam.z, toCam.x) + yaw;
	float f = mod(floor(ang / 6.2831853 * uFrames + 0.5), uFrames);
	if (f < 0.0) f += uFrames;
	vUv = vec2((f + uv.x) / uFrames, uv.y);
	vec3 world = origin + right * position.x * uSize.x * scale + vec3(0.0, 1.0, 0.0) * position.y * uSize.y * scale;
	vec4 mvPosition = viewMatrix * vec4(world, 1.0);
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uLight;
uniform float uSnow;
varying vec2 vUv;
#include <common>
#include <fog_pars_fragment>
void main() {
	vec4 c = texture2D(uMap, vUv);
	if (c.a < 0.5) discard;
	vec3 col = c.rgb * uLight;
	float top = smoothstep(0.55, 1.0, vUv.y);
	col = mix(col, vec3(0.93, 0.95, 1.0) * uLight, uSnow * (0.35 + 0.4 * top));
	gl_FragColor = vec4(col, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>
}
`;

/** Light level shared by every impostor. Lower it as your sun goes down. */
export const IMPOSTOR_LIGHT = { value: 1 };

/** The material for an InstancedMesh of impostorQuad(); it reads instanceMatrix. */
export function impostorMaterial(bake) {
	const mat = new THREE.ShaderMaterial({
		vertexShader: VERT,
		fragmentShader: FRAG,
		uniforms: {
			...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
			uMap: { value: bake.texture },
			uSize: { value: new THREE.Vector2(bake.width, bake.height) },
			uFrames: { value: bake.frames },
			uLight: IMPOSTOR_LIGHT,
			uSnow: ENV.uSnow,
		},
		fog: true,
	});
	mat.name = 'impostor';
	return mat;
}

/** The unit quad the impostor shader stretches: x in [-0.5, 0.5], y in [0, 1]. */
export function impostorQuad() {
	const g = new THREE.PlaneGeometry(1, 1);
	g.translate(0, 0.5, 0);
	return g;
}

/**
 * A far level for export: two crossed quads cut from the atlas, seen from +X
 * and from about +Z, with alpha cut-out and no custom shader. The bake needs at
 * least 3 frames: with fewer, no two are seen from different enough sides.
 */
export function crossedQuadsGroup(bake, name) {
	if (bake.frames < 3) throw new RangeError('Crossed billboards need a bake with at least 3 frames.');
	const mat = new THREE.MeshStandardMaterial({ map: bake.texture, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
	mat.name = `${name}_billboard`;
	const group = new THREE.Group();
	for (const frame of new Set([0, Math.round(bake.frames / 4)])) {
		const g = new THREE.PlaneGeometry(bake.width, bake.height);
		g.translate(0, bake.height / 2, 0);
		const uv = g.attributes.uv;
		for (let i = 0; i < uv.count; i++) uv.setX(i, (frame + uv.getX(i)) / bake.frames);
		const mesh = new THREE.Mesh(g, mat);
		mesh.rotation.y = Math.PI / 2 - (frame / bake.frames) * Math.PI * 2;
		mesh.name = `${name}_billboard_${frame}`;
		group.add(mesh);
	}
	return group;
}
