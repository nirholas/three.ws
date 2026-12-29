// Geometry accumulation. Generators push tubes, strips and cards into a MeshBuilder, which bakes one BufferGeometry with the
// `aWind` attribute every foliage material reads:
//
//   aWind.x  trunk sway amplitude in metres (grows with height)
//   aWind.y  branch sway amplitude in metres (grows with depth in the tree)
//   aWind.z  phase in [0, 1), shared by everything on one branch
//   aWind.w  leaf flutter weight (1 on leaves and petals, 0 on wood)

import * as THREE from 'three';

/** One mesh may not grow past this: extreme settings fail instead of filling memory. */
export const MAX_VERTICES = 2_000_000;

export class MeshBuilder {
	constructor() {
		this.pos = [];
		this.nrm = [];
		this.uv = [];
		this.wind = [];
		this.col = null;
		this.idx = [];
	}

	get vertexCount() {
		return this.pos.length / 3;
	}

	vertex(p, n, u, v, w, color = null) {
		if (this.vertexCount >= MAX_VERTICES) throw new RangeError(`These settings need more than ${MAX_VERTICES} vertices in one mesh. Lower the counts or densities.`);
		this.pos.push(p.x, p.y, p.z);
		this.nrm.push(n.x, n.y, n.z);
		this.uv.push(u, v);
		this.wind.push(w[0], w[1], w[2], w[3]);
		if (color) {
			if (!this.col) this.col = new Array((this.vertexCount - 1) * 3).fill(1);
			this.col.push(color.r, color.g, color.b);
		} else if (this.col) this.col.push(1, 1, 1);
		return this.vertexCount - 1;
	}

	tri(a, b, c) {
		this.idx.push(a, b, c);
	}

	quad(a, b, c, d) {
		this.idx.push(a, b, c, a, c, d);
	}

	toGeometry() {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
		g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
		g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
		g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 4));
		if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
		const count = this.vertexCount;
		g.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
		g.computeBoundingBox();
		g.computeBoundingSphere();
		return g;
	}
}

const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();

/**
 * Parallel-transport frames along a polyline: a normal that never flips, so
 * tubes don't twist where the curve turns.
 */
export function transportFrames(points) {
	const tangents = [];
	const normals = [];
	for (let i = 0; i < points.length; i++) {
		const a = points[Math.max(0, i - 1)];
		const b = points[Math.min(points.length - 1, i + 1)];
		tangents.push(new THREE.Vector3().subVectors(b, a).normalize());
	}
	const t0 = tangents[0];
	const seed = Math.abs(t0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
	normals.push(new THREE.Vector3().crossVectors(t0, seed).normalize());
	for (let i = 1; i < points.length; i++) {
		const prev = normals[i - 1];
		const axis = _b.crossVectors(tangents[i - 1], tangents[i]);
		const n = prev.clone();
		const len = axis.length();
		if (len > 1e-6) {
			axis.divideScalar(len);
			const angle = Math.acos(THREE.MathUtils.clamp(tangents[i - 1].dot(tangents[i]), -1, 1));
			n.applyAxisAngle(axis, angle);
		}
		normals.push(n);
	}
	return { tangents, normals };
}

/**
 * A generalised cylinder. `radius(i, theta)` lets callers add ribs (cactus)
 * or flare (root buttresses); `wind(i)` gives the aWind for ring i.
 */
export function addTube(mb, points, radius, radialSegments, wind, opts = {}) {
	const { tangents, normals } = transportFrames(points);
	const uRepeat = opts.uRepeat ?? 1;
	let vAcc = 0;
	const rings = [];
	for (let i = 0; i < points.length; i++) {
		if (i > 0) vAcc += points[i].distanceTo(points[i - 1]);
		const t = tangents[i];
		const n = normals[i];
		const b = _b.crossVectors(t, n).normalize().clone();
		const ring = [];
		const w = wind(i);
		for (let s = 0; s <= radialSegments; s++) {
			const theta = (s / radialSegments) * Math.PI * 2;
			const r = radius(i, theta);
			const c = Math.cos(theta);
			const si = Math.sin(theta);
			_n.set(n.x * c + b.x * si, n.y * c + b.y * si, n.z * c + b.z * si);
			_p.copy(points[i]).addScaledVector(_n, r);
			const v = vAcc / (opts.vScale ?? 1);
			ring.push(mb.vertex(_p, _n, (s / radialSegments) * uRepeat, v, w, opts.color ? opts.color(i, theta) : null));
		}
		rings.push(ring);
	}
	for (let i = 0; i < rings.length - 1; i++) {
		for (let s = 0; s < radialSegments; s++) {
			mb.quad(rings[i][s], rings[i][s + 1], rings[i + 1][s + 1], rings[i + 1][s]);
		}
	}
	if (opts.capEnd) {
		const last = points[points.length - 1];
		const tip = mb.vertex(_q.copy(last).addScaledVector(tangents[tangents.length - 1], radius(points.length - 1, 0) * 0.6), tangents[tangents.length - 1], 0.5 * uRepeat, vAcc / (opts.vScale ?? 1), wind(points.length - 1));
		const ring = rings[rings.length - 1];
		for (let s = 0; s < radialSegments; s++) mb.tri(ring[s], ring[s + 1], tip);
	}
	return { length: vAcc, tangents, normals };
}

/**
 * A flat card whose base sits at `base`, rising along `up`, facing `facing`.
 * Normals bend toward `sphereNormal` when given: the classic foliage trick
 * that makes a canopy of flat cards shade like one soft volume.
 */
export function addCard(mb, base, up, side, width, height, wind, opts = {}) {
	const facing = _n.crossVectors(side, up).normalize().clone();
	const normal = facing.clone();
	if (opts.sphereNormal) normal.lerp(opts.sphereNormal, opts.sphereBlend ?? 0.7).normalize();
	const hw = width / 2;
	const segs = opts.segments ?? 1;
	const bend = opts.bend ?? 0;
	const rows = [];
	for (let j = 0; j <= segs; j++) {
		const t = j / segs;
		const along = _p.copy(base).addScaledVector(up, height * t).addScaledVector(facing, bend * height * t * t);
		const w = typeof wind === 'function' ? wind(t) : wind;
		const n = opts.normalAt ? opts.normalAt(t) : normal;
		const left = mb.vertex(_q.copy(along).addScaledVector(side, -hw), n, opts.u0 ?? 0, (opts.v0 ?? 0) + t * ((opts.v1 ?? 1) - (opts.v0 ?? 0)), w);
		const right = mb.vertex(_q.copy(along).addScaledVector(side, hw), n, opts.u1 ?? 1, (opts.v0 ?? 0) + t * ((opts.v1 ?? 1) - (opts.v0 ?? 0)), w);
		rows.push([left, right]);
	}
	for (let j = 0; j < segs; j++) mb.quad(rows[j][0], rows[j][1], rows[j + 1][1], rows[j + 1][0]);
}

/**
 * A strip that follows a polyline (fronds, grass blades, petals). `widthAt(t)`
 * shapes it; normals face `normalAt(t)` or the strip's own face.
 */
export function addStrip(mb, points, widthAt, sideDir, wind, opts = {}) {
	const { tangents } = transportFrames(points);
	const rows = [];
	const last = points.length - 1;
	for (let i = 0; i <= last; i++) {
		const t = i / last;
		// sideDir with its tangent component removed, so the strip stays flat.
		const side = _b.copy(sideDir).addScaledVector(tangents[i], -sideDir.dot(tangents[i])).normalize();
		const face = new THREE.Vector3().crossVectors(side, tangents[i]).normalize();
		const n = opts.normalAt ? opts.normalAt(t, face) : face;
		const hw = widthAt(t) / 2;
		const w = typeof wind === 'function' ? wind(t) : wind;
		const c = opts.color ? opts.color(t) : null;
		const left = mb.vertex(_q.copy(points[i]).addScaledVector(side, -hw), n, opts.u0 ?? 0, t, w, c);
		const right = mb.vertex(_q.copy(points[i]).addScaledVector(side, hw), n, opts.u1 ?? 1, t, w, c);
		rows.push([left, right]);
	}
	for (let i = 0; i < last; i++) mb.quad(rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]);
}

/**
 * Lathe around +Y from a profile of [radius, height] pairs, listed bottom to
 * top for an outward surface. `inward` turns the surface to face the other way.
 */
export function addLathe(mb, profile, segments, center, wind, opts = {}) {
	const rings = [];
	for (let i = 0; i < profile.length; i++) {
		const [r, y] = profile[i];
		const prev = profile[Math.max(0, i - 1)];
		const next = profile[Math.min(profile.length - 1, i + 1)];
		const dr = next[0] - prev[0];
		const dy = next[1] - prev[1];
		const ring = [];
		for (let s = 0; s <= segments; s++) {
			const th = (s / segments) * Math.PI * 2;
			const ribs = opts.ribs ? 1 + opts.ribDepth * Math.pow(Math.abs(Math.cos((th * opts.ribs) / 2)), 3) - opts.ribDepth * 0.5 : 1;
			const c = Math.cos(th);
			const si = Math.sin(th);
			_p.set(center.x + c * r * ribs, center.y + y, center.z + si * r * ribs);
			_n.set(dy * c, -dr, dy * si).normalize();
			if (opts.inward) _n.negate();
			const w = typeof wind === 'function' ? wind(y, i) : wind;
			ring.push(mb.vertex(_p, _n, s / segments, (opts.vScale ? y / opts.vScale : i / (profile.length - 1)), w, opts.color ? opts.color(i, th) : null));
		}
		rings.push(ring);
	}
	for (let i = 0; i < rings.length - 1; i++) {
		for (let s = 0; s < segments; s++) {
			if (opts.inward) mb.quad(rings[i][s], rings[i][s + 1], rings[i + 1][s + 1], rings[i + 1][s]);
			else mb.quad(rings[i][s], rings[i + 1][s], rings[i + 1][s + 1], rings[i][s + 1]);
		}
	}
}

/** Random unit vector perpendicular to `axis`, rotated by `angle`. */
export function perpendicular(axis, angle, out = new THREE.Vector3()) {
	const ref = Math.abs(axis.y) < 0.95 ? _t.set(0, 1, 0) : _t.set(1, 0, 0);
	out.crossVectors(axis, ref).normalize();
	out.applyAxisAngle(axis, angle);
	return out;
}
