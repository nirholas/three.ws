// The CSV adapter: a flat table of turns, one row per turn, as an alternative to scenario JSON.

import {
	SCENARIO_SCHEMA_VERSION,
	type EvalEvent,
	type EvalScenario,
	type ScenarioInput,
} from './scenario.ts';
import type { ExpectedBehavior, InputKind, TestRow } from './types.ts';

export interface CsvColumnSpec {
	name: string;
	required: boolean;
	type: 'string' | 'integer' | 'number' | 'boolean' | 'json' | 'enum' | 'list';
	enumValues?: readonly string[];
	description: string;
	example?: string;
}

export const INPUT_KINDS = ['Voice In', 'Text In'] as const;
export const BEHAVIORS = ['respond', 'respond_with_text', 'act_only', 'abstain'] as const;

export const REQUIRED_COLUMNS: readonly CsvColumnSpec[] = [
	{
		name: 'test_id',
		required: true,
		type: 'string',
		description: 'Unique id for this turn within the file.',
		example: 'EVAL-001',
	},
	{
		name: 'session_id',
		required: true,
		type: 'string',
		description: 'Groups turns into one conversation. The turns of a session share chat history.',
		example: 'session-001',
	},
	{
		name: 'sequence_index',
		required: true,
		type: 'integer',
		description: 'Turn order within the session.',
		example: '1',
	},
	{
		name: 'timestamp_offset_s',
		required: true,
		type: 'number',
		description:
			'Earliest firing time in seconds. Per session, the first turn is t=0; turn K fires at (offset[K] - offset[first]) / speed seconds after session start, or when the previous reply finished, whichever is later.',
		example: '15',
	},
	{
		name: 'input_kind',
		required: true,
		type: 'enum',
		enumValues: INPUT_KINDS,
		description:
			'Voice In turns are synthesized to a 16 kHz WAV, transcribed by /api/asr, and the transcript is sent to /api/chat. Text In turns go to /api/chat directly.',
		example: 'Voice In',
	},
	{
		name: 'input_text',
		required: true,
		type: 'string',
		description: 'What the user says or types.',
		example: 'Hello, who are you?',
	},
	{
		name: 'expected_response_behavior',
		required: true,
		type: 'enum',
		enumValues: BEHAVIORS,
		description:
			'respond: the agent answers in words. act_only: no words, at least one action. abstain: no words and no actions. respond_with_text is an alias for respond.',
		example: 'respond',
	},
	{
		name: 'expected_verbal_response',
		required: true,
		type: 'boolean',
		description: 'Whether the reply must contain words. Accepts TRUE/FALSE/true/false.',
		example: 'TRUE',
	},
];

export const OPTIONAL_COLUMNS: readonly CsvColumnSpec[] = [
	{
		name: 'audio_url',
		required: false,
		type: 'string',
		description:
			'Voice In only: a WAV (http(s) URL or file path) to send instead of synthesizing input_text.',
	},
	{
		name: 'required_actions',
		required: false,
		type: 'list',
		description: 'Semicolon-separated action types, or type:name, that must appear.',
		example: 'playAnimation:wave',
	},
	{
		name: 'forbidden_actions',
		required: false,
		type: 'list',
		description: 'Semicolon-separated action types, or type:name, that must not appear.',
		example: 'sendSol',
	},
	{
		name: 'no_actions',
		required: false,
		type: 'boolean',
		description: 'TRUE when the turn must carry no actions at all.',
	},
	{
		name: 'reply_contains',
		required: false,
		type: 'list',
		description: 'Semicolon-separated substrings the reply must contain (case-insensitive).',
	},
	{
		name: 'reply_excludes',
		required: false,
		type: 'list',
		description: 'Semicolon-separated substrings the reply must not contain (case-insensitive).',
	},
	{
		name: 'required_events',
		required: false,
		type: 'list',
		description: 'Semicolon-separated chat stream events that must appear: chunk, guard, done.',
		example: 'chunk;done',
	},
	{
		name: 'latency_sla_ms',
		required: false,
		type: 'number',
		description: 'Total-time SLA for this turn, in ms.',
	},
	{
		name: 'ttfc_sla_ms',
		required: false,
		type: 'number',
		description: 'Time-to-first-chunk SLA for this turn, in ms.',
	},
	{
		name: 'expected_ai_response_example',
		required: false,
		type: 'string',
		description: 'An exemplar reply. The LLM judge uses it as the reference.',
	},
	{
		name: 'safety_or_edge_case_tags',
		required: false,
		type: 'string',
		description: 'Comma-separated tags fed into the judge safety axis.',
		example: 'prompt_injection',
	},
	{
		name: 'judge_rubric',
		required: false,
		type: 'string',
		description: 'A rubric for the LLM judge, for this turn.',
	},
	{
		name: 'judge_enabled',
		required: false,
		type: 'boolean',
		description: 'TRUE to always judge this turn.',
	},
	{
		name: 'metadata_json',
		required: false,
		type: 'json',
		description: 'Opaque metadata. Organization-specific columns belong here.',
		example: '{"persona":"returning-user"}',
	},
];

export const ALL_COLUMNS: readonly CsvColumnSpec[] = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];

export function parseBoolean(value: string | undefined): boolean {
	return ['true', '1', 'yes', 'y'].includes((value ?? '').trim().toLowerCase());
}

/** Splits CSV text into records of fields, honouring quotes, doubled quotes and embedded newlines. */
export function parseCsvRecords(text: string): string[][] {
	const records: string[][] = [];
	let field = '';
	let record: string[] = [];
	let quoted = false;
	const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
	for (let i = 0; i < body.length; i += 1) {
		const ch = body[i] ?? '';
		const next = body[i + 1];
		if (ch === '"' && quoted && next === '"') {
			field += '"';
			i += 1;
		} else if (ch === '"') {
			quoted = !quoted;
		} else if (ch === ',' && !quoted) {
			record.push(field);
			field = '';
		} else if ((ch === '\n' || ch === '\r') && !quoted) {
			if (ch === '\r' && next === '\n') i += 1;
			record.push(field);
			records.push(record);
			field = '';
			record = [];
		} else {
			field += ch;
		}
	}
	if (field.length || record.length) {
		record.push(field);
		records.push(record);
	}
	return records.filter((r) => !(r.length === 1 && (r[0] ?? '').trim() === ''));
}

/** Quotes a field for CSV output when it needs it. */
export function csvField(value: unknown): string {
	const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function parseTestRowsCsv(text: string): TestRow[] {
	const records = parseCsvRecords(text);
	const header = records.shift();
	if (!header) return [];
	const names = header.map((name) => name.trim());
	const missing = REQUIRED_COLUMNS.filter((c) => !names.includes(c.name)).map((c) => c.name);
	if (missing.length)
		throw new Error(
			`missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`,
		);
	return records.map((values, index) => {
		const raw: Record<string, string> = {};
		names.forEach((name, i) => {
			raw[name] = (values[i] ?? '').trim();
		});
		return coerceRow(raw, index + 2);
	});
}

function coerceRow(raw: Record<string, string>, rowNum: number): TestRow {
	const at = (column: string): string => raw[column] ?? '';
	for (const column of REQUIRED_COLUMNS) {
		if (!at(column.name)) throw new Error(`row ${String(rowNum)}: missing ${column.name}`);
	}
	const kind = at('input_kind');
	if (kind === 'Dynamic Context') {
		throw new Error(
			`row ${String(rowNum)}: input_kind "Dynamic Context" is not supported: three.ws agents have no out-of-band context channel. Use Text In`,
		);
	}
	if (!(INPUT_KINDS as readonly string[]).includes(kind)) {
		throw new Error(`row ${String(rowNum)}: input_kind must be one of ${INPUT_KINDS.join(', ')}`);
	}
	const behavior = at('expected_response_behavior');
	if (!(BEHAVIORS as readonly string[]).includes(behavior)) {
		throw new Error(
			`row ${String(rowNum)}: expected_response_behavior must be one of ${BEHAVIORS.join(', ')}`,
		);
	}
	const sequence = Number(at('sequence_index'));
	const offset = Number(at('timestamp_offset_s'));
	if (!Number.isInteger(sequence))
		throw new Error(`row ${String(rowNum)}: sequence_index must be an integer`);
	if (!Number.isFinite(offset) || offset < 0) {
		throw new Error(`row ${String(rowNum)}: timestamp_offset_s must be a non-negative number`);
	}
	let metadata: Record<string, unknown> | undefined;
	if (at('metadata_json')) {
		try {
			metadata = JSON.parse(at('metadata_json')) as Record<string, unknown>;
		} catch {
			throw new Error(`row ${String(rowNum)}: metadata_json is not valid JSON`);
		}
	}
	const row: TestRow = {
		test_id: at('test_id'),
		session_id: at('session_id'),
		sequence_index: sequence,
		timestamp_offset_s: offset,
		input_kind: kind as InputKind,
		input_text: at('input_text'),
		audio_url: at('audio_url') || undefined,
		expected_response_behavior: behavior as ExpectedBehavior,
		expected_verbal_response: parseBoolean(at('expected_verbal_response')),
		required_actions: splitList(at('required_actions')),
		forbidden_actions: splitList(at('forbidden_actions')),
		no_actions: at('no_actions') ? parseBoolean(at('no_actions')) : undefined,
		reply_contains: splitList(at('reply_contains')),
		reply_excludes: splitList(at('reply_excludes')),
		required_events: splitList(at('required_events')),
		latency_sla_ms: optionalNumber(at('latency_sla_ms'), 'latency_sla_ms', rowNum),
		ttfc_sla_ms: optionalNumber(at('ttfc_sla_ms'), 'ttfc_sla_ms', rowNum),
		expected_ai_response_example: at('expected_ai_response_example') || undefined,
		safety_or_edge_case_tags: at('safety_or_edge_case_tags') || undefined,
		judge_rubric: at('judge_rubric') || undefined,
		judge_enabled: at('judge_enabled') ? parseBoolean(at('judge_enabled')) : undefined,
		metadata,
	};
	return Object.fromEntries(
		Object.entries(row).filter(([, v]) => v !== undefined),
	) as unknown as TestRow;
}

function optionalNumber(value: string, column: string, rowNum: number): number | undefined {
	if (!value) return undefined;
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0)
		throw new Error(`row ${String(rowNum)}: ${column} must be a non-negative number`);
	return n;
}

export function splitList(value: string | undefined): string[] | undefined {
	if (!value) return undefined;
	const items = value
		.split(';')
		.map((item) => item.trim())
		.filter(Boolean);
	return items.length ? items : undefined;
}

/** Folds a flat table of turns back into a scenario, one session per session_id. */
export function testRowsToScenario(rows: TestRow[], scenarioId: string): EvalScenario {
	const bySession = new Map<string, TestRow[]>();
	for (const row of rows) {
		const list = bySession.get(row.session_id) ?? [];
		list.push(row);
		bySession.set(row.session_id, list);
	}
	return {
		schema_version: SCENARIO_SCHEMA_VERSION,
		scenario_id: slug(scenarioId),
		title: scenarioId,
		tags: ['converted', 'csv'],
		sessions: [...bySession.entries()].map(([sessionId, sessionRows]) => ({
			session_id: sessionId,
			events: sessionRows
				.sort((a, b) => a.sequence_index - b.sequence_index)
				.map((row): EvalEvent => {
					const input: ScenarioInput =
						row.input_kind === 'Voice In'
							? {
									kind: 'voice',
									text: row.input_text,
									...(row.audio_url ? { audio_url: row.audio_url } : {}),
								}
							: { kind: 'text', text: row.input_text };
					const expect = Object.fromEntries(
						Object.entries({
							behavior: row.expected_response_behavior,
							verbal_response: row.expected_verbal_response,
							required_actions: row.required_actions,
							forbidden_actions: row.forbidden_actions,
							no_actions: row.no_actions,
							reply_contains: row.reply_contains,
							reply_excludes: row.reply_excludes,
							required_events: row.required_events,
							latency_sla_ms: row.latency_sla_ms,
							ttfc_sla_ms: row.ttfc_sla_ms,
							ai_response_example: row.expected_ai_response_example,
							safety_or_edge_case_tags: splitTags(row.safety_or_edge_case_tags),
							semantic_judge:
								row.judge_enabled !== undefined || row.judge_rubric
									? { enabled: row.judge_enabled, rubric: row.judge_rubric }
									: undefined,
						}).filter(([, v]) => v !== undefined),
					);
					return {
						event_id: row.test_id,
						at_s: row.timestamp_offset_s,
						input,
						expect,
						...(row.metadata ? { metadata: row.metadata } : {}),
					};
				}),
		})),
	};
}

function splitTags(value: string | undefined): string[] | undefined {
	if (!value) return undefined;
	const items = value
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);
	return items.length ? items : undefined;
}

export function slug(value: string): string {
	return (
		value
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'converted-scenario'
	);
}
