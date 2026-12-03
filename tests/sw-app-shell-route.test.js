// The service worker's app-shell route (scripts/vite/sw-app-shell-route.mjs)
// run through the real workbox NetworkFirst strategy, the one generateSW wires
// it to in the built sw.js.
//
// The bug: a browser extension blocks a same-origin script by its file name
// (cookie-banner filter lists match /cookie-consent.js). The worker's fetch
// rejects, nothing is cached, and workbox raised `no-response` as an uncaught
// promise rejection in the worker on every page load:
//   Uncaught (in promise) no-response: no-response :: [{"url":".../cookie-consent.js"}]
// The page already sees the failure as its own script error, so the worker must
// answer with a network error instead of throwing.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { appShellAssetsRoute } from '../scripts/vite/sw-app-shell-route.mjs';

let NetworkFirst;
let CacheableResponsePlugin;
const cached = new Map();

beforeAll(async () => {
	globalThis.self = globalThis;
	globalThis.location ??= new URL('https://three.ws/');
	globalThis.ExtendableEvent ??= class ExtendableEvent {
		waitUntil() {}
	};
	globalThis.FetchEvent ??= class FetchEvent extends globalThis.ExtendableEvent {};
	globalThis.caches = {
		open: async () => ({
			match: async (req) => cached.get(typeof req === 'string' ? req : req.url),
			put: async (req, res) => {
				cached.set(typeof req === 'string' ? req : req.url, res);
			},
		}),
		match: async (req) => cached.get(typeof req === 'string' ? req : req.url),
	};
	({ NetworkFirst } = await import('workbox-strategies'));
	({ CacheableResponsePlugin } = await import('workbox-cacheable-response'));
});

afterEach(() => {
	cached.clear();
	vi.unstubAllGlobals();
});

// The strategy exactly as workbox-build's runtime-caching converter builds it
// (expiration is left out: it needs IndexedDB and plays no part in a miss).
function buildStrategy() {
	const { options } = appShellAssetsRoute;
	return new NetworkFirst({
		cacheName: options.cacheName,
		networkTimeoutSeconds: options.networkTimeoutSeconds,
		plugins: [new CacheableResponsePlugin(options.cacheableResponse), ...(options.plugins || [])],
	});
}

function event() {
	return new globalThis.ExtendableEvent();
}

describe('service worker app-shell route', () => {
	it('answers a blocked fetch with no cached copy as a network error, without rejecting', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}));
		const request = new Request('https://three.ws/cookie-consent.js');
		const [responsePromise, donePromise] = buildStrategy().handleAll({ request, event: event() });
		const outcome = await Promise.allSettled([responsePromise, donePromise]);
		expect(outcome.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled']);
		expect(outcome[0].value.type).toBe('error');
	});

	it('still serves the cached copy when the network fails', async () => {
		cached.set('https://three.ws/nav.js', new Response('cached-nav', { status: 200 }));
		vi.stubGlobal('fetch', vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}));
		const request = new Request('https://three.ws/nav.js');
		const response = await buildStrategy().handle({ request, event: event() });
		expect(await response.text()).toBe('cached-nav');
	});

	it('still serves the live response when the network answers', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('live-nav', { status: 200 })));
		const request = new Request('https://three.ws/nav.js');
		const response = await buildStrategy().handle({ request, event: event() });
		expect(await response.text()).toBe('live-nav');
	});

	it('keeps every function self-contained so workbox-build can serialize it into sw.js', () => {
		for (const plugin of appShellAssetsRoute.options.plugins || []) {
			for (const fn of Object.values(plugin)) {
				const revived = new Function(`return (${fn.toString()})`)();
				expect(typeof revived).toBe('function');
			}
		}
	});
});
