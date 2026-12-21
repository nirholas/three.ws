/**
 * Crawler page for one model in the viewer (/viewer?src=<glb>)
 * ------------------------------------------------------------
 * GET /api/viewer-og?src=<glb>&title=<name>
 *
 * Wired via vercel.json: a crawler User-Agent on /viewer with a `src` lands
 * here. The viewer link is what every 3D Studio tool returns (viewer_url in
 * api/_mcp-studio/asset-links.js), so it is the link people paste after asking
 * Grok, Claude or ChatGPT for a model. It used to unfurl as the generic
 * "GLB Viewer" picture whatever it pointed at.
 *
 * Never indexed: the URL space is unbounded and /viewer itself is the page a
 * search engine should hold.
 */

import { cors, method, wrap } from './_lib/http.js';
import { env } from './_lib/env.js';
import { isSearchCrawler, renderCrawlerPage } from './_lib/crawler-page.js';
import { renderPosterUrl } from './_lib/creation-jsonld.js';
import { cardFrameUrl, cardModelUrl, playerCardsOn } from './_lib/player-card.js';
import { truncateChars } from './_lib/safe-text.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	const url = new URL(req.url, 'http://x');
	const origin = env.APP_ORIGIN || 'https://three.ws';
	const model = cardModelUrl(url.searchParams.get('src'), origin);
	// The title is the link author's text. It is shown only beside a model we
	// host or trust, so our card cannot be made to say anything about a file
	// from somewhere else.
	const given = (url.searchParams.get('title') || '').replace(/\s+/g, ' ').trim();
	const title = (model && truncateChars(given, 80)) || '3D model';
	const back = new URLSearchParams(url.searchParams);
	back.delete('card');

	res.statusCode = 200;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
	res.end(
		renderCrawlerPage({
			title,
			desc: 'A 3D model on three.ws. Turn it around, see it in AR, or make your own.',
			pageUrl: `${origin}/viewer?${back}`,
			ogImage: model ? renderPosterUrl(origin, model) : `${origin}/og-image.png`,
			origin,
			frameButton: 'Open in 3D',
			redirect: !isSearchCrawler(req.headers?.['user-agent']),
			noindex: true,
			player: model && playerCardsOn(url) ? cardFrameUrl(origin, { src: model, title }) : null,
			trail: [
				{ name: 'Home', path: '/' },
				{ name: 'Viewer', path: '/viewer' },
			],
			actions: [
				{ label: 'Open in 3D', href: `/viewer?${back}`, primary: true },
				{ label: 'Make your own', href: '/forge' },
			],
		}),
	);
});
