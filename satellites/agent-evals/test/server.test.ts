import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app.ts';
import { startFakeThreeWs, type FakeThreeWs } from './fakeServer.ts';

let upstream: FakeThreeWs;
let app: Server;
let base: string;

beforeEach(async () => {
	upstream = await startFakeThreeWs();
	app = createApp({ baseUrl: upstream.url, apiKey: 'server-held-key' });
	await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${String((app.address() as AddressInfo).port)}`;
});

afterEach(async () => {
	await upstream.close();
	await new Promise<void>((resolve) => {
		app.closeAllConnections();
		app.close(() => {
			resolve();
		});
	});
});

const scenario = JSON.stringify({
	schema_version: 'three-ws-agent-evals/v0',
	scenario_id: 'srv',
	sessions: [
		{
			session_id: 's',
			events: [
				{
					event_id: 'e1',
					at_s: 0,
					input: { kind: 'text', text: 'ping' },
					expect: { reply_contains: ['ping'] },
				},
			],
		},
	],
});

async function post(path: string, body: unknown): Promise<Response> {
	return fetch(`${base}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
}

async function waitDone(id: string): Promise<{
	status: string;
	report?: { summary: { pass_rate_overall: number } };
	rows: unknown[];
}> {
	for (let i = 0; i < 200; i += 1) {
		const run = (await (await fetch(`${base}/api/runs/${id}`)).json()) as {
			status: string;
			report?: { summary: { pass_rate_overall: number } };
			rows: unknown[];
		};
		if (run.status !== 'running') return run;
		await new Promise((r) => setTimeout(r, 25));
	}
	throw new Error('the run did not finish');
}

describe('eval server', () => {
	it('lists agents using the key it holds', async () => {
		const body = (await (await fetch(`${base}/api/agents`)).json()) as {
			agents: { name: string }[];
		};
		expect(body.agents[0]?.name).toBe('Test Agent');
		expect(upstream.seen.at(-1)?.auth).toBe('Bearer server-held-key');
	});

	it('runs a scenario and reports it', async () => {
		const started = await post('/api/runs', {
			scenarios: [{ name: 's.json', text: scenario }],
			config: { agentId: 'agent-1' },
		});
		expect(started.status).toBe(202);
		const { id } = (await started.json()) as { id: string };
		const run = await waitDone(id);
		expect(run.status).toBe('done');
		expect(run.report?.summary.pass_rate_overall).toBe(1);
		expect(run.rows).toHaveLength(1);
	});

	it('streams a finished run as a snapshot', async () => {
		const { id } = (await (
			await post('/api/runs', {
				scenarios: [{ name: 's.json', text: scenario }],
				config: { agentId: 'agent-1' },
			})
		).json()) as { id: string };
		await waitDone(id);
		const text = await (await fetch(`${base}/api/runs/${id}/stream`)).text();
		expect(text).toContain('event: snapshot');
		expect(text).toContain('"status":"done"');
	});

	it('refuses bad requests with a reason', async () => {
		const noAgent = await post('/api/runs', {
			scenarios: [{ name: 's.json', text: scenario }],
			config: {},
		});
		expect(noAgent.status).toBe(400);
		const badScenario = await post('/api/runs', {
			scenarios: [{ name: 'bad.json', text: '{}' }],
			config: { agentId: 'agent-1' },
		});
		expect(badScenario.status).toBe(422);
		expect(((await badScenario.json()) as { error: string }).error).toContain('bad.json');
		expect((await fetch(`${base}/api/runs/nope`)).status).toBe(404);
	});

	it('validates scenario text', async () => {
		const good = (await (await post('/api/validate', { text: scenario })).json()) as {
			ok: boolean;
		};
		expect(good.ok).toBe(true);
		const bad = (await (
			await post('/api/validate', { text: '{"schema_version":"x"}' })
		).json()) as { ok: boolean; issues: unknown[] };
		expect(bad.ok).toBe(false);
		expect(bad.issues.length).toBeGreaterThan(0);
	});

	it('cancels a run', async () => {
		const slow = JSON.stringify({
			schema_version: 'three-ws-agent-evals/v0',
			scenario_id: 'slow',
			sessions: [
				{
					session_id: 's',
					events: [
						{ event_id: 'x1', at_s: 0, input: { kind: 'text', text: 'one' } },
						{ event_id: 'x2', at_s: 60, input: { kind: 'text', text: 'two' } },
					],
				},
			],
		});
		const { id } = (await (
			await post('/api/runs', {
				scenarios: [{ name: 'slow.json', text: slow }],
				config: { agentId: 'agent-1' },
			})
		).json()) as { id: string };
		await post(`/api/runs/${id}/cancel`, {});
		const run = await waitDone(id);
		expect(run.status).toBe('canceled');
	});
});
