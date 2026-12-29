/**
 * Bounded-concurrency map. Results keep the order of `items`.
 */
export async function mapPool(items, limit, worker) {
	const list = [...items];
	const results = new Array(list.length);
	const width = Math.max(1, Math.min(limit, list.length));
	let cursor = 0;

	const run = async () => {
		for (;;) {
			const index = cursor++;
			if (index >= list.length) return;
			results[index] = await worker(list[index], index);
		}
	};

	await Promise.all(Array.from({ length: width }, run));
	return results;
}

/**
 * One shared limit for work started from many places. Returns `run(task)`,
 * which waits for a free slot before it calls `task`.
 */
export function createLimiter(limit) {
	const waiting = [];
	let active = 0;
	return async (task) => {
		if (active >= limit) await new Promise((resolve) => waiting.push(resolve));
		else active += 1;
		try {
			return await task();
		} finally {
			// Hand the slot straight to the next waiter, or give it back.
			const next = waiting.shift();
			if (next) next();
			else active -= 1;
		}
	};
}

/** Resolve after `ms`, used only for backoff between retries. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
