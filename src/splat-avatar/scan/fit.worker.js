// Runs fitBody (skeleton fit, proxy fit, per-splat binding, proxy GLB) off the
// main thread. The template is fetched once per worker and reused.

import { loadTemplate } from './template.js';
import { fitBody } from './fit-body.js';

let template = null;

self.onmessage = async (event) => {
	const { id, landmarks, centers, height, templateUrl } = event.data;
	try {
		template ||= loadTemplate(templateUrl);
		const tpl = await template;
		const result = fitBody({ tpl, landmarks, centers, height, onStep: (step) => self.postMessage({ id, step }) });
		self.postMessage({ id, result }, [result.proxyGlb, result.joints.buffer, result.weights.buffer, result.restMatrices.buffer]);
	} catch (err) {
		self.postMessage({ id, error: { message: err?.message || String(err), code: err?.code || null } });
	}
};
