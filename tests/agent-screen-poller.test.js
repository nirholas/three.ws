import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	subscribeAgentScreen,
	activeScreenPollers,
	LIVE_INTERVAL_MS,
	DARK_INTERVAL_MS,
} from '../api/_lib/agent-screen-poller.js';

function fakeRedis(state) {
	const calls = { get: 0, lrange: 0, total: 0 };
	return {
		calls,
		async get(key) {
			if (key.endsWith(':rtotal')) {
				calls.total++;
				return state.total;
			}
			calls.get++;
			return state.frame;
		},
		async lrange() {
			calls.lrange++;
			return state.reactions;
		},
	};
}

const keys = (agentId) => ({
	agentId,
	frameKey: `agent:screen:${agentId}:frame`,
	reactionKey: `agent:screen:${agentId}:reactions`,
	reactionTotalKey: `agent:screen:${agentId}:rtotal`,
	reactionCap: 20,
});

// Let the poller's awaited reads settle between timer steps.
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('agent screen poller', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('polls once per agent however many viewers watch it', async () => {
		const state = { frame: JSON.stringify({ ts: 1 }), reactions: [] };
		const redis = fakeRedis(state);
		const ticks = [[], [], []];
		const unsubs = ticks.map((list) => subscribeAgentScreen(redis, keys('a1'), (t) => list.push(t)));
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		expect(redis.calls.get).toBe(1);
		expect(redis.calls.lrange).toBe(1);
		await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS * 4);
		await flush();
		expect(redis.calls.get).toBe(5);
		for (const list of ticks) expect(list.length).toBeGreaterThanOrEqual(5);
		unsubs.forEach((u) => u());
		expect(activeScreenPollers()).toBe(0);
	});

	it('slows down while the agent is dark and speeds up when a frame appears', async () => {
		const state = { frame: null, reactions: [] };
		const redis = fakeRedis(state);
		const unsub = subscribeAgentScreen(redis, keys('a2'), () => {});
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		await vi.advanceTimersByTimeAsync(DARK_INTERVAL_MS - 1);
		await flush();
		expect(redis.calls.get).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		await flush();
		expect(redis.calls.get).toBe(2);
		state.frame = JSON.stringify({ ts: 5 });
		await vi.advanceTimersByTimeAsync(DARK_INTERVAL_MS);
		await flush();
		const before = redis.calls.get;
		await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS * 2);
		await flush();
		expect(redis.calls.get - before).toBe(2);
		unsub();
	});

	it('stops polling when the last viewer leaves', async () => {
		const redis = fakeRedis({ frame: 'x', reactions: [] });
		const unsub = subscribeAgentScreen(redis, keys('a3'), () => {});
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		unsub();
		const n = redis.calls.get;
		await vi.advanceTimersByTimeAsync(DARK_INTERVAL_MS * 3);
		expect(redis.calls.get).toBe(n);
		expect(activeScreenPollers()).toBe(0);
	});

	it('reads the reaction total once per new reaction, not per viewer', async () => {
		const state = { frame: 'x', reactions: [], total: '7' };
		const redis = fakeRedis(state);
		const seen = [[], []];
		const unsubs = seen.map((list) => subscribeAgentScreen(redis, keys('a4'), (t) => t.total && list.push(t.total)));
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		state.reactions = [JSON.stringify({ ts: Date.now() + 10, emoji: '🔥' })];
		await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS * 3);
		await flush();
		expect(redis.calls.total).toBe(1);
		expect(seen[0]).toEqual([7]);
		expect(seen[1]).toEqual([7]);
		unsubs.forEach((u) => u());
	});

	it('gives a viewer joining a running poller the last state at once', async () => {
		const redis = fakeRedis({ frame: null, reactions: [] });
		const first = subscribeAgentScreen(redis, keys('a5'), () => {});
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		const late = [];
		const second = subscribeAgentScreen(redis, keys('a5'), (t) => late.push(t));
		await flush();
		expect(late).toHaveLength(1);
		expect(late[0].frameOk).toBe(true);
		expect(late[0].frame).toBe(null);
		expect(redis.calls.get).toBe(1);
		first();
		second();
	});

	it('keeps serving other viewers when a read fails', async () => {
		const redis = {
			get: vi.fn().mockRejectedValue(new Error('down')),
			lrange: vi.fn().mockResolvedValue([]),
		};
		const ticks = [];
		const unsub = subscribeAgentScreen(redis, keys('a6'), (t) => ticks.push(t));
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		expect(ticks[0].frameOk).toBe(false);
		expect(ticks[0].reactionsOk).toBe(true);
		await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS);
		await flush();
		expect(ticks.length).toBe(2);
		unsub();
	});
});
