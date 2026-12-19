import { describe, expect, it } from 'vitest';
import { REALERT_MS, formatDuration, message, nextState, parseList } from '../workers/uptime-probe/index.js';

const T0 = Date.parse('2026-12-19T12:00:00Z');
const up = { ok: true, detail: 'https://three.ws/ answered 200' };
const down = { ok: false, detail: 'https://three.ws/ answered 530' };

describe('uptime probe state', () => {
	it('announces itself on the first run once a channel exists', () => {
		expect(nextState(null, up, T0, true).notice).toBe('watching');
		const silent = nextState(null, up, T0, false);
		expect(silent.notice).toBe(null);
		expect(silent.state.announced).toBe(false);
		expect(nextState(silent.state, up, T0 + 300_000, true).notice).toBe('watching');
	});

	it('alerts on the first failed run, re-alerts hourly, and reports recovery', () => {
		const s1 = nextState(null, up, T0, true).state;
		const s2 = nextState(s1, down, T0 + 300_000, true);
		expect(s2.notice).toBe('down');
		const s3 = nextState(s2.state, down, T0 + 600_000, true);
		expect(s3.notice).toBe(null);
		expect(s3.state.since).toBe(s2.state.since);
		const s4 = nextState(s3.state, down, T0 + 300_000 + REALERT_MS, true);
		expect(s4.notice).toBe('still-down');
		const s5 = nextState(s4.state, up, T0 + 300_000 + REALERT_MS + 300_000, true);
		expect(s5.notice).toBe('up');
		expect(message('up', s5.state, ['https://three.ws/'], T0 + 300_000 + REALERT_MS + 300_000).body).toContain('1 h 5 min');
	});

	it('retries a failed delivery on the next run', () => {
		const s1 = nextState(null, up, T0, true).state;
		const s2 = nextState(s1, down, T0 + 300_000, true).state;
		s2.lastNotified = null;
		expect(nextState(s2, down, T0 + 600_000, true).notice).toBe('still-down');
	});

	it('stays quiet while up', () => {
		const s1 = nextState(null, up, T0, true).state;
		expect(nextState(s1, up, T0 + 300_000, true).notice).toBe(null);
	});
});

describe('helpers', () => {
	it('formats durations', () => {
		expect(formatDuration(52_000)).toBe('52 s');
		expect(formatDuration(12 * 60_000)).toBe('12 min');
		expect(formatDuration(184 * 60_000)).toBe('3 h 4 min');
	});
	it('parses lists', () => {
		expect(parseList(' a@x.io, ,b@y.io ')).toEqual(['a@x.io', 'b@y.io']);
		expect(parseList(undefined)).toEqual([]);
	});
});
