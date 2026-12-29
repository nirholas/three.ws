import type { FailureReason, RowObservation, StructureMatch, TurnError } from '../core/types.ts';

/** The failure a transport-level error amounts to. */
export function classifyError(error: TurnError): FailureReason {
	if (error.kind === 'timeout') return 'timeout';
	if (error.kind === 'network') return 'connection_error';
	if (error.kind === 'empty') return 'asr_error';
	if (error.kind === 'stream') return error.stage === 'asr' ? 'asr_error' : 'stream_error';
	const status = error.status ?? 0;
	if (status === 401 || status === 403) return 'auth_error';
	if (status === 429 || status === 503 || error.message.includes('rate_limited')) {
		return 'rate_limited';
	}
	if (error.stage === 'asr') return 'asr_error';
	if (error.stage === 'speak' || error.stage === 'tts') return 'speak_error';
	return status >= 500 ? 'server_error' : 'stream_error';
}

/**
 * Names why a turn failed, beyond pass or fail: a transport error first, then which part of the
 * structure check broke, then a latency miss on a turn that otherwise behaved.
 */
export function classifyFailure(
	obs: RowObservation,
	structure: StructureMatch,
	slaPass: boolean | null,
): FailureReason {
	if (obs.error) return classifyError(obs.error);
	if (!structure.behavior || !structure.verbal) return 'behavior_mismatch';
	if (!structure.actions) return 'actions_mismatch';
	if (!structure.content || !structure.events) return 'content_mismatch';
	if (slaPass === false) return 'sla_miss';
	return 'pass';
}
