// Head Studio worker: downloads the GNM Head pack once, then evaluates the
// model off the main thread so sliders stay smooth while a dense identity
// (253 blendshapes over 17,821 vertices) is recomputed.
//
// Messages in : { type: 'init', url } | { type: 'compute', id, mode, settings }
// Messages out: { type: 'progress', loaded, total }
//               { type: 'ready', topology, info }
//               { type: 'result', id, positions, normals, ms, rotations, translation }
//               { type: 'error', id?, message }

import { loadGnmAsset } from '../gnm/asset.js';
import { GnmHead } from '../gnm/model.js';
import { GnmSampler } from '../gnm/sampler.js';
import { modelInputs } from './params.js';

let head = null;
let sampler = null;

async function init(url) {
	const asset = await loadGnmAsset({
		url,
		onProgress: (loaded, total) => self.postMessage({ type: 'progress', loaded, total }),
	});
	head = new GnmHead(asset);
	sampler = new GnmSampler(asset);
	const topology = head.renderTopology();
	self.postMessage(
		{
			type: 'ready',
			topology,
			info: {
				vertices: head.numVertices,
				triangles: asset.header.counts.triangles,
				identity: head.identityDim,
				expression: head.expressionDim,
				model: asset.header.model,
				quantization: asset.header.quantization,
				vertexDetail: asset.header.vertexDetail,
			},
		},
		[topology.index.buffer, topology.uv.buffer, topology.source.buffer, topology.detail.buffer],
	);
}

function compute({ id, mode, settings }) {
	const t0 = performance.now();
	const inputs = modelInputs(mode, settings, head, sampler);
	const positions = head.evaluate(inputs);
	const normals = head.computeNormals(positions);
	const ms = performance.now() - t0;
	self.postMessage(
		{
			type: 'result',
			id,
			positions,
			normals,
			ms,
			rotations: Array.from(inputs.rotations),
			translation: Array.from(inputs.translation),
		},
		[positions.buffer, normals.buffer],
	);
}

self.onmessage = async (event) => {
	const msg = event.data;
	try {
		if (msg.type === 'init') await init(msg.url);
		else if (msg.type === 'compute') compute(msg);
	} catch (err) {
		self.postMessage({ type: 'error', id: msg.id, message: err && err.message ? err.message : String(err) });
	}
};
