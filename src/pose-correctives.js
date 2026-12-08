// Pose correctives: the learned flesh corrections a body model applies as its
// joints bend (a shoulder that keeps its volume when the arm lifts, a knee
// that folds instead of pinching), replayed in the browser.
//
// glTF has no pose-space deformers, so a template that wants them ships them
// as ordinary morph targets plus the small network that weighs them: the
// MHR template (workers/avatar-reconstruction/templates/mhr.glb, built by
// scripts/build-mhr-template-data.py) carries MHR's corrective network,
// restricted to the joints its canonical skeleton can turn, and a K-target
// basis of the flesh motion that network produces on the animation library.
// Each frame this module reads the bones' local rotations, maps them onto the
// model's joint parameters, runs the network (one sparse layer and a ReLU) and
// writes the K basis weights to the corrective morph targets. The data rides on
// the template's root node (`extras.poseCorrectives`, so GLTFLoader hands it
// over as that node's userData); a model without it gets no driver.
//
// Feature layout per joint (MHR's own): the first two columns of its parameter
// rotation minus identity, [R00-1, R10, R20, R01, R11-1, R21], where the
// parameter rotation is Wb^T D_parent^T D_bone Wb, Wb the joint's bind world
// rotation and D a bone's world rotation change from the translation-only bind
// pose. With no bind rotation on any bone, D is the product of the local
// quaternions down the chain.

const CANONICAL_PREFIX = /^mixamorig:?/;

/** Bytes of a base64 string, in the browser and in Node. */
function bytes(b64) {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out.buffer;
}

/**
 * Decode `extras.poseCorrectives` into typed arrays.
 * @param {object} raw the extras block as the GLB carries it
 */
export function decodePoseCorrectives(raw) {
	if (!raw || raw.version !== 1) return null;
	const joints = raw.joints.length;
	const data = {
		bones: raw.bones,
		parents: Int16Array.from(raw.parents),
		joints: Int16Array.from(raw.joints.flat()),
		bind: new Float32Array(bytes(raw.bind)),
		hidden: raw.hidden,
		rowPtr: new Uint32Array(bytes(raw.rowPtr)),
		cols: new Uint16Array(bytes(raw.cols)),
		weights: new Float32Array(bytes(raw.weights)),
		basis: new Float32Array(bytes(raw.basis)),
		targets: raw.targets,
	};
	// Per-frame scratch, so the render loop allocates nothing.
	data.scratch = {
		D: new Float64Array(raw.bones.length * 9),
		R: new Float64Array(9),
		feats: new Float64Array(joints * 6),
		rel: new Float64Array(9),
		tmp: new Float64Array(9),
	};
	if (data.bind.length !== joints * 9) throw new Error('poseCorrectives: bind rotations out of step with the joints');
	if (data.rowPtr.length !== data.hidden + 1) throw new Error('poseCorrectives: row pointers out of step with the hidden units');
	if (data.basis.length !== data.targets.length * data.hidden) throw new Error('poseCorrectives: basis out of step with the targets');
	return data;
}

/**
 * The corrective morph weights for one pose.
 * @param {ReturnType<typeof decodePoseCorrectives>} data
 * @param {ArrayLike<number>} quats local quaternion (x, y, z, w) of every bone, in `data.bones` order
 * @param {Float64Array} [out] K weights, reused across frames
 * @returns {Float64Array}
 */
export function correctiveWeights(data, quats, out = new Float64Array(data.targets.length)) {
	const nb = data.bones.length;
	const { D, R, feats, rel, tmp } = data.scratch;
	for (let b = 0; b < nb; b++) {
		const x = quats[b * 4], y = quats[b * 4 + 1], z = quats[b * 4 + 2], w = quats[b * 4 + 3];
		R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
		R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
		R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
		const p = data.parents[b];
		const o = b * 9;
		if (p < 0) {
			D.set(R, o);
			continue;
		}
		const q = p * 9;
		for (let r = 0; r < 3; r++) {
			for (let c = 0; c < 3; c++) {
				D[o + r * 3 + c] = D[q + r * 3] * R[c] + D[q + r * 3 + 1] * R[3 + c] + D[q + r * 3 + 2] * R[6 + c];
			}
		}
	}

	const nj = data.joints.length / 2;
	for (let j = 0; j < nj; j++) {
		const ob = data.joints[j * 2] * 9;
		const op = data.joints[j * 2 + 1] * 9;
		// rel is D_parent^T D_bone minus the identity. Subtracting the identity
		// before conjugating by Wb gives the same result for a rotation Wb, and
		// keeps the float32 bind rotations' rounding out: the rest pose gives
		// exactly zero features, so exactly no correction.
		for (let r = 0; r < 3; r++) {
			for (let c = 0; c < 3; c++) {
				rel[r * 3 + c] = D[op + r] * D[ob + c] + D[op + 3 + r] * D[ob + 3 + c] + D[op + 6 + r] * D[ob + 6 + c] - (r === c ? 1 : 0);
			}
		}
		// tmp = rel Wb (two leading columns), then feats = those columns of Wb^T tmp
		const B = data.bind;
		const ow = j * 9;
		for (let r = 0; r < 3; r++) {
			for (let c = 0; c < 2; c++) {
				tmp[r * 3 + c] = rel[r * 3] * B[ow + c] + rel[r * 3 + 1] * B[ow + 3 + c] + rel[r * 3 + 2] * B[ow + 6 + c];
			}
		}
		const f = j * 6;
		for (let c = 0; c < 2; c++) {
			for (let r = 0; r < 3; r++) {
				feats[f + c * 3 + r] = B[ow + r] * tmp[c] + B[ow + 3 + r] * tmp[3 + c] + B[ow + 6 + r] * tmp[6 + c];
			}
		}
	}

	out.fill(0);
	const K = data.targets.length;
	const H = data.hidden;
	for (let u = 0; u < H; u++) {
		let h = 0;
		for (let e = data.rowPtr[u]; e < data.rowPtr[u + 1]; e++) h += data.weights[e] * feats[data.cols[e]];
		if (h <= 0) continue;
		for (let k = 0; k < K; k++) out[k] += data.basis[k * H + u] * h;
	}
	return out;
}

/**
 * Attach a corrective driver to a loaded model, or return null when the model
 * carries no pose correctives (or lacks a bone they need).
 * @param {import('three').Object3D} model
 * @returns {{ update(): void, reset(): void, weights: Float64Array } | null}
 */
export function createPoseCorrectives(model) {
	if (!model) return null;
	let raw = null;
	model.traverse((n) => {
		if (!raw && n.userData?.poseCorrectives) raw = n.userData.poseCorrectives;
	});
	const data = decodePoseCorrectives(raw);
	if (!data) return null;

	const byName = new Map();
	model.traverse((n) => {
		if (n.isBone) byName.set(n.name.replace(CANONICAL_PREFIX, ''), n);
	});
	const bones = data.bones.map((b) => byName.get(b));
	if (bones.some((b) => !b)) return null;

	const slots = [];
	model.traverse((n) => {
		const dict = n.morphTargetDictionary;
		if (!dict || !n.morphTargetInfluences) return;
		// A part carries the targets that move it (a basis vector can leave the head still).
		const idx = data.targets.map((t) => (t in dict ? dict[t] : -1));
		if (idx.some((i) => i >= 0)) slots.push({ influences: n.morphTargetInfluences, idx });
	});
	if (!slots.length) return null;

	const quats = new Float64Array(bones.length * 4);
	const weights = new Float64Array(data.targets.length);
	const write = () => {
		for (const s of slots) for (let k = 0; k < s.idx.length; k++) if (s.idx[k] >= 0) s.influences[s.idx[k]] = weights[k];
	};
	return {
		weights,
		update() {
			for (let b = 0; b < bones.length; b++) {
				const q = bones[b].quaternion;
				quats[b * 4] = q.x;
				quats[b * 4 + 1] = q.y;
				quats[b * 4 + 2] = q.z;
				quats[b * 4 + 3] = q.w;
			}
			correctiveWeights(data, quats, weights);
			write();
		},
		reset() {
			weights.fill(0);
			write();
		},
	};
}
