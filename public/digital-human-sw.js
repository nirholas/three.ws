// Kiosk asset cache for the digital human (/audio2face?kiosk=1).
//
// Registered only by src/voice/digital-human-page.js in kiosk mode, scoped to
// the page's own path, so it controls that page and nothing else on the site
// (the site-wide Workbox worker keeps every other route). A booth on flaky
// Wi-Fi that reloads must still show the avatar: this worker keeps
//   - the avatar rigs (*.glb / *.vrm, same origin),
//   - the Draco and Basis decoders (wherever the viewer loaded them from),
//   - the page document itself, served from cache only when the network fails.
// It never answers /api (every turn is live) and never answers build chunks or
// module scripts: the HTTP cache already holds those (immutable), and a worker
// answering a modulepreload makes Chrome refetch it and warn in the console.

const CACHE = 'digital-human-kiosk-v1';
const NAV_TIMEOUT_MS = 4000;

const isModel = (url) => url.origin === self.location.origin && /\.(glb|vrm)$/i.test(url.pathname);
const isDecoder = (url) => /\/(draco|basis)\/[^/]+\.(js|wasm)$/i.test(url.pathname);

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const names = await caches.keys();
			await Promise.all(
				names
					.filter((n) => n.startsWith('digital-human-kiosk-') && n !== CACHE)
					.map((n) => caches.delete(n)),
			);
			await self.clients.claim();
		})(),
	);
});

// The page sends the avatars it offers and its own URL; fetch any not cached.
self.addEventListener('message', (event) => {
	if (event.data?.type !== 'warm' || !Array.isArray(event.data.urls)) return;
	const urls = event.data.urls
		.map((u) => new URL(u, self.location.origin))
		.filter((u) => u.origin === self.location.origin && !u.pathname.startsWith('/api/'));
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			let cached = 0;
			for (const u of urls) {
				try {
					if (await cache.match(u.href, { ignoreSearch: true })) {
						cached++;
						continue;
					}
					const res = await fetch(u.href, { credentials: 'same-origin' });
					if (res.ok) {
						await cache.put(u.href, res);
						cached++;
					}
				} catch {
					// Offline right now: the next warm (or the next fetch) fills it.
				}
			}
			event.source?.postMessage({ type: 'warmed', cached, total: urls.length });
		})(),
	);
});

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.pathname.startsWith('/api/')) return;
	if (req.mode === 'navigate') {
		event.respondWith(networkFirst(req));
		return;
	}
	if (isModel(url) || isDecoder(url)) event.respondWith(cacheFirst(req));
});

// Rigs and decoders change rarely and are large: serve the cached copy at once
// and refresh it in the background so a redeployed avatar lands next load.
async function cacheFirst(req) {
	const cache = await caches.open(CACHE);
	const hit = await cache.match(req, { ignoreSearch: true });
	const refresh = fetch(req)
		.then((res) => {
			if (res.ok) cache.put(req, res.clone());
			return res;
		})
		.catch(() => null);
	if (hit) return hit;
	const res = await refresh;
	return res || Response.error();
}

// The document always comes from the network while it answers, so the booth
// runs the current deploy; the cached copy is only for a dead or stalled link.
async function networkFirst(req) {
	const cache = await caches.open(CACHE);
	const net = fetch(req).then((res) => {
		if (res.ok) cache.put(req, res.clone());
		return res;
	});
	net.catch(() => {}); // a late failure after the cache answered is not an error
	const timer = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
	try {
		const first = await Promise.race([net, timer]);
		if (first) return first;
	} catch {
		// Network failed outright: fall through to the cache.
	}
	const hit = await cache.match(req, { ignoreSearch: true });
	if (hit) return hit;
	return net;
}
