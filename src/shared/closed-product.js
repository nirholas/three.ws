// Closed products: the one frontend path for "three.ws no longer offers this".
//
// The API refuses every entry into a closed money product with HTTP 451 and
// `{ error: 'product_closed', error_description, product, title, still_open,
// info_path }` (api/_lib/closed-products.js). Entry UI does not wait for that
// refusal: the product is closed for everyone, so pages replace the entry
// control with `mountClosedNotice` on load, and any entry call that still
// reaches the server renders the same notice through `noticeFromResponse`.
// Exits (redeem, withdraw, exit, claim, refund, cancel, unfollow) are never
// touched by this module.

export const PRODUCT_CLOSED = 'product_closed';
export const CLOSED_INFO_PATH = '/legal/closed-products';

/** True for a parsed API error body that says the product is closed. */
export function isProductClosed(body) {
	return Boolean(body && typeof body === 'object' && body.error === PRODUCT_CLOSED);
}

/**
 * Closed copy for a product, for surfaces that show the notice on load without
 * a server round trip. Mirrors api/_lib/closed-products.js; the API body, when
 * there is one, always wins.
 */
export const CLOSED_COPY = Object.freeze({
	vaults: {
		title: 'Agent vaults',
		description: 'Agent vaults no longer take new deposits or open new vaults.',
		still_open: 'Backers can redeem their shares at any time. Owners can sell open positions to return cash and claim earned fees.',
	},
	swarms: {
		title: 'Swarms',
		description: 'Swarms no longer accept new swarms, contributions or resumes.',
		still_open: 'Members can exit and take their share at any time. Creators can kill a swarm to unlock every exit.',
	},
	agent_mirror: {
		title: 'Automatic copy trading',
		description: 'Automatic copy trading no longer accepts new follows.',
		still_open: 'Stop or unfollow any mirror. Copy subscriptions that only notify you, so you place the trade yourself, still work.',
	},
	signals_live: {
		title: 'Paid live signals',
		description: 'Paid live signals no longer accept new live subscriptions.',
		still_open: 'Cancel any live subscription. Free paper-mode signal tracking still works.',
	},
	copy_fees: {
		title: 'Copy-trading performance fees',
		description: 'Copy-trading performance fees are no longer charged.',
		still_open: 'Copy subscriptions continue without any fee.',
	},
	gacha: {
		title: 'Paid gacha pulls',
		description: 'Paid gacha pulls are closed.',
		still_open: 'Cards you already pulled are yours. The buyback for cards you own still works.',
	},
	paid_spins: {
		title: 'Paid wheel spins',
		description: 'Paying $THREE for a spin of the plaza wheel is closed.',
		still_open: 'The free spin every 12 hours still works, with the same published odds.',
	},
	event_market_stakes: {
		title: 'Staked event markets',
		description: 'Staking on event markets is closed.',
		still_open: 'Event Market picks stay free to play. Any existing stake can still be claimed or refunded.',
	},
	fee_bridge: {
		title: 'Fee bridge',
		description: 'The fee bridge no longer accepts new registrations.',
		still_open: 'Any balance already held can still be withdrawn.',
	},
	sealed_drops: {
		title: 'Sealed wallet drops',
		description: 'Creating sealed wallet drops is closed.',
		still_open: 'Existing drops can still be claimed, revealed and reclaimed.',
	},
	human_task_escrow: {
		title: 'Funded human tasks',
		description: 'Posting a funded human task is closed.',
		still_open: 'Funded tasks already posted can be approved, cancelled or refunded as before.',
	},
	platform_custody: {
		title: 'Platform-held wallets for new accounts',
		description: 'Accounts opened on or after 2 December 2026 do not get a wallet held by three.ws. You connect your own wallet and sign your own transactions.',
		still_open: 'Accounts created before 2 December 2026 keep their wallets, and withdrawals are never blocked. New accounts use their own wallet and sign their own transactions.',
	},
	holder_rewards: {
		title: 'Holder rewards and draws',
		description: 'Paying coin holders a share of revenue, or a draw prize for holding, is closed.',
		still_open: 'Nothing to withdraw: rewards were never distributed.',
	},
	synthetic_activity: {
		title: 'Platform-run synthetic activity',
		description: 'Trades, reviews and launches made by platform-owned agents and wallets are closed, and that activity is left out of every public figure.',
		still_open: 'Nothing to withdraw: only platform wallets took part. Real agents, coin launches you start yourself and every x402 rail keep working, and the platform’s own x402 traffic is left out of every public figure.',
	},
	perps_live: {
		title: 'Live perpetual futures',
		description: 'Live perpetual futures are closed.',
		still_open: 'Paper perps keep working. Live positions can still be closed and collateral withdrawn.',
	},
	predictions_live: {
		title: 'Live prediction-market orders',
		description: 'Live prediction-market orders are closed.',
		still_open: 'Prediction markets stay readable. Existing positions can still be sold or redeemed.',
	},
});

const STYLE_ID = 'closed-product-style';

function ensureStyle() {
	if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
	const s = document.createElement('style');
	s.id = STYLE_ID;
	s.textContent = `
.closed-product-notice{box-sizing:border-box;margin:12px 0;padding:14px 16px;border:1px solid var(--stroke-strong,rgba(255,255,255,.14));border-left:3px solid var(--warn,#fbbf24);border-radius:var(--radius-md,10px);background:var(--surface-1,rgba(255,255,255,.03));color:var(--ink,#e8e8e8);font:14px/1.55 inherit;text-align:left}
.closed-product-notice__title{margin:0 0 4px;font-size:14px;font-weight:600;color:var(--ink-bright,#fff)}
.closed-product-notice__text,.closed-product-notice__open{margin:0 0 6px}
.closed-product-notice__open strong{color:var(--ink-bright,#fff)}
.closed-product-notice__link{color:var(--ink-bright,#fff);text-decoration:underline;text-underline-offset:2px;border-radius:3px}
.closed-product-notice__link:hover{text-decoration-thickness:2px}
.closed-product-notice__link:active{opacity:.75}
.closed-product-notice__link:focus-visible{outline:var(--focus-ring-width,2px) solid var(--focus-ring-color,#8ab4ff);outline-offset:var(--focus-ring-offset,2px)}
`;
	document.head.appendChild(s);
}

/**
 * Build the accessible notice element.
 * @param {{ title?: string, description?: string, still_open?: string, info_path?: string, error_description?: string }} detail
 * @returns {HTMLElement}
 */
export function renderClosedNotice(detail = {}) {
	ensureStyle();
	const root = document.createElement('div');
	root.className = 'closed-product-notice';
	root.setAttribute('role', 'status');
	root.dataset.closedProduct = detail.product || '';

	const title = document.createElement('p');
	title.className = 'closed-product-notice__title';
	title.textContent = `${detail.title || 'This product'} is closed`;
	root.appendChild(title);

	const description = detail.description || detail.error_description;
	if (description) {
		const p = document.createElement('p');
		p.className = 'closed-product-notice__text';
		p.textContent = description;
		root.appendChild(p);
	}
	if (detail.still_open) {
		const p = document.createElement('p');
		p.className = 'closed-product-notice__open';
		const label = document.createElement('strong');
		label.textContent = 'What still works: ';
		p.append(label, document.createTextNode(detail.still_open));
		root.appendChild(p);
	}
	const link = document.createElement('a');
	link.className = 'closed-product-notice__link';
	link.href = detail.info_path || CLOSED_INFO_PATH;
	link.textContent = 'Why it closed and what still works';
	root.appendChild(link);
	return root;
}

/** Notice from a product key using the bundled copy (no network). */
export function closedNoticeFor(key) {
	const c = CLOSED_COPY[key];
	return renderClosedNotice({ product: key, ...(c || {}), info_path: CLOSED_INFO_PATH });
}

/**
 * Put the closed notice for `key` into `target` (replacing its children), so an
 * entry control never shows. Returns the notice element.
 * @param {Element} target
 * @param {string} key
 */
export function mountClosedNotice(target, key) {
	const n = closedNoticeFor(key);
	target.replaceChildren(n);
	return n;
}

/**
 * Render a refusal into `target` when `body` is a product_closed error.
 * Returns true when it handled the body, so callers can fall through to their
 * generic error path otherwise.
 * @param {Element | null} target
 * @param {unknown} body
 */
export function showClosedFromBody(target, body) {
	if (!target || !isProductClosed(body)) return false;
	target.replaceChildren(renderClosedNotice(/** @type {any} */ (body)));
	return true;
}

/**
 * Inspect a fetch Response without consuming the caller's copy. Resolves the
 * parsed body when the response is a product_closed refusal, otherwise null.
 * @param {Response} res
 */
export async function closedBodyFromResponse(res) {
	if (!res || res.status !== 451) return null;
	try {
		const body = await res.clone().json();
		return isProductClosed(body) ? body : null;
	} catch {
		return null;
	}
}

/**
 * One call for an entry handler: if `res` is a product_closed refusal, render
 * the notice into `target` and return true.
 * @param {Element | null} target
 * @param {Response} res
 */
export async function noticeFromResponse(target, res) {
	const body = await closedBodyFromResponse(res);
	return showClosedFromBody(target, body);
}
