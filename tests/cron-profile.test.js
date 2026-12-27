// api/_lib/cron-profile.js: the essentials-only cron switch. Every essential
// id must name a cron that really exists, the default must be essentials,
// CRON_PROFILE=all must restore everything, and the server gate must hold off a disabled cron without
// touching its handler while still passing the clock and the essentials.

import { describe, it, expect } from 'vitest';
import http from 'node:http';
import express from 'express';
import { readFileSync, existsSync } from 'node:fs';
import {
	ESSENTIAL_CRONS,
	cronIdFromPath,
	readCronProfile,
	isCronEnabled,
	partitionCrons,
	cronProfileGate,
} from '../api/_lib/cron-profile.js';
import { isCronPath } from '../server/cron-edge-auth.mjs';

const declared = JSON.parse(readFileSync('vercel.json', 'utf8')).crons;
const declaredIds = new Set(declared.map((c) => cronIdFromPath(c.path)));
const dispatcher = readFileSync('api/cron/[name].js', 'utf8');

describe('ESSENTIAL_CRONS', () => {
	it('names only crons that are scheduled in vercel.json', () => {
		const missing = [...ESSENTIAL_CRONS].filter((id) => !declaredIds.has(id));
		expect(missing).toEqual([]);
	});

	it('names only crons that have a handler', () => {
		const missing = [...ESSENTIAL_CRONS].filter(
			(id) => !existsSync(`api/cron/${id}.js`) && !dispatcher.includes(`'${id}'`),
		);
		expect(missing).toEqual([]);
	});

	it('keeps every escrow refund and owed payout running', () => {
		for (const id of ['marketplace-escrow-sweep', 'labor-escrow-sweep', 'human-tasks-sweep', 'irl-drops-refund', 'hire-blink-sweep', 'process-withdrawals', 'creator-payout-distribute', 'settle-royalties']) {
			expect(isCronEnabled(id, {}), id).toBe(true);
		}
	});

	it('keeps the Teams Forge sweep running, so a card whose run died still ends with a model or a message', () => {
		// Production runs the default essentials profile with no CRON_EXTRA. If the
		// sweep is held off there, nothing settles an orphaned "Create a 3D model"
		// card and it sits on "generating" in a shared channel.
		expect(isCronEnabled('/api/cron/teams-forge-sweep', {})).toBe(true);
		const tick = partitionCrons(declared.filter((c) => c.path === '/api/cron/teams-forge-sweep'), {});
		expect(tick.enabled.map((c) => c.path)).toEqual(['/api/cron/teams-forge-sweep']);
	});

	it('keeps the MCP connector probe running with no CRON_EXTRA, as probe-cron.sh relies on', () => {
		expect(isCronEnabled('/api/cron/mcp-probe', {})).toBe(true);
	});

	it('keeps the seed generators, GPU keepwarm and the x402 seed ring off', () => {
		for (const id of ['forge-seed-cron', 'forge-seed-vision-cron', 'avaturn-seed-cron', 'gpu-keepwarm', 'x402-seed-cron']) {
			expect(isCronEnabled(id, {})).toBe(false);
		}
	});
});

describe('readCronProfile / isCronEnabled', () => {
	it('defaults to essentials when CRON_PROFILE is unset or unknown', () => {
		expect(readCronProfile({}).mode).toBe('essentials');
		expect(readCronProfile({ CRON_PROFILE: 'everything' }).mode).toBe('essentials');
		expect(isCronEnabled('/api/cron/forge-finalize', {})).toBe(true);
		expect(isCronEnabled('/api/cron/economy-tick', {})).toBe(false);
	});

	it('CRON_PROFILE=all restores every declared cron', () => {
		const env = { CRON_PROFILE: ' ALL ' };
		expect(declared.every((c) => isCronEnabled(c.path, env))).toBe(true);
	});

	it('CRON_EXTRA switches individual crons back on, by id or path', () => {
		const env = { CRON_EXTRA: 'economy-tick, /api/cron/changelog-push,/api/llm/health' };
		expect(isCronEnabled('/api/cron/economy-tick', env)).toBe(true);
		expect(isCronEnabled('/api/cron/changelog-push?x=1', env)).toBe(true);
		expect(isCronEnabled('/api/llm/health', env)).toBe(true);
		expect(isCronEnabled('/api/cron/run-dca', env)).toBe(false);
	});

	it('never holds off the scheduler tick itself', () => {
		expect(isCronEnabled('/api/cron/scheduler-tick', {})).toBe(true);
	});

	it('partitions the real schedule into the essentials and the rest', () => {
		const { enabled, disabled } = partitionCrons(declared, {});
		expect(enabled.map((c) => cronIdFromPath(c.path)).sort()).toEqual([...ESSENTIAL_CRONS].sort());
		expect(enabled.length + disabled.length).toBe(declared.length);
	});
});

async function serve(env) {
	const app = express();
	const reached = [];
	app.use(cronProfileGate({ isCronPath, env }));
	app.use((req, res) => {
		reached.push(req.url);
		res.json({ handler: true });
	});
	const server = http.createServer(app);
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const base = `http://127.0.0.1:${server.address().port}`;
	return { base, reached, close: () => new Promise((r) => server.close(r)) };
}

describe('cronProfileGate', () => {
	it('answers 200 skipped for a held-off cron without reaching the handler', async () => {
		const s = await serve({});
		try {
			const res = await fetch(`${s.base}/api/cron/forge-seed-cron`);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ ok: true, skipped: 'cron_profile', cron: 'forge-seed-cron', profile: 'essentials' });
			expect(s.reached).toEqual([]);
		} finally {
			await s.close();
		}
	});

	it('passes essentials, the tick, and every non-cron path through', async () => {
		const s = await serve({});
		try {
			for (const p of ['/api/cron/forge-finalize', '/api/cron/scheduler-tick?dry=1', '/api/forge', '/']) {
				const res = await fetch(`${s.base}${p}`);
				expect(await res.json()).toEqual({ handler: true });
			}
			expect(s.reached).toHaveLength(4);
		} finally {
			await s.close();
		}
	});

	it('reads odd path spellings the way the dispatcher does', async () => {
		const s = await serve({});
		try {
			for (const p of ['/api//cron/forge-seed-cron', '/api/%63ron/forge-seed-cron']) {
				const res = await fetch(`${s.base}${p}`);
				expect(await res.json()).toMatchObject({ skipped: 'cron_profile', cron: 'forge-seed-cron' });
			}
			expect(s.reached).toEqual([]);
			const res = await fetch(`${s.base}/api//cron/forge-finalize`);
			expect(await res.json()).toEqual({ handler: true });
		} finally {
			await s.close();
		}
	});

	it('runs everything under CRON_PROFILE=all', async () => {
		const s = await serve({ CRON_PROFILE: 'all' });
		try {
			const res = await fetch(`${s.base}/api/cron/forge-seed-cron`);
			expect(await res.json()).toEqual({ handler: true });
		} finally {
			await s.close();
		}
	});
});
