// Lane ids for the generic provider labels in the Forge event counters.
//
// Generation events (api/_lib/forge-events.js) are keyed by the backend id the
// job ran on. Two of those keys are provider names, not lanes:
//   nvidia  the hosted TRELLIS lane on NVIDIA's cloud functions, which
//           /api/nvidia/stats has always reported as `trellis_nvcf`
//           (NVIDIA_LANES: trellis_nvcf.jobBackend === 'nvidia').
//   gcp     the selfie avatar reconstruction pipeline
//           (registerReconstructionCreation in api/_lib/forge-store.js), which
//           records an event only when a reconstruction succeeds.
// The stored keys stay as they are (routing, the forge_creations backend
// column and older readers all use them); this map only names them in reports.

export const LANE_ID_FOR_BACKEND = Object.freeze({
	nvidia: 'trellis_nvcf',
	gcp: 'avatar_reconstruction',
});

// Lanes whose counters only ever see one outcome, so a rate over them means
// nothing. Reconstruction failures are recorded in avatar_regen_jobs, never in
// the Forge counters.
const SUCCESS_ONLY = Object.freeze({
	avatar_reconstruction: 'only successful reconstructions are recorded here; failures live in avatar_regen_jobs, so no success rate is given',
});

export function laneIdForBackend(backend) {
	return LANE_ID_FOR_BACKEND[backend] || backend;
}

/**
 * Re-key a `by_backend` counter map by lane id. Each entry keeps its counts and
 * names the stored key it came from.
 */
export function metricsByLane(byBackend) {
	if (!byBackend || typeof byBackend !== 'object') return {};
	const out = {};
	for (const [backend, counts] of Object.entries(byBackend)) {
		const id = laneIdForBackend(backend);
		const entry = { ...(counts && typeof counts === 'object' ? counts : { total: counts }), recorded_as: backend };
		if (SUCCESS_ONLY[id]) {
			entry.successes_only = true;
			entry.note = SUCCESS_ONLY[id];
			delete entry.success_rate;
		}
		out[id] = entry;
	}
	return out;
}
