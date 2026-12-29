// Tree, bush and palm growth. A plant is a pure function of its params and
// seed: branches grow recursively along noisy, tropic paths, each child
// draws from its own forked random stream (keyed by its path in the tree), so
// dropping a level for a lower LOD never reshuffles the branches that remain.

import * as THREE from 'three';
import { createRng, clamp, lerp } from './rng.js';
import { createNoise3 } from './noise.js';
import { MAX_VERTICES, MeshBuilder, addTube, addCard, addStrip, perpendicular } from './geometry.js';

/** Crown envelope: relative branch length by position in the crown (0 = base, 1 = top). */
export function crownEnvelope(shape, h) {
	h = clamp(h, 0, 1);
	switch (shape) {
		case 'conical':
			return 1 - 0.85 * h;
		case 'spherical':
			return 0.25 + 0.75 * Math.sin(Math.PI * h);
		case 'hemispherical':
			return 0.25 + 0.75 * Math.cos((Math.PI / 2) * h);
		case 'cylindrical':
			return 1;
		case 'tapered':
			return 0.5 + 0.5 * (1 - h);
		case 'flame':
			return h <= 0.7 ? 0.2 + 0.8 * (h / 0.7) : 0.2 + 0.8 * ((1 - h) / 0.3);
		case 'inverse':
			return 0.2 + 0.8 * h;
		case 'umbrella':
			return h < 0.6 ? 0.15 + 0.3 * h : 0.4 + 0.6 * Math.sin(((h - 0.6) / 0.4) * Math.PI * 0.85);
		default:
			return 0.5 + 0.5 * Math.sin(Math.PI * h);
	}
}

const UP = new THREE.Vector3(0, 1, 0);

// Far above any preset; keeps extreme settings from filling memory.
const MAX_BRANCHES = 50_000;

/**
 * Grows the woody skeleton. Returns branches as polylines with radii, plus
 * the attachment data leaves need. At `detail` <= 0.5 the last branch level is
 * skipped.
 */
export function growSkeleton(p, seed, detail = 1) {
	const noise = createNoise3(`${seed}:gnarl`);
	const branches = [];
	const levels = Math.round(p.levels ?? 2);
	const maxLevel = detail <= 0.5 && levels > 1 ? levels - 1 : levels;
	const height = p.height;
	const stems = Math.max(1, Math.round(p.stems ?? 1));

	function grow(path, level, origin, dir, length, radius, phase, crownT) {
		const rng = createRng(`${seed}:${path}`);
		// Always grow at full resolution so every LOD shares one skeleton;
		// buildTree decimates the polylines for the cheaper levels.
		const segs = level === 0 ? 14 : level === 1 ? 8 : 5;
		const pts = [];
		const radii = [];
		const pos = origin.clone();
		const d = dir.clone();
		const gnarl = (p.gnarl ?? 0.2) * (level === 0 ? 0.6 : 1);
		const upward = p.upward ?? 0.1;
		const droop = (p.droop ?? 0) * (level > 0 ? 1 : 0);
		const taperEnd = level === 0 ? (p.trunkTaper ?? 0.2) : 0.15;
		const step = length / segs;
		const tmp = new THREE.Vector3();
		for (let i = 0; i <= segs; i++) {
			const t = i / segs;
			pts.push(pos.clone());
			// Flare at the base of the trunk, then a smooth taper.
			const flare = level === 0 ? 1 + (p.flare ?? 0.3) * Math.exp(-t * 18) : 1;
			radii.push(radius * lerp(1, taperEnd, Math.pow(t, 0.9)) * flare);
			if (i === segs) break;
			const f = 0.9 / Math.max(height, 1);
			tmp.set(
				noise(pos.x * f * 3 + level * 7.1, pos.y * f * 3, pos.z * f * 3),
				noise(pos.x * f * 3 + 31.7, pos.y * f * 3 + level, pos.z * f * 3) * 0.4,
				noise(pos.x * f * 3, pos.y * f * 3 + 17.3, pos.z * f * 3 + level * 3.3),
			);
			d.addScaledVector(tmp, gnarl * 0.5);
			d.addScaledVector(UP, upward * 0.12 * (level > 0 ? 1 : 0.5));
			d.y -= droop * 0.18 * t;
			d.normalize();
			pos.addScaledVector(d, step);
		}
		if (branches.length >= MAX_BRANCHES) throw new RangeError(`These settings need more than ${MAX_BRANCHES} branches. Lower the branch counts or levels.`);
		const branch = { path, level, pts, radii, phase, length };
		branches.push(branch);

		if (level >= maxLevel) return;
		const counts = p.branches ?? [8, 5, 3];
		const angles = p.angles ?? [55, 45, 35];
		const ratios = p.lengths ?? [0.45, 0.5, 0.45];
		let n = counts[level] ?? 3;
		if (level > 0 && n > 0) n = Math.max(1, Math.round(n * Math.sqrt(length / Math.max(0.01, height * (ratios[0] ?? 0.4)))));
		const start = level === 0 ? (p.crownBase ?? 0.35) : (p.childStart ?? 0.25);
		const golden = 2.39996;
		let azimuth = rng.range(0, Math.PI * 2);
		for (let k = 0; k < n; k++) {
			const t = clamp(start + (1 - start) * ((k + rng.range(0.15, 0.85)) / n), start, 0.97);
			const fi = t * (pts.length - 1);
			const i0 = Math.floor(fi);
			const i1 = Math.min(pts.length - 1, i0 + 1);
			const at = pts[i0].clone().lerp(pts[i1], fi - i0);
			const tangent = pts[i1].clone().sub(pts[i0]).normalize();
			if (tangent.lengthSq() < 1e-8) tangent.copy(d);
			azimuth += golden + rng.range(-0.3, 0.3);
			const angle = THREE.MathUtils.degToRad((angles[level] ?? 40) * rng.range(0.8, 1.2));
			const side = perpendicular(tangent, azimuth);
			const childDir = tangent.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle)).normalize();
			const ct = level === 0 ? (t - start) / (1 - start) : crownT;
			const env = level === 0 ? crownEnvelope(p.shape, ct) : 1 - (t - start) * 0.5;
			const childLen = length * (ratios[level] ?? 0.4) * env * rng.range(0.8, 1.15);
			if (childLen < 0.05) continue;
			const parentR = radii[i0];
			const childR = Math.min(parentR * 0.85, parentR * Math.pow(childLen / length, 0.9) * (p.radiusRatio ?? 1.1));
			grow(`${path}.${k}`, level + 1, at, childDir, childLen, Math.max(0.004, childR), rng.next(), ct);
		}
	}

	const trunkR = p.trunkRadius ?? height * 0.025;
	for (let s = 0; s < stems; s++) {
		const rng = createRng(`${seed}:stem:${s}`);
		const lean = THREE.MathUtils.degToRad(p.lean ?? 0);
		const spread = stems > 1 ? THREE.MathUtils.degToRad(p.stemSpread ?? 25) : 0;
		const az = rng.range(0, Math.PI * 2);
		const tilt = stems > 1 ? spread * rng.range(0.6, 1.1) : lean;
		const dir = new THREE.Vector3(Math.sin(tilt) * Math.cos(az), Math.cos(tilt), Math.sin(tilt) * Math.sin(az)).normalize();
		const origin = new THREE.Vector3(stems > 1 ? Math.cos(az) * trunkR * 1.5 : 0, -0.05, stems > 1 ? Math.sin(az) * trunkR * 1.5 : 0);
		const len = height * (stems > 1 ? rng.range(0.85, 1.05) : 1);
		grow(`s${s}`, 0, origin, dir, len, trunkR * (stems > 1 ? 0.7 : 1), rng.next(), 0);
	}
	return branches;
}

/**
 * Builds wood and foliage geometry. Returns { bark, leaves, fronds } as
 * BufferGeometry (any may be null) plus stats.
 */
export function buildTree(p, seed, { detail = 1, season = 'summer' } = {}) {
	const H = p.height;
	const bark = new MeshBuilder();
	const leaves = new MeshBuilder();
	const fronds = new MeshBuilder();
	const isPalm = p.kind === 'palm';
	const skeleton = growSkeleton(isPalm ? { ...p, levels: 0 } : p, seed, detail);
	const maxLevel = skeleton.reduce((m, b) => Math.max(m, b.level), 0);

	// Crown centre for spherical foliage normals.
	const crown = new THREE.Vector3(0, H * lerp(p.crownBase ?? 0.35, 1, 0.55), 0);
	const swayAt = (y) => Math.pow(clamp(y / H, 0, 1), 1.6) * H * 0.045 * (p.flex ?? 1);

	for (const br of skeleton) {
		if (detail < 1 && br.pts.length > 4) {
			const keep = br.pts.map((_, i) => i).filter((i) => i % 2 === 0 || i === br.pts.length - 1);
			br.pts = keep.map((i) => br.pts[i]);
			br.radii = keep.map((i) => br.radii[i]);
		}
		const radial = br.level === 0 ? (detail < 1 ? 7 : 10) : br.level === 1 ? (detail < 1 ? 5 : 7) : detail < 1 ? 3 : 4;
		if (br.radii[0] < 0.006 && detail < 1) continue;
		// One bark tile spans about 60 cm around the trunk; v advances at the
		// same rate so the texture stays square instead of stretching.
		const circ = Math.max(0.05, br.radii[0] * Math.PI * 2);
		const uRepeat = Math.max(1, Math.round(circ / 0.6));
		addTube(
			bark,
			br.pts,
			(i) => br.radii[i],
			radial,
			(i) => {
				const t = i / (br.pts.length - 1);
				return [swayAt(br.pts[i].y), br.level === 0 ? 0 : (br.level * 0.08 + t * 0.12) * br.length * 0.25, br.phase, 0];
			},
			{ uRepeat, vScale: circ / uRepeat, capEnd: true },
		);
	}

	const deciduousBare = p.deciduous && season === 'winter';
	if (isPalm) {
		const top = skeleton[0];
		const tip = top.pts[top.pts.length - 1];
		const n = Math.round((p.fronds ?? 14) * (detail < 1 ? 0.7 : 1));
		const rng = createRng(`${seed}:fronds`);
		for (let i = 0; i < n; i++) {
			const az = (i / n) * Math.PI * 2 + rng.range(-0.2, 0.2);
			const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
			const len = (p.frondLength ?? 4) * rng.range(0.85, 1.1);
			const rise = rng.range(0.2, 0.9) * (p.frondRise ?? 1);
			const phase = rng.next();
			const pts = [];
			for (let j = 0; j <= 8; j++) {
				const t = j / 8;
				pts.push(tip.clone().addScaledVector(out, len * t).add(new THREE.Vector3(0, len * (rise * t - (p.frondDroop ?? 0.6) * t * t), 0)));
			}
			const side = new THREE.Vector3().crossVectors(out, UP).normalize();
			addStrip(fronds, pts, (t) => (p.frondWidth ?? 1.4) * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.15)), side, (t) => [swayAt(tip.y), len * 0.12 * t, phase, 0.6 * t], {
				normalAt: (t, face) => face.clone().lerp(UP, 0.6).normalize(),
			});
		}
	} else if (!deciduousBare && p.leafLayout !== 'none') {
		const density = (p.leafDensity ?? 6) * (detail < 1 ? 0.5 : 1);
		const size = (p.leafSize ?? 0.5) * (detail < 1 ? 1.35 : 1);
		const leafStart = p.leafStart ?? 0.3;
		// Autumn thins the canopy a little; winter conifers keep everything.
		const seasonal = season === 'autumn' && p.deciduous ? 0.75 : season === 'spring' && p.deciduous ? 0.8 : 1;
		const rng = createRng(`${seed}:leaves`);
		const carriers = skeleton.filter((b) => b.level >= Math.max(1, maxLevel - (p.leafLevels ?? 1) + 1) || (maxLevel === 0 && b.level === 0));
		const leafCount = (br) => (density > 0 ? Math.max(1, Math.round(br.length * density * seasonal)) : 0);
		// Each leaf card has four vertices: refuse too many before making any.
		if (carriers.reduce((n, br) => n + leafCount(br), 0) * 4 > MAX_VERTICES) throw new RangeError(`These settings need more than ${MAX_VERTICES} vertices for leaves. Lower the leaf density or the branch counts.`);
		const side = new THREE.Vector3();
		const upv = new THREE.Vector3();
		const sph = new THREE.Vector3();
		for (const br of carriers) {
			const count = leafCount(br);
			for (let k = 0; k < count; k++) {
				const t = leafStart + (1 - leafStart) * ((k + rng.next()) / count);
				const fi = t * (br.pts.length - 1);
				const i0 = Math.floor(fi);
				const i1 = Math.min(br.pts.length - 1, i0 + 1);
				const at = br.pts[i0].clone().lerp(br.pts[i1], fi - i0);
				const tangent = br.pts[i1].clone().sub(br.pts[i0]).normalize();
				const out = perpendicular(tangent, rng.range(0, Math.PI * 2));
				upv.copy(tangent).multiplyScalar(0.55).add(out).addScaledVector(UP, p.leafUp ?? 0.25).normalize();
				side.crossVectors(upv, UP);
				if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
				side.normalize().applyAxisAngle(upv, rng.range(-0.6, 0.6));
				const s = size * rng.range(0.75, 1.25);
				sph.subVectors(at, crown).normalize();
				const phase = br.phase;
				addCard(leaves, at, upv, side, s, s, (tt) => [swayAt(at.y), (br.level * 0.08 + t * 0.12) * br.length * 0.25 + s * 0.15 * tt, phase, 1], {
					sphereNormal: sph,
					sphereBlend: p.normalBlend ?? 0.75,
				});
			}
		}
	}
	return {
		bark: bark.vertexCount ? bark.toGeometry() : null,
		leaves: leaves.vertexCount ? leaves.toGeometry() : null,
		fronds: fronds.vertexCount ? fronds.toGeometry() : null,
		branchCount: skeleton.length,
	};
}
