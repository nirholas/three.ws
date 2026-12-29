#!/usr/bin/env node
/**
 * Model Context Protocol server over stdio.
 *
 * Reads the results of the last scan, either from a running console
 * (FLEET_CONSOLE_URL) or from disk (FLEET_OWNER and FLEET_DATA_DIR). It never
 * starts a scan itself.
 */

import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { config, requireOwner } from './config.js';
import { readText, requestTimeout } from './http.js';
import { isHealthyState } from './probe.js';
import { attention } from './report.js';
import { partialReasons } from './scan.js';
import * as store from './store.js';

/** Newest first. The tools here use nothing that differs between them. */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

const consoleUrl = (process.env.FLEET_CONSOLE_URL || '').replace(/\/+$/, '');

/** Refused here because `fetch` would repeat the whole address, password included, in its error. */
function checkConsoleUrl() {
	const url = URL.parse(consoleUrl);
	if (!url) throw new Error('FLEET_CONSOLE_URL is not a valid address');
	if (url.username || url.password) throw new Error('FLEET_CONSOLE_URL must not contain a user name or password');
}

/** Snapshot source: a running console if one is configured, otherwise the local store. */
async function loadSnapshot() {
	if (consoleUrl) {
		checkConsoleUrl();
		const res = await fetch(`${consoleUrl}/api/fleet?full=1`, { headers: { accept: 'application/json' }, signal: requestTimeout() });
		if (!res.ok) throw new Error(`fleet console responded ${res.status}`);
		return JSON.parse(await readText(res, MAX_SNAPSHOT_BYTES));
	}
	const snapshot = await store.load(requireOwner(config.owner));
	if (!snapshot) throw new Error(`no scan of ${config.owner} in ${config.dataDir}. Run "fleet-console scan" first, or set FLEET_CONSOLE_URL.`);
	return snapshot;
}

const TOOLS = [
	{
		name: 'fleet_summary',
		description:
			'Fleet-wide health summary for the configured GitHub owner: repository count, median and mean health score, how many advertised deployment URLs respond, dead README links, and advertised npm packages that do not exist.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
	},
	{
		name: 'fleet_attention',
		description:
			'Everything found broken across the fleet, worst first: down deployments, unpublished packages, dead links and failing checks. Use this to pick what to fix next.',
		inputSchema: {
			type: 'object',
			properties: {
				severity: { type: 'string', enum: ['high', 'medium', 'low'], description: 'Only return items at this severity.' },
				limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum items to return. Defaults to 50.' }
			},
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
	},
	{
		name: 'fleet_repo',
		description:
			'Full measured detail for one repository: its score, every health check with the evidence behind it, every probed URL with status and latency, and its npm registry verification.',
		inputSchema: {
			type: 'object',
			properties: { name: { type: 'string', description: 'Repository name, without the owner prefix.' } },
			required: ['name'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
	},
	{
		name: 'fleet_search',
		description: 'Find repositories by name, description, language or topic, returning each one with its current health score and any broken deployment.',
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string', description: 'Free text matched against name, description, language and topics.' },
				max_score: { type: 'integer', minimum: 0, maximum: 100, description: 'Only return repositories scoring at or below this.' },
				limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Maximum results. Defaults to 25.' }
			},
			additionalProperties: false
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
	}
];

/** A caller's `limit` as a whole number from 1 to `max`. */
const clampLimit = (value, fallback, max) => (Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 1), max) : fallback);

const textResult = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });

const slimRepo = (repo) => ({
	name: repo.name,
	description: repo.description,
	url: repo.htmlUrl,
	stars: repo.stars,
	language: repo.language,
	score: repo.score,
	grade: repo.grade?.grade || null,
	failingChecks: (repo.checks || []).filter((check) => check.status === 'fail').map((check) => ({ id: check.id, evidence: check.evidence, fix: check.fix })),
	brokenDeployments: (repo.deployments || []).filter((entry) => !isHealthyState(entry.state)).map((entry) => ({ url: entry.url, state: entry.state })),
	unpublishedPackages: repo.packages?.missing || []
});

async function callTool(name, args = {}) {
	const snapshot = await loadSnapshot();

	if (name === 'fleet_summary') {
		return textResult({
			owner: snapshot.owner,
			generatedAt: snapshot.generatedAt,
			partial: snapshot.partial,
			partialReason: snapshot.partialReason || '',
			partialDetail: partialReasons(snapshot),
			...snapshot.summary
		});
	}

	if (name === 'fleet_attention') {
		const report = attention(snapshot);
		let items = report.items;
		if (args.severity) items = items.filter((item) => item.severity === args.severity);
		const limit = clampLimit(args.limit, 50, 500);
		return textResult({ owner: snapshot.owner, generatedAt: snapshot.generatedAt, partial: report.partial, partialDetail: report.partialDetail, total: items.length, returned: Math.min(items.length, limit), items: items.slice(0, limit) });
	}

	if (name === 'fleet_repo') {
		const target = String(args.name || '').toLowerCase();
		const repo = snapshot.repos.find((entry) => entry.name.toLowerCase() === target);
		if (!repo) {
			const near = snapshot.repos.filter((entry) => entry.name.toLowerCase().includes(target)).slice(0, 8).map((entry) => entry.name);
			throw new Error(`no repository "${args.name}" in the snapshot${near.length ? `. Did you mean: ${near.join(', ')}` : ''}`);
		}
		return textResult(repo);
	}

	if (name === 'fleet_search') {
		const query = String(args.query || '').toLowerCase();
		const limit = clampLimit(args.limit, 25, 200);
		const matches = snapshot.repos
			.filter((repo) => {
				if (typeof args.max_score === 'number' && !(typeof repo.score === 'number' && repo.score <= args.max_score)) return false;
				if (!query) return true;
				return [repo.name, repo.description, repo.language, ...(repo.topics || [])].join(' ').toLowerCase().includes(query);
			})
			.sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
		return textResult({ total: matches.length, returned: Math.min(matches.length, limit), repos: matches.slice(0, limit).map(slimRepo) });
	}

	throw new Error(`unknown tool: ${name}`);
}

const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/** Answer one message. Returns undefined for a notification, which gets no reply. */
async function handleMessage(message) {
	if (!message || typeof message !== 'object' || typeof message.method !== 'string') return failure(message?.id ?? null, -32600, 'invalid request');
	const { id, method, params } = message;
	if (id === undefined) return undefined;

	if (method === 'initialize') {
		// Agree to the client's version when it is known, and offer the newest otherwise.
		const asked = params?.protocolVersion;
		return reply(id, {
			protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
			capabilities: { tools: {} },
			serverInfo: { name: 'fleet-console', version: '1.0.0' }
		});
	}
	if (method === 'ping') return reply(id, {});
	if (method === 'tools/list') return reply(id, { tools: TOOLS });
	if (method === 'tools/call') {
		try {
			return reply(id, await callTool(params?.name, params?.arguments || {}));
		} catch (error) {
			return reply(id, { content: [{ type: 'text', text: `Error: ${error?.message || error}` }], isError: true });
		}
	}
	return failure(id, -32601, `method not found: ${method}`);
}

/** Answer one line of input: a message, or a batch of them as 2025-03-26 allows. */
async function handleLine(line) {
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return failure(null, -32700, 'parse error');
	}
	if (!Array.isArray(message) || message.length === 0) return handleMessage(message);
	const answers = (await Promise.all(message.map(handleMessage))).filter(Boolean);
	return answers.length ? answers : undefined;
}

// The process ends by itself once input has closed and every answer is written.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY }).on('line', async (line) => {
		if (!line.trim()) return;
		const answer = await handleLine(line);
		if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
	});
}

export { TOOLS, handleLine };
