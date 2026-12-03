// The service worker's runtime route for stable-named same-origin scripts and
// styles served verbatim from public/ (/style.css, /nav.js, /footer.js,
// /cookie-consent.js, ...). Kept in its own module so tests can run it through
// the real workbox strategy (tests/sw-app-shell-route.test.js).
//
// Unlike the hashed /assets/ chunks these keep ONE URL across deploys while
// their BYTES change, so StaleWhileRevalidate would hand a returning user last
// deploy's CSS against this deploy's freshly-served HTML. When a redesign
// renames classes or restructures the header/marketplace markup, the stale
// stylesheet no longer matches: the header collapses to overlapping text and
// the tab rail stacks vertically. NetworkFirst pins the live deploy's CSS/JS to
// its HTML: always fetch fresh, fall back to cache only when offline. A short
// network timeout keeps repeat visits fast. /assets/ is excluded so hashed
// chunks stay unrouted (see the runtimeCaching notes in vite.config.js).
//
// workbox-build serializes this object into the generated sw.js, so every
// function in it must be self-contained: no closures over module scope.
export const appShellAssetsRoute = {
	urlPattern: ({ url, request, sameOrigin }) =>
		sameOrigin &&
		!url.pathname.startsWith('/assets/') &&
		(request.destination === 'script' || request.destination === 'style'),
	handler: 'NetworkFirst',
	options: {
		cacheName: 'app-shell-assets',
		networkTimeoutSeconds: 4,
		expiration: {
			maxEntries: 80,
			maxAgeSeconds: 60 * 60 * 24 * 30,
		},
		cacheableResponse: { statuses: [200] },
		plugins: [
			{
				// The network failed and nothing is cached. Usually that means a
				// browser extension blocked the file by name (cookie-banner filter
				// lists match /cookie-consent.js), sometimes that the visitor is
				// offline on a first visit. Workbox's default is to throw
				// `no-response`, which surfaces as an uncaught promise rejection
				// in the worker on every page load. The page already gets its
				// own load error for the script, so answer with the network
				// error the browser would have produced without a worker.
				handlerDidError: async () => Response.error(),
			},
		],
	},
};
