/**
 * Runs `work` over `items` with at most `limit` in flight at once, starting each `staggerMs` after
 * the previous start. Results keep the order of `items`. Stops starting new items once `signal`
 * aborts; items never started are left out of the result as `undefined`.
 */
export async function runPool<T, R>(
	items: readonly T[],
	limit: number,
	work: (item: T, index: number) => Promise<R>,
	options: { staggerMs?: number; signal?: AbortSignal } = {},
): Promise<(R | undefined)[]> {
	const results: (R | undefined)[] = new Array<R | undefined>(items.length).fill(undefined);
	const stagger = options.staggerMs ?? 0;
	let next = 0;
	let lastStart = 0;
	const worker = async (): Promise<void> => {
		for (;;) {
			if (options.signal?.aborted) return;
			const index = next;
			next += 1;
			if (index >= items.length) return;
			if (stagger > 0 && index > 0) {
				const wait = lastStart + stagger - Date.now();
				lastStart = Math.max(Date.now(), lastStart + stagger);
				if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
				if (options.signal?.aborted) return;
			} else {
				lastStart = Date.now();
			}
			results[index] = await work(items[index] as T, index);
		}
	};
	const count = Math.max(1, Math.min(Math.floor(limit), items.length));
	await Promise.all(Array.from({ length: count }, worker));
	return results;
}
