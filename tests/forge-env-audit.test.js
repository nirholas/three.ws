// scripts/forge-env-audit.mjs: lists the variables Forge needs, set or unset,
// with live provider health, and never prints a value.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnvFile, isSet, buildAudit, actionFor, main, WORKERS_UP_COMMAND } from '../scripts/forge-env-audit.mjs';
import { BACKENDS } from '../api/_lib/forge-tiers.js';
import { paidLaneDown } from '../api/_lib/forge-capacity.js';
import { FORGE_TOOLS } from '../api/_lib/forge-tool-availability.js';

const SECRET = 'r8_SuperSecretValue_1234567890';

const REAL_FETCH = globalThis.fetch;
afterEach(() => {
	vi.restoreAllMocks();
	globalThis.fetch = REAL_FETCH;
});

// Replicate as the audit sees it: who the token is, and the credit gate.
function stubReplicate({ account = { type: 'user', username: 'acme', name: 'Acme', github_url: 'x' }, accountStatus = 200, gate = 422, trellis = 422 } = {}) {
	const sent = [];
	globalThis.fetch = vi.fn(async (url, init = {}) => {
		const u = String(url);
		sent.push({ url: u, method: init.method || 'GET', body: init.body ?? null, auth: init.headers?.authorization });
		const json = (status, body) => new Response(JSON.stringify(body), { status });
		if (u.endsWith('/v1/account')) return json(accountStatus, accountStatus === 200 ? account : { detail: 'Unauthenticated' });
		if (u.includes('flux-schnell')) return json(gate, { detail: 'x' });
		if (u.endsWith('/v1/models/firtoz/trellis')) return json(200, { latest_version: { id: 'v1' } });
		if (u.endsWith('/v1/predictions')) return json(trellis, { detail: 'images is required' });
		throw new Error(`unexpected fetch ${u}`);
	});
	return sent;
}

async function auditOutput(args, envText) {
	const file = path.join(mkdtempSync(path.join(tmpdir(), 'env-audit-')), 'app.env');
	writeFileSync(file, envText);
	const lines = [];
	vi.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')));
	expect(await main(['--env-file', file, ...args])).toBe(0);
	return lines.join('\n');
}

describe('forge env audit', () => {
	it('parses a dotenv file: export, quotes, comments, empty quoted pairs', () => {
		const env = parseEnvFile(`# comment\nexport HF_TOKEN="hf_abc"\nREPLICATE_API_TOKEN=${SECRET} # trailing\nEMPTY=""\nBLANK=\n`);
		expect(env.HF_TOKEN).toBe('hf_abc');
		expect(env.REPLICATE_API_TOKEN).toBe(SECRET);
		expect(isSet(env, 'HF_TOKEN')).toBe(true);
		expect(isSet(env, 'EMPTY')).toBe(false);
		expect(isSet(env, 'BLANK')).toBe(false);
		expect(isSet(env, 'MISSING')).toBe(false);
	});

	it('lists every platform lane variable from the router table, once per cost class', () => {
		const audit = buildAudit({ source: {}, BACKENDS });
		const names = audit.rows.filter((r) => r.group.startsWith('3D lanes')).map((r) => `${r.group}|${r.name}`);
		expect(new Set(names).size).toBe(names.length);
		for (const id of ['nvidia', 'huggingface', 'trellis']) {
			for (const v of BACKENDS[id].requiresEnv) expect(audit.rows.some((r) => r.name === v)).toBe(true);
		}
		expect(audit.rows.some((r) => r.name === 'XAI_INTERNAL_KEY')).toBe(true);
		expect(audit.summary.free_3d_lane_configured).toBe(false);
	});

	it('names the owner action from live health: top up a 402, replace a rejected key, fix billing', () => {
		const lane = { name: 'REPLICATE_API_TOKEN', need: 'capacity', health: 'lane:trellis' };
		expect(actionFor(lane, true, { status: 'down', detail: 'The Replicate account is out of credit.', http: 402 })).toBe('top up');
		expect(actionFor(lane, true, { status: 'down', detail: 'Replicate rejected the platform API token.', http: 401 })).toBe('replace key');
		const llm = { name: 'OPENAI_API_KEY', need: 'capacity', health: 'llm:openai' };
		expect(actionFor(llm, false, { status: 'error', detail: '429 billing_not_active', http: 429 })).toBe('fix billing');
		expect(actionFor({ name: 'GCP_SERVICE_ACCOUNT_JSON', need: 'optional', health: 'llm:vertex-gemini' }, false, { status: 'skipped', detail: 'no credential' })).toBeNull();
		expect(actionFor({ name: 'JWT_SECRET', need: 'core', health: null }, false, null)).toBe('set');
	});

	it('never prints a value, in text or JSON output', async () => {
		stubReplicate();
		const dir = mkdtempSync(path.join(tmpdir(), 'env-audit-'));
		const file = path.join(dir, 'app.env');
		writeFileSync(file, `REPLICATE_API_TOKEN=${SECRET}\nHF_TOKEN=hf_${SECRET}\nJWT_SECRET=${SECRET}\n`);
		const lines = [];
		vi.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')));
		expect(await main(['--env-file', file])).toBe(0);
		expect(await main(['--env-file', file, '--json'])).toBe(0);
		const out = lines.join('\n');
		expect(out).toContain('REPLICATE_API_TOKEN');
		expect(out).not.toContain(SECRET);
		expect(out).not.toContain('SuperSecret');
	});

	it('names the Replicate account behind the token and says whether it can run, without the token', async () => {
		// A funded account today: the gate answers 500, the TRELLIS version 422.
		const sent = stubReplicate({ gate: 500 });
		const out = await auditOutput([], `REPLICATE_API_TOKEN=${SECRET}\n`);
		expect(out).toContain('username acme, type user');
		expect(out).toContain('probe    passed');
		expect(out).not.toContain('SuperSecret');
		// Read-only: the audited token is the one asked about, and no POST carries an input.
		expect(sent.every((s) => s.auth === `Bearer ${SECRET}`)).toBe(true);
		for (const s of sent.filter((x) => x.method === 'POST')) expect(JSON.parse(s.body).input).toEqual({});
	});

	it('names the account to top up when the probe is refused for credit, and leaves the lane alone', async () => {
		stubReplicate({ gate: 402 });
		const json = JSON.parse(await auditOutput(['--json'], `REPLICATE_API_TOKEN=${SECRET}\n`));
		expect(json.replicate).toEqual({
			account: { username: 'acme', type: 'user' },
			account_error: null,
			probe: { passed: false, status: 'down', http_status: 402, message: 'The Replicate account is out of credit.' },
		});
		expect(await paidLaneDown()).toBe(false);
		stubReplicate({ gate: 402 });
		expect(await auditOutput([], `REPLICATE_API_TOKEN=${SECRET}\n`)).toContain('add credit to the account "acme"');
	});

	it('reports a rejected token, and asks nothing when there is no token or --offline is given', async () => {
		stubReplicate({ accountStatus: 401, gate: 401 });
		const out = await auditOutput([], `REPLICATE_API_TOKEN=${SECRET}\n`);
		expect(out).toContain('unknown (HTTP 401)');
		expect(out).toContain('replace the token');
		const sent = stubReplicate();
		await auditOutput([], 'HF_TOKEN=x\n');
		await auditOutput(['--offline'], `REPLICATE_API_TOKEN=${SECRET}\n`);
		expect(sent).toEqual([]);
	});

	// The six workers cpu-workers.sh runs. It writes GCP_<WORKER>_URL and _KEY, so
	// the names here must be the ones the audit reads, texture-region included.
	it('names every worker cpu-workers.sh runs, and the one command that starts them', () => {
		const script = readFileSync(new URL('../deploy/oracle/cpu-workers.sh', import.meta.url), 'utf8');
		const workers = script.match(/^WORKERS=\(([^)]*)\)/m)[1].split(/\s+/);
		const written = workers.flatMap((w) => ['URL', 'KEY'].map((s) => `GCP_${w.toUpperCase().replace(/-/g, '_')}_${s}`));
		const audit = buildAudit({ source: {}, BACKENDS, FORGE_TOOLS });
		expect(audit.rows.filter((r) => r.tool).map((r) => r.name).sort()).toEqual(written.sort());
		expect(audit.summary.editing_workers_missing.sort()).toEqual(['rembg', 'remesh', 'segment', 'stylize', 'text2motion', 'texture']);
		expect(audit.summary.editing_workers_command).toBe('sudo bash /opt/three-ws/cpu-workers.sh up all');
		expect(script).toContain('cpu-workers.sh up [worker|all]');

		const connected = buildAudit({ source: Object.fromEntries(written.map((n) => [n, 'x'])), BACKENDS, FORGE_TOOLS });
		expect(connected.summary.editing_workers_missing).toEqual([]);
		expect(connected.summary.editing_workers_command).toBeNull();
	});

	it('trusts live health over this env for which workers production has', () => {
		const editing = Object.fromEntries(FORGE_TOOLS.map((t) => [t.id, { id: t.id, status: 'ok', message: '' }]));
		editing.remesh = { id: 'remesh', status: 'unconfigured', message: 'not configured' };
		const audit = buildAudit({ source: {}, BACKENDS, FORGE_TOOLS, health: { editing } });
		expect(audit.summary.editing_workers_missing).toEqual(['remesh']);
	});

	it('prints the worker command in the To do list', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'env-audit-'));
		const file = path.join(dir, 'app.env');
		writeFileSync(file, 'HF_TOKEN=x\n');
		const lines = [];
		vi.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')));
		expect(await main(['--env-file', file])).toBe(0);
		expect(lines.join('\n')).toContain(WORKERS_UP_COMMAND);
	});

	it('--check exits 1 when no free 3D lane is configured', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'env-audit-'));
		const file = path.join(dir, 'app.env');
		writeFileSync(file, 'OPENAI_API_KEY=x\n');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		expect(await main(['--env-file', file, '--check'])).toBe(1);
	});
});
