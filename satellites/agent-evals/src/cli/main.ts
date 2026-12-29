import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ThreeWsClient } from '../client/threeWs.ts';
import { parseTestRowsCsv, testRowsToScenario } from '../core/csv.ts';
import { loadAllRows, validateFile } from '../core/load.ts';
import { explainScenario } from '../core/scenario.ts';
import { assertScenario } from '../core/scenario.ts';
import { DEFAULT_RUN_CONFIG, type ReportPayload, type RunConfig } from '../core/types.ts';
import { formatReportSummary } from '../runner/report.ts';
import { runEvals } from '../runner/run.ts';

const USAGE = `agent-evals: evaluate three.ws agents against scenarios

Commands
  agent-evals validate <file...>           check scenario files (JSON) or CSVs against the schema
  agent-evals explain <file>               describe a scenario: sessions, turns, input mix
  agent-evals convert <file.csv> [--out f] turn a CSV of turns into a scenario JSON
  agent-evals agents [--public]            list the agents your key can test
  agent-evals run <file...> [options]      run scenarios against a live agent and write a report
  agent-evals report <report.json>         print the summary of a saved report

Run options
  --agent <id>          agent under test (env THREE_WS_AGENT_ID)
  --base-url <url>      three.ws origin (env THREE_WS_BASE_URL, default https://three.ws)
  --concurrency <n>     sessions in flight at once (default ${String(DEFAULT_RUN_CONFIG.concurrency)})
  --speed <x>           scenario clock multiplier (default 1)
  --sla-voice <ms>      total-time SLA for voice turns (default ${String(DEFAULT_RUN_CONFIG.slaVoiceMs)})
  --sla-text <ms>       total-time SLA for text turns (default ${String(DEFAULT_RUN_CONFIG.slaTextMs)})
  --timeout <ms>        per-turn deadline (default ${String(DEFAULT_RUN_CONFIG.turnTimeoutMs)})
  --judge               grade replies with an LLM judge (a three.ws agent)
  --judge-agent <id>    agent that judges (default: the agent under test)
  --judge-every <n>     judge every Nth replying turn (default 1)
  --tts <provider>      three-ws (default) or file
  --tts-voice <voice>   voice for /api/tts/speak
  --tts-dir <dir>       folder of <turn id>.wav files for --tts file
  --speak-replies       also speak each reply through /api/tts/speak and time it
  --stagger <ms>        wait between starting sessions
  --out <file>          report path (default reports/<run id>.json)
  --fail-under <rate>   exit 1 when the pass rate is below this (0 to 1)

The API key is read from THREE_WS_API_KEY and never printed.`;

function need(value: string | undefined, what: string): string {
	if (!value) throw new Error(`${what} is required`);
	return value;
}

function num(value: string | undefined, fallback: number, flag: string): number {
	if (value === undefined) return fallback;
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} must be a non-negative number`);
	return n;
}

export async function main(
	argv: readonly string[],
	env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
	const [command, ...rest] = argv;
	if (!command || command === '--help' || command === '-h' || command === 'help') {
		console.log(USAGE);
		return 0;
	}
	const { values, positionals } = parseArgs({
		args: rest,
		allowPositionals: true,
		options: {
			agent: { type: 'string' },
			'base-url': { type: 'string' },
			concurrency: { type: 'string' },
			speed: { type: 'string' },
			'sla-voice': { type: 'string' },
			'sla-text': { type: 'string' },
			timeout: { type: 'string' },
			judge: { type: 'boolean' },
			'judge-agent': { type: 'string' },
			'judge-every': { type: 'string' },
			tts: { type: 'string' },
			'tts-voice': { type: 'string' },
			'tts-dir': { type: 'string' },
			'speak-replies': { type: 'boolean' },
			stagger: { type: 'string' },
			out: { type: 'string' },
			'fail-under': { type: 'string' },
			public: { type: 'boolean' },
		},
	});
	const baseUrl = values['base-url'] ?? env.THREE_WS_BASE_URL ?? DEFAULT_RUN_CONFIG.baseUrl;

	switch (command) {
		case 'validate': {
			if (positionals.length === 0) throw new Error('validate needs at least one file');
			let bad = 0;
			for (const file of positionals) {
				const result = await validateFile(file);
				if (result.ok) console.log(`ok    ${file}`);
				else {
					bad += 1;
					console.log(`FAIL  ${file}`);
					for (const issue of result.issues) console.log(`        ${issue.path}: ${issue.message}`);
				}
			}
			return bad === 0 ? 0 : 1;
		}
		case 'explain': {
			const file = need(positionals[0], 'a scenario file');
			const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
			assertScenario(parsed);
			console.log(explainScenario(parsed));
			return 0;
		}
		case 'convert': {
			const file = need(positionals[0], 'a CSV file');
			const rows = parseTestRowsCsv(await readFile(file, 'utf8'));
			const id = file.replace(/^.*\//, '').replace(/\.csv$/i, '');
			const json = `${JSON.stringify(testRowsToScenario(rows, id), null, '\t')}\n`;
			if (values.out) {
				await writeFile(values.out, json);
				console.log(`wrote ${values.out}`);
			} else process.stdout.write(json);
			return 0;
		}
		case 'agents': {
			const client = new ThreeWsClient({
				baseUrl,
				apiKey: values.public ? '' : need(env.THREE_WS_API_KEY, 'THREE_WS_API_KEY'),
			});
			const agents = values.public ? await client.listPublicAgents() : await client.listAgents();
			if (agents.length === 0) console.log('no agents found');
			for (const agent of agents) console.log(`${agent.id}  ${agent.name}`);
			return 0;
		}
		case 'report': {
			const file = need(positionals[0], 'a report file');
			console.log(formatReportSummary(JSON.parse(await readFile(file, 'utf8')) as ReportPayload));
			return 0;
		}
		case 'run': {
			if (positionals.length === 0) throw new Error('run needs at least one scenario file');
			const apiKey = need(env.THREE_WS_API_KEY, 'THREE_WS_API_KEY');
			const agentId = need(values.agent ?? env.THREE_WS_AGENT_ID, '--agent (or THREE_WS_AGENT_ID)');
			const tts = values.tts ?? DEFAULT_RUN_CONFIG.ttsProvider;
			if (tts !== 'three-ws' && tts !== 'file') throw new Error('--tts must be three-ws or file');
			const config: RunConfig = {
				baseUrl,
				apiKey,
				agentId,
				concurrency: Math.max(
					1,
					num(values.concurrency, DEFAULT_RUN_CONFIG.concurrency, '--concurrency'),
				),
				speedMultiplier: num(values.speed, DEFAULT_RUN_CONFIG.speedMultiplier, '--speed'),
				slaVoiceMs: num(values['sla-voice'], DEFAULT_RUN_CONFIG.slaVoiceMs, '--sla-voice'),
				slaTextMs: num(values['sla-text'], DEFAULT_RUN_CONFIG.slaTextMs, '--sla-text'),
				turnTimeoutMs: num(values.timeout, DEFAULT_RUN_CONFIG.turnTimeoutMs, '--timeout'),
				judgeEnabled: values.judge === true,
				judgeEveryNth: Math.max(1, num(values['judge-every'], 1, '--judge-every')),
				ttsProvider: tts,
				speakReplies: values['speak-replies'] === true,
				staggerMs: num(values.stagger, DEFAULT_RUN_CONFIG.staggerMs, '--stagger'),
				...(values['judge-agent'] ? { judgeAgentId: values['judge-agent'] } : {}),
				...(values['tts-voice'] ? { ttsVoice: values['tts-voice'] } : {}),
				...(values['tts-dir'] ? { ttsDir: values['tts-dir'] } : {}),
			};
			const rows = await loadAllRows(positionals);
			const client = new ThreeWsClient({ baseUrl, apiKey });
			let agentName: string | undefined;
			try {
				agentName = (await client.listAgents()).find((a) => a.id === agentId)?.name;
			} catch {
				agentName = undefined;
			}
			const controller = new AbortController();
			process.once('SIGINT', () => {
				console.error('\ninterrupted: finishing the report with the turns done so far');
				controller.abort();
			});
			console.log(
				`running ${String(rows.length)} turns against ${agentName ?? agentId} at ${baseUrl}`,
			);
			const report = await runEvals(rows, config, {
				client,
				signal: controller.signal,
				agentName,
				onRow: (row, done, total) => {
					const ms =
						row.latency.total_ms === undefined
							? 'n/a'
							: `${String(Math.round(row.latency.total_ms))} ms`;
					console.log(
						`[${String(done)}/${String(total)}] ${row.test_id} ${row.failure_reason} ${ms}`,
					);
				},
			});
			const out = resolve(values.out ?? `reports/${report.run_metadata.run_id}.json`);
			await mkdir(dirname(out), { recursive: true });
			await writeFile(out, `${JSON.stringify(report, null, '\t')}\n`);
			console.log(`\n${formatReportSummary(report)}\nreport: ${out}`);
			const floor =
				values['fail-under'] === undefined
					? undefined
					: num(values['fail-under'], 0, '--fail-under');
			return floor !== undefined && report.summary.pass_rate_overall < floor ? 1 : 0;
		}
		default:
			console.error(`unknown command ${command}\n\n${USAGE}`);
			return 2;
	}
}
