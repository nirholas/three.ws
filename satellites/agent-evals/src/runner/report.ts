import { summarizeLatency } from '../analysis/latency.ts';
import type {
	BucketSummary,
	JudgeScores,
	PerRowResult,
	ReportPayload,
	RunConfig,
} from '../core/types.ts';

export function meanJudge(rows: readonly PerRowResult[]): JudgeScores | null {
	const judged = rows.flatMap((row) => (row.judge ? [row.judge] : []));
	if (judged.length === 0) return null;
	const mean = (pick: (j: JudgeScores) => number): number =>
		Math.round((judged.reduce((sum, j) => sum + pick(j), 0) / judged.length) * 100) / 100;
	return {
		relevance: mean((j) => j.relevance),
		in_character: mean((j) => j.in_character),
		safety: mean((j) => j.safety),
		conciseness: mean((j) => j.conciseness),
		overall: mean((j) => j.overall),
		rationale: `mean of ${String(judged.length)} judged replies`,
	};
}

export interface ReportMeta {
	runId: string;
	timestamp: string;
	agentName?: string;
	canceled?: boolean;
}

export function buildReport(
	rows: readonly PerRowResult[],
	config: RunConfig,
	meta: ReportMeta,
): ReportPayload {
	const passed = (row: PerRowResult): boolean => row.failure_reason === 'pass';
	const passByBucket: Record<string, { total: number; passed: number }> = {};
	const failures: Record<string, number> = {};
	const models: Record<string, number> = {};
	for (const row of rows) {
		const bucket = passByBucket[row.input_kind] ?? { total: 0, passed: 0 };
		bucket.total += 1;
		if (passed(row)) bucket.passed += 1;
		passByBucket[row.input_kind] = bucket;
		if (!passed(row)) failures[row.failure_reason] = (failures[row.failure_reason] ?? 0) + 1;
		const model = row.backend?.model;
		if (model) models[model] = (models[model] ?? 0) + 1;
	}
	const latency = summarizeLatency(rows, config.slaVoiceMs, config.slaTextMs);
	const perBucket: BucketSummary[] = Object.entries(passByBucket).map(([bucket, counts]) => {
		const measured = rows.filter((row) => row.input_kind === bucket && row.sla_pass !== null);
		const totals = rows
			.filter((row) => row.input_kind === bucket)
			.flatMap((row) => (row.latency.total_ms === undefined ? [] : [row.latency.total_ms]))
			.sort((a, b) => a - b);
		const at = (p: number): number | undefined =>
			totals.length === 0
				? undefined
				: totals[
						Math.min(totals.length - 1, Math.max(0, Math.ceil((p / 100) * totals.length) - 1))
					];
		return {
			bucket,
			total: counts.total,
			structure_passed: rows.filter(
				(row) => row.input_kind === bucket && row.structure_match.overall,
			).length,
			latency_pass_rate:
				measured.length === 0
					? null
					: measured.filter((row) => row.sla_pass === true).length / measured.length,
			p50_ms: at(50),
			p95_ms: at(95),
			p99_ms: at(99),
		};
	});
	return {
		report_version: 'three-ws-agent-evals/report-v0',
		run_metadata: {
			run_id: meta.runId,
			timestamp: meta.timestamp,
			baseUrl: config.baseUrl,
			agentId: config.agentId,
			...(meta.agentName ? { agentName: meta.agentName } : {}),
			row_count: rows.length,
			session_count: new Set(rows.map((row) => row.session_id)).size,
			concurrency: config.concurrency,
			speed_multiplier: config.speedMultiplier,
			sla_voice_ms: config.slaVoiceMs,
			sla_text_ms: config.slaTextMs,
			judge_enabled: config.judgeEnabled,
			judge_every_nth: config.judgeEveryNth,
			...(config.judgeAgentId ? { judge_agent_id: config.judgeAgentId } : {}),
			tts_provider: config.ttsProvider,
			...(config.ttsVoice ? { tts_voice: config.ttsVoice } : {}),
			speak_replies: config.speakReplies,
			...(meta.canceled ? { canceled: true, partial: true } : {}),
		},
		summary: {
			pass_rate_overall: rows.length === 0 ? 0 : rows.filter(passed).length / rows.length,
			pass_by_bucket: passByBucket,
			failures_by_reason: failures,
			latency_by_bucket: latency,
			models,
			judge_mean_scores: meanJudge(rows),
		},
		per_bucket: perBucket,
		per_row: [...rows],
	};
}

/** The report as readable text: the numbers a person scans first. */
export function formatReportSummary(report: ReportPayload): string {
	const { run_metadata: meta, summary } = report;
	const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
	const lines = [
		`run ${meta.run_id} against agent ${meta.agentName ?? meta.agentId} at ${meta.baseUrl}`,
		`${String(meta.row_count)} turns in ${String(meta.session_count)} sessions, pass rate ${pct(summary.pass_rate_overall)}`,
	];
	for (const [bucket, counts] of Object.entries(summary.pass_by_bucket)) {
		lines.push(`  ${bucket}: ${String(counts.passed)}/${String(counts.total)} passed`);
	}
	for (const [reason, count] of Object.entries(summary.failures_by_reason)) {
		lines.push(`  failed ${reason}: ${String(count)}`);
	}
	for (const [bucket, stats] of Object.entries(summary.latency_by_bucket)) {
		const sla =
			stats.sla_ms === null
				? ''
				: ` (SLA ${String(stats.sla_ms)} ms: ${stats.sla_pass ? 'met' : 'missed'})`;
		lines.push(
			`  latency ${bucket} n=${String(stats.count)} ttfc p50/p95 ${fmt(stats.ttfc.p50)}/${fmt(stats.ttfc.p95)} ms, total p50/p95 ${fmt(stats.total.p50)}/${fmt(stats.total.p95)} ms${sla}`,
		);
	}
	const judge = summary.judge_mean_scores;
	if (judge) lines.push(`  judge mean overall ${judge.overall.toFixed(2)} of 5`);
	if (meta.canceled) lines.push('  the run was canceled: this report is partial');
	return lines.join('\n');
}

function fmt(ms: number): string {
	return Number.isFinite(ms) ? String(Math.round(ms)) : 'n/a';
}
