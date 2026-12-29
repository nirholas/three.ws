// Ground-layer plants and props: grass and grain, flowers, ferns, mushrooms,
// cacti, succulents and rocks. Each builder returns named geometries that the
// plant assembler pairs with materials (see plant.js).

import * as THREE from 'three';
import { createRng, clamp, lerp } from './rng.js';
import { createNoise3 } from './noise.js';
import { MeshBuilder, addTube, addStrip, addLathe, addCard, perpendicular } from './geometry.js';

const UP = new THREE.Vector3(0, 1, 0);

function curve(origin, dir, length, bend, segs, bendDir) {
	const pts = [];
	for (let i = 0; i <= segs; i++) {
		const t = i / segs;
		pts.push(
			origin
				.clone()
				.addScaledVector(dir, length * t)
				.addScaledVector(bendDir, bend * length * t * t),
		);
	}
	return pts;
}

/** Tufts of blades with vertex colour from root to tip, optional grain heads. */
export function buildGrass(p, seed, { detail = 1, season = 'summer' } = {}) {
	const rng = createRng(`${seed}:grass`);
	const mb = new MeshBuilder();
	const heads = new MeshBuilder();
	const blades = Math.max(3, Math.round((p.blades ?? 24) * (detail < 1 ? 0.45 : 1)));
	const H = p.height;
	const base = new THREE.Color(p.leafColor ?? '#5f8f3a');
	const tip = new THREE.Color(p.tipColor ?? '#a7c46a');
	if (season === 'autumn') {
		base.lerp(new THREE.Color('#8a7a3a'), 0.5);
		tip.lerp(new THREE.Color('#d1b25a'), 0.6);
	} else if (season === 'winter') {
		base.lerp(new THREE.Color('#77704f'), 0.6);
		tip.lerp(new THREE.Color('#b8ab83'), 0.7);
	}
	const root = base.clone().multiplyScalar(0.45);
	const segs = detail < 1 ? 3 : 5;
	for (let i = 0; i < blades; i++) {
		const r = Math.sqrt(rng.next()) * (p.spread ?? 0.12);
		const a = rng.range(0, Math.PI * 2);
		const origin = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
		const outward = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
		const tilt = rng.range(0.05, 0.45) * (p.splay ?? 1);
		const dir = UP.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(outward, Math.sin(tilt)).normalize();
		const len = H * rng.range(0.55, 1.05);
		const pts = curve(origin, dir, len, (p.bend ?? 0.35) * rng.range(0.5, 1.3), segs, outward);
		// Blades face outward with a near-horizontal width vector, which keeps
		// the root edge at ground level.
		const side = new THREE.Vector3(-outward.z, 0, outward.x).applyAxisAngle(UP, rng.range(-0.5, 0.5));
		const shade = rng.range(0.8, 1.15);
		const width = (p.bladeWidth ?? 0.012) * rng.range(0.7, 1.3);
		const phase = rng.next();
		addStrip(
			mb,
			pts,
			(t) => width * (1 - Math.pow(t, 1.6)) + 0.0006,
			side,
			(t) => [Math.pow(t, 1.5) * len * 0.3 * (p.flex ?? 1), t * len * 0.05, phase, 0.3 * t],
			{
				normalAt: (t, face) => face.clone().lerp(UP, 0.65).normalize(),
				color: (t) => {
					const c = root.clone().lerp(base, Math.min(1, t * 2.5)).lerp(tip, Math.max(0, t - 0.4) / 0.6);
					return c.multiplyScalar(shade);
				},
			},
		);
		if (p.grainHeads && rng.chance(p.headChance ?? 0.5)) {
			const end = pts[pts.length - 1];
			const d = end.clone().sub(pts[pts.length - 2]).normalize();
			const hl = (p.headLength ?? 0.08) * rng.range(0.8, 1.2);
			const hp = [end.clone(), end.clone().addScaledVector(d, hl * 0.5), end.clone().addScaledVector(d, hl)];
			const hr = (p.headRadius ?? 0.008) * rng.range(0.9, 1.1);
			addTube(heads, hp, (k) => [hr * 0.5, hr, hr * 0.2][k], 5, () => [len * 0.3 * (p.flex ?? 1), len * 0.05, phase, 0.2], { capEnd: true });
		}
	}
	return { blades: mb.toGeometry(), heads: heads.vertexCount ? heads.toGeometry() : null };
}

/**
 * Flowers: a curved stem with leaf cards, and either a radial head (daisy,
 * poppy, tulip) or a spike of florets (lavender, foxglove).
 */
export function buildFlower(p, seed, { detail = 1 } = {}) {
	const rng = createRng(`${seed}:flower`);
	const stems = new MeshBuilder();
	const leaves = new MeshBuilder();
	const petals = new MeshBuilder();
	const centers = new MeshBuilder();
	const heads = Math.max(1, Math.round(p.heads ?? 1));
	const H = p.height;
	for (let h = 0; h < heads; h++) {
		const a = rng.range(0, Math.PI * 2);
		const tilt = heads > 1 ? rng.range(0.1, 0.4) : rng.range(0, 0.1);
		const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
		const dir = UP.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(out, Math.sin(tilt)).normalize();
		const len = H * (heads > 1 ? rng.range(0.7, 1) : 1);
		const pts = curve(new THREE.Vector3(out.x * 0.01 * h, 0, out.z * 0.01 * h), dir, len, (p.nod ?? 0.15) * rng.range(0.6, 1.2), detail < 1 ? 4 : 8, out);
		const sr = p.stemRadius ?? 0.0035;
		const phase = rng.next();
		const sway = (y) => Math.pow(clamp(y / H, 0, 1), 1.5) * H * 0.18;
		addTube(stems, pts, (i) => sr * (1 - (i / (pts.length - 1)) * 0.3), detail < 1 ? 3 : 5, (i) => [sway(pts[i].y), 0, phase, 0]);

		// Leaves along the lower stem.
		const nLeaves = Math.round((p.stemLeaves ?? 3) * (detail < 1 ? 0.5 : 1));
		for (let k = 0; k < nLeaves; k++) {
			const t = 0.08 + (k / Math.max(1, nLeaves)) * 0.5;
			const at = pts[Math.round(t * (pts.length - 1))];
			const lo = perpendicular(dir, rng.range(0, Math.PI * 2));
			const upv = lo.clone().addScaledVector(UP, 0.8).normalize();
			const side = new THREE.Vector3().crossVectors(upv, UP).normalize();
			if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
			const s = (p.leafSize ?? 0.12) * rng.range(0.8, 1.2) * (1 - t * 0.5);
			addCard(leaves, at, upv, side, s * 0.6, s, (tt) => [sway(at.y), 0, phase, 0.6 * tt], { bend: -0.25, segments: 2, sphereNormal: upv.clone().lerp(UP, 0.5), sphereBlend: 0.4 });
		}

		const top = pts[pts.length - 1];
		const topDir = top.clone().sub(pts[pts.length - 2]).normalize();
		const w = [sway(top.y), 0.01, phase, 0.5];
		if (p.form === 'spike') {
			// Florets crowd the top third of the stem.
			const count = Math.round((p.florets ?? 28) * (detail < 1 ? 0.5 : 1));
			const startI = Math.floor((pts.length - 1) * 0.6);
			for (let k = 0; k < count; k++) {
				const t = k / count;
				const fi = startI + t * (pts.length - 1 - startI);
				const i0 = Math.floor(fi);
				const at = pts[i0].clone().lerp(pts[Math.min(pts.length - 1, i0 + 1)], fi - i0);
				const az = k * 2.39996;
				const o = perpendicular(topDir, az);
				const s = (p.petalLength ?? 0.02) * (1 - t * 0.45);
				const upv = o.clone().addScaledVector(topDir, 0.6).normalize();
				const side = new THREE.Vector3().crossVectors(upv, o).normalize();
				addCard(petals, at, upv, side, s * 1.1, s, [sway(at.y), 0.01, phase, 0.4], { sphereNormal: o, sphereBlend: 0.6 });
			}
		} else {
			const count = Math.max(3, Math.round(p.petals ?? 8));
			const layers = Math.max(1, Math.round(p.petalLayers ?? 1));
			const cup = p.cup ?? 0.2;
			const segs = detail < 1 ? 2 : 4;
			const side0 = perpendicular(topDir, 0);
			for (let L = 0; L < layers; L++) {
				const lOff = (L / layers) * ((Math.PI * 2) / count);
				const lScale = 1 - L * 0.18;
				for (let k = 0; k < count; k++) {
					const az = (k / count) * Math.PI * 2 + lOff + rng.range(-0.06, 0.06);
					const o = side0.clone().applyAxisAngle(topDir, az);
					const len = (p.petalLength ?? 0.04) * lScale * rng.range(0.92, 1.08);
					// Petal rises by `cup` (0 flat, 1 closed tulip) and droops at the tip.
					const lift = lerp(0.05, 1.35, cup) + L * 0.15;
					const ppts = [];
					for (let j = 0; j <= segs; j++) {
						const t = j / segs;
						const ang = lift - (p.petalDroop ?? 0.3) * t;
						ppts.push(top.clone().addScaledVector(o, Math.cos(ang) * len * t).addScaledVector(topDir, Math.sin(ang) * len * t + (p.centerHeight ?? 0.004)));
					}
					const sideDir = new THREE.Vector3().crossVectors(topDir, o).normalize();
					addStrip(petals, ppts, (t) => (p.petalWidth ?? 0.02) * lScale * Math.sin(Math.PI * clamp(t * 0.9 + 0.1, 0, 1)) + 0.002, sideDir, (t) => [w[0], w[1], phase, 0.5 * t], {
						normalAt: (t, face) => face.clone().lerp(topDir, 0.5).normalize(),
					});
				}
			}
			const cr = p.centerSize ?? 0.008;
			if (cr > 0) {
				const prof = [];
				const ch = p.centerDome ?? 0.6;
				for (let j = 0; j <= 5; j++) {
					const a = (j / 5) * (Math.PI / 2);
					prof.push([Math.cos(a) * cr + 1e-4, Math.sin(a) * cr * ch]);
				}
				const q = new THREE.Quaternion().setFromUnitVectors(UP, topDir);
				const start = centers.vertexCount;
				addLathe(centers, prof, detail < 1 ? 6 : 10, new THREE.Vector3(), w);
				// Orient the centre dome along the stem tip.
				const v = new THREE.Vector3();
				for (let i = start; i < centers.vertexCount; i++) {
					v.fromArray(centers.pos, i * 3).applyQuaternion(q).add(top);
					v.toArray(centers.pos, i * 3);
					v.fromArray(centers.nrm, i * 3).applyQuaternion(q);
					v.toArray(centers.nrm, i * 3);
				}
			}
		}
	}
	return {
		stems: stems.toGeometry(),
		leaves: leaves.vertexCount ? leaves.toGeometry() : null,
		petals: petals.vertexCount ? petals.toGeometry() : null,
		centers: centers.vertexCount ? centers.toGeometry() : null,
	};
}

/** Ferns: arching fronds rising from a crown, textured with a frond card. */
export function buildFern(p, seed, { detail = 1 } = {}) {
	const rng = createRng(`${seed}:fern`);
	const mb = new MeshBuilder();
	const n = Math.max(3, Math.round((p.fronds ?? 12) * (detail < 1 ? 0.6 : 1)));
	const H = p.height;
	for (let i = 0; i < n; i++) {
		const az = (i / n) * Math.PI * 2 + rng.range(-0.25, 0.25);
		const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
		const len = (p.frondLength ?? H * 1.4) * rng.range(0.75, 1.1);
		const rise = (p.frondRise ?? 1.1) * rng.range(0.7, 1.2);
		const pts = [];
		const segs = detail < 1 ? 4 : 8;
		for (let j = 0; j <= segs; j++) {
			const t = j / segs;
			pts.push(out.clone().multiplyScalar(len * t * 0.8).add(new THREE.Vector3(0, len * (rise * t - (p.frondDroop ?? 0.9) * t * t) * 0.8, 0)));
		}
		const side = new THREE.Vector3().crossVectors(out, UP).normalize().applyAxisAngle(out, rng.range(-0.4, 0.4));
		const phase = rng.next();
		addStrip(mb, pts, (t) => (p.frondWidth ?? len * 0.35) * (0.35 + 0.65 * Math.sin(Math.PI * clamp(t * 0.9 + 0.1, 0, 1))), side, (t) => [t * t * len * 0.08, t * len * 0.06, phase, 0.6 * t], {
			normalAt: (t, face) => face.clone().lerp(UP, 0.55).normalize(),
		});
	}
	return { fronds: mb.toGeometry() };
}

/** Mushrooms: clustered lathed caps (convex, flat, conical, bell) on stems. */
export function buildMushroom(p, seed, { detail = 1 } = {}) {
	const rng = createRng(`${seed}:mush`);
	const caps = new MeshBuilder();
	const gills = new MeshBuilder();
	const stems = new MeshBuilder();
	const count = Math.max(1, Math.round(p.cluster ?? 3));
	const seg = detail < 1 ? 8 : 16;
	for (let i = 0; i < count; i++) {
		const s = i === 0 ? 1 : rng.range(0.45, 0.85);
		const a = rng.range(0, Math.PI * 2);
		const r = i === 0 ? 0 : rng.range(0.4, 1) * (p.capRadius ?? 0.05) * 2.2;
		const c = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
		const sh = (p.stemHeight ?? 0.08) * s;
		const sr = (p.stemRadius ?? 0.012) * s;
		addLathe(stems, [[sr * 1.35, 0], [sr * 1.1, sh * 0.15], [sr, sh * 0.6], [sr * 0.9, sh]], seg, c, [0, 0, 0, 0], { vScale: 0.1 });
		const cr = (p.capRadius ?? 0.05) * s;
		const ch = (p.capHeight ?? 0.03) * s;
		const top = c.clone().setY(sh);
		const prof = [];
		const shape = p.capShape ?? 'convex';
		for (let j = 0; j <= 8; j++) {
			const t = j / 8;
			let rr;
			let yy;
			if (shape === 'conical') {
				rr = cr * (1 - t);
				yy = ch * t * 1.6;
			} else if (shape === 'flat') {
				rr = cr * Math.cos(t * Math.PI * 0.5);
				yy = ch * 0.5 * Math.sin(t * Math.PI * 0.5);
			} else if (shape === 'bell') {
				rr = cr * (1 - Math.pow(t, 2.2)) * (0.75 + 0.25 * Math.cos(t * Math.PI));
				yy = ch * 1.5 * Math.sin(t * Math.PI * 0.5);
			} else {
				rr = cr * Math.cos(t * Math.PI * 0.5);
				yy = ch * Math.sin(t * Math.PI * 0.5);
			}
			prof.push([Math.max(1e-4, rr), yy - ch * 0.15]);
		}
		addLathe(caps, prof, seg, top, [0, 0, 0, 0]);
		addLathe(gills, [[cr * 0.98, -ch * 0.15], [sr, -ch * 0.05]], seg, top, [0, 0, 0, 0], { inward: true });
	}
	return { stems: stems.toGeometry(), caps: caps.toGeometry(), gills: gills.toGeometry() };
}

/** Cacti: ribbed columns with arms (saguaro), a cluster (organ pipe), barrels, or pads. */
export function buildCactus(p, seed, { detail = 1 } = {}) {
	const rng = createRng(`${seed}:cactus`);
	const body = new MeshBuilder();
	const blooms = new MeshBuilder();
	const ribs = Math.max(0, Math.round(p.ribs ?? 12));
	const ribDepth = p.ribDepth ?? 0.12;
	const radial = detail < 1 ? Math.max(8, ribs * 2) : Math.max(12, ribs * 4);
	const ribbed = (r) => (i, th) => r(i) * (1 + ribDepth * Math.pow(Math.abs(Math.cos((th * ribs) / 2)), 2) - ribDepth * 0.5);
	const H = p.height;
	const form = p.form ?? 'saguaro';
	const sway = [0, 0, 0, 0];
	const bloom = (at, dir) => {
		if (!p.bloomColor) return;
		const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
		const start = blooms.vertexCount;
		const br = (p.radius ?? 0.25) * 0.35;
		addLathe(blooms, [[br * 0.2, 0], [br, br * 0.5], [br * 1.1, br * 0.9], [br * 0.4, br * 0.6]], 8, new THREE.Vector3(), sway);
		const v = new THREE.Vector3();
		for (let i = start; i < blooms.vertexCount; i++) {
			v.fromArray(blooms.pos, i * 3).applyQuaternion(q).add(at);
			v.toArray(blooms.pos, i * 3);
			v.fromArray(blooms.nrm, i * 3).applyQuaternion(q);
			v.toArray(blooms.nrm, i * 3);
		}
	};
	const column = (origin, height, radius, armsAllowed) => {
		const pts = [];
		const n = 12;
		for (let i = 0; i <= n; i++) pts.push(origin.clone().add(new THREE.Vector3(0, (i / n) * height, 0)));
		const rad = (i) => {
			const t = i / n;
			return radius * (t > 0.85 ? Math.sqrt(Math.max(0.02, 1 - Math.pow((t - 0.85) / 0.15, 2))) : 1);
		};
		addTube(body, pts, ribbed(rad), radial, () => sway, { uRepeat: 2, vScale: 0.6, capEnd: true });
		bloom(pts[n].clone().add(new THREE.Vector3(0, -radius * 0.1, 0)), UP);
		if (!armsAllowed) return;
		const arms = Math.round(p.arms ?? 2);
		for (let k = 0; k < arms; k++) {
			const at = origin.clone().add(new THREE.Vector3(0, height * rng.range(0.35, 0.6), 0));
			const az = (k / Math.max(1, arms)) * Math.PI * 2 + rng.range(-0.6, 0.6);
			const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
			const ar = radius * rng.range(0.6, 0.8);
			const reach = radius * rng.range(2, 3);
			const rise = height * rng.range(0.25, 0.4);
			const apts = [];
			for (let i = 0; i <= 10; i++) {
				const t = i / 10;
				const bend = Math.min(1, t * 2);
				apts.push(at.clone().addScaledVector(out, reach * Math.sin(bend * Math.PI * 0.5)).add(new THREE.Vector3(0, rise * Math.max(0, t - 0.25) * 1.35 + ar * Math.sin(bend * 1.2), 0)));
			}
			addTube(body, apts, ribbed((i) => (i < 10 ? ar : ar * 0.3)), radial, () => sway, { uRepeat: 2, vScale: 0.6, capEnd: true });
			bloom(apts[10], UP);
		}
	};
	if (form === 'barrel') {
		const R = p.radius ?? 0.3;
		const prof = [];
		for (let i = 0; i <= 12; i++) {
			const a = -Math.PI / 2 + (i / 12) * Math.PI;
			prof.push([Math.max(1e-4, Math.cos(a) * R), (Math.sin(a) + 1) * H * 0.5]);
		}
		addLathe(body, prof, radial, new THREE.Vector3(), sway, { ribs, ribDepth, vScale: 0.6 });
		bloom(new THREE.Vector3(0, H * 0.98, 0), UP);
	} else if (form === 'pads') {
		const pads = Math.max(1, Math.round(p.pads ?? 6));
		const R = p.radius ?? 0.18;
		const placed = [{ at: new THREE.Vector3(0, R, 0), dir: UP.clone(), s: 1 }];
		for (let i = 1; i < pads; i++) {
			const parent = placed[rng.int(0, placed.length - 1)];
			const tilt = rng.range(-0.8, 0.8);
			const dir = parent.dir.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt).applyAxisAngle(UP, rng.range(0, Math.PI * 2)).normalize();
			if (dir.y < 0.2) dir.y = 0.2;
			dir.normalize();
			const s = parent.s * rng.range(0.75, 0.95);
			placed.push({ at: parent.at.clone().addScaledVector(parent.dir, R * parent.s * 0.95).addScaledVector(dir, R * s * 0.9), dir, s });
		}
		for (const pad of placed) {
			const start = body.vertexCount;
			const prof = [];
			for (let i = 0; i <= 10; i++) {
				const a = -Math.PI / 2 + (i / 10) * Math.PI;
				prof.push([Math.max(1e-4, Math.cos(a) * R * pad.s), Math.sin(a) * R * pad.s * 1.2]);
			}
			addLathe(body, prof, detail < 1 ? 10 : 16, new THREE.Vector3(), sway, { vScale: 0.5 });
			const q = new THREE.Quaternion().setFromUnitVectors(UP, pad.dir);
			const flat = new THREE.Vector3();
			const ry = rng.range(0, Math.PI);
			for (let i = start; i < body.vertexCount; i++) {
				flat.fromArray(body.pos, i * 3);
				flat.z *= 0.28; // pads are flat ellipsoids
				flat.applyAxisAngle(UP, ry).applyQuaternion(q).add(pad.at);
				flat.toArray(body.pos, i * 3);
				flat.fromArray(body.nrm, i * 3);
				flat.z /= 0.28;
				flat.normalize().applyAxisAngle(UP, ry).applyQuaternion(q);
				flat.toArray(body.nrm, i * 3);
			}
			if (rng.chance(0.35)) bloom(pad.at.clone().addScaledVector(pad.dir, R * pad.s * 1.15), pad.dir);
		}
	} else if (form === 'cluster') {
		const cols = Math.max(2, Math.round(p.columns ?? 7));
		for (let i = 0; i < cols; i++) {
			const a = rng.range(0, Math.PI * 2);
			const r = i === 0 ? 0 : rng.range(0.6, 1.6) * (p.radius ?? 0.12);
			column(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), H * rng.range(0.6, 1), (p.radius ?? 0.12) * rng.range(0.8, 1.05), false);
		}
	} else {
		column(new THREE.Vector3(), H, p.radius ?? 0.25, true);
	}
	return { body: body.toGeometry(), blooms: blooms.vertexCount ? blooms.toGeometry() : null };
}

/** Rosette succulents (agave, aloe, echeveria): thick keeled leaves in a spiral. */
export function buildSucculent(p, seed, { detail = 1 } = {}) {
	const rng = createRng(`${seed}:succ`);
	const mb = new MeshBuilder();
	const n = Math.max(5, Math.round((p.leafCount ?? 28) * (detail < 1 ? 0.6 : 1)));
	const base = new THREE.Color(p.leafColor ?? '#6f9a86');
	const tipC = new THREE.Color(p.tipColor ?? '#a8c7b2');
	for (let i = 0; i < n; i++) {
		const t = i / n;
		const az = i * 2.39996;
		const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
		const len = (p.leafLength ?? 0.4) * lerp(0.45, 1, 1 - t) * rng.range(0.9, 1.1);
		const lift = lerp(p.outerAngle ?? 0.35, p.innerAngle ?? 1.35, t);
		const pts = [];
		for (let j = 0; j <= 5; j++) {
			const u = j / 5;
			const ang = lift - (p.curl ?? 0.25) * u;
			pts.push(out.clone().multiplyScalar(Math.cos(ang) * len * u).add(new THREE.Vector3(0, Math.sin(ang) * len * u + t * len * 0.15, 0)));
		}
		const side = new THREE.Vector3().crossVectors(out, UP).normalize();
		const wd = (p.leafWidth ?? 0.09) * lerp(0.6, 1, 1 - t);
		const shade = rng.range(0.9, 1.1);
		addStrip(mb, pts, (u) => wd * Math.pow(1 - u, 0.7) + 0.002, side, [0, 0, 0, 0], {
			normalAt: (u, face) => face.clone().lerp(UP, 0.3).normalize(),
			color: (u) => base.clone().lerp(tipC, u).multiplyScalar(shade),
		});
	}
	return { leaves: mb.toGeometry() };
}

/** Rocks: a noise-displaced icosphere, flattened to sit on the ground. */
export function buildRock(p, seed, { detail = 1 } = {}) {
	const noise = createNoise3(`${seed}:rock`);
	const geo = new THREE.IcosahedronGeometry(1, detail < 1 ? 3 : 5);
	const pos = geo.attributes.position;
	const v = new THREE.Vector3();
	const R = p.height;
	const rough = p.roughness ?? 0.35;
	const sx = p.stretch ?? 1.4;
	for (let i = 0; i < pos.count; i++) {
		v.fromBufferAttribute(pos, i);
		const n = noise(v.x * 1.3, v.y * 1.3, v.z * 1.3) * 0.6 + noise(v.x * 3.1, v.y * 3.1, v.z * 3.1) * 0.25 + noise(v.x * 7, v.y * 7, v.z * 7) * 0.1;
		const facet = Math.round(n * (p.facets ?? 4)) / (p.facets ?? 4);
		v.multiplyScalar(1 + lerp(n, facet, 0.6) * rough);
		v.x *= sx;
		v.y *= p.squash ?? 0.6;
		v.multiplyScalar(R * 0.5);
		pos.setXYZ(i, v.x, Math.max(v.y + R * 0.18, v.y * 0.3), v.z);
	}
	// Faceted shading needs unshared vertices; three's icosahedron already has them.
	const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
	nonIndexed.computeVertexNormals();
	const count = nonIndexed.attributes.position.count;
	nonIndexed.setAttribute('aWind', new THREE.Float32BufferAttribute(new Float32Array(count * 4), 4));
	const uv = new Float32Array(count * 2);
	const p3 = nonIndexed.attributes.position;
	for (let i = 0; i < count; i++) {
		uv[i * 2] = p3.getX(i) * 0.8 + p3.getZ(i) * 0.3;
		uv[i * 2 + 1] = p3.getY(i) * 0.8;
	}
	nonIndexed.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	if (nonIndexed !== geo) geo.dispose();
	return { rock: nonIndexed };
}
