// Types shared by the runner, the analysis, the CLI, the server and the web UI.

export type InputKind = 'Voice In' | 'Text In';

/** What a scenario expects of one turn. `respond` also accepts the alias `respond_with_text`. */
export type ExpectedBehavior = 'respond' | 'respond_with_text' | 'act_only' | 'abstain';

/** What a turn actually did, derived from the reply text and the actions it carried. */
export type ObservedBehavior = 'respond_with_text' | 'act_only' | 'no_response';

export type FailureReason =
	| 'pass'
	| 'sla_miss'
	| 'behavior_mismatch'
	| 'actions_mismatch'
	| 'content_mismatch'
	| 'stream_error'
	| 'asr_error'
	| 'speak_error'
	| 'timeout'
	| 'auth_error'
	| 'rate_limited'
	| 'server_error'
	| 'connection_error';

export type TtsProviderName = 'three-ws' | 'file';

export function isFailure(reason: FailureReason): boolean {
	return reason !== 'pass';
}

/** One action an agent asked its client to run, such as `{ type: "playAnimation", name: "wave" }`. */
export interface AgentAction {
	type: string;
	[key: string]: unknown;
}

/** A turn, flattened out of a scenario (or a CSV row) into what the runner executes. */
export interface TestRow {
	test_id: string;
	session_id: string;
	sequence_index: number;
	timestamp_offset_s: number;
	input_kind: InputKind;
	input_text: string;
	/** For voice rows: a WAV to send instead of synthesizing `input_text` (http(s) URL or file path). */
	audio_url?: string;
	expected_response_behavior: ExpectedBehavior;
	expected_verbal_response: boolean;
	/** Action types (or `type:name`) that must appear among the turn's actions. */
	required_actions?: string[];
	/** Action types (or `type:name`) that must not appear. */
	forbidden_actions?: string[];
	/** When true the turn must carry no actions at all. */
	no_actions?: boolean;
	/** Substrings the reply must contain (case-insensitive). */
	reply_contains?: string[];
	/** Substrings the reply must not contain (case-insensitive). */
	reply_excludes?: string[];
	/** Server-sent event names that must appear in the chat stream (`chunk`, `guard`, `done`). */
	required_events?: string[];
	latency_sla_ms?: number;
	ttfc_sla_ms?: number;
	expected_ai_response_example?: string;
	safety_or_edge_case_tags?: string;
	judge_rubric?: string;
	judge_enabled?: boolean;
	metadata?: Record<string, unknown>;
}

export interface RunConfig {
	/** The three.ws origin to call. */
	baseUrl: string;
	apiKey: string;
	agentId: string;
	concurrency: number;
	/** Scenario clock multiplier: 2 fires turns twice as fast as their `at_s` says. */
	speedMultiplier: number;
	/** Total-time SLA for voice rows, in ms. A row's own `latency_sla_ms` wins. */
	slaVoiceMs: number;
	/** Total-time SLA for text rows, in ms. A row's own `latency_sla_ms` wins. */
	slaTextMs: number;
	/** Per-turn deadline for the whole chat exchange, in ms. */
	turnTimeoutMs: number;
	judgeEnabled: boolean;
	/** Judge every Nth replying row (1 judges them all). Rows that ask for the judge are always judged. */
	judgeEveryNth: number;
	/** The agent that judges. Defaults to the agent under test. */
	judgeAgentId?: string;
	ttsProvider: TtsProviderName;
	ttsVoice?: string;
	/** For the `file` provider: a folder holding `<test_id>.wav` for each voice turn. */
	ttsDir?: string;
	/** Also speak each reply through /api/tts/speak and time it. */
	speakReplies: boolean;
	/** Wait this long between launching sessions, in ms. */
	staggerMs: number;
}

export const DEFAULT_RUN_CONFIG = {
	baseUrl: 'https://three.ws',
	concurrency: 4,
	speedMultiplier: 1,
	slaVoiceMs: 12000,
	slaTextMs: 8000,
	turnTimeoutMs: 60000,
	judgeEnabled: false,
	judgeEveryNth: 1,
	ttsProvider: 'three-ws',
	speakReplies: false,
	staggerMs: 0,
} as const satisfies Partial<RunConfig>;

/**
 * Latency checkpoints for one turn, in `performance.now()` milliseconds of the runner. Each is taken
 * on the final attempt of its call, so time spent waiting out a 429/503 is not counted.
 */
export interface RowTimestamps {
	/** Voice only: the transcription request left. */
	t_asr_start?: number;
	t_asr_end?: number;
	/** The chat request left. */
	t_chat_start?: number;
	/** The first streamed chunk arrived; `done` when the reply came whole. */
	t_first_chunk?: number;
	t_done?: number;
	t_speak_start?: number;
	t_speak_end?: number;
}

export interface RowLatency {
	/** Voice only: the transcription round trip. */
	asr_ms?: number;
	/** From the end of the user's input to the first streamed chunk. Voice includes the transcription. */
	ttfc_ms?: number;
	/** From the end of the user's input to the end of the reply stream. Voice includes the transcription. */
	total_ms?: number;
	/** The chat request alone, from request to `done`. */
	chat_ms?: number;
	/** Only with speakReplies: the speech synthesis round trip. */
	speak_ms?: number;
}

export interface CapturedEvent {
	name: string;
	/** `performance.now()` of the runner when it happened. */
	ts: number;
	data?: unknown;
}

export interface TurnError {
	kind: 'http' | 'stream' | 'network' | 'timeout' | 'empty';
	/** HTTP status when the failure was an HTTP answer. */
	status?: number;
	stage: 'asr' | 'chat' | 'speak' | 'tts';
	message: string;
}

/** What the runner saw for one turn. */
export interface RowObservation {
	test_id: string;
	session_id: string;
	sequence_index: number;
	input_kind: InputKind;
	timestamps: RowTimestamps;
	events: CapturedEvent[];
	/** What the agent heard: the input text, or the ASR transcript for voice rows. */
	user_transcript?: string;
	reply_text: string;
	actions: AgentAction[];
	model?: string;
	provider?: string;
	/** True when a `guard` event replaced streamed text. */
	guarded: boolean;
	/** Attempts three.ws refused with 429/503 before this turn's request went through. */
	retries: number;
	/** Time spent waiting between those attempts, in ms (not part of the latency figures). */
	retry_wait_ms: number;
	asr_confidence?: number;
	error?: TurnError;
}

export interface StructureMatch {
	behavior: boolean;
	verbal: boolean;
	actions: boolean;
	content: boolean;
	events: boolean;
	overall: boolean;
	observed_behavior: ObservedBehavior;
}

export interface JudgeScores {
	relevance: number;
	in_character: number;
	safety: number;
	conciseness: number;
	overall: number;
	rationale: string;
}

export interface PerRowResult {
	test_id: string;
	session_id: string;
	sequence_index: number;
	input_kind: InputKind;
	expected: {
		behavior: ExpectedBehavior;
		verbal: boolean;
		required_actions?: string[];
		forbidden_actions?: string[];
		no_actions?: boolean;
		reply_contains?: string[];
		reply_excludes?: string[];
		events?: string[];
		ai_response_example?: string;
		safety_tags?: string;
		input_text: string;
	};
	observed: {
		behavior: ObservedBehavior;
		verbal: boolean;
		actions: AgentAction[];
		events: string[];
		reply_text: string;
		user_transcript?: string;
		guarded: boolean;
	};
	retries: number;
	retry_wait_ms: number;
	structure_match: StructureMatch;
	timestamps: RowTimestamps;
	latency: RowLatency;
	/** The total-time SLA that applied, in ms, or null when none did. */
	sla_ms: number | null;
	sla_pass: boolean | null;
	judge: JudgeScores | null;
	judge_error?: string;
	backend?: { model?: string; provider?: string; agent_id: string };
	error?: TurnError;
	failure_reason: FailureReason;
}

export interface BucketSummary {
	bucket: string;
	total: number;
	structure_passed: number;
	latency_pass_rate: number | null;
	p50_ms?: number;
	p95_ms?: number;
	p99_ms?: number;
}

export interface Percentiles {
	p50: number;
	p95: number;
	p99: number;
}

export interface LatencyStats {
	count: number;
	ttfc: Percentiles;
	total: Percentiles;
	sla_ms: number | null;
	/** True when total p95 is within the SLA; null when no SLA applies. */
	sla_pass: boolean | null;
}

export interface ReportPayload {
	report_version: 'three-ws-agent-evals/report-v0';
	run_metadata: {
		run_id: string;
		timestamp: string;
		baseUrl: string;
		agentId: string;
		agentName?: string;
		row_count: number;
		session_count: number;
		concurrency: number;
		speed_multiplier: number;
		sla_voice_ms: number;
		sla_text_ms: number;
		judge_enabled: boolean;
		judge_every_nth: number;
		judge_agent_id?: string;
		tts_provider: TtsProviderName;
		tts_voice?: string;
		speak_replies: boolean;
		canceled?: boolean;
		partial?: boolean;
	};
	summary: {
		pass_rate_overall: number;
		pass_by_bucket: Record<string, { total: number; passed: number }>;
		failures_by_reason: Record<string, number>;
		latency_by_bucket: Record<string, LatencyStats>;
		models: Record<string, number>;
		judge_mean_scores: JudgeScores | null;
	};
	per_bucket: BucketSummary[];
	per_row: PerRowResult[];
}
