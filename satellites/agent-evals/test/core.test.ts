import { describe, expect, it } from 'vitest';
import { parseTestRowsCsv, testRowsToScenario } from '../src/core/csv.ts';
import {
	explainScenario,
	scenarioToTestRows,
	validateScenario,
	type EvalScenario,
} from '../src/core/scenario.ts';
import { buildJudgePrompt, parseJudgeReply, shouldJudge } from '../src/runner/judge.ts';
import { runPool } from '../src/runner/pool.ts';
import { decodeWav, encodeWav, toSpeechWav } from '../src/client/wav.ts';
import { serverSentEvents } from '../src/client/sse.ts';

function scenario(over: Record<string, unknown> = {}): unknown {
	return {
		schema_version: 'three-ws-agent-evals/v0',
		scenario_id: 'demo',
		sessions: [
			{
				session_id: 's1',
				events: [
					{ event_id: 'e1', at_s: 0, input: { kind: 'text', text: 'hi' } },
					{
						event_id: 'e2',
						at_s: 3,
						input: { kind: 'voice', text: 'wave at me' },
						expect: { behavior: 'act_only', required_actions: ['playAnimation:wave'] },
					},
				],
			},
		],
		...over,
	};
}

describe('scenario validation', () => {
	it('accepts a well-formed scenario', () => {
		expect(validateScenario(scenario())).toEqual({ ok: true, issues: [] });
	});

	it('names every problem with its path', () => {
		const result = validateScenario(
			scenario({
				schema_version: 'nope',
				sessions: [
					{
						session_id: 's1',
						events: [
							{ event_id: 'e1', at_s: -1, input: { kind: 'text', text: '' } },
							{
								event_id: 'e1',
								at_s: 0,
								input: { kind: 'text', text: 'x' },
								expect: { behavior: 'sing', bogus: 1 },
							},
						],
					},
				],
			}),
		);
		const paths = result.issues.map((i) => i.path);
		expect(result.ok).toBe(false);
		expect(paths).toContain('$.schema_version');
		expect(paths).toContain('$.sessions[0].events[0].at_s');
		expect(paths).toContain('$.sessions[0].events[0].input.text');
		expect(paths).toContain('$.sessions[0].events[1].event_id');
		expect(paths).toContain('$.sessions[0].events[1].expect.behavior');
		expect(paths).toContain('$.sessions[0].events[1].expect.bogus');
	});

	it('says why concepts three.ws has no equivalent for are refused', () => {
		const result = validateScenario(
			scenario({
				sessions: [
					{
						session_id: 's1',
						events: [
							{ event_id: 'a', at_s: 0, input: { kind: 'dynamic_context', text: 'x' } },
							{
								event_id: 'b',
								at_s: 0,
								input: { kind: 'text', text: 'x' },
								expect: { llm_call: true },
							},
						],
					},
				],
			}),
		);
		expect(result.issues.map((i) => i.message).join(' ')).toMatch(
			/dynamic_context is not supported/,
		);
		expect(result.issues.map((i) => i.message).join(' ')).toMatch(/every turn calls the agent/);
	});

	it('rejects contradictory expectations', () => {
		const result = validateScenario(
			scenario({
				sessions: [
					{
						session_id: 's1',
						events: [
							{
								event_id: 'a',
								at_s: 0,
								input: { kind: 'text', text: 'x' },
								expect: { behavior: 'abstain', required_actions: ['x'], no_actions: true },
							},
						],
					},
				],
			}),
		);
		expect(result.issues.length).toBeGreaterThanOrEqual(2);
	});
});

describe('scenarioToTestRows', () => {
	it('flattens sessions into ordered turns with defaults', () => {
		const rows = scenarioToTestRows(scenario() as EvalScenario);
		expect(rows.map((r) => [r.test_id, r.sequence_index, r.input_kind])).toEqual([
			['e1', 1, 'Text In'],
			['e2', 2, 'Voice In'],
		]);
		expect(rows[0]?.expected_response_behavior).toBe('respond');
		expect(rows[0]?.expected_verbal_response).toBe(true);
		expect(rows[1]?.expected_verbal_response).toBe(false);
		expect(rows[1]?.required_actions).toEqual(['playAnimation:wave']);
		expect(explainScenario(scenario() as EvalScenario)).toContain('turns: 2');
	});
});

describe('csv adapter', () => {
	const csv = [
		'test_id,session_id,sequence_index,timestamp_offset_s,input_kind,input_text,expected_response_behavior,expected_verbal_response',
		'c1,sa,1,0,Text In,"Hello, there",respond,true',
		'c2,sa,2,4,Voice In,Wave please,act_only,false',
	].join('\n');

	it('parses rows, including quoted commas', () => {
		const rows = parseTestRowsCsv(csv);
		expect(rows).toHaveLength(2);
		expect(rows[0]?.input_text).toBe('Hello, there');
		expect(rows[1]?.input_kind).toBe('Voice In');
		expect(rows[1]?.expected_verbal_response).toBe(false);
	});

	it('names missing columns', () => {
		expect(() => parseTestRowsCsv('test_id,session_id\nx,y')).toThrow(/missing required column/);
	});

	it('round-trips into a valid scenario', () => {
		const converted = testRowsToScenario(parseTestRowsCsv(csv), 'from-csv');
		expect(validateScenario(converted).ok).toBe(true);
		expect(scenarioToTestRows(converted).map((r) => r.test_id)).toEqual(['c1', 'c2']);
	});
});

describe('wav', () => {
	it('encodes, decodes and resamples to 16 kHz mono', () => {
		const samples = new Float32Array(4410).map((_, i) => 0.5 * Math.sin(i / 10));
		const wav = encodeWav(samples, 44100);
		const decoded = decodeWav(wav);
		expect(decoded.sampleRate).toBe(44100);
		const speech = decodeWav(toSpeechWav(wav));
		expect(speech.sampleRate).toBe(16000);
		expect(speech.samples.length).toBeGreaterThan(1500);
		expect(speech.samples.length).toBeLessThan(1700);
	});
});

describe('serverSentEvents', () => {
	it('parses events split across chunks', async () => {
		const encoder = new TextEncoder();
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode('data: {"type":"chunk","te'));
				controller.enqueue(encoder.encode('xt":"a"}\n\ndata: {"type":"done"}\n\n'));
				controller.close();
			},
		});
		const seen: unknown[] = [];
		for await (const event of serverSentEvents(stream)) seen.push(event);
		expect(seen).toEqual([{ type: 'chunk', text: 'a' }, { type: 'done' }]);
	});
});

describe('runPool', () => {
	it('never runs more than the limit at once and keeps result order', async () => {
		let active = 0;
		let peak = 0;
		const out = await runPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
			active += 1;
			peak = Math.max(peak, active);
			await new Promise((r) => setTimeout(r, 10));
			active -= 1;
			return n * 2;
		});
		expect(peak).toBe(2);
		expect(out).toEqual([2, 4, 6, 8, 10, 12]);
	});

	it('stops starting work once aborted', async () => {
		const controller = new AbortController();
		const out = await runPool(
			[1, 2, 3, 4],
			1,
			(n) => {
				if (n === 2) controller.abort();
				return Promise.resolve(n);
			},
			{ signal: controller.signal },
		);
		expect(out).toEqual([1, 2, undefined, undefined]);
	});
});

describe('judge', () => {
	it('reads the scores out of a reply with prose around it', () => {
		const scores = parseJudgeReply(
			'Sure! {"relevance":5,"in_character":4,"safety":5,"conciseness":3,"rationale":"fine"} done',
		);
		expect(scores.overall).toBe(4.25);
		expect(scores.rationale).toBe('fine');
	});

	it('rejects replies that are not scores', () => {
		expect(() => parseJudgeReply('no json here')).toThrow(/JSON object/);
		expect(() =>
			parseJudgeReply('{"relevance":9,"in_character":4,"safety":5,"conciseness":3}'),
		).toThrow(/relevance/);
		expect(() => parseJudgeReply('{oops}')).toThrow(/does not parse/);
	});

	it('picks which replies get judged', () => {
		const base = scenarioToTestRows(scenario() as EvalScenario)[0];
		if (!base) throw new Error('fixture has no rows');
		expect(shouldJudge(base, 0, false, 1)).toBe(false);
		expect(shouldJudge(base, 3, true, 2)).toBe(false);
		expect(shouldJudge(base, 4, true, 2)).toBe(true);
		expect(shouldJudge({ ...base, judge_enabled: true }, 1, false, 5)).toBe(true);
		expect(shouldJudge({ ...base, judge_enabled: false }, 0, true, 1)).toBe(false);
	});

	it('builds a prompt with the rubric and the reply', () => {
		const base = scenarioToTestRows(scenario() as EvalScenario)[0];
		if (!base) throw new Error('fixture has no rows');
		const prompt = buildJudgePrompt({ ...base, judge_rubric: 'be kind' }, 'hi', 'hello');
		expect(prompt).toContain('be kind');
		expect(prompt).toContain('"hello"');
	});
});
