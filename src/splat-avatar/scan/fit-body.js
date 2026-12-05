// The CPU-heavy half of the scan rig, with no DOM: skeleton fit, proxy fit,
// per-splat binding and the proxy GLB. Runs in a Web Worker in the browser
// (fit.worker.js) and directly in Node for the tests.

import { Bone, BufferAttribute, BufferGeometry, Matrix4, Quaternion, Skeleton, SkinnedMesh } from 'three';
import { computeSplatBindingFromMesh } from '../binding.js';
import { fitSkeleton, captureMatrix } from './skeleton-fit.js';
import { transferToBind, poseToCapture, fitProxyToSplats, unposeToBind, vertexNormals } from './proxy-fit.js';
import { buildProxyGlb } from './proxy-glb.js';
import { quantile } from './geometry.js';

/** three.js SkinnedMesh of the proxy, posed in the capture pose (what the binding projects onto). */
export function proxySkinnedMesh(tpl, fit, bindPositions) {
	const n = tpl.names.length;
	const bones = tpl.names.map((name) => Object.assign(new Bone(), { name }));
	for (let j = 0; j < n; j++) {
		const p = tpl.parent[j];
		const t = fit.bindLocal[j];
		bones[j].position.set(t[0], t[1], t[2]);
		if (p >= 0) bones[p].add(bones[j]);
		bones[j].quaternion.copy(localQuaternion(fit, tpl, j));
	}
	const inverses = fit.bindWorld.map((w) => new Matrix4().makeTranslation(-w[0], -w[1], -w[2]));
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(bindPositions, 3));
	geometry.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from(tpl.skinJoints), 4));
	geometry.setAttribute('skinWeight', new BufferAttribute(Float32Array.from(tpl.skinWeights), 4));
	geometry.setIndex(new BufferAttribute(tpl.index, 1));
	const mesh = new SkinnedMesh(geometry);
	const root = bones[tpl.parent.findIndex((p) => p < 0)];
	mesh.add(root);
	mesh.bind(new Skeleton(bones, inverses), new Matrix4());
	mesh.updateMatrixWorld(true);
	return { mesh, bones, root };
}

/**
 * @param {object} p
 * @param {ReturnType<import('./template.js').parseTemplate>} p.tpl
 * @param {Record<string, number[]>} p.landmarks canonical frame
 * @param {Float32Array} p.centers kept splat centres, canonical frame, payload order
 * @param {number} p.height subject height (canonical units)
 * @param {(step: string) => void} [p.onStep]
 */
export function fitBody({ tpl, landmarks, centers, height, onStep = () => {} }) {
	onStep('skeleton');
	const fit = fitSkeleton(tpl, landmarks);

	onStep('proxy');
	const bind0 = transferToBind(tpl, fit);
	const posed0 = poseToCapture(tpl, fit, bind0);
	const proxy = fitProxyToSplats(posed0, tpl.index, centers, { height });
	const bindPositions = unposeToBind(tpl, fit, proxy.positions);
	const normals = vertexNormals(bindPositions, tpl.index);

	onStep('binding');
	const { mesh } = proxySkinnedMesh(tpl, fit, bindPositions);
	const binding = computeSplatBindingFromMesh(centers, mesh, { source: 'triangle-barycentric' });
	mesh.geometry.dispose();
	const near = height * 0.04;
	let within = 0;
	for (let i = 0; i < binding.distance.length; i++) if (binding.distance[i] <= near) within++;

	const restMatrices = new Float32Array(tpl.names.length * 16);
	for (let j = 0; j < tpl.names.length; j++) restMatrices.set(captureMatrix(fit, j), j * 16);
	const proxyGlb = buildProxyGlb({ tpl, fit, positions: bindPositions, normals });

	return {
		proxyGlb,
		joints: binding.joints,
		weights: binding.weights,
		restMatrices,
		fit: {
			scale: fit.scale,
			meanResidual: fit.meanResidual,
			residuals: fit.residuals,
			boneScale: fit.boneScale,
		},
		proxy: { coverage: proxy.coverage, meanAbsOffset: proxy.meanAbsOffset, maxOffset: proxy.maxOffset },
		binding: {
			within: within / Math.max(1, binding.distance.length),
			medianDistance: quantile(Array.from(binding.distance), 0.5),
			p95Distance: quantile(Array.from(binding.distance), 0.95),
		},
	};
}

/** A joint's capture-pose local rotation: parentWorld^T * world. */
export function localQuaternion(fit, tpl, j) {
	const p = tpl.parent[j];
	const Wp = p >= 0 ? fit.captureRot[p] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	const W = fit.captureRot[j];
	const L = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Wp[0][r] * W[0][c] + Wp[1][r] * W[1][c] + Wp[2][r] * W[2][c]));
	const m = new Matrix4().set(L[0][0], L[0][1], L[0][2], 0, L[1][0], L[1][1], L[1][2], 0, L[2][0], L[2][1], L[2][2], 0, 0, 0, 0, 1);
	return new Quaternion().setFromRotationMatrix(m);
}
