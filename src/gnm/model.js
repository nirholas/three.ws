// GNM Head forward pass in plain JavaScript.
//
// A line-for-line port of the NumPy reference in Google's GNM repository
// (gnm/shape/gnm_xnp.py __call__ and gnm/shape/gnm_common.py), Apache-2.0:
//
//   bind vertices  = template + identity . vertex_identity_basis
//                             + expression . expression_basis
//   bind joints    = template_joints + identity . joint_identity_basis
//   pose correctives (all zero in v3.0; scripts/gnm/convert.py refuses a model
//                    where they are not, so nothing is silently skipped)
//   world vertices = linear blend skinning with Rodrigues joint rotations
//                    (axis-angle, radians) and a root translation (metres)
//
// Units are metres, +Y up, the face looks down +Z, and the subject's left is +X.
// Blendshape groups only list the vertices they move, so a zero coefficient
// costs nothing and the identity and expression sums are cached separately:
// dragging an expression slider never recomputes the 253 identity shapes.

const EPSILON = 1e-8;

/**
 * Rodrigues rotation matrix for an axis-angle vector, exactly as
 * gnm_common.axis_angle_to_rotation_matrix (including its epsilon clamp).
 * @param {number} x @param {number} y @param {number} z
 * @param {Float64Array} out 9 values, row major
 */
export function axisAngleToMatrix(x, y, z, out = new Float64Array(9)) {
	const angle = Math.sqrt(Math.max(x * x + y * y + z * z, EPSILON));
	const ax = x / angle;
	const ay = y / angle;
	const az = z / angle;
	const s = Math.sin(angle);
	const c1 = 1 - Math.cos(angle);
	// K = [[0,-az,ay],[az,0,-ax],[-ay,ax,0]]; K^2 written out.
	const k2_00 = -az * az - ay * ay;
	const k2_01 = ay * ax;
	const k2_02 = az * ax;
	const k2_11 = -az * az - ax * ax;
	const k2_12 = az * ay;
	const k2_22 = -ay * ay - ax * ax;
	out[0] = 1 + c1 * k2_00;
	out[1] = -s * az + c1 * k2_01;
	out[2] = s * ay + c1 * k2_02;
	out[3] = s * az + c1 * k2_01;
	out[4] = 1 + c1 * k2_11;
	out[5] = -s * ax + c1 * k2_12;
	out[6] = -s * ay + c1 * k2_02;
	out[7] = s * ax + c1 * k2_12;
	out[8] = 1 + c1 * k2_22;
	return out;
}

/**
 * Rotation matrix to axis-angle (radians), robust near 0 and 180 degrees.
 * @param {ArrayLike<number>} m 9 values, row major
 * @returns {[number, number, number]}
 */
export function matrixToAxisAngle(m) {
	const trace = m[0] + m[4] + m[8];
	const cos = Math.min(1, Math.max(-1, (trace - 1) / 2));
	const angle = Math.acos(cos);
	if (angle < 1e-9) return [0, 0, 0];
	if (Math.PI - angle > 1e-6) {
		const k = angle / (2 * Math.sin(angle));
		return [(m[7] - m[5]) * k, (m[2] - m[6]) * k, (m[3] - m[1]) * k];
	}
	// Near 180 degrees: take the axis from the symmetric part.
	const xx = Math.sqrt(Math.max(0, (m[0] + 1) / 2));
	const yy = Math.sqrt(Math.max(0, (m[4] + 1) / 2));
	const zz = Math.sqrt(Math.max(0, (m[8] + 1) / 2));
	let axis;
	if (xx >= yy && xx >= zz) axis = [xx, (m[1] + m[3]) / (4 * xx), (m[2] + m[6]) / (4 * xx)];
	else if (yy >= zz) axis = [(m[1] + m[3]) / (4 * yy), yy, (m[5] + m[7]) / (4 * yy)];
	else axis = [(m[2] + m[6]) / (4 * zz), (m[5] + m[7]) / (4 * zz), zz];
	const n = Math.hypot(axis[0], axis[1], axis[2]);
	return [(axis[0] / n) * angle, (axis[1] / n) * angle, (axis[2] / n) * angle];
}

/**
 * Euler angles in degrees to an axis-angle vector. The rotation is applied as
 * yaw about +Y, then pitch about +X, then roll about +Z in the rotated frame
 * (R = Ry * Rx * Rz). Positive yaw turns the face toward the subject's left,
 * positive pitch tips the face down, positive roll tilts the head toward the
 * subject's right shoulder.
 */
export function eulerDegreesToAxisAngle(yawDeg, pitchDeg, rollDeg) {
	const d = Math.PI / 180;
	const ry = axisAngleToMatrix(0, yawDeg * d, 0);
	const rx = axisAngleToMatrix(pitchDeg * d, 0, 0);
	const rz = axisAngleToMatrix(0, 0, rollDeg * d);
	return matrixToAxisAngle(mul3(mul3(ry, rx), rz));
}

function mul3(a, b) {
	const o = new Float64Array(9);
	for (let r = 0; r < 3; r++) {
		for (let c = 0; c < 3; c++) {
			o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
		}
	}
	return o;
}

function sameVector(a, b) {
	if (!a || !b || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

export class GnmHead {
	/** @param {{header: object, sections: Record<string, any>}} asset from parseGnmAsset */
	constructor({ header, sections }) {
		this.header = header;
		this.numVertices = header.counts.vertices;
		this.numJoints = header.counts.joints;
		this.identityDim = header.counts.identity;
		this.expressionDim = header.counts.expression;
		this.jointNames = header.jointNames;
		this.jointParents = header.jointParents;
		this.identityNames = header.identityNames;
		this.expressionNames = header.expressionNames;
		this.meshComponents = header.meshComponents;

		this.template = sections.template_vertex_positions;
		this.templateJoints = sections.template_joint_positions;
		this.jointIdentityBasis = sections.joint_identity_basis;
		this.skinningWeights = sections.skinning_weights;
		this.triangles = sections.triangles;
		this.triangleUvs = sections.triangle_uvs;
		this.vertexComponent = sections.vertex_component;
		// Surface detail per vertex (header.vertexDetail names the codes): the
		// eyeball's outer cornea shell, sclera, iris, pupil, gums, inner mouth.
		this.vertexDetail = sections.vertex_detail;
		this.vertexDetailNames = header.vertexDetail;

		this.groups = { identity: [], expression: [] };
		for (const g of header.groups) {
			this.groups[g.basis].push({
				name: g.name,
				start: g.start,
				count: g.count,
				vertices: sections[`${g.basis}.${g.name}.vertices`],
				basis: sections[`${g.basis}.${g.name}.basis`],
			});
		}

		const V3 = this.numVertices * 3;
		this._identityDelta = new Float64Array(V3);
		this._expressionDelta = new Float64Array(V3);
		this._bind = new Float64Array(V3);
		this._lastIdentity = null;
		this._lastExpression = null;
		this._joints = new Float64Array(this.numJoints * 3);
	}

	/** Index range of a named blendshape group, e.g. ('expression', 'tongue'). */
	group(kind, name) {
		const g = this.groups[kind].find((x) => x.name === name);
		if (!g) throw new Error(`Unknown ${kind} group ${name}`);
		return g;
	}

	_accumulate(kind, coeffs, target) {
		target.fill(0);
		if (!coeffs) return;
		for (const g of this.groups[kind]) {
			const { start, count, vertices, basis } = g;
			const n = vertices.length;
			const n3 = n * 3;
			// Sum into a dense per-group buffer (sequential reads of the basis),
			// then scatter once into the full mesh.
			if (!g.scratch) g.scratch = new Float64Array(n3);
			const acc = g.scratch;
			acc.fill(0);
			let used = false;
			for (let k = 0; k < count; k++) {
				const c = coeffs[start + k];
				if (c === 0 || c === undefined) continue;
				used = true;
				const o = k * n3;
				for (let i = 0; i < n3; i++) acc[i] += c * basis[o + i];
			}
			if (!used) continue;
			for (let i = 0; i < n; i++) {
				const vi = vertices[i] * 3;
				target[vi] += acc[i * 3];
				target[vi + 1] += acc[i * 3 + 1];
				target[vi + 2] += acc[i * 3 + 2];
			}
		}
	}

	/** Bind-pose joint positions with the identity applied (J x 3, Float64Array). */
	jointPositions(identity) {
		const J3 = this.numJoints * 3;
		const out = this._joints;
		for (let i = 0; i < J3; i++) out[i] = this.templateJoints[i];
		if (identity) {
			const B = this.jointIdentityBasis;
			for (let k = 0; k < this.identityDim; k++) {
				const c = identity[k];
				if (!c) continue;
				const o = k * J3;
				for (let i = 0; i < J3; i++) out[i] += c * B[o + i];
			}
		}
		return out;
	}

	/**
	 * Evaluates the model.
	 * @param {{identity?: ArrayLike<number>, expression?: ArrayLike<number>,
	 *          rotations?: ArrayLike<number>, translation?: ArrayLike<number>}} params
	 *   identity (253), expression (383), rotations (J*3 axis-angle, radians,
	 *   joint order neck, head, left_eye, right_eye), translation (3, metres).
	 * @param {Float32Array} [out] V*3 output buffer to reuse
	 * @returns {Float32Array} world-space vertex positions, V*3
	 */
	evaluate({ identity, expression, rotations, translation } = {}, out) {
		const V = this.numVertices;
		const J = this.numJoints;
		const result = out || new Float32Array(V * 3);

		if (!sameVector(identity, this._lastIdentity)) {
			this._accumulate('identity', identity, this._identityDelta);
			this._lastIdentity = identity ? Float64Array.from(identity) : null;
		}
		if (!sameVector(expression, this._lastExpression)) {
			this._accumulate('expression', expression, this._expressionDelta);
			this._lastExpression = expression ? Float64Array.from(expression) : null;
		}
		const bind = this._bind;
		const T = this.template;
		const dI = this._identityDelta;
		const dE = this._expressionDelta;
		for (let i = 0; i < V * 3; i++) bind[i] = T[i] + dI[i] + dE[i];

		const joints = this.jointPositions(identity);
		const parents = this.jointParents;

		// Forward kinematics: world[j] = world[parent] * local[j], local = [R | t].
		const worldR = new Float64Array(J * 9);
		const worldT = new Float64Array(J * 3);
		const R = new Float64Array(9);
		for (let j = 0; j < J; j++) {
			const rx = rotations ? rotations[j * 3] : 0;
			const ry = rotations ? rotations[j * 3 + 1] : 0;
			const rz = rotations ? rotations[j * 3 + 2] : 0;
			axisAngleToMatrix(rx, ry, rz, R);
			let tx, ty, tz;
			if (j === 0) {
				tx = joints[0] + (translation ? translation[0] : 0);
				ty = joints[1] + (translation ? translation[1] : 0);
				tz = joints[2] + (translation ? translation[2] : 0);
				worldR.set(R, 0);
				worldT[0] = tx;
				worldT[1] = ty;
				worldT[2] = tz;
				continue;
			}
			const p = parents[j];
			tx = joints[j * 3] - joints[p * 3];
			ty = joints[j * 3 + 1] - joints[p * 3 + 1];
			tz = joints[j * 3 + 2] - joints[p * 3 + 2];
			const P = p * 9;
			for (let r = 0; r < 3; r++) {
				const a0 = worldR[P + r * 3];
				const a1 = worldR[P + r * 3 + 1];
				const a2 = worldR[P + r * 3 + 2];
				worldR[j * 9 + r * 3] = a0 * R[0] + a1 * R[3] + a2 * R[6];
				worldR[j * 9 + r * 3 + 1] = a0 * R[1] + a1 * R[4] + a2 * R[7];
				worldR[j * 9 + r * 3 + 2] = a0 * R[2] + a1 * R[5] + a2 * R[8];
				worldT[j * 3 + r] = a0 * tx + a1 * ty + a2 * tz + worldT[p * 3 + r];
			}
		}

		// Skinning transforms: A_j = [Rw_j | tw_j - Rw_j * joint_j].
		const skinT = new Float64Array(J * 3);
		for (let j = 0; j < J; j++) {
			const m = j * 9;
			const jx = joints[j * 3];
			const jy = joints[j * 3 + 1];
			const jz = joints[j * 3 + 2];
			for (let r = 0; r < 3; r++) {
				skinT[j * 3 + r] = worldT[j * 3 + r] - (worldR[m + r * 3] * jx + worldR[m + r * 3 + 1] * jy + worldR[m + r * 3 + 2] * jz);
			}
		}

		const W = this.skinningWeights;
		for (let v = 0; v < V; v++) {
			const x = bind[v * 3];
			const y = bind[v * 3 + 1];
			const z = bind[v * 3 + 2];
			let ox = 0;
			let oy = 0;
			let oz = 0;
			for (let j = 0; j < J; j++) {
				const w = W[j * V + v];
				if (w === 0) continue;
				const m = j * 9;
				ox += w * (worldR[m] * x + worldR[m + 1] * y + worldR[m + 2] * z + skinT[j * 3]);
				oy += w * (worldR[m + 3] * x + worldR[m + 4] * y + worldR[m + 5] * z + skinT[j * 3 + 1]);
				oz += w * (worldR[m + 6] * x + worldR[m + 7] * y + worldR[m + 8] * z + skinT[j * 3 + 2]);
			}
			result[v * 3] = ox;
			result[v * 3 + 1] = oy;
			result[v * 3 + 2] = oz;
		}
		return result;
	}

	/**
	 * Area-weighted vertex normals over the model's own topology, as
	 * gnm_numpy.GNM.compute_vertex_normals. Computing them before UV seams are
	 * split keeps the shading continuous across seams.
	 * @param {Float32Array} positions V*3
	 * @param {Float32Array} [out]
	 */
	computeNormals(positions, out) {
		const V = this.numVertices;
		const n = out || new Float32Array(V * 3);
		const acc = new Float64Array(V * 3);
		const tri = this.triangles;
		for (let t = 0; t < tri.length; t += 3) {
			const a = tri[t] * 3;
			const b = tri[t + 1] * 3;
			const c = tri[t + 2] * 3;
			const e1x = positions[b] - positions[a];
			const e1y = positions[b + 1] - positions[a + 1];
			const e1z = positions[b + 2] - positions[a + 2];
			const e2x = positions[c] - positions[a];
			const e2y = positions[c + 1] - positions[a + 1];
			const e2z = positions[c + 2] - positions[a + 2];
			const nx = e1y * e2z - e1z * e2y;
			const ny = e1z * e2x - e1x * e2z;
			const nz = e1x * e2y - e1y * e2x;
			acc[a] += nx; acc[a + 1] += ny; acc[a + 2] += nz;
			acc[b] += nx; acc[b + 1] += ny; acc[b + 2] += nz;
			acc[c] += nx; acc[c + 1] += ny; acc[c + 2] += nz;
		}
		for (let v = 0; v < V * 3; v += 3) {
			const len = Math.max(Math.hypot(acc[v], acc[v + 1], acc[v + 2]), 1e-8);
			n[v] = acc[v] / len;
			n[v + 1] = acc[v + 1] / len;
			n[v + 2] = acc[v + 2] / len;
		}
		return n;
	}

	/**
	 * Render topology with UV seams split: each (vertex, uv) pair becomes one
	 * render vertex. Triangles are sorted into groups by mesh component, and
	 * each eye's outer cornea shell gets its own group (layer 'cornea') so a
	 * renderer can make it transparent over the iris.
	 * @returns {{index: Uint32Array, uv: Float32Array, source: Uint32Array, detail: Uint8Array,
	 *            groups: {component: string, layer: 'surface'|'cornea', start: number, count: number}[]}}
	 */
	renderTopology() {
		const tri = this.triangles;
		const uvs = this.triangleUvs;
		const comp = this.vertexComponent;
		const corneaCode = this.vertexDetailNames.indexOf('eye_exteriors');
		const T = tri.length / 3;
		const key = new Map();
		const source = [];
		const uv = [];
		const corner = new Uint32Array(T * 3);
		for (let i = 0; i < T * 3; i++) {
			const v = tri[i];
			const u = uvs[i * 2];
			const w = uvs[i * 2 + 1];
			const k = `${v}:${Math.round(u * 65535)}:${Math.round(w * 65535)}`;
			let id = key.get(k);
			if (id === undefined) {
				id = source.length;
				key.set(k, id);
				source.push(v);
				// glTF convention: texture origin at the top left.
				uv.push(u, 1 - w);
			}
			corner[i] = id;
		}
		const isCornea = (t) => this.vertexDetail[tri[t * 3]] === corneaCode;
		const rank = (t) => comp[tri[t * 3]] * 2 + (isCornea(t) ? 1 : 0);
		const order = [...Array(T).keys()].sort((a, b) => rank(a) - rank(b) || a - b);
		const index = new Uint32Array(T * 3);
		const groups = [];
		order.forEach((t, i) => {
			index[i * 3] = corner[t * 3];
			index[i * 3 + 1] = corner[t * 3 + 1];
			index[i * 3 + 2] = corner[t * 3 + 2];
			const component = this.meshComponents[comp[tri[t * 3]]];
			const layer = isCornea(t) ? 'cornea' : 'surface';
			const last = groups[groups.length - 1];
			if (last && last.component === component && last.layer === layer) last.count += 3;
			else groups.push({ component, layer, start: i * 3, count: 3 });
		});
		const src = Uint32Array.from(source);
		const detail = new Uint8Array(src.length);
		for (let i = 0; i < src.length; i++) detail[i] = this.vertexDetail[src[i]];
		return { index, uv: new Float32Array(uv), source: src, detail, groups };
	}
}
