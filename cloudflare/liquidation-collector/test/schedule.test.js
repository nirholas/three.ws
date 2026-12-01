import { describe, it, expect } from 'vitest';

import { RECONNECT_MS, STALE_MS, TICK_MS, isStale, nextAlarmAt } from '../src/schedule.js';

const now = 1_800_000_000_000;

describe('keep-alive cadence', () => {
	it('ticks well inside the 70 s idle-eviction floor', () => {
		expect(TICK_MS).toBeLessThan(70_000 / 2);
	});
});

describe('nextAlarmAt', () => {
	it('defaults to the regular tick', () => {
		expect(nextAlarmAt(now, [null, null, null])).toBe(now + TICK_MS);
	});

	it('fires early for a lane due to reconnect', () => {
		expect(nextAlarmAt(now, [null, now + RECONNECT_MS, now + 60 * 60 * 1000])).toBe(now + RECONNECT_MS);
	});

	it('ignores retries later than the tick (Binance hourly re-probe)', () => {
		expect(nextAlarmAt(now, [now + 60 * 60 * 1000, null, null])).toBe(now + TICK_MS);
	});

	it('never schedules in the past or sooner than 1 s', () => {
		expect(nextAlarmAt(now, [now - 10_000, 0])).toBe(now + 1_000);
	});
});

describe('isStale', () => {
	it('never flags a lane that is not connected', () => {
		expect(isStale('OKX', { connectedAt: null, lastFrameAt: null }, now)).toBe(false);
	});

	it('flags a ping-answering lane after 90 s of silence', () => {
		const lane = { connectedAt: now - 10 * 60_000, lastFrameAt: now - STALE_MS.Bybit - 1 };
		expect(isStale('Bybit', lane, now)).toBe(true);
		expect(isStale('Bybit', { ...lane, lastFrameAt: now - 5_000 }, now)).toBe(false);
	});

	it('measures from the connect time when no frame has arrived yet', () => {
		expect(isStale('OKX', { connectedAt: now - 30_000, lastFrameAt: null }, now)).toBe(false);
		expect(isStale('OKX', { connectedAt: now - STALE_MS.OKX - 1, lastFrameAt: null }, now)).toBe(true);
	});

	it('gives Binance a longer leash because it has no app-level ping', () => {
		const lane = { connectedAt: now - 60 * 60_000, lastFrameAt: now - 5 * 60_000 };
		expect(isStale('Binance', lane, now)).toBe(false);
		expect(isStale('OKX', lane, now)).toBe(true);
	});
});
