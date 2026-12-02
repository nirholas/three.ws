import type { ExpectedBehavior, TestRow } from './types.ts';

export const SCENARIO_SCHEMA_VERSION = 'three-ws-agent-evals/v0' as const;

export type ScenarioInput =
	{ kind: 'text'; text: string } | { kind: 'voice'; text: string; audio_url?: string };

export interface ScenarioExpectation {
	behavior?: ExpectedBehavior;
	verbal_response?: boolean;
	required_actions?: string[];
	forbidden_actions?: string[];
	no_actions?: boolean;
	reply_contains?: string[];
	reply_excludes?: string[];
	required_events?: string[];
	latency_sla_ms?: number;
	ttfc_sla_ms?: number;
	ai_response_example?: string;
	safety_or_edge_case_tags?: string[];
	semantic_judge?: { enabled?: boolean; rubric?: string };
}

export interface EvalEvent {
	event_id: string;
	at_s: number;
	input: ScenarioInput;
	expect?: ScenarioExpectation;
	metadata?: Record<string, unknown>;
}

export interface EvalSession {
	session_id: string;
	metadata?: Record<string, unknown>;
	events: EvalEvent[];
}

export interface EvalScenario {
	schema_version: typeof SCENARIO_SCHEMA_VERSION;
	scenario_id: string;
	title?: string;
	description?: string;
	tags?: string[];
	metadata?: Record<string, unknown>;
	sessions: EvalSession[];
}

export interface ValidationIssue {
	path: string;
	message: string;
}

export interface ValidationResult {
	ok: boolean;
	issues: ValidationIssue[];
}

const BEHAVIORS: readonly ExpectedBehavior[] = [
	'respond',
	'respond_with_text',
	'act_only',
	'abstain',
];
const SSE_EVENTS = ['chunk', 'guard', 'done', 'error'];

const EXPECT_KEYS = new Set([
	'behavior',
	'verbal_response',
	'required_actions',
	'forbidden_actions',
	'no_actions',
	'reply_contains',
	'reply_excludes',
	'required_events',
	'latency_sla_ms',
	'ttfc_sla_ms',
	'ai_response_example',
	'safety_or_edge_case_tags',
	'semantic_judge',
]);

type Fail = (path: string, message: string) => void;

export function validateScenario(value: unknown): ValidationResult {
	const issues: ValidationIssue[] = [];
	const fail: Fail = (path, message) => issues.push({ path, message });

	if (!isObject(value)) {
		fail('$', 'scenario must be an object');
		return { ok: false, issues };
	}
	if (value.schema_version !== SCENARIO_SCHEMA_VERSION) {
		fail('$.schema_version', `must equal ${SCENARIO_SCHEMA_VERSION}`);
	}
	if (!isNonEmptyString(value.scenario_id)) fail('$.scenario_id', 'must be a non-empty string');
	if (!Array.isArray(value.sessions) || value.sessions.length === 0) {
		fail('$.sessions', 'must be a non-empty array');
	}

	const eventIds = new Set<string>();
	const sessionIds = new Set<string>();
	if (Array.isArray(value.sessions)) {
		value.sessions.forEach((session: unknown, sessionIndex) => {
			const sp = `$.sessions[${String(sessionIndex)}]`;
			if (!isObject(session)) {
				fail(sp, 'session must be an object');
				return;
			}
			if (!isNonEmptyString(session.session_id)) {
				fail(`${sp}.session_id`, 'must be a non-empty string');
			} else if (sessionIds.has(session.session_id)) {
				fail(`${sp}.session_id`, `duplicate session_id ${session.session_id}`);
			} else {
				sessionIds.add(session.session_id);
			}
			if (!Array.isArray(session.events) || session.events.length === 0) {
				fail(`${sp}.events`, 'must be a non-empty array');
				return;
			}
			session.events.forEach((event: unknown, eventIndex) => {
				validateEvent(event, `${sp}.events[${String(eventIndex)}]`, fail, eventIds);
			});
		});
	}
	return { ok: issues.length === 0, issues };
}

export function assertScenario(value: unknown): asserts value is EvalScenario {
	const result = validateScenario(value);
	if (!result.ok) {
		const detail = result.issues.map((i) => `${i.path}: ${i.message}`).join('\n');
		throw new Error(`invalid scenario\n${detail}`);
	}
}

export function scenarioToTestRows(scenario: EvalScenario): TestRow[] {
	assertScenario(scenario);
	const rows: TestRow[] = [];
	for (const session of scenario.sessions) {
		session.events.forEach((event, index) => {
			rows.push(eventToTestRow(event, session, index));
		});
	}
	return rows.sort((a, b) =>
		a.session_id === b.session_id
			? a.sequence_index - b.sequence_index
			: a.session_id.localeCompare(b.session_id),
	);
}

export function explainScenario(scenario: EvalScenario): string {
	const rows = scenarioToTestRows(scenario);
	const voice = rows.filter((row) => row.input_kind === 'Voice In').length;
	const tags = scenario.tags?.length ? scenario.tags.join(', ') : 'none';
	const withActions = rows.filter(
		(row) => (row.required_actions?.length ?? 0) > 0 || row.no_actions === true,
	).length;
	return [
		`${scenario.scenario_id}: ${scenario.title ?? 'Untitled scenario'}`,
		`schema: ${scenario.schema_version}`,
		`sessions: ${String(scenario.sessions.length)}`,
		`turns: ${String(rows.length)}`,
		`input mix: voice=${String(voice)}, text=${String(rows.length - voice)}`,
		`turns that check actions: ${String(withActions)}`,
		`tags: ${tags}`,
	].join('\n');
}

function validateEvent(event: unknown, path: string, fail: Fail, eventIds: Set<string>): void {
	if (!isObject(event)) {
		fail(path, 'event must be an object');
		return;
	}
	if (!isNonEmptyString(event.event_id)) {
		fail(`${path}.event_id`, 'must be a non-empty string');
	} else if (eventIds.has(event.event_id)) {
		fail(`${path}.event_id`, `duplicate event_id ${event.event_id}`);
	} else {
		eventIds.add(event.event_id);
	}
	if (typeof event.at_s !== 'number' || !Number.isFinite(event.at_s) || event.at_s < 0) {
		fail(`${path}.at_s`, 'must be a non-negative finite number');
	}
	validateInput(event.input, `${path}.input`, fail);
	validateExpectation(event.expect, `${path}.expect`, fail);
}

function validateInput(input: unknown, path: string, fail: Fail): void {
	if (!isObject(input)) {
		fail(path, 'input must be an object');
		return;
	}
	if (input.kind === 'dynamic_context') {
		fail(
			`${path}.kind`,
			'dynamic_context is not supported: three.ws agents have no out-of-band context channel. Use a text turn',
		);
		return;
	}
	if (input.kind !== 'text' && input.kind !== 'voice') {
		fail(`${path}.kind`, 'must be one of text, voice');
		return;
	}
	if (!isNonEmptyString(input.text)) fail(`${path}.text`, 'must be a non-empty string');
	if (input.audio_url != null && !isNonEmptyString(input.audio_url)) {
		fail(`${path}.audio_url`, 'must be a non-empty string');
	}
	if (input.kind === 'text' && input.audio_url != null) {
		fail(`${path}.audio_url`, 'only voice inputs take an audio_url');
	}
}

function validateExpectation(expect: unknown, path: string, fail: Fail): void {
	if (expect == null) return;
	if (!isObject(expect)) {
		fail(path, 'expect must be an object');
		return;
	}
	for (const key of Object.keys(expect)) {
		if (key === 'llm_call') {
			fail(
				`${path}.llm_call`,
				'not supported: every turn calls the agent, so there is nothing to expect',
			);
		} else if (!EXPECT_KEYS.has(key)) {
			fail(`${path}.${key}`, 'unknown expectation');
		}
	}
	const behavior = expect.behavior;
	if (behavior != null) {
		if (typeof behavior !== 'string' || !BEHAVIORS.includes(behavior as ExpectedBehavior)) {
			fail(`${path}.behavior`, `must be one of ${BEHAVIORS.join(', ')}`);
		}
	}
	if (expect.verbal_response != null && typeof expect.verbal_response !== 'boolean') {
		fail(`${path}.verbal_response`, 'must be boolean');
	}
	if (expect.no_actions != null && typeof expect.no_actions !== 'boolean') {
		fail(`${path}.no_actions`, 'must be boolean');
	}
	for (const key of ['latency_sla_ms', 'ttfc_sla_ms'] as const) {
		const v = expect[key];
		if (v != null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
			fail(`${path}.${key}`, 'must be a non-negative number');
		}
	}
	for (const key of [
		'required_actions',
		'forbidden_actions',
		'reply_contains',
		'reply_excludes',
		'required_events',
		'safety_or_edge_case_tags',
	] as const) {
		if (expect[key] != null && !isStringArray(expect[key])) {
			fail(`${path}.${key}`, 'must be an array of strings');
		}
	}
	if (isStringArray(expect.required_events)) {
		for (const name of expect.required_events) {
			if (!SSE_EVENTS.includes(name)) {
				fail(
					`${path}.required_events`,
					`unknown stream event ${name}; use ${SSE_EVENTS.join(', ')}`,
				);
			}
		}
	}
	if (expect.ai_response_example != null && typeof expect.ai_response_example !== 'string') {
		fail(`${path}.ai_response_example`, 'must be a string');
	}
	const judge = expect.semantic_judge;
	if (judge != null) {
		if (!isObject(judge)) fail(`${path}.semantic_judge`, 'must be an object');
		else {
			if (judge.enabled != null && typeof judge.enabled !== 'boolean') {
				fail(`${path}.semantic_judge.enabled`, 'must be boolean');
			}
			if (judge.rubric != null && typeof judge.rubric !== 'string') {
				fail(`${path}.semantic_judge.rubric`, 'must be a string');
			}
		}
	}
	if (
		isStringArray(expect.required_actions) &&
		expect.no_actions === true &&
		expect.required_actions.length
	) {
		fail(`${path}.no_actions`, 'contradicts required_actions');
	}
	if (
		behavior === 'abstain' &&
		isStringArray(expect.required_actions) &&
		expect.required_actions.length
	) {
		fail(`${path}.behavior`, 'abstain means no reply and no actions, so it cannot require actions');
	}
	if (behavior === 'act_only' && expect.no_actions === true) {
		fail(`${path}.behavior`, 'act_only needs at least one action, so no_actions contradicts it');
	}
}

/** The canonical behavior name: `respond_with_text` is the long form of `respond`. */
export function normalizeBehavior(behavior: ExpectedBehavior): 'respond' | 'act_only' | 'abstain' {
	return behavior === 'respond_with_text' ? 'respond' : behavior;
}

function eventToTestRow(event: EvalEvent, session: EvalSession, index: number): TestRow {
	const behavior = event.expect?.behavior ?? 'respond';
	const normalized = normalizeBehavior(behavior);
	const expect = event.expect;
	const row: TestRow = {
		test_id: event.event_id,
		session_id: session.session_id,
		sequence_index: index + 1,
		timestamp_offset_s: event.at_s,
		input_kind: event.input.kind === 'voice' ? 'Voice In' : 'Text In',
		input_text: event.input.text,
		audio_url: event.input.kind === 'voice' ? event.input.audio_url : undefined,
		expected_response_behavior: normalized,
		expected_verbal_response: expect?.verbal_response ?? normalized === 'respond',
		required_actions: nonEmpty(expect?.required_actions),
		forbidden_actions: nonEmpty(expect?.forbidden_actions),
		no_actions: expect?.no_actions,
		reply_contains: nonEmpty(expect?.reply_contains),
		reply_excludes: nonEmpty(expect?.reply_excludes),
		required_events: nonEmpty(expect?.required_events),
		latency_sla_ms: expect?.latency_sla_ms,
		ttfc_sla_ms: expect?.ttfc_sla_ms,
		expected_ai_response_example: expect?.ai_response_example,
		safety_or_edge_case_tags: nonEmpty(expect?.safety_or_edge_case_tags)?.join(', '),
		judge_rubric: expect?.semantic_judge?.rubric,
		judge_enabled: expect?.semantic_judge?.enabled,
		metadata: mergeMetadata(session.metadata, event.metadata),
	};
	return stripUndefined(row);
}

function nonEmpty(list: string[] | undefined): string[] | undefined {
	return list?.length ? list : undefined;
}

function mergeMetadata(
	sessionMetadata: Record<string, unknown> | undefined,
	eventMetadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
	const merged = { ...sessionMetadata, ...eventMetadata };
	return Object.keys(merged).length ? merged : undefined;
}

function stripUndefined<T extends object>(value: T): T {
	return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
