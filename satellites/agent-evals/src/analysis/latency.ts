import type {
	LatencyStats,
	PerRowResult,
	Percentiles,
	RowLatency,
	RowTimestamps,
} from '../core/types.ts';

/**
 * Latency for one turn, measured from the end of the user's input. Voice turns include the
 * transcription; time spent waiting out a 429/503 is not counted, because each checkpoint is taken
 * on the final attempt of its call.
 */
export function computeLatency(ts: RowTimestamps): RowLatency {
	const out: RowLatency = {};
	if (ts.t_asr_start != null && ts.t_asr_end != null && ts.t_asr_end >= ts.t_asr_start) {
		out.asr_ms = ts.t_asr_end - ts.t_asr_start;
	}
	if (ts.t_chat_start != null && ts.t_done != null && ts.t_done >= ts.t_chat_start) {
		out.chat_ms = ts.t_done - ts.t_chat_start;
		out.total_ms = (out.asr_ms ?? 0) + out.chat_ms;
	}
	if (ts.t_chat_start != null && ts.t_first_chunk != null && ts.t_first_chunk >= ts.t_chat_start) {
		out.ttfc_ms = (out.asr_ms ?? 0) + (ts.t_first_chunk - ts.t_chat_start);
	}
	if (ts.t_speak_start != null && ts.t_speak_end != null && ts.t_speak_end >= ts.t_speak_start) {
		out.speak_ms = ts.t_speak_end - ts.t_speak_start;
	}
	return out;
}

/** The nearest-rank percentile of an ascending list. */
export function percentile(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) return NaN;
	const rank = Math.ceil((p / 100) * sorted.length);
	return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))] ?? NaN;
}

export function percentiles(values: readonly number[]): Percentiles {
	const sorted = [...values].sort((a, b) => a - b);
	return { p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99) };
}

/** The latency bucket of a turn: how it came in and what the agent did with it. */
export function ioBucket(row: PerRowResult): string {
	const input = row.input_kind === 'Voice In' ? 'voice_in' : 'text_in';
	const out =
		row.structure_match.observed_behavior === 'respond_with_text'
			? 'reply'
			: row.structure_match.observed_behavior === 'act_only'
				? 'actions'
				: 'silent';
	return `${input}->${out}`;
}

/** The SLA a bucket is held to: voice buckets and text buckets each have their own. */
export function pickSla(bucket: string, voiceMs: number, textMs: number): number {
	return bucket.startsWith('voice_in') ? voiceMs : textMs;
}

export function summarizeLatency(
	rows: readonly PerRowResult[],
	slaVoiceMs: number,
	slaTextMs: number,
): Record<string, LatencyStats> {
	const groups = new Map<string, { ttfc: number[]; total: number[] }>();
	for (const row of rows) {
		if (row.latency.total_ms == null) continue;
		const key = ioBucket(row);
		const group = groups.get(key) ?? { ttfc: [], total: [] };
		group.total.push(row.latency.total_ms);
		if (row.latency.ttfc_ms != null) group.ttfc.push(row.latency.ttfc_ms);
		groups.set(key, group);
	}
	const out: Record<string, LatencyStats> = {};
	for (const [key, group] of groups) {
		const sla = pickSla(key, slaVoiceMs, slaTextMs);
		const total = percentiles(group.total);
		out[key] = {
			count: group.total.length,
			ttfc: percentiles(group.ttfc),
			total,
			sla_ms: sla,
			sla_pass: total.p95 <= sla,
		};
	}
	return out;
}

/** Whether a turn met its SLA: its own `latency_sla_ms` and `ttfc_sla_ms`, else the run's default. */
export function rowSla(
	latency: RowLatency,
	inputKind: PerRowResult['input_kind'],
	row: { latency_sla_ms?: number; ttfc_sla_ms?: number },
	slaVoiceMs: number,
	slaTextMs: number,
): { sla_ms: number | null; sla_pass: boolean | null } {
	if (latency.total_ms == null) return { sla_ms: null, sla_pass: null };
	const sla = row.latency_sla_ms ?? (inputKind === 'Voice In' ? slaVoiceMs : slaTextMs);
	const totalOk = latency.total_ms <= sla;
	const ttfcOk =
		row.ttfc_sla_ms == null || latency.ttfc_ms == null ? true : latency.ttfc_ms <= row.ttfc_sla_ms;
	return { sla_ms: sla, sla_pass: totalOk && ttfcOk };
}
