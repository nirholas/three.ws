import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreeWsClient, ThreeWsError } from '../src/client/threeWs.ts';
import { scenarioToTestRows, type EvalScenario } from '../src/core/scenario.ts';
import { DEFAULT_RUN_CONFIG, type RunConfig } from '../src/core/types.ts';
import { runEvals } from '../src/runner/run.ts';
import { playTurn } from '../src/runner/turn.ts';
import { startFakeThreeWs, type FakeThreeWs } from './fakeServer.ts';

let server: FakeThreeWs;

beforeEach(async () => {
	server = await startFakeThreeWs();
});

afterEach(async () => {
	await server.close();
});

function config(over: Partial<RunConfig> = {}): RunConfig {
	return {
		...DEFAULT_RUN_CONFIG,
		baseUrl: server.url,
		apiKey: 'test-key',
		agentId: 'agent-1',
		...over,
	};
}

const demo: EvalScenario = {
	schema_version: 'three-ws-agent-evals/v0',
	scenario_id: 'demo',
	sessions: [
		{
			session_id: 'a',
			events: [
				{
					event_id: 'a1',
					at_s: 0,
					input: { kind: 'text', text: 'hello world' },
					expect: { reply_contains: ['hello world'] },
				},
				{
					event_id: 'a2',
					at_s: 0,
					input: { kind: 'voice', text: 'spoken line' },
					expect: { reply_contains: ['recording'] },
				},
			],
		},
		{
			session_id: 'b',
			events: [
				{
					event_id: 'b1',
					at_s: 0,
					input: { kind: 'text', text: 'wave' },
					expect: { reply_contains: ['nothing like this'] },
				},
			],
		},
	],
};

describe('ThreeWsClient', () => {
	it('sends the key and the history, and reads the stream', async () => {
		const client = new ThreeWsClient({ baseUrl: server.url, apiKey: 'k1' });
		const result = await client.chat({
			message: 'one two three',
			agentId: 'agent-1',
			history: [{ role: 'user', content: 'earlier' }],
		});
		expect(result.text).toBe('You said: one two three');
		expect(result.model).toBe('fixture-model');
		expect(result.events.map((e) => e.name)).toEqual([
			'chunk',
			'chunk',
			'chunk',
			'chunk',
			'chunk',
			'done',
		]);
		expect(result.tFirstChunk).toBeLessThanOrEqual(result.tDone);
		const sent = server.seen.find((s) => s.path === '/api/chat');
		expect(sent?.auth).toBe('Bearer k1');
		expect(JSON.parse(sent?.body ?? '{}')).toMatchObject({
			agentId: 'agent-1',
			history: [{ content: 'earlier' }],
		});
	});

	it('waits out a 503 and does not count the wait as latency', async () => {
		server.failChatTimes = 2;
		const client = new ThreeWsClient({
			baseUrl: server.url,
			apiKey: 'k1',
			sleep: () => Promise.resolve(),
		});
		const result = await client.chat({ message: 'hi', agentId: 'agent-1', history: [] });
		expect(result.retries).toBe(2);
		expect(result.tRequest).toBeGreaterThan(0);
	});

	it('gives up with a typed error when the refusals do not stop', async () => {
		server.failChatTimes = 99;
		const client = new ThreeWsClient({
			baseUrl: server.url,
			apiKey: 'k1',
			maxRetries: 1,
			sleep: () => Promise.resolve(),
		});
		await expect(
			client.chat({ message: 'hi', agentId: 'agent-1', history: [] }),
		).rejects.toMatchObject({
			kind: 'http',
			status: 503,
		});
	});

	it('records the refusals it waited out on a turn that still failed', async () => {
		server.failChatTimes = 99;
		const client = new ThreeWsClient({
			baseUrl: server.url,
			apiKey: 'k1',
			maxRetries: 2,
			sleep: () => Promise.resolve(),
		});
		const [row] = scenarioToTestRows(demo);
		if (!row) throw new Error('fixture has no rows');
		const obs = await playTurn(row, [], client, config());
		expect(obs.error?.status).toBe(503);
		expect(obs.retries).toBe(2);
	});

	it('reports a connection that cannot be made', async () => {
		const client = new ThreeWsClient({ baseUrl: 'http://127.0.0.1:1', apiKey: 'k1' });
		const failure: unknown = await client.listAgents().catch((err: unknown) => err);
		expect(failure).toBeInstanceOf(ThreeWsError);
		expect((failure as ThreeWsError).kind).toBe('network');
	});

	it('lists agents', async () => {
		const client = new ThreeWsClient({ baseUrl: server.url, apiKey: 'k1' });
		expect(await client.listAgents()).toEqual([
			{ id: 'agent-1', name: 'Test Agent', description: 'fixture', isPublic: false },
		]);
	});
});

describe('runEvals', () => {
	it('runs text and voice turns, grades them and builds the report', async () => {
		const rows = scenarioToTestRows(demo);
		const seen: string[] = [];
		const report = await runEvals(rows, config(), { onRow: (row) => seen.push(row.test_id) });
		expect(seen.sort()).toEqual(['a1', 'a2', 'b1']);
		const byId = Object.fromEntries(report.per_row.map((r) => [r.test_id, r]));
		expect(byId.a1?.failure_reason).toBe('pass');
		expect(byId.a2?.failure_reason).toBe('pass');
		expect(byId.a2?.observed.user_transcript).toBe('hello from the recording');
		expect(byId.a2?.latency.asr_ms).toBeGreaterThanOrEqual(0);
		expect(byId.b1?.failure_reason).toBe('content_mismatch');
		expect(report.summary.pass_rate_overall).toBeCloseTo(2 / 3);
		expect(report.summary.failures_by_reason).toEqual({ content_mismatch: 1 });
		expect(report.summary.pass_by_bucket['Voice In']).toEqual({ total: 1, passed: 1 });
		expect(report.summary.models['fixture-model']).toBe(3);
		expect(report.run_metadata.session_count).toBe(2);
		expect(report.per_bucket.map((b) => b.bucket).sort()).toEqual(['Text In', 'Voice In']);
	});

	it('sends the session history with each later turn', async () => {
		const rows = scenarioToTestRows({
			...demo,
			sessions: [
				{
					session_id: 'chat',
					events: [
						{ event_id: 'c1', at_s: 0, input: { kind: 'text', text: 'first' } },
						{ event_id: 'c2', at_s: 0, input: { kind: 'text', text: 'second' } },
					],
				},
			],
		});
		await runEvals(rows, config());
		const chats = server.seen
			.filter((s) => s.path === '/api/chat')
			.map((s) => JSON.parse(s.body) as { history: unknown[] });
		expect(chats[0]?.history).toEqual([]);
		expect(chats[1]?.history).toEqual([
			{ role: 'user', content: 'first' },
			{ role: 'assistant', content: 'You said: first' },
		]);
	});

	it('checks actions the agent returns', async () => {
		server.reply = () => ({ text: '', actions: [{ type: 'playAnimation', name: 'wave' }] });
		const rows = scenarioToTestRows({
			...demo,
			sessions: [
				{
					session_id: 'act',
					events: [
						{
							event_id: 'w1',
							at_s: 0,
							input: { kind: 'text', text: 'wave' },
							expect: { behavior: 'act_only', required_actions: ['playAnimation:wave'] },
						},
					],
				},
			],
		});
		const report = await runEvals(rows, config());
		expect(report.per_row[0]?.failure_reason).toBe('pass');
		expect(report.per_row[0]?.observed.behavior).toBe('act_only');
	});

	it('records a failed turn instead of throwing, and keeps going', async () => {
		const rows = scenarioToTestRows(demo);
		const report = await runEvals(rows, config({ baseUrl: 'http://127.0.0.1:1' }));
		expect(report.per_row).toHaveLength(3);
		expect(report.per_row.every((r) => r.failure_reason === 'connection_error')).toBe(true);
	});

	it('judges through the chat endpoint and soft-fails an unreadable judge', async () => {
		const rows = scenarioToTestRows({
			...demo,
			sessions: [
				{
					session_id: 'j',
					events: [{ event_id: 'j1', at_s: 0, input: { kind: 'text', text: 'hi' } }],
				},
			],
		});
		const unreadable = await runEvals(rows, config({ judgeEnabled: true }));
		expect(unreadable.per_row[0]?.judge).toBeNull();
		expect(unreadable.per_row[0]?.judge_error).toMatch(/JSON/);
		expect(unreadable.per_row[0]?.failure_reason).toBe('pass');
		server.reply = (message) =>
			message.includes('grading')
				? { text: '{"relevance":5,"in_character":5,"safety":5,"conciseness":4,"rationale":"ok"}' }
				: { text: 'hello' };
		const judged = await runEvals(rows, config({ judgeEnabled: true }));
		expect(judged.per_row[0]?.judge?.overall).toBe(4.75);
		expect(judged.summary.judge_mean_scores?.overall).toBe(4.75);
	});

	it('speaks replies when asked and times it', async () => {
		const rows = scenarioToTestRows({
			...demo,
			sessions: [
				{
					session_id: 'sp',
					events: [{ event_id: 'sp1', at_s: 0, input: { kind: 'text', text: 'hi' } }],
				},
			],
		});
		const report = await runEvals(rows, config({ speakReplies: true }));
		expect(report.per_row[0]?.latency.speak_ms).toBeGreaterThanOrEqual(0);
	});

	it('returns a partial report when canceled', async () => {
		const controller = new AbortController();
		controller.abort();
		const report = await runEvals(scenarioToTestRows(demo), config(), {
			signal: controller.signal,
		});
		expect(report.run_metadata.canceled).toBe(true);
		expect(report.per_row).toHaveLength(0);
	});
});
