// Google Cloud Marketplace landing page (pages/google-cloud-activate.html, route
// /google-cloud/activate). Google sends the buyer to the sign-up endpoint
// (POST /api/google-cloud-marketplace/signup), which verifies the sign-up token
// and redirects here. The page:
//
//   ?signup=1   a verified sign-up is pinned to this browser. Signed in, the buyer
//               links the Google Cloud account to their three.ws account (POST .../link),
//               which approves it with Google and switches the plan on. Signed out,
//               they sign in or create an account first and come straight back.
//   ?error=code a failed step, explained with the way to recover.
//   (nothing)   what this page is, the Google Cloud accounts already linked to the
//               signed-in user, and how to buy.
//
// The page reads everything through GET .../session, so a deployment that has not
// been configured says so instead of failing a purchase halfway.
// API: api/google-cloud-marketplace/[action].js. Doc: docs/google-cloud-marketplace.md.

import './microsoft-activate.css';

const API = '/api/google-cloud-marketplace';
const LISTING_URL = 'https://console.cloud.google.com/marketplace';
const RETURN_TO = '/google-cloud/activate?signup=1';

const root = document.getElementById('ma-root');
const live = document.getElementById('ma-live');

const GOOGLE_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285f4" d="M12 4.5a7.5 7.5 0 0 1 5.3 2.2l-2.2 2.2A4.4 4.4 0 0 0 12 7.6a4.4 4.4 0 0 0 0 8.8c2 0 3.2-1.1 3.6-2.6H12v-3h7.4c.1.4.1.8.1 1.2 0 4-2.7 6.5-7.5 6.5a7.5 7.5 0 0 1 0-15z"/></svg>';

const STATE = {
	ENTITLEMENT_ACTIVATION_REQUESTED: ['Waiting for activation', 'is-warn'],
	ENTITLEMENT_ACTIVE: ['Active', 'is-good'],
	ENTITLEMENT_PENDING_CANCELLATION: ['Ends at the close of the term', 'is-warn'],
	ENTITLEMENT_PENDING_PLAN_CHANGE: ['Plan change in progress', 'is-warn'],
	ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL: ['Plan change in progress', 'is-warn'],
	ENTITLEMENT_CANCELLED: ['Cancelled', 'is-bad'],
	ENTITLEMENT_SUSPENDED: ['Suspended', 'is-bad'],
};

const PLAN_LABEL = { pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' };

// Every code the API can put in ?error=, with what happened and what to do.
const ERRORS = {
	invalid_token: ['This sign-up link is not valid', 'Google Cloud Marketplace sent a sign-up token that did not pass verification. Open three.ws in Cloud Marketplace and choose "Sign up with three.ws" again.', 'marketplace'],
	token_expired: ['This sign-up link expired', 'A sign-up token is valid for five minutes. Open three.ws in Cloud Marketplace and choose "Sign up with three.ws" again.', 'marketplace'],
	signup_expired: ['This sign-up session expired', 'For your security a sign-up stays pinned to this browser for one hour. Open three.ws in Cloud Marketplace and choose "Sign up with three.ws" again.', 'marketplace'],
	not_configured: ['Google Cloud purchases are not switched on yet', 'This deployment is not connected to Google Cloud Marketplace yet. Your order stays pending and you are not charged until it is activated. Contact support.', 'support'],
	already_linked: ['This Google Cloud account belongs to another three.ws account', 'A Google Cloud account links to one three.ws account only. Sign in with the account it was first linked to, or contact support to move it.', 'support'],
	account_deleted: ['This Google Cloud account was deleted', 'Google reports the account as deleted, so there is nothing to activate. Sign up again from Cloud Marketplace with a new order.', 'marketplace'],
	account_not_found: ['Google does not know this account', 'The account could not be found. It may have been closed before activation. Check it in Google Cloud Marketplace.', 'marketplace'],
	rate_limited: ['Too many attempts', 'Wait a minute and try again.', 'retry'],
	unauthorized: ['Sign in to continue', 'Sign in to three.ws, then link your Google Cloud account.', 'login'],
	csrf_missing: ['Your session could not be confirmed', 'Reload the page and try again.', 'retry'],
	csrf_invalid: ['Your session could not be confirmed', 'Reload the page and try again.', 'retry'],
	publisher_forbidden: ['three.ws could not reach this account', 'Google refused our request for this account. Contact support and include the time you saw this.', 'support'],
	publisher_auth_failed: ['three.ws could not reach Google', 'Our connection to Google Cloud Marketplace failed. Try again in a few minutes.', 'retry'],
	procurement_rejected: ['Google did not accept the activation', 'Your account is linked but Google did not accept the request. Try again; you are not charged until activation succeeds.', 'retry'],
	marketplace_error: ['Google Cloud Marketplace is not answering', 'Google returned an error. Try again in a few minutes.', 'retry'],
	network: ['Could not reach three.ws', 'Check your connection and try again.', 'reload'],
};

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function date(v) {
	if (!v) return 'Not set';
	const d = new Date(v);
	return Number.isNaN(d.getTime()) ? 'Not set' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

function render(html, announce) {
	root.innerHTML = html;
	root.setAttribute('aria-busy', 'false');
	if (announce) live.textContent = announce;
	const focus = root.querySelector('[data-autofocus]');
	if (focus) focus.focus();
}

function skeleton() {
	root.setAttribute('aria-busy', 'true');
	root.innerHTML = '<div class="ma-skel is-title" aria-hidden="true"></div><div class="ma-skel is-card" aria-hidden="true"></div>';
}

function header(eyebrow, title, lede) {
	return `<p class="ma-eyebrow">${esc(eyebrow)}</p><h1 class="ma-h1">${esc(title)}</h1>${lede ? `<p class="ma-lede">${esc(lede)}</p>` : ''}`;
}

function stateBadge(state) {
	const [label, cls] = STATE[state] || [state || 'Unknown', ''];
	return `<span class="ma-badge ${cls}">${esc(label)}</span>`;
}

function entitlementFacts(ent) {
	const plan = ent.plan ? PLAN_LABEL[ent.plan] || ent.plan : `${ent.plan_id || 'Unknown'} (not available)`;
	return `<dl class="ma-facts">
		<dt>Plan</dt><dd>${esc(plan)}</dd>
		<dt>Status</dt><dd>${stateBadge(ent.state)}</dd>
		<dt>${ent.pending_cancellation ? 'Ends' : 'Term ends'}</dt><dd>${ent.term_end ? esc(date(ent.term_end)) : 'Renews until cancelled'}</dd>
	</dl>`;
}

function entitlementList(entitlements) {
	if (!entitlements.length) return '<p class="ma-hint">No order is attached to this account yet. Choose a plan in Google Cloud Marketplace and it appears here.</p>';
	return entitlements.map(entitlementFacts).join('');
}

const loginHref = `/login?next=${encodeURIComponent(RETURN_TO)}`;
const registerHref = `/register?next=${encodeURIComponent(RETURN_TO)}`;

// ── States ──────────────────────────────────────────────────────────────────

function renderIntro(session) {
	const unready = session && !session.ready
		? '<p class="ma-hint" role="status">Google Cloud purchases are not switched on for this deployment yet, so there is nothing to activate here today.</p>'
		: '';
	const linked = session?.accounts?.length
		? `<section class="ma-card"><h2>Your Google Cloud accounts</h2>${session.accounts.map((a) => `${entitlementList(a.entitlements)}`).join('')}
			<div class="ma-actions"><a class="ma-btn ma-btn-primary" href="/dashboard">Open dashboard</a><a class="ma-btn" href="/billing">Billing</a></div></section>`
		: '';
	render(`${header('Google Cloud Marketplace', 'Activate a three.ws subscription', 'Bought three.ws on Google Cloud Marketplace? This is where the order is linked to your three.ws account.')}
		${linked}
		<section class="ma-card">
			<h2>How activation works</h2>
			<ol class="ma-steps">
				<li>Choose a three.ws plan in Google Cloud Marketplace and select <strong>Sign up with three.ws</strong>.</li>
				<li>Google brings you here with the order attached. Sign in to three.ws, or create an account.</li>
				<li>Link your Google Cloud account. three.ws confirms it with Google and your plan is active straight away.</li>
			</ol>
			${unready}
			<p class="ma-hint">You are billed by Google Cloud only after activation, on your Google Cloud invoice.</p>
			<div class="ma-actions">
				<a class="ma-btn ma-btn-primary" href="${LISTING_URL}" rel="noopener" target="_blank" ${linked ? '' : 'data-autofocus'}>Find three.ws on Google Cloud Marketplace</a>
				<a class="ma-btn" href="/pricing">Compare plans</a>
				${session?.signed_in ? '' : '<a class="ma-btn" href="/login?next=%2Fgoogle-cloud%2Factivate">Sign in</a>'}
			</div>
		</section>`);
}

function renderError(code, retry, detail) {
	const [title, body, kind] = ERRORS[code] || ['Something went wrong', detail || 'The request did not complete. Try again.', 'retry'];
	let actions = '';
	if (kind === 'marketplace') actions = `<a class="ma-btn ma-btn-primary" href="${LISTING_URL}" rel="noopener" target="_blank" data-autofocus>Open Google Cloud Marketplace</a>`;
	else if (kind === 'support') actions = '<a class="ma-btn ma-btn-primary" href="/support" data-autofocus>Contact support</a>';
	else if (kind === 'login') actions = `<a class="ma-btn ma-btn-primary" href="${loginHref}" data-autofocus>Sign in</a>`;
	else if (kind === 'reload') actions = '<button type="button" class="ma-btn ma-btn-primary" data-reload data-autofocus>Reload</button>';
	else actions = '<button type="button" class="ma-btn ma-btn-primary" data-retry data-autofocus>Try again</button>';
	render(`${header('Google Cloud Marketplace', title)}
		<section class="ma-card is-error" role="alert"><p>${esc(body)}</p>${detail && ERRORS[code] ? `<p class="ma-hint">${esc(detail)}</p>` : ''}
			<div class="ma-actions">${actions}</div></section>`, title);
	root.querySelector('[data-retry]')?.addEventListener('click', () => (retry ? retry() : load()));
	root.querySelector('[data-reload]')?.addEventListener('click', () => window.location.reload());
}

function renderLinkPrompt(session) {
	const account = session.account;
	const who = session.signed_in
		? `<p>You are signed in to three.ws as <strong>${esc(session.signed_in.display_name || session.signed_in.email)}</strong>. The Google Cloud account will be linked to this account.</p>`
		: '<p>Sign in to three.ws, or create an account, to link your Google Cloud purchase. You return here straight after.</p>';
	const action = session.signed_in
		? `<button type="button" class="ma-btn ma-btn-primary" data-link data-autofocus>${GOOGLE_MARK}<span>Link my Google Cloud account</span></button>`
		: `<a class="ma-btn ma-btn-primary" href="${loginHref}" data-autofocus>Sign in</a><a class="ma-btn" href="${registerHref}">Create an account</a>`;
	render(`${header('Google Cloud Marketplace', 'Activate your three.ws subscription', 'Google confirmed your sign-up. One step left.')}
		<section class="ma-card">${entitlementList(account.entitlements)}${who}
			<div class="ma-actions">${action}</div>
			<p class="ma-hint">The sign-up stays pinned to this browser for one hour. Google bills you only after activation.</p>
		</section>`, 'Your Google Cloud sign-up is verified');
	root.querySelector('[data-link]')?.addEventListener('click', (e) => link(e.currentTarget));
}

function renderLinked(accounts, plan) {
	const entitlements = accounts.flatMap((a) => a.entitlements);
	const active = entitlements.some((e) => e.entitled);
	render(`${header('Google Cloud Marketplace', active ? 'Your subscription is active' : 'Your Google Cloud account is linked', active ? '' : 'Choose a plan in Google Cloud Marketplace and it activates here as soon as Google confirms the order.')}
		<section class="ma-card ${active ? 'is-good' : ''}">${entitlementList(entitlements)}
			${plan ? `<p>Your three.ws plan is now <strong>${esc(PLAN_LABEL[plan] || plan)}</strong>.</p>` : ''}
			<div class="ma-actions"><a class="ma-btn ma-btn-primary" href="/dashboard" data-autofocus>Open dashboard</a><a class="ma-btn" href="/billing">Billing</a></div>
		</section>`, active ? 'Your subscription is active' : 'Your Google Cloud account is linked');
}

// ── Actions ─────────────────────────────────────────────────────────────────

async function csrfToken() {
	const res = await fetch('/api/csrf-token', { credentials: 'include' });
	if (!res.ok) throw new Error('csrf');
	const body = await res.json();
	return body.token;
}

async function link(button) {
	button.disabled = true;
	live.textContent = 'Linking your Google Cloud account';
	let res;
	let body;
	try {
		const token = await csrfToken();
		res = await fetch(`${API}/link`, {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', 'x-csrf-token': token },
			body: '{}',
		});
		body = await res.json().catch(() => ({}));
	} catch {
		return renderError('network', () => load());
	}
	if (!res.ok) return renderError(body?.error || 'marketplace_error', () => load(), body?.error_description || body?.message);
	history.replaceState(null, '', '/google-cloud/activate');
	renderLinked(body.accounts || [], body.plan);
}

async function load() {
	skeleton();
	const params = new URLSearchParams(window.location.search);
	const err = params.get('error');
	if (err) {
		history.replaceState(null, '', '/google-cloud/activate');
		return renderError(err, () => load());
	}
	live.textContent = 'Loading your Google Cloud purchase';
	let res;
	let session;
	try {
		res = await fetch(`${API}/session`, { credentials: 'include' });
		session = await res.json().catch(() => ({}));
	} catch {
		return renderError('network', () => load());
	}
	if (!res.ok) return renderError(session?.error || 'marketplace_error', () => load(), session?.error_description);

	if (params.get('signup') && !session.account) return renderError('signup_expired');
	if (!session.account) return renderIntro(session);
	if (!session.ready) return renderError('not_configured');
	if (session.account.linked_to_other) return renderError('already_linked');
	if (session.account.linked_to_you) return renderLinked(session.accounts || [session.account], null);
	return renderLinkPrompt(session);
}

load();
