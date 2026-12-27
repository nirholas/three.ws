// scripts/forge-env-audit.mjs: lists the variables Forge needs, set or unset,
// with live provider health, and never prints a value.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnvFile, isSet, buildAudit, actionFor, main } from '../scripts/forge-env-audit.mjs';
import { BACKENDS } from '../api/_lib/forge-tiers.js';

const SECRET = 'r8_SuperSecretValue_1234567890';

afterEach(() => vi.restoreAllMocks());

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

	it('--check exits 1 when no free 3D lane is configured', async () => {
		const dir = mkdtempSync(path.join(tmpdir(), 'env-audit-'));
		const file = path.join(dir, 'app.env');
		writeFileSync(file, 'OPENAI_API_KEY=x\n');
		vi.spyOn(console, 'log').mockImplementation(() => {});
		expect(await main(['--env-file', file, '--check'])).toBe(1);
	});
});
