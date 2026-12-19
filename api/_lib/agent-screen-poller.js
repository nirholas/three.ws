// One Redis poll per watched agent, shared by every viewer watching it.
//
// /api/agent-screen-stream used to run its own loop per open viewer: a GET of
// the agent's frame plus an LRANGE of its reactions every 500 ms, about 4 Redis
// commands a second per viewer whether or not the agent was casting. On
// 2026-12-19 that was half of all Redis traffic (~12 commands/s from a handful
// of open tabs) and it drained a free Upstash allowance in hours.
//
// This module runs a single poller per agent for as long as anyone watches it.
// Each tick reads the frame and the recent reactions once and hands the same
// result to every subscriber, which keeps its own "what have I already sent"
// state. While the agent has no frame (dark: most agents, most of the time) the
// poller slows to DARK_INTERVAL_MS; it returns to LIVE_INTERVAL_MS as soon as a
// frame appears. The windowed reaction total is read only when a reaction newer
// than any seen before shows up, once for all subscribers.

export const LIVE_INTERVAL_MS = 500;
export const DARK_INTERVAL_MS = 3_000;

/**
 * @typedef {object} ScreenTick
 * @property {boolean} frameOk   false when the frame read failed (keep the last state)
 * @property {unknown} frame     raw frame value (null when the agent is dark)
 * @property {boolean} reactionsOk
 * @property {unknown[]} recent  raw recent-reaction records, newest first
 * @property {number|undefined} total  windowed reaction total, read only when a new reaction appeared
 */

/** @type {Map<string, { subs: Set<(tick: ScreenTick) => void>, timer: any, running: boolean, newestReactionTs: number, last: ScreenTick|null }>} */
const pollers = new Map();

function recordTs(value) {
	if (value && typeof value === 'object') return Number(value.ts) || 0;
	if (typeof value !== 'string') return 0;
	try {
		return Number(JSON.parse(value)?.ts) || 0;
	} catch {
		return 0;
	}
}

/**
 * Watch an agent's screen. `onTick` runs after every poll with the shared
 * result. Returns an unsubscribe function; the poller stops when the last
 * subscriber leaves.
 *
 * @param {{ get: Function, lrange: Function }} redis
 * @param {{ agentId: string, frameKey: string, reactionKey: string, reactionTotalKey: string, reactionCap: number }} keys
 * @param {(tick: ScreenTick) => void} onTick
 * @param {{ setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout }} [timers]
 */
export function subscribeAgentScreen(redis, keys, onTick, timers = {}) {
	const setTimer = timers.setTimer || setTimeout;
	const clearTimer = timers.clearTimer || clearTimeout;
	const id = keys.agentId;
	let poller = pollers.get(id);
	if (!poller) {
		// Reactions that already exist when watching starts are not "new": the
		// stream only replays reactions that arrive after a viewer connects.
		poller = { subs: new Set(), timer: null, running: false, newestReactionTs: Date.now(), last: null };
		pollers.set(id, poller);
	}
	poller.subs.add(onTick);

	const schedule = (ms) => {
		if (poller.timer || poller.subs.size === 0) return;
		poller.timer = setTimer(tick, ms);
	};

	async function tick() {
		poller.timer = null;
		if (poller.subs.size === 0 || poller.running) return;
		poller.running = true;
		/** @type {ScreenTick} */
		const result = { frameOk: false, frame: null, reactionsOk: false, recent: [], total: undefined };
		try {
			const [frame, recent] = await Promise.allSettled([
				redis.get(keys.frameKey),
				redis.lrange(keys.reactionKey, 0, keys.reactionCap - 1),
			]);
			if (frame.status === 'fulfilled') {
				result.frameOk = true;
				result.frame = frame.value ?? null;
			}
			if (recent.status === 'fulfilled') {
				result.reactionsOk = true;
				result.recent = Array.isArray(recent.value) ? recent.value : [];
				const newest = result.recent.reduce((max, x) => Math.max(max, recordTs(x)), 0);
				if (newest > poller.newestReactionTs) {
					poller.newestReactionTs = newest;
					result.total = Number(await redis.get(keys.reactionTotalKey).catch(() => null)) || undefined;
				}
			}
		} finally {
			poller.running = false;
		}
		poller.last = result;
		for (const sub of [...poller.subs]) {
			try {
				sub(result);
			} catch {
				/* one broken viewer must not stop the others */
			}
		}
		const dark = result.frameOk && !result.frame;
		schedule(dark ? DARK_INTERVAL_MS : LIVE_INTERVAL_MS);
	}

	// A poller that is already running keeps its cadence; a new one polls now,
	// so the first viewer of an agent sees its state straight away. A viewer who
	// joins a running poller gets the last result at once instead of waiting up
	// to DARK_INTERVAL_MS (its reaction cursor starts at connect time, so the
	// replayed reactions are all older and none are re-sent).
	if (!poller.timer && !poller.running) schedule(0);
	else if (poller.last) {
		const last = poller.last;
		Promise.resolve().then(() => {
			if (poller.subs.has(onTick)) onTick({ ...last, total: undefined });
		});
	}

	return function unsubscribe() {
		poller.subs.delete(onTick);
		if (poller.subs.size === 0) {
			if (poller.timer) clearTimer(poller.timer);
			poller.timer = null;
			if (pollers.get(id) === poller) pollers.delete(id);
		}
	};
}

/** For tests and health output: how many agents are being polled right now. */
export function activeScreenPollers() {
	return pollers.size;
}
