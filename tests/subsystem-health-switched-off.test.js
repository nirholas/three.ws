// A subsystem the owner switched off on purpose is not an outage.
//
// The essentials-only cost plan (2026-12-03) turned granite-guardian off (its
// Cloud Run ingress set to internal on 2026-12-04, so the API's /health probe
// gets a front-end 404) and dropped okx-chat-bot (heartbeat stale since
// 2026-11-25). Both kept reporting `down`, so /api/healthz rolled up to `down`
// and the status page showed red for services nobody meant to run.
// HEALTH_SWITCHED_OFF names them; a listed subsystem that still reads healthy
// keeps its real status, so a stale entry can never hide a working service.
import { describe, expect, it } from 'vitest';
import { holdIfSwitchedOff, switchedOffSubsystems } from '../api/_lib/ops/subsystem-health.js';

const guardian = {
	name: 'granite_guardian',
	label: 'Granite Guardian (governance model)',
	status: 'down',
	detail: 'self-hosted /health answered 404; /api/guardian/assess cannot answer',
};

describe('switchedOffSubsystems', () => {
	it('parses a comma list, trimming blanks and case', () => {
		expect([...switchedOffSubsystems({ HEALTH_SWITCHED_OFF: ' Granite_Guardian, okx_chat_bot ,, ' })]).toEqual([
			'granite_guardian',
			'okx_chat_bot',
		]);
	});

	it('is empty when unset', () => {
		expect(switchedOffSubsystems({}).size).toBe(0);
	});
});

describe('holdIfSwitchedOff', () => {
	const env = { HEALTH_SWITCHED_OFF: 'granite_guardian,okx_chat_bot' };

	it('marks a listed, unhealthy subsystem held and keeps the last reading', () => {
		const out = holdIfSwitchedOff(guardian, env);
		expect(out.status).toBe('held');
		expect(out.heldStatus).toBe('down');
		expect(out.detail).toContain('switched off on purpose');
		expect(out.detail).toContain('HEALTH_SWITCHED_OFF');
		expect(out.detail).toContain('/health answered 404');
	});

	it('keeps the real status of a listed subsystem that reads healthy', () => {
		const ok = { ...guardian, status: 'ok', detail: 'self-hosted model healthy' };
		expect(holdIfSwitchedOff(ok, env)).toBe(ok);
	});

	it('leaves unlisted subsystems alone', () => {
		const sniper = { name: 'sniper', label: 'Sniper', status: 'down', detail: 'heartbeat old' };
		expect(holdIfSwitchedOff(sniper, env)).toBe(sniper);
	});

	it('is a no-op with no list', () => {
		expect(holdIfSwitchedOff(guardian, {})).toBe(guardian);
	});
});
