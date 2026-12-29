// Runs fitBody (skeleton fit, proxy fit, per-splat binding, proxy GLB) off the
// main thread.

import { loadTemplate } from './template.js';
import { fitBody } from './fit-body.js';

self.onmessage = async (event) => {
	const { landmarks, centers, height, templateUrl } = event.data;
	try {
		const tpl = await loadTemplate(templateUrl);
		const result = fitBody({ tpl, landmarks, centers, height, onStep: (step) => self.postMessage({ step }) });
		self.postMessage({ result }, [result.proxyGlb, result.joints.buffer, result.weights.buffer, result.restMatrices.buffer]);
	} catch (err) {
		self.postMessage({ error: { message: err?.message || String(err), code: err?.code || null } });
	}
};
