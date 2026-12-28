// The provider the Forge editing endpoints call: the self-hosted worker for a
// mode when one is connected (api/_providers/gcp.js), else the free ZeroGPU
// Space lane for it (api/_providers/hf-tools.js). Same contract as either, so
// a handler swaps `createRegenProvider()` for `createEditProvider()` and keeps
// its logic: supportsMode, submit, status.
//
// The worker wins whenever it is there: it has no daily quota. A job id says
// which lane owns it (Space jobs start with "hft_"), so status() needs no state.
//
// createEditProvider() throws exactly when there is nothing to call at all, the
// same "not configured" signal createRegenProvider() gave callers before.
//
// `workerDown` sends new jobs past the worker to the Space lane, for a caller
// that knows the worker is unreachable (api/_lib/rig-provider.js). Jobs already
// on the worker are still polled there.

import { createRegenProvider as createGcpProvider } from '../_providers/gcp.js';
import { createHfToolProvider, isHfToolJob } from '../_providers/hf-tools.js';

export function createEditProvider({ workerDown = false } = {}) {
	let gcp = null;
	try {
		gcp = createGcpProvider();
	} catch {
		gcp = null;
	}
	const hf = createHfToolProvider();
	if (!gcp && !hf.hasAnyMode()) {
		throw new Error('GCP_RECONSTRUCTION_KEY env var is required for the gcp provider');
	}
	const laneFor = (mode) => (!workerDown && gcp?.supportsMode(mode) ? 'worker' : hf.supportsMode(mode) ? 'space' : null);

	return {
		laneFor,
		supportsMode: (mode) => laneFor(mode) !== null,
		hasAnyMode: () => Boolean(gcp?.hasAnyMode?.()) || hf.hasAnyMode(),
		supportsMultiview: () => Boolean(gcp?.supportsMultiview?.()),

		submit(request) {
			const lane = laneFor(request?.mode);
			if (lane === 'worker') return gcp.submit(request);
			if (lane === 'space') return hf.submit(request);
			return Promise.reject(
				Object.assign(new Error(`no worker or free lane for mode "${request?.mode}"`), { code: 'mode_unconfigured', status: 501 }),
			);
		},

		status(extJobId) {
			if (isHfToolJob(extJobId)) return hf.status(extJobId);
			if (gcp) return gcp.status(extJobId);
			return Promise.resolve({ status: 'failed', error: 'the worker that ran this job is no longer configured' });
		},
	};
}

export { isHfToolJob };
