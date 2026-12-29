import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { ThreeWsClient } from '../client/threeWs.ts';
import { rowsFromText } from '../core/load.ts';
import { validateScenario } from '../core/scenario.ts';
import {
	DEFAULT_RUN_CONFIG,
	type PerRowResult,
	type ReportPayload,
	type RunConfig,
	type TestRow,
} from '../core/types.ts';
import { runEvals } from '../runner/run.ts';

export interface AppOptions {
	/** The three.ws origin the evals call. */
	baseUrl: string;
	/** The API key the server uses. It never leaves the server. */
	apiKey: string;
	/** A built web UI to serve, if any. */
	webDir?: string;
	/** Injected for tests. */
	client?: ThreeWsClient;
}

interface RunState {
	id: string;
	status: 'running' | 'done' | 'canceled' | 'failed';
	total: number;
	rows: PerRowResult[];
	report?: ReportPayload;
	error?: string;
	controller: AbortController;
	listeners: Set<ServerResponse>;
}

const MIME: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.json': 'application/json',
};

const MAX_BODY = 5_000_000;

async function readJson(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		const buffer = chunk as Buffer;
		size += buffer.length;
		if (size > MAX_BODY) throw new HttpError(413, 'request body is too large');
		chunks.push(buffer);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8'));
	} catch {
		throw new HttpError(400, 'request body is not valid JSON');
	}
}

class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

function send(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
	res.end(JSON.stringify(body));
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOr(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function buildConfig(options: AppOptions, body: Record<string, unknown>): RunConfig {
	const raw = isRecord(body.config) ? body.config : {};
	const agentId = typeof raw.agentId === 'string' ? raw.agentId : '';
	if (agentId === '') throw new HttpError(400, 'config.agentId is required');
	const tts = raw.ttsProvider === 'file' ? 'file' : 'three-ws';
	return {
		baseUrl: options.baseUrl,
		apiKey: options.apiKey,
		agentId,
		concurrency: Math.max(
			1,
			Math.min(16, numberOr(raw.concurrency, DEFAULT_RUN_CONFIG.concurrency)),
		),
		speedMultiplier: Math.max(
			0.01,
			numberOr(raw.speedMultiplier, DEFAULT_RUN_CONFIG.speedMultiplier),
		),
		slaVoiceMs: numberOr(raw.slaVoiceMs, DEFAULT_RUN_CONFIG.slaVoiceMs),
		slaTextMs: numberOr(raw.slaTextMs, DEFAULT_RUN_CONFIG.slaTextMs),
		turnTimeoutMs: numberOr(raw.turnTimeoutMs, DEFAULT_RUN_CONFIG.turnTimeoutMs),
		judgeEnabled: raw.judgeEnabled === true,
		judgeEveryNth: Math.max(1, numberOr(raw.judgeEveryNth, 1)),
		ttsProvider: tts,
		speakReplies: raw.speakReplies === true,
		staggerMs: numberOr(raw.staggerMs, DEFAULT_RUN_CONFIG.staggerMs),
		...(typeof raw.judgeAgentId === 'string' && raw.judgeAgentId !== ''
			? { judgeAgentId: raw.judgeAgentId }
			: {}),
		...(typeof raw.ttsVoice === 'string' && raw.ttsVoice !== '' ? { ttsVoice: raw.ttsVoice } : {}),
	};
}

function parseScenarios(body: Record<string, unknown>): TestRow[] {
	const files = body.scenarios;
	if (!Array.isArray(files) || files.length === 0)
		throw new HttpError(400, 'scenarios must be a non-empty array');
	const rows: TestRow[] = [];
	const ids = new Set<string>();
	for (const file of files as unknown[]) {
		if (!isRecord(file) || typeof file.text !== 'string')
			throw new HttpError(400, 'each scenario needs a text');
		const name = typeof file.name === 'string' ? file.name : 'scenario';
		const format = file.format === 'csv' || name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
		let parsed: TestRow[];
		try {
			parsed = rowsFromText(file.text, format);
		} catch (err) {
			throw new HttpError(422, `${name}: ${err instanceof Error ? err.message : String(err)}`);
		}
		for (const row of parsed) {
			if (ids.has(row.test_id))
				throw new HttpError(422, `${name}: duplicate turn id ${row.test_id}`);
			ids.add(row.test_id);
			rows.push(row);
		}
	}
	return rows;
}

function publish(run: RunState, event: string, data: unknown): void {
	const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
	for (const listener of run.listeners) listener.write(frame);
}

/** The local web server behind the eval UI: it holds the API key and runs the evals. */
export function createApp(options: AppOptions): Server {
	const client =
		options.client ?? new ThreeWsClient({ baseUrl: options.baseUrl, apiKey: options.apiKey });
	const runs = new Map<string, RunState>();

	const startRun = (
		rows: TestRow[],
		config: RunConfig,
		agentName: string | undefined,
	): RunState => {
		const run: RunState = {
			id: randomUUID(),
			status: 'running',
			total: rows.length,
			rows: [],
			controller: new AbortController(),
			listeners: new Set(),
		};
		runs.set(run.id, run);
		void runEvals(rows, config, {
			client,
			signal: run.controller.signal,
			runId: run.id,
			agentName,
			onRow: (row, done, total) => {
				run.rows.push(row);
				publish(run, 'row', { row, done, total });
			},
		})
			.then((report) => {
				run.report = report;
				run.status = run.controller.signal.aborted ? 'canceled' : 'done';
				publish(run, 'done', { status: run.status, report });
			})
			.catch((err: unknown) => {
				run.status = 'failed';
				run.error = err instanceof Error ? err.message : String(err);
				publish(run, 'failed', { error: run.error });
			})
			.finally(() => {
				for (const listener of run.listeners) listener.end();
				run.listeners.clear();
			});
		return run;
	};

	const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		const url = new URL(req.url ?? '/', 'http://localhost');
		const path = url.pathname;
		if (req.method === 'GET' && path === '/api/health') {
			send(res, 200, { ok: true, baseUrl: options.baseUrl });
			return;
		}
		if (req.method === 'GET' && path === '/api/agents') {
			send(res, 200, { agents: await client.listAgents() });
			return;
		}
		if (req.method === 'POST' && path === '/api/validate') {
			const body = await readJson(req);
			if (!isRecord(body) || typeof body.text !== 'string')
				throw new HttpError(400, 'text is required');
			try {
				const parsed: unknown = JSON.parse(body.text);
				send(res, 200, validateScenario(parsed));
			} catch {
				try {
					const rows = rowsFromText(body.text, 'csv');
					send(res, 200, {
						ok: rows.length > 0,
						issues: rows.length > 0 ? [] : [{ path: '$', message: 'no rows found' }],
					});
				} catch (err) {
					send(res, 200, {
						ok: false,
						issues: [{ path: '$', message: err instanceof Error ? err.message : String(err) }],
					});
				}
			}
			return;
		}
		if (req.method === 'POST' && path === '/api/runs') {
			const body = await readJson(req);
			if (!isRecord(body)) throw new HttpError(400, 'request body must be an object');
			const config = buildConfig(options, body);
			const rows = parseScenarios(body);
			const agentName = (await client.listAgents().catch(() => [])).find(
				(a) => a.id === config.agentId,
			)?.name;
			const run = startRun(rows, config, agentName);
			send(res, 202, { id: run.id, total: run.total });
			return;
		}
		const match = /^\/api\/runs\/([\w-]+)(?:\/(stream|cancel))?$/.exec(path);
		if (match) {
			const run = runs.get(match[1] ?? '');
			if (!run) throw new HttpError(404, 'no such run');
			if (req.method === 'POST' && match[2] === 'cancel') {
				run.controller.abort();
				send(res, 202, { status: 'canceling' });
				return;
			}
			if (req.method === 'GET' && match[2] === 'stream') {
				res.writeHead(200, {
					'content-type': 'text/event-stream',
					'cache-control': 'no-store',
					connection: 'keep-alive',
				});
				res.write(
					`event: snapshot\ndata: ${JSON.stringify({ status: run.status, total: run.total, rows: run.rows, report: run.report, error: run.error })}\n\n`,
				);
				if (run.status === 'running') {
					run.listeners.add(res);
					res.on('close', () => run.listeners.delete(res));
				} else res.end();
				return;
			}
			if (req.method === 'GET' && match[2] === undefined) {
				send(res, 200, {
					id: run.id,
					status: run.status,
					total: run.total,
					rows: run.rows,
					report: run.report,
					error: run.error,
				});
				return;
			}
		}
		if (req.method === 'GET' && !path.startsWith('/api/') && options.webDir) {
			await serveStatic(options.webDir, path, res);
			return;
		}
		throw new HttpError(404, 'not found');
	};

	return createServer((req, res) => {
		handle(req, res).catch((err: unknown) => {
			const status = err instanceof HttpError ? err.status : 502;
			const message = err instanceof Error ? err.message : String(err);
			if (res.headersSent) res.end();
			else send(res, status, { error: message });
		});
	});
}

async function serveStatic(root: string, path: string, res: ServerResponse): Promise<void> {
	const clean = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
	let file = join(root, clean);
	if (!file.startsWith(root)) throw new HttpError(403, 'forbidden');
	const info = await stat(file).catch(() => null);
	if (!info?.isFile()) file = join(root, 'index.html');
	if (!existsSync(file)) throw new HttpError(404, 'the web UI is not built: run npm run build');
	res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
	createReadStream(file).pipe(res);
}
