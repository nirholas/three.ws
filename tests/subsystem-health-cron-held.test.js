// A subsystem fed only by crons that the cron profile holds off
// (api/_lib/cron-profile.js) is not an outage: the essentials-only cost plan
// switched those crons off on purpose on 2026-12-03. Before this, mcp_probe and
// agent_index kept reporting `down`, which rolled /api/healthz up to `down`
// while every essential surface was healthy.
import { describe, expect, it } from 'vitest';
import { holdIfCronsOff } from '../api/_lib/ops/subsystem-health.js';

// erc8004-crawl feeds agent_index and is held off by the essentials profile.
const CRON = 'erc8004-crawl';
const stale = { name: 'agent_index', label: 'Agent index', status: 'down', detail: 'no crawl for 526m' };

describe('holdIfCronsOff', () => {
	it('marks an unhealthy subsystem held when every feeding cron is off', () => {
		const out = holdIfCronsOff(stale, [CRON], { CRON_PROFILE: 'essentials' });
		expect(out.status).toBe('held');
		expect(out.heldStatus).toBe('down');
		expect(out.detail).toContain(CRON);
		expect(out.detail).toContain('no crawl for 526m');
	});

	it('keeps the real status when the profile runs every cron', () => {
		expect(holdIfCronsOff(stale, [CRON], { CRON_PROFILE: 'all' })).toBe(stale);
	});

	it('keeps the real status when CRON_EXTRA switches a feeding cron back on', () => {
		const out = holdIfCronsOff(
			{ ...stale, name: 'agent_index' },
			['solana-attestations-crawl', 'erc8004-crawl'],
			{ CRON_PROFILE: 'essentials', CRON_EXTRA: 'erc8004-crawl' },
		);
		expect(out.status).toBe('down');
	});

	it('reports a stopped mcp-probe as down: it is essential, so nothing holds it off', () => {
		const probe = { ...stale, name: 'mcp_probe' };
		expect(holdIfCronsOff(probe, ['mcp-probe'], { CRON_PROFILE: 'essentials' })).toBe(probe);
	});

	it('leaves a healthy or unknown reading alone', () => {
		const ok = { ...stale, status: 'ok' };
		const unknown = { ...stale, status: 'unknown' };
		expect(holdIfCronsOff(ok, [CRON], {})).toBe(ok);
		expect(holdIfCronsOff(unknown, [CRON], {})).toBe(unknown);
	});
});
