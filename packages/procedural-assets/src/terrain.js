// Terrain: a square heightfield with sculpt brushes, ray picking by marching
// the heightfield (no triangle raycast), and a material that shades grass,
// soil and rock by slope, with an optional metre grid.

import * as THREE from 'three';
import { createNoise3, fbm3 } from './noise.js';
import { ENV } from './materials.js';
import { clamp, lerp, smoothstep } from './rng.js';

export const TERRAIN_DEFAULTS = Object.freeze({ size: 160, resolution: 256 });

/**
 * (resolution + 1) squared heights in metres, row 0 at -Z, over a square of
 * `size` metres centred on the origin.
 */
export class Heightfield {
	constructor(size = TERRAIN_DEFAULTS.size, resolution = TERRAIN_DEFAULTS.resolution, heights = null) {
		if (!(size > 0 && size < Infinity)) throw new RangeError('size must be a positive number of metres.');
		if (!Number.isInteger(resolution) || resolution < 1 || resolution > 4096) throw new RangeError('resolution must be a whole number from 1 to 4096.');
		if (heights && heights.length !== (resolution + 1) ** 2) throw new RangeError(`heights must hold ${(resolution + 1) ** 2} values, not ${heights.length}.`);
		this.size = size;
		this.res = resolution;
		this.n = resolution + 1;
		this.heights = heights ?? new Float32Array(this.n * this.n);
		this.cell = size / resolution;
		this.half = size / 2;
	}

	index(ix, iz) {
		return iz * this.n + ix;
	}

	/** Bilinear height at world (x, z); outside the field clamps to the edge. */
	heightAt(x, z) {
		const fx = clamp((x + this.half) / this.cell, 0, this.res);
		const fz = clamp((z + this.half) / this.cell, 0, this.res);
		const ix = Math.min(this.res - 1, Math.floor(fx));
		const iz = Math.min(this.res - 1, Math.floor(fz));
		const tx = fx - ix;
		const tz = fz - iz;
		const h = this.heights;
		const a = h[this.index(ix, iz)];
		const b = h[this.index(ix + 1, iz)];
		const c = h[this.index(ix, iz + 1)];
		const d = h[this.index(ix + 1, iz + 1)];
		return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
	}

	/** Surface normal from central differences, one-sided at the edge. */
	normalAt(x, z, out = new THREE.Vector3()) {
		const around = (v) => [clamp(v - this.cell, -this.half, this.half), clamp(v + this.cell, -this.half, this.half)];
		const [x0, x1] = around(x);
		const [z0, z1] = around(z);
		const dx = x1 > x0 ? (this.heightAt(x1, z) - this.heightAt(x0, z)) / (x1 - x0) : 0;
		const dz = z1 > z0 ? (this.heightAt(x, z1) - this.heightAt(x, z0)) / (z1 - z0) : 0;
		return out.set(-dx, 1, -dz).normalize();
	}

	/** Slope in degrees at (x, z). */
	slopeAt(x, z) {
		const n = this.normalAt(x, z);
		return THREE.MathUtils.radToDeg(Math.acos(clamp(n.y, -1, 1)));
	}

	contains(x, z) {
		return Math.abs(x) <= this.half && Math.abs(z) <= this.half;
	}

	/**
	 * Ray against the top of the heightfield: coarse march, then bisection.
	 * Returns the hit point or null.
	 */
	raycast(ray, maxDist = 2000) {
		const step = this.cell * 0.75;
		const p = new THREE.Vector3();
		// The part of the ray over the field.
		let t = 0;
		let end = maxDist;
		for (const axis of ['x', 'z']) {
			const o = ray.origin[axis];
			const d = ray.direction[axis];
			if (d === 0) {
				if (Math.abs(o) > this.half) return null;
				continue;
			}
			const a = (-this.half - o) / d;
			const b = (this.half - o) / d;
			t = Math.max(t, Math.min(a, b));
			end = Math.min(end, Math.max(a, b));
		}
		let prevT = t;
		let prevAbove = false;
		while (t <= end) {
			ray.at(t, p);
			const above = p.y > this.heightAt(p.x, p.z);
			if (!above && prevAbove) {
				let lo = prevT;
				let hi = t;
				for (let i = 0; i < 20; i++) {
					const mid = (lo + hi) / 2;
					ray.at(mid, p);
					if (p.y > this.heightAt(p.x, p.z)) lo = mid;
					else hi = mid;
				}
				ray.at(hi, p);
				p.y = this.heightAt(p.x, p.z);
				return p;
			}
			prevAbove = above;
			if (t === end) break;
			prevT = t;
			t = Math.min(end, t + Math.max(step, t * 0.004));
		}
		return null;
	}

	/** Rolling hills from fractal noise. */
	generate({ seed = 'terrain', amplitude = 8, scale = 60, ridges = 0.2, flatCenter = 0.35 } = {}) {
		// As text, so that 0, 1 and 0.5 differ too.
		const noise = createNoise3(String(seed));
		for (let iz = 0; iz < this.n; iz++) {
			for (let ix = 0; ix < this.n; ix++) {
				const x = ix * this.cell - this.half;
				const z = iz * this.cell - this.half;
				let h = fbm3(noise, x / scale, 0.37, z / scale, 5);
				const ridge = 1 - Math.abs(fbm3(noise, x / (scale * 0.7), 9.1, z / (scale * 0.7), 4));
				h = lerp(h, ridge * ridge - 0.4, ridges);
				// Keep a calmer area in the middle for building a scene.
				const r = Math.hypot(x, z) / this.half;
				const calm = flatCenter > 0 ? lerp(0.25, 1, smoothstep(0, flatCenter * 1.4, r)) : 1;
				this.heights[this.index(ix, iz)] = h * amplitude * calm;
			}
		}
	}

	flatten() {
		this.heights.fill(0);
	}

	/**
	 * One sculpt dab. Modes: raise, lower, smooth, flatten (toward `target`),
	 * noise (needs `noise`, from createNoise3). Returns the touched index
	 * bounds, or null for a brush without a radius.
	 */
	sculpt(mode, cx, cz, radius, strength, { target = 0, noise = null } = {}) {
		const h = this.heights;
		if (!(radius > 0)) return null;
		const r2 = radius * radius;
		const ix0 = Math.max(0, Math.floor((cx - radius + this.half) / this.cell));
		const ix1 = Math.min(this.res, Math.ceil((cx + radius + this.half) / this.cell));
		const iz0 = Math.max(0, Math.floor((cz - radius + this.half) / this.cell));
		const iz1 = Math.min(this.res, Math.ceil((cz + radius + this.half) / this.cell));
		const src = mode === 'smooth' ? h.slice() : null;
		for (let iz = iz0; iz <= iz1; iz++) {
			for (let ix = ix0; ix <= ix1; ix++) {
				const x = ix * this.cell - this.half;
				const z = iz * this.cell - this.half;
				const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
				if (d2 > r2) continue;
				// Smooth falloff: full at the centre, zero at the rim.
				const f = Math.pow(1 - d2 / r2, 2) * strength;
				const i = this.index(ix, iz);
				if (mode === 'raise') h[i] += f;
				else if (mode === 'lower') h[i] -= f;
				else if (mode === 'flatten') h[i] = lerp(h[i], target, clamp(f * 0.5, 0, 1));
				else if (mode === 'noise' && noise) h[i] += noise(x * 0.15, 0.5, z * 0.15) * f;
				else if (mode === 'smooth') {
					let sum = 0;
					let cnt = 0;
					for (let oz = -1; oz <= 1; oz++) {
						for (let ox = -1; ox <= 1; ox++) {
							const jx = ix + ox;
							const jz = iz + oz;
							if (jx < 0 || jz < 0 || jx > this.res || jz > this.res) continue;
							sum += src[this.index(jx, jz)];
							cnt++;
						}
					}
					h[i] = lerp(h[i], sum / cnt, clamp(f * 0.6, 0, 1));
				}
			}
		}
		return { ix0, ix1, iz0, iz1 };
	}

	/** 16-bit little-endian heightmap, row 0 at -Z and column 0 at -X, and its height range. */
	toRaw16() {
		let min = Infinity;
		let max = -Infinity;
		for (const v of this.heights) {
			if (v < min) min = v;
			if (v > max) max = v;
		}
		const range = Math.max(1e-6, max - min);
		const out = new Uint8Array(this.n * this.n * 2);
		const view = new DataView(out.buffer);
		for (let i = 0; i < this.heights.length; i++) {
			view.setUint16(i * 2, Math.round(((this.heights[i] - min) / range) * 65535), true);
		}
		return { bytes: out, min, max, resolution: this.n };
	}
}

const TERRAIN_FRAG_DECL = /* glsl */ `
uniform float uGrid;
uniform float uSnow;
uniform vec3 uGrass;
uniform vec3 uGrassDry;
uniform vec3 uSoil;
uniform vec3 uRock;
varying vec3 vFsWorld;
varying vec3 vFsWorldNormal;
float fsHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fsNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(fsHash(i), fsHash(i + vec2(1.0, 0.0)), f.x), mix(fsHash(i + vec2(0.0, 1.0)), fsHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const TERRAIN_FRAG_COLOR = /* glsl */ `
{
	vec3 wn = normalize(vFsWorldNormal);
	float slope = 1.0 - wn.y;
	float n1 = fsNoise(vFsWorld.xz * 0.08);
	float n2 = fsNoise(vFsWorld.xz * 0.6);
	float n3 = fsNoise(vFsWorld.xz * 3.1);
	vec3 grass = mix(uGrass, uGrassDry, smoothstep(0.35, 0.75, n1));
	grass *= 0.85 + 0.25 * n2;
	vec3 soil = uSoil * (0.8 + 0.3 * n3);
	vec3 rock = uRock * (0.75 + 0.35 * n2 * n3 + 0.1 * n1);
	vec3 col = mix(grass, soil, smoothstep(0.12, 0.22, slope + (n2 - 0.5) * 0.08));
	col = mix(col, rock, smoothstep(0.28, 0.42, slope + (n3 - 0.5) * 0.06));
	float snow = uSnow * (1.0 - smoothstep(0.15, 0.35, slope));
	col = mix(col, vec3(0.92, 0.94, 0.98), snow);
	diffuseColor.rgb *= col;
	if (uGrid > 0.0) {
		vec2 g = abs(fract(vFsWorld.xz / uGrid - 0.5) - 0.5) / fwidth(vFsWorld.xz / uGrid);
		float line = 1.0 - min(min(g.x, g.y), 1.0);
		vec2 g10 = abs(fract(vFsWorld.xz / (uGrid * 10.0) - 0.5) - 0.5) / fwidth(vFsWorld.xz / (uGrid * 10.0));
		float major = 1.0 - min(min(g10.x, g10.y), 1.0);
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85), max(line * 0.22, major * 0.45));
	}
}
`;

/** Uniforms shared by every terrain material. uGrid is the grid spacing in metres, 0 for none. */
export const TERRAIN_COLORS = {
	uGrid: { value: 0 },
	uGrass: { value: new THREE.Color('#4a6b2a') },
	uGrassDry: { value: new THREE.Color('#7d8a3c') },
	uSoil: { value: new THREE.Color('#6b5640') },
	uRock: { value: new THREE.Color('#7a7670') },
};

export function terrainMaterial() {
	const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
	m.name = 'terrain';
	m.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, TERRAIN_COLORS, { uSnow: ENV.uSnow });
		shader.vertexShader = 'varying vec3 vFsWorld;\nvarying vec3 vFsWorldNormal;\n' + shader.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvFsWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFsWorldNormal = normalize(mat3(modelMatrix) * objectNormal);');
		shader.fragmentShader = TERRAIN_FRAG_DECL + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${TERRAIN_FRAG_COLOR}`);
	};
	m.customProgramCacheKey = () => 'foliage-terrain';
	return m;
}

/** The renderable mesh for a heightfield, kept in sync by `update()`. */
export class TerrainMesh {
	constructor(field) {
		this.field = field;
		this.material = terrainMaterial();
		this.mesh = null;
		this.rebuild();
	}

	rebuild() {
		const f = this.field;
		if (this.mesh) this.mesh.geometry.dispose();
		const g = new THREE.PlaneGeometry(f.size, f.size, f.res, f.res);
		g.rotateX(-Math.PI / 2);
		if (!this.mesh) {
			this.mesh = new THREE.Mesh(g, this.material);
			this.mesh.name = 'terrain';
			this.mesh.receiveShadow = true;
		} else this.mesh.geometry = g;
		this.update();
	}

	update() {
		const f = this.field;
		const pos = this.mesh.geometry.attributes.position;
		// PlaneGeometry rotated -90deg about X lays rows from -Z to +Z, matching
		// Heightfield's iz order.
		for (let iz = 0; iz < f.n; iz++) {
			for (let ix = 0; ix < f.n; ix++) {
				const i = iz * f.n + ix;
				pos.setY(i, f.heights[i]);
			}
		}
		pos.needsUpdate = true;
		this.mesh.geometry.computeVertexNormals();
		this.mesh.geometry.computeBoundingBox();
		this.mesh.geometry.computeBoundingSphere();
	}
}
