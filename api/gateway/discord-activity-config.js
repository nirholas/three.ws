// GET /api/gateway/discord-activity-config: the handful of public values the
// Activity's client bundle needs before it can call discordSdk.ready(): the
// OAuth client id (public by design, Discord's own authorize() call sends it)
// and the CDN host Discord must proxy for R2-hosted previews. Baking these into
// the build would mean a rebuild every time the Developer Portal app changes;
// reading them from the Cloud Run service's env lets the owner wire a real
// Discord application without touching code.

import { cors, json, method, wrap } from '../_lib/http.js';
import { env } from '../_lib/env.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	// Not wired yet is a normal state the page renders, not a failure: a 503
	// here showed up as a failed request in every visitor's console.
	const clientId = process.env.DISCORD_CLIENT_ID;
	if (!clientId) return json(res, 200, { configured: false }, { 'cache-control': 'public, max-age=60' });

	let cdnHost = null;
	try {
		cdnHost = new URL(env.S3_PUBLIC_DOMAIN).host;
	} catch {
		cdnHost = null;
	}

	return json(res, 200, { configured: true, client_id: clientId, cdn_host: cdnHost }, { 'cache-control': 'public, max-age=60' });
});
