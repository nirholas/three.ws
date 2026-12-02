import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli/main.ts';
import { startFakeThreeWs, type FakeThreeWs } from './fakeServer.ts';

let server: FakeThreeWs;
let dir: string;
let output: string[];

beforeEach(async () => {
	server = await startFakeThreeWs();
	dir = await mkdtemp(join(tmpdir(), 'agent-evals-'));
	output = [];
	vi.spyOn(console, 'log').mockImplementation(
		(...args: unknown[]) => void output.push(args.join(' ')),
	);
	vi.spyOn(console, 'error').mockImplementation(
		(...args: unknown[]) => void output.push(args.join(' ')),
	);
});

afterEach(async () => {
	vi.restoreAllMocks();
	await server.close();
});

const good = {
	schema_version: 'three-ws-agent-evals/v0',
	scenario_id: 'cli-demo',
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
};

describe('cli', () => {
	it('validates good and bad files', async () => {
		const ok = join(dir, 'ok.json');
		const bad = join(dir, 'bad.json');
		await writeFile(ok, JSON.stringify(good));
		await writeFile(bad, JSON.stringify({ ...good, schema_version: 'x' }));
		expect(await main(['validate', ok])).toBe(0);
		expect(await main(['validate', ok, bad])).toBe(1);
		expect(output.join('\n')).toMatch(/schema_version/);
	});

	it('explains a scenario', async () => {
		const file = join(dir, 'ok.json');
		await writeFile(file, JSON.stringify(good));
		expect(await main(['explain', file])).toBe(0);
		expect(output.join('\n')).toContain('turns: 1');
	});

	it('runs a scenario, writes the report and uses the exit code for a pass-rate floor', async () => {
		const file = join(dir, 'ok.json');
		const out = join(dir, 'report.json');
		await writeFile(file, JSON.stringify(good));
		const env = { THREE_WS_API_KEY: 'secret-key-value' };
		const code = await main(
			[
				'run',
				file,
				'--agent',
				'agent-1',
				'--base-url',
				server.url,
				'--out',
				out,
				'--fail-under',
				'1',
			],
			env,
		);
		expect(code).toBe(0);
		const report = JSON.parse(await readFile(out, 'utf8')) as {
			summary: { pass_rate_overall: number };
			run_metadata: { agentName: string };
		};
		expect(report.summary.pass_rate_overall).toBe(1);
		expect(report.run_metadata.agentName).toBe('Test Agent');
		expect(output.join('\n')).not.toContain('secret-key-value');

		server.reply = () => ({ text: 'unrelated' });
		expect(
			await main(
				[
					'run',
					file,
					'--agent',
					'agent-1',
					'--base-url',
					server.url,
					'--out',
					out,
					'--fail-under',
					'1',
				],
				env,
			),
		).toBe(1);
	});

	it('requires a key and an agent, and says so', async () => {
		const file = join(dir, 'ok.json');
		await writeFile(file, JSON.stringify(good));
		await expect(main(['run', file, '--agent', 'a'], {})).rejects.toThrow(/THREE_WS_API_KEY/);
		await expect(main(['run', file], { THREE_WS_API_KEY: 'k' })).rejects.toThrow(/--agent/);
	});

	it('converts a CSV and lists agents', async () => {
		const csv = join(dir, 'turns.csv');
		const out = join(dir, 'turns.json');
		await writeFile(
			csv,
			'test_id,session_id,sequence_index,timestamp_offset_s,input_kind,input_text,expected_response_behavior,expected_verbal_response\nx1,s,1,0,Text In,hi,respond,true\n',
		);
		expect(await main(['convert', csv, '--out', out])).toBe(0);
		expect(await main(['validate', out])).toBe(0);
		expect(await main(['agents', '--base-url', server.url], { THREE_WS_API_KEY: 'k' })).toBe(0);
		expect(output.join('\n')).toContain('Test Agent');
	});

	it('prints usage and rejects unknown commands', async () => {
		expect(await main([])).toBe(0);
		expect(await main(['frobnicate'])).toBe(2);
	});
});
