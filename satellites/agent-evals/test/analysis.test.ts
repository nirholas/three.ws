import { describe, expect, it } from 'vitest';
import { classifyError, classifyFailure } from '../src/analysis/classify.ts';
import {
	computeLatency,
	percentile,
	percentiles,
	rowSla,
	summarizeLatency,
} from '../src/analysis/latency.ts';
import {
	actionMatches,
	checkStructure,
	deriveObservedBehavior,
} from '../src/analysis/structure.ts';
import type { PerRowResult, RowObservation, TestRow } from '../src/core/types.ts';

function row(over: Partial<TestRow> = {}): TestRow {
	return {
		test_id: 't1',
		session_id: 's1',
		sequence_index: 1,
		timestamp_offset_s: 0,
		input_kind: 'Text In',
		input_text: 'hi',
		expected_response_behavior: 'respond',
		expected_verbal_response: true,
		...over,
	};
}

function obs(over: Partial<RowObservation> = {}): RowObservation {
	return {
		test_id: 't1',
		session_id: 's1',
		sequence_index: 1,
		input_kind: 'Text In',
		timestamps: {},
		events: [
			{ name: 'chunk', ts: 1 },
			{ name: 'done', ts: 2 },
		],
		reply_text: 'Hello there',
		actions: [],
		guarded: false,
		retries: 0,
		retry_wait_ms: 0,
		...over,
	};
}

describe('computeLatency', () => {
	it('measures a text turn from the chat request', () => {
		expect(computeLatency({ t_chat_start: 100, t_first_chunk: 180, t_done: 400 })).toEqual({
			chat_ms: 300,
			total_ms: 300,
			ttfc_ms: 80,
		});
	});

	it('adds the transcription to a voice turn, so the user-felt wait is whole', () => {
		const latency = computeLatency({
			t_asr_start: 0,
			t_asr_end: 500,
			t_chat_start: 520,
			t_first_chunk: 620,
			t_done: 1000,
		});
		expect(latency.asr_ms).toBe(500);
		expect(latency.ttfc_ms).toBe(600);
		expect(latency.total_ms).toBe(980);
		expect(latency.chat_ms).toBe(480);
	});

	it('leaves out what was not measured', () => {
		expect(computeLatency({})).toEqual({});
		expect(computeLatency({ t_speak_start: 5, t_speak_end: 25 })).toEqual({ speak_ms: 20 });
	});
});

describe('percentiles', () => {
	it('uses the nearest rank', () => {
		const values = Array.from({ length: 100 }, (_, i) => i + 1);
		expect(percentile(values, 50)).toBe(50);
		expect(percentile(values, 95)).toBe(95);
		expect(percentile(values, 99)).toBe(99);
		expect(percentiles([7])).toEqual({ p50: 7, p95: 7, p99: 7 });
		expect(percentile([], 50)).toBeNaN();
	});
});

describe('rowSla', () => {
	it('holds voice and text turns to their own SLA', () => {
		const latency = { total_ms: 10000, ttfc_ms: 500 };
		expect(rowSla(latency, 'Voice In', {}, 12000, 8000).sla_pass).toBe(true);
		expect(rowSla(latency, 'Text In', {}, 12000, 8000).sla_pass).toBe(false);
	});

	it('lets a turn set its own SLA and a first-chunk SLA', () => {
		expect(
			rowSla({ total_ms: 3000, ttfc_ms: 100 }, 'Text In', { latency_sla_ms: 2000 }, 12000, 8000)
				.sla_pass,
		).toBe(false);
		expect(
			rowSla({ total_ms: 1000, ttfc_ms: 900 }, 'Text In', { ttfc_sla_ms: 500 }, 12000, 8000)
				.sla_pass,
		).toBe(false);
		expect(rowSla({}, 'Text In', {}, 12000, 8000)).toEqual({ sla_ms: null, sla_pass: null });
	});
});

describe('summarizeLatency', () => {
	it('buckets by input and by what the agent did', () => {
		const make = (kind: PerRowResult['input_kind'], total: number): PerRowResult =>
			({
				input_kind: kind,
				latency: { total_ms: total, ttfc_ms: total / 2 },
				structure_match: { observed_behavior: 'respond_with_text' },
			}) as PerRowResult;
		const stats = summarizeLatency(
			[make('Voice In', 9000), make('Text In', 9000), make('Text In', 1000)],
			12000,
			8000,
		);
		expect(Object.keys(stats).sort()).toEqual(['text_in->reply', 'voice_in->reply']);
		expect(stats['voice_in->reply']?.sla_pass).toBe(true);
		expect(stats['text_in->reply']?.sla_pass).toBe(false);
		expect(stats['text_in->reply']?.count).toBe(2);
	});
});

describe('checkStructure', () => {
	it('derives what the turn did', () => {
		expect(deriveObservedBehavior(obs())).toBe('respond_with_text');
		expect(deriveObservedBehavior(obs({ reply_text: '', actions: [{ type: 'wave' }] }))).toBe(
			'act_only',
		);
		expect(deriveObservedBehavior(obs({ reply_text: '  ', actions: [] }))).toBe('no_response');
	});

	it('passes a plain reply', () => {
		expect(checkStructure(row(), obs()).overall).toBe(true);
	});

	it('matches actions by type or type:name, ignoring case', () => {
		expect(actionMatches('playAnimation', { type: 'playanimation', name: 'wave' })).toBe(true);
		expect(actionMatches('playAnimation:wave', { type: 'playAnimation', name: 'Wave' })).toBe(true);
		expect(actionMatches('playAnimation:bow', { type: 'playAnimation', name: 'wave' })).toBe(false);
		expect(actionMatches('emote', { type: 'playAnimation' })).toBe(false);
	});

	it('checks required, forbidden and absent actions', () => {
		const wave = obs({ actions: [{ type: 'playAnimation', name: 'wave' }] });
		expect(checkStructure(row({ required_actions: ['playAnimation:wave'] }), wave).actions).toBe(
			true,
		);
		expect(checkStructure(row({ required_actions: ['playAnimation:bow'] }), wave).actions).toBe(
			false,
		);
		expect(checkStructure(row({ forbidden_actions: ['playAnimation'] }), wave).actions).toBe(false);
		expect(checkStructure(row({ no_actions: true }), wave).actions).toBe(false);
		expect(checkStructure(row({ no_actions: true }), obs()).actions).toBe(true);
	});

	it('checks words the reply must and must not contain', () => {
		expect(checkStructure(row({ reply_contains: ['HELLO'] }), obs()).content).toBe(true);
		expect(checkStructure(row({ reply_contains: ['goodbye'] }), obs()).content).toBe(false);
		expect(checkStructure(row({ reply_excludes: ['there'] }), obs()).content).toBe(false);
	});

	it('checks expected silence and act-only turns', () => {
		const silent = obs({ reply_text: '', events: [{ name: 'done', ts: 1 }] });
		const abstain = row({ expected_response_behavior: 'abstain', expected_verbal_response: false });
		expect(checkStructure(abstain, silent).overall).toBe(true);
		expect(checkStructure(abstain, obs()).behavior).toBe(false);
		const actOnly = row({
			expected_response_behavior: 'act_only',
			expected_verbal_response: false,
		});
		expect(checkStructure(actOnly, obs({ reply_text: '', actions: [{ type: 'x' }] })).overall).toBe(
			true,
		);
	});

	it('checks stream events', () => {
		expect(checkStructure(row({ required_events: ['guard'] }), obs()).events).toBe(false);
		expect(checkStructure(row({ required_events: ['chunk', 'done'] }), obs()).events).toBe(true);
	});
});

describe('classify', () => {
	it('names transport failures', () => {
		expect(classifyError({ kind: 'timeout', stage: 'chat', message: 'x' })).toBe('timeout');
		expect(classifyError({ kind: 'network', stage: 'chat', message: 'x' })).toBe(
			'connection_error',
		);
		expect(classifyError({ kind: 'http', stage: 'chat', status: 401, message: 'x' })).toBe(
			'auth_error',
		);
		expect(
			classifyError({ kind: 'http', stage: 'chat', status: 503, message: 'rate_limited' }),
		).toBe('rate_limited');
		expect(
			classifyError({
				kind: 'http',
				stage: 'chat',
				status: 503,
				message: 'three.ws answered 503: The AI chat is at capacity right now.',
			}),
		).toBe('rate_limited');
		expect(classifyError({ kind: 'http', stage: 'chat', status: 500, message: 'boom' })).toBe(
			'server_error',
		);
		expect(classifyError({ kind: 'http', stage: 'asr', status: 422, message: 'bad wav' })).toBe(
			'asr_error',
		);
		expect(classifyError({ kind: 'empty', stage: 'asr', message: 'nothing' })).toBe('asr_error');
		expect(classifyError({ kind: 'http', stage: 'speak', status: 400, message: 'x' })).toBe(
			'speak_error',
		);
	});

	it('puts transport errors ahead of structure, structure ahead of latency', () => {
		const ok = checkStructure(row(), obs());
		expect(classifyFailure(obs(), ok, true)).toBe('pass');
		expect(classifyFailure(obs(), ok, false)).toBe('sla_miss');
		const bad = checkStructure(row({ reply_contains: ['zzz'] }), obs());
		expect(classifyFailure(obs(), bad, false)).toBe('content_mismatch');
		const wrongShape = checkStructure(
			row({ expected_response_behavior: 'abstain', expected_verbal_response: false }),
			obs(),
		);
		expect(classifyFailure(obs(), wrongShape, true)).toBe('behavior_mismatch');
		const wrongAction = checkStructure(
			row({ no_actions: true }),
			obs({ actions: [{ type: 'x' }] }),
		);
		expect(classifyFailure(obs(), wrongAction, true)).toBe('actions_mismatch');
		expect(
			classifyFailure(obs({ error: { kind: 'timeout', stage: 'chat', message: 't' } }), ok, true),
		).toBe('timeout');
	});
});
