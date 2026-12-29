import { classifyFailure } from '../analysis/classify.ts';
import { computeLatency, rowSla } from '../analysis/latency.ts';
import { checkStructure } from '../analysis/structure.ts';
import { ThreeWsClient, type ChatTurn } from '../client/threeWs.ts';
import type {
	PerRowResult,
	ReportPayload,
	RowObservation,
	RunConfig,
	TestRow,
} from '../core/types.ts';
import { judgeReply, shouldJudge } from './judge.ts';
import { runPool } from './pool.ts';
import { buildReport } from './report.ts';
import { playTurn } from './turn.ts';

export interface RunHooks {
	/** Called as each turn finishes, in completion order. */
	onRow?: (row: PerRowResult, done: number, total: number) => void;
	signal?: AbortSignal;
	client?: ThreeWsClient;
	/** Names the run in its report. Defaults to a timestamp. */
	runId?: string;
	agentName?: string;
}

/** Turns an observation into a graded row: structure, latency, SLA and the failure it amounts to. */
export function gradeObservation(
	row: TestRow,
	obs: RowObservation,
	config: RunConfig,
): PerRowResult {
	const structure = checkStructure(row, obs);
	const latency = computeLatency(obs.timestamps);
	const sla = rowSla(latency, row.input_kind, row, config.slaVoiceMs, config.slaTextMs);
	return {
		test_id: row.test_id,
		session_id: row.session_id,
		sequence_index: row.sequence_index,
		input_kind: row.input_kind,
		expected: {
			behavior: row.expected_response_behavior,
			verbal: row.expected_verbal_response,
			...(row.required_actions ? { required_actions: row.required_actions } : {}),
			...(row.forbidden_actions ? { forbidden_actions: row.forbidden_actions } : {}),
			...(row.no_actions === undefined ? {} : { no_actions: row.no_actions }),
			...(row.reply_contains ? { reply_contains: row.reply_contains } : {}),
			...(row.reply_excludes ? { reply_excludes: row.reply_excludes } : {}),
			...(row.required_events ? { events: row.required_events } : {}),
			...(row.expected_ai_response_example
				? { ai_response_example: row.expected_ai_response_example }
				: {}),
			...(row.safety_or_edge_case_tags ? { safety_tags: row.safety_or_edge_case_tags } : {}),
			input_text: row.input_text,
		},
		observed: {
			behavior: structure.observed_behavior,
			verbal: structure.observed_behavior === 'respond_with_text',
			actions: obs.actions,
			events: obs.events.map((event) => event.name),
			reply_text: obs.reply_text,
			...(obs.user_transcript === undefined ? {} : { user_transcript: obs.user_transcript }),
			guarded: obs.guarded,
		},
		retries: obs.retries,
		retry_wait_ms: obs.retry_wait_ms,
		structure_match: structure,
		timestamps: obs.timestamps,
		latency,
		sla_ms: sla.sla_ms,
		sla_pass: sla.sla_pass,
		judge: null,
		...(obs.model || obs.provider
			? { backend: { model: obs.model, provider: obs.provider, agent_id: '' } }
			: {}),
		...(obs.error ? { error: obs.error } : {}),
		failure_reason: classifyFailure(obs, structure, sla.sla_pass),
	};
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}

/**
 * Runs every turn of every session against the agent and builds the report. Sessions run in
 * parallel (up to `concurrency`); the turns of one session run in order, each held until its
 * `timestamp_offset_s` (scaled by `speedMultiplier`) has passed on the session's clock, with the
 * conversation so far sent as history.
 */
export async function runEvals(
	rows: readonly TestRow[],
	config: RunConfig,
	hooks: RunHooks = {},
): Promise<ReportPayload> {
	const client =
		hooks.client ?? new ThreeWsClient({ baseUrl: config.baseUrl, apiKey: config.apiKey });
	const sessions = new Map<string, TestRow[]>();
	for (const row of rows) {
		const list = sessions.get(row.session_id) ?? [];
		list.push(row);
		sessions.set(row.session_id, list);
	}
	const total = rows.length;
	const results: PerRowResult[] = [];
	const judgeAgent = config.judgeAgentId ?? config.agentId;
	let replyCounter = 0;

	const runSession = async (turns: TestRow[]): Promise<void> => {
		const ordered = [...turns].sort((a, b) => a.sequence_index - b.sequence_index);
		const history: ChatTurn[] = [];
		const started = performance.now();
		const origin = ordered[0]?.timestamp_offset_s ?? 0;
		for (const turn of ordered) {
			if (hooks.signal?.aborted) return;
			const due =
				((turn.timestamp_offset_s - origin) * 1000) / Math.max(config.speedMultiplier, 0.01);
			const wait = due - (performance.now() - started);
			if (wait > 0) await sleep(wait, hooks.signal);
			if (hooks.signal?.aborted) return;
			const obs = await playTurn(turn, history, client, config, hooks.signal);
			const graded = gradeObservation(turn, obs, config);
			if (graded.backend) graded.backend.agent_id = config.agentId;
			if (!obs.error) {
				history.push({ role: 'user', content: obs.user_transcript ?? turn.input_text });
				if (obs.reply_text.trim() !== '')
					history.push({ role: 'assistant', content: obs.reply_text });
			}
			if (obs.reply_text.trim() !== '' && !obs.error) {
				const replyIndex = replyCounter;
				replyCounter += 1;
				if (shouldJudge(turn, replyIndex, config.judgeEnabled, config.judgeEveryNth)) {
					try {
						graded.judge = await judgeReply(client, judgeAgent, turn, graded, hooks.signal);
					} catch (err) {
						graded.judge_error = err instanceof Error ? err.message : String(err);
					}
				}
			}
			results.push(graded);
			hooks.onRow?.(graded, results.length, total);
		}
	};

	await runPool([...sessions.values()], config.concurrency, runSession, {
		staggerMs: config.staggerMs,
		signal: hooks.signal,
	});

	const ordered = results.sort((a, b) =>
		a.session_id === b.session_id
			? a.sequence_index - b.sequence_index
			: a.session_id.localeCompare(b.session_id),
	);
	const timestamp = new Date().toISOString();
	return buildReport(ordered, config, {
		runId: hooks.runId ?? `run-${timestamp.replace(/[-:.TZ]/g, '').slice(0, 14)}`,
		timestamp,
		agentName: hooks.agentName,
		canceled: hooks.signal?.aborted === true,
	});
}
