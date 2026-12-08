// /api/notifications/unsubscribe?token=...: the link at the foot of every
// category email, and its List-Unsubscribe header.
//
//   GET   shows what the link will turn off and a button to confirm. A GET never
//         changes anything, because mail scanners and link previews fetch every
//         URL in an email, and a prefetch must not unsubscribe anyone.
//   POST  turns off email for the token's category and confirms. Mail clients
//         send this directly for one-click unsubscribe (RFC 8058, body
//         "List-Unsubscribe=One-Click"); the confirm button posts the same.
//
// The signed token is the only credential (api/_lib/email-unsubscribe.js), so no
// sign-in and no CSRF token: there is no session to ride, and the token already
// names the one account and category it can change. Idempotent: posting twice
// leaves the same state and shows the same confirmation.

import { cors, method, wrap, text, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { resultPage } from '../_lib/newsletter.js';
import {
	verifyUnsubscribeToken,
	unsubscribeEmailCategory,
	categoryLabel,
} from '../_lib/email-unsubscribe.js';

const PREFERENCES_PATH = '/dashboard/settings';
const HTML = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };

function esc(s) {
	return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function page(res, status, opts) {
	return text(res, status, resultPage(opts), HTML);
}

function confirmPage(token, label) {
	const heading = `Stop ${label.toLowerCase()} emails?`;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(heading)} · three.ws</title>
<style>
  body{font-family:-apple-system,system-ui,'Segoe UI',sans-serif;background:#080814;color:#eee;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}
  .card{max-width:460px;width:100%;background:#14141c;border:1px solid #2a2a36;border-radius:16px;padding:36px 32px;text-align:center}
  .brand{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6a5cff;margin:0 0 18px}
  h1{font-size:22px;margin:0 0 12px;letter-spacing:-.01em}
  p{color:#aaa;line-height:1.6;margin:0 0 24px;font-size:15px}
  form{margin:0 0 18px}
  button{font:inherit;cursor:pointer;border:0;padding:12px 24px;background:linear-gradient(135deg,#6a5cff,#ff5ca8);color:#fff;border-radius:10px;font-weight:600;font-size:15px;transition:filter .15s,transform .05s}
  button:hover{filter:brightness(1.1)}
  button:active{transform:translateY(1px)}
  button:focus-visible,a:focus-visible{outline:2px solid #fff;outline-offset:3px}
  a{color:#9d93ff}
  a:hover{color:#c3bcff}
</style>
</head>
<body><main class="card">
  <p class="brand">three.ws</p>
  <h1>${esc(heading)}</h1>
  <p>You will stop getting ${esc(label.toLowerCase())} emails. Your in-app notifications and every other email setting stay as they are.</p>
  <form method="post" action="/api/notifications/unsubscribe?token=${esc(encodeURIComponent(token))}">
    <button type="submit">Unsubscribe</button>
  </form>
  <a href="${PREFERENCES_PATH}">Choose exactly what you get instead</a>
</main></body>
</html>`;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: false })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const rl = await limits.newsletterConfirmIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const token = (new URL(req.url, 'http://x').searchParams.get('token') || '').trim();
	const claim = verifyUnsubscribeToken(token);
	if (!claim) {
		return page(res, 400, {
			heading: 'This link does not work',
			body: 'The unsubscribe link is incomplete or was changed. Open your notification settings to turn emails off there.',
			ctaLabel: 'Open notification settings',
			ctaHref: PREFERENCES_PATH,
		});
	}

	const label = categoryLabel(claim.category);
	if (req.method !== 'POST') return text(res, 200, confirmPage(token, label), HTML);

	try {
		await unsubscribeEmailCategory(claim.userId, claim.category);
	} catch (err) {
		console.error('[notifications/unsubscribe] update failed:', err?.message);
		return page(res, 503, {
			heading: 'We could not save that',
			body: 'Nothing changed yet. Try the link again in a minute, or turn the emails off in your notification settings.',
			ctaLabel: 'Open notification settings',
			ctaHref: PREFERENCES_PATH,
		});
	}

	return page(res, 200, {
		heading: 'Unsubscribed',
		body: `You will not get ${label.toLowerCase()} emails any more. You can turn them back on in your notification settings.`,
		ctaLabel: 'Open notification settings',
		ctaHref: PREFERENCES_PATH,
	});
});
