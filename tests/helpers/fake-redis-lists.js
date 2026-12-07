// An in-memory stand-in for the slice of the Upstash client the texture timing
// store uses (SET NX EX, LPUSH, LTRIM, LRANGE), with Upstash's return shapes:
// set with nx answers 'OK' or null, lrange answers numbers already parsed.

export function fakeRedisLists() {
	const strings = new Map();
	const lists = new Map();
	return {
		strings,
		lists,
		async set(key, value, opts = {}) {
			if (opts.nx && strings.has(key)) return null;
			strings.set(key, value);
			return 'OK';
		},
		async lpush(key, ...values) {
			const list = lists.get(key) || [];
			list.unshift(...values.reverse());
			lists.set(key, list);
			return list.length;
		},
		async ltrim(key, start, stop) {
			const list = lists.get(key) || [];
			lists.set(key, list.slice(start, stop + 1));
			return 'OK';
		},
		async lrange(key, start, stop) {
			const list = lists.get(key) || [];
			return list.slice(start, stop === -1 ? undefined : stop + 1);
		},
	};
}
