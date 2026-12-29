/**
 * SkillPaymentModal — self-contained skill purchase flow for the agent-3d
 * embed element. Renders inside the shadow DOM so it works on any host page
 * without colliding with host CSS.
 *
 * Usage:
 *   const modal = new SkillPaymentModal(shadowRoot, agentId);
 *   const purchased = await modal.show({ skill, price });
 *   if (purchased) runtime.skillAccess = refreshedChecker;
 */

import { buildReceiptHTML, buildReceiptText } from './shared/payment-receipt.js';
import { showAddFunds } from './shared/add-funds.js';
import { ensureRiskAck } from './shared/risk-ack.js';
import { resolveTokenProgramId } from './shared/spl-token-program.js';
import { formatTokenAmount, priceQuote, quoteUsdEq } from './shared/token-price.js';
import { apiFetch } from './api.js';
import { isPageOrigin } from './shared/embed-api-origin.js';
import { log } from './shared/log.js';
import { trapFocus } from './shared/focus-trap.js';

const PRICE_UNKNOWN = 'Shown at checkout';

function escHtml(s) {
	return String(s == null ? '' : s)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Lazy-load Solana modules via bundled npm deps. Dynamic import keeps the
// Solana SDKs out of the initial chunk; Vite splits them into their own
// asset that's only fetched when a payment actually happens.
let _web3 = null;
let _spl = null;
async function loadSolana() {
	if (!_web3) _web3 = await import('@solana/web3.js');
	if (!_spl) _spl = await import('@solana/spl-token');
	return { web3: _web3, spl: _spl };
}

/** The Solana modules plus the RPC connection `surface` (modal or chip) reuses. */
async function openChain(surface) {
	const { web3, spl } = await loadSolana();
	if (!surface._connection) {
		const rpc = window.__solanaRpc || `${surface._apiOrigin || window.location.origin}/api/solana-rpc`;
		surface._connection = new web3.Connection(rpc, 'confirmed');
	}
	return { web3, spl, connection: surface._connection };
}

/**
 * Have the connected wallet sign `tx` and broadcast it; resolves to the signature.
 *
 * Wallet-adapter providers bring sendTransaction. Phantom's injected provider does
 * not, so sign there and send through our own connection, falling back to the
 * wallet's own broadcast when it cannot hand the signed transaction back.
 */
async function sendWithWallet(wallet, tx, { connection, web3 }) {
	if (typeof wallet.sendTransaction === 'function') return wallet.sendTransaction(tx, connection);
	if (typeof wallet.signTransaction === 'function') {
		const signed = (await wallet.signTransaction(tx)).serialize();
		try {
			return await connection.sendRawTransaction(signed, {
				preflightCommitment: 'confirmed',
				maxRetries: 5,
			});
		} catch (e) {
			// Only an answer from the RPC proves the transfer was refused. A lost
			// connection may have dropped the reply rather than the request.
			if (!(e instanceof web3.SendTransactionError)) e.maybeSent = true;
			throw e;
		}
	}
	const { signature } = await wallet.signAndSendTransaction(tx);
	return signature;
}

/** Whether the purchase the server created costs what the buyer was shown. */
function isShownPrice(shown, purchase) {
	return shown?.amount === String(purchase.amount) && shown.currency_mint === purchase.currency_mint;
}

/** "Not enough THREE. Need 5.00 THREE, have 1.00." */
function shortfallText({ symbol, decimals, text }, currentAtomic) {
	const have = currentAtomic != null ? `, have ${formatTokenAmount(currentAtomic, decimals)}` : '';
	return `Not enough ${symbol}. Need ${text}${have}.`;
}

const MAYBE_SENT =
	'Couldn\'t tell whether the payment was sent. Don\'t pay again until you have checked your wallet.';

function receiptAmount({ amount, symbol, text }) {
	return symbol === 'USDC' ? { usdcAtomic: amount } : { amountLabel: text };
}

const STYLE = `
.pay-chip {
	background: rgba(255,255,255,.04);
	border: 1px solid rgba(255,255,255,.11);
	border-radius: 12px; padding: 12px 14px; margin: 2px 0;
	animation: pay-chip-in .24s cubic-bezier(.16,1,.3,1) both;
}
@keyframes pay-chip-in {
	from { opacity: 0; transform: translateY(6px) scale(.985); }
	to   { opacity: 1; transform: none; }
}
.pay-chip-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.pay-chip-label { font-size: 12px; font-weight: 600; color: rgba(255,255,255,.55); text-transform: uppercase; letter-spacing: .06em; }
.pay-chip-skill { font-size: 13px; color: #ffffff; font-family: monospace; margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pay-chip-price { font-size: 15px; color: #34d399; font-weight: 700; margin-bottom: 10px; }
.pay-chip-price .usd-eq { font-size: 12px; color: rgba(255,255,255,.45); font-weight: 400; margin-left: 5px; }
.pay-chip-actions { display: flex; gap: 8px; }
.pay-chip-btn {
	flex: 1; padding: 8px 12px; border-radius: 8px; border: none;
	font-size: 13px; font-weight: 600; cursor: pointer;
	background: rgba(255,255,255,0.12); color: #fff; border: 1px solid rgba(255,255,255,0.18);
	transition: opacity .15s; letter-spacing: .02em;
}
.pay-chip-btn:hover:not(:disabled) { opacity: .85; }
a.pay-chip-btn { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; }
.pay-chip-btn:active:not(:disabled) { transform: translateY(1px); }
.pay-chip-btn:disabled { opacity: .4; cursor: default; }
.pay-chip-btn-pay { background: linear-gradient(135deg, #059669, #047857); border: none; }
.pay-chip-btn-cancel { flex: 0 0 auto; background: rgba(255,255,255,.08); color: rgba(255,255,255,.45); }
.pay-chip-status { font-size: 12px; color: rgba(255,255,255,.45); margin-top: 7px; min-height: 15px; }
.pay-chip-status.err { color: #f87171; }
.pay-chip-status.ok  { color: #34d399; }
.skill-pay-overlay {
	position: fixed; inset: 0; background: rgba(0,0,0,0.72);
	-webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
	display: flex; align-items: center; justify-content: center;
	z-index: 9999; font-family: system-ui, sans-serif;
	padding: 16px; box-sizing: border-box;
	opacity: 0; transition: opacity .18s ease;
}
.skill-pay-overlay[hidden] { display: none; }
.skill-pay-overlay.is-open { opacity: 1; }
.skill-pay-box {
	background: #1a1a2e; border: 1px solid rgba(255,255,255,.12);
	border-radius: 16px; padding: 28px 24px; max-width: 380px; width: 100%;
	max-height: calc(100vh - 32px); overflow-y: auto;
	color: #f0f0f0; box-shadow: 0 24px 64px rgba(0,0,0,.6);
	transform: translateY(10px) scale(.97); opacity: 0;
	transition: transform .22s cubic-bezier(.16,1,.3,1), opacity .22s ease;
}
.skill-pay-overlay.is-open .skill-pay-box { transform: none; opacity: 1; }
.skill-pay-head {
	display: flex; align-items: center; justify-content: space-between;
	margin-bottom: 20px;
}
.skill-pay-title { font-size: 17px; font-weight: 700; letter-spacing: .01em; }
.skill-pay-close {
	background: none; border: none; color: rgba(255,255,255,.5); font-size: 22px;
	cursor: pointer; line-height: 1; padding: 0; transition: color .15s;
}
.skill-pay-close:hover { color: #fff; }
.skill-pay-skill {
	font-size: 15px; font-weight: 600; color: #ffffff;
	background: rgba(255,255,255,.05); border-radius: 8px;
	padding: 8px 12px; margin: 0 0 8px; font-family: monospace;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.skill-pay-desc { font-size: 13px; color: rgba(255,255,255,.55); margin: 0 0 16px; }
.skill-pay-price {
	display: flex; align-items: center; justify-content: space-between;
	font-size: 15px; margin-bottom: 20px; padding: 12px;
	background: rgba(255,255,255,.05); border-radius: 10px;
}
.skill-pay-price strong { font-size: 20px; color: #34d399; }
.skill-pay-price .usd-eq { font-size: 13px; color: rgba(255,255,255,.65); margin-left: 6px; }
.skill-pay-wallet-area { margin-bottom: 12px; }
/* Promo: struck list price + live spots-left counter. */
.skill-pay-list {
	font-size: 14px; color: rgba(255,255,255,.35); text-decoration: line-through;
	font-weight: 400; margin-right: 8px;
}
.skill-pay-promo {
	display: flex; align-items: center; gap: 8px;
	margin: -10px 0 16px; padding: 8px 12px;
	background: rgba(52,211,153,.08); border: 1px solid rgba(52,211,153,.3);
	border-radius: 10px; font-size: 12px; color: rgba(255,255,255,.75);
}
.skill-pay-promo[hidden] { display: none; }
.skill-pay-promo-spots {
	margin-left: auto; font-variant-numeric: tabular-nums; font-weight: 700;
	color: #34d399; white-space: nowrap;
}
.skill-pay-btn {
	width: 100%; padding: 12px; border-radius: 10px; border: none;
	font-size: 14px; font-weight: 600; cursor: pointer;
	background: rgba(255,255,255,0.12); color: #fff; border: 1px solid rgba(255,255,255,0.18);
	transition: opacity .15s; letter-spacing: .02em;
}
.skill-pay-btn:hover:not(:disabled) { opacity: .88; }
.skill-pay-btn:disabled { opacity: .4; cursor: default; }
.skill-pay-confirm {
	width: 100%; padding: 13px; border-radius: 10px; border: none;
	font-size: 15px; font-weight: 700; cursor: pointer; letter-spacing: .02em;
	background: linear-gradient(135deg, #059669, #047857); color: #fff;
	transition: opacity .15s; margin-top: 10px;
}
.skill-pay-confirm:hover:not(:disabled) { opacity: .88; }
.skill-pay-confirm:disabled { opacity: .35; cursor: default; }
.skill-pay-status {
	margin-top: 12px; font-size: 13px; min-height: 18px; text-align: center;
	color: rgba(255,255,255,.6);
}
.skill-pay-status.err { color: #f87171; }
.skill-pay-status.ok  { color: #34d399; }
/* Checkout step tracker: the flow is always visible, not narrated one line
   at a time: Connect → Approve → Confirm → Record. */
.skill-pay-steps {
	list-style: none; display: flex; align-items: center;
	margin: 0 0 16px; padding: 0;
}
.skill-pay-step { display: flex; align-items: center; gap: 6px; min-width: 0; }
.skill-pay-step + .skill-pay-step { flex: 1; }
.skill-pay-step + .skill-pay-step::before {
	content: ''; flex: 1 0 10px; height: 1px; margin: 0 6px;
	background: rgba(255,255,255,.14); transition: background .25s;
}
.skill-pay-step.is-done + .skill-pay-step::before { background: rgba(52,211,153,.5); }
.skill-pay-step-dot {
	width: 18px; height: 18px; border-radius: 50%; flex: 0 0 auto;
	display: inline-flex; align-items: center; justify-content: center;
	font-size: 10px; line-height: 1; color: rgba(255,255,255,.7);
	border: 1px solid rgba(255,255,255,.22); background: rgba(255,255,255,.04);
	transition: border-color .25s, background .25s, color .25s, box-shadow .25s;
}
.skill-pay-step-label {
	font-size: 10.5px; color: rgba(255,255,255,.65); letter-spacing: .05em;
	text-transform: uppercase; white-space: nowrap; transition: color .25s;
}
.skill-pay-step.is-active .skill-pay-step-dot {
	border-color: #a78bfa; color: #a78bfa;
	box-shadow: 0 0 0 3px rgba(167,139,250,.16);
	animation: skill-pay-step-pulse 1.6s ease-in-out infinite;
}
.skill-pay-step.is-active .skill-pay-step-label { color: rgba(255,255,255,.85); }
.skill-pay-step.is-done .skill-pay-step-dot {
	border-color: rgba(52,211,153,.7); background: rgba(52,211,153,.16); color: #34d399;
}
.skill-pay-step.is-done .skill-pay-step-label { color: rgba(52,211,153,.75); }
.skill-pay-step.is-err .skill-pay-step-dot {
	border-color: rgba(248,113,113,.8); background: rgba(248,113,113,.14); color: #f87171;
	animation: none;
}
.skill-pay-step.is-err .skill-pay-step-label { color: #f87171; }
@keyframes skill-pay-step-pulse {
	0%, 100% { box-shadow: 0 0 0 3px rgba(167,139,250,.16); }
	50% { box-shadow: 0 0 0 5px rgba(167,139,250,.08); }
}
@media (prefers-reduced-motion: reduce) {
	.skill-pay-step.is-active .skill-pay-step-dot { animation: none; }
}
.skill-pay-open-link {
	display: block; text-align: center; margin-top: 14px;
	font-size: 12px; color: rgba(255,255,255,.65); text-decoration: none;
}
.skill-pay-open-link:hover { color: #fff; text-decoration: underline; }
.skill-pay-open-link.is-primary {
	padding: 11px 14px; border-radius: 10px; font-size: 14px; font-weight: 600;
	color: #fff; background: linear-gradient(135deg, #059669, #047857);
	transition: opacity .15s, transform .15s;
}
.skill-pay-open-link.is-primary:hover { color: #fff; text-decoration: none; opacity: .9; }
.skill-pay-open-link.is-primary:active { transform: translateY(1px); }
.skill-pay-add-funds, .pay-chip-add-funds {
	margin-left: 6px; padding: 3px 9px; border-radius: 7px; cursor: pointer;
	font: inherit; font-size: 12px; font-weight: 600;
	background: rgba(52,211,153,.14); color: #34d399;
	border: 1px solid rgba(52,211,153,.4); transition: background .15s;
}
.skill-pay-add-funds:hover, .pay-chip-add-funds:hover { background: rgba(52,211,153,.24); }
.usd-eq.is-loading {
	display: inline-block; width: 46px; height: 11px; border-radius: 4px;
	vertical-align: middle; color: transparent;
	background: linear-gradient(90deg, rgba(255,255,255,.06) 25%, rgba(255,255,255,.14) 37%, rgba(255,255,255,.06) 63%);
	background-size: 320% 100%; animation: skill-pay-shimmer 1.2s ease-in-out infinite;
}
@keyframes skill-pay-shimmer { 0% { background-position: 100% 0; } 100% { background-position: -100% 0; } }
.skill-pay-btn:focus-visible, .skill-pay-confirm:focus-visible,
.skill-pay-close:focus-visible, .skill-pay-open-link:focus-visible,
.skill-pay-add-funds:focus-visible, .pay-chip-btn:focus-visible,
.pay-chip-add-funds:focus-visible {
	outline: 2px solid #34d399; outline-offset: 2px; border-radius: 8px;
}
@media (prefers-reduced-motion: reduce) {
	.skill-pay-overlay, .skill-pay-box, .pay-chip { transition: none; animation: none; }
	.skill-pay-box { transform: none; opacity: 1; }
	.usd-eq.is-loading { animation: none; }
}
`;

// An <agent-3d> on another site cannot buy in place: the purchase endpoints are
// bound to the visitor's three.ws session, whose cookie is third-party there,
// and a 401 would send the HOST page to its own /login. Off three.ws the card
// hands the visitor to the agent's checkout on three.ws instead.
function checkoutContext(apiOrigin, agentId, skill) {
	const pageOrigin = typeof location !== 'undefined' ? location.origin : '';
	return {
		offsite: !isPageOrigin(apiOrigin, pageOrigin),
		checkoutURL: `${apiOrigin || ''}/marketplace/agents/${encodeURIComponent(agentId)}?buy=${encodeURIComponent(skill)}`,
	};
}

export class SkillPaymentModal {
	/**
	 * @param {ShadowRoot|Document} root  where to inject the modal element
	 * @param {string} agentId            the seller agent's UUID
	 * @param {{ apiOrigin?: string }} [opts]  three.ws origin for API calls and
	 *   the checkout link; '' keeps them relative (three.ws's own pages)
	 */
	constructor(root, agentId, { apiOrigin = '' } = {}) {
		this._root = root;
		this._agentId = agentId;
		this._apiOrigin = apiOrigin;
		this._resolve = null;
		this._wallet = null;
		this._connection = null;
		this._activePurchase = null;
		this._quote = null; // the price on screen
		this._quoteSeq = 0;
		this._el = null;
		this._trap = null;
		this._hideTimer = null;
		this._init();
	}

	_init() {
		// Inject <style> and overlay into the shadow/light DOM once.
		const style = document.createElement('style');
		style.textContent = STYLE;
		this._root.appendChild(style);

		const el = document.createElement('div');
		el.className = 'skill-pay-overlay';
		el.setAttribute('hidden', '');
		el.innerHTML = `
			<div class="skill-pay-box" role="dialog" aria-modal="true" aria-labelledby="skill-pay-title-text">
				<div class="skill-pay-head">
					<span class="skill-pay-title" id="skill-pay-title-text">Unlock Skill</span>
					<button class="skill-pay-close" aria-label="Close">×</button>
				</div>
				<p class="skill-pay-skill"></p>
				<p class="skill-pay-desc">This skill requires a one-time payment to unlock.</p>
				<ol class="skill-pay-steps">
					<li class="skill-pay-step" data-step="connect"><span class="skill-pay-step-dot">1</span><span class="skill-pay-step-label">Connect</span></li>
					<li class="skill-pay-step" data-step="approve"><span class="skill-pay-step-dot">2</span><span class="skill-pay-step-label">Approve</span></li>
					<li class="skill-pay-step" data-step="confirm"><span class="skill-pay-step-dot">3</span><span class="skill-pay-step-label">Confirm</span></li>
					<li class="skill-pay-step" data-step="record"><span class="skill-pay-step-dot">4</span><span class="skill-pay-step-label">Record</span></li>
				</ol>
				<div class="skill-pay-price">
					<span>Total</span>
					<strong><span class="skill-pay-list" hidden></span><span class="skill-pay-amount"></span><span class="usd-eq" hidden></span></strong>
				</div>
				<div class="skill-pay-promo" hidden></div>
				<div class="skill-pay-wallet-area">
					<button class="skill-pay-btn" id="skill-pay-connect">Connect Phantom</button>
				</div>
				<button class="skill-pay-confirm" disabled>Confirm Purchase</button>
				<div class="skill-pay-status" role="status" aria-live="polite"></div>
				<a class="skill-pay-open-link" target="_blank" rel="noopener">
					Open in marketplace →
				</a>
			</div>
		`;
		this._root.appendChild(el);
		this._el = el;

		el.querySelector('.skill-pay-close').addEventListener('click', () => this._cancel());
		el.addEventListener('click', (e) => { if (e.target === el) this._cancel(); });
		el.querySelector('#skill-pay-connect').addEventListener('click', () => this._connectWallet());
		el.querySelector('.skill-pay-confirm').addEventListener('click', () => this._purchase());
	}

	_prefersReducedMotion() {
		try {
			return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
		} catch {
			return false;
		}
	}

	/**
	 * Show the modal for a payment-required event.
	 * @param {{ skill: string, price?: { amount: string|number, currency_mint: string, chain: string } }} payload
	 * @returns {Promise<boolean>} resolves true if purchased, false if dismissed
	 */
	show(payload) {
		return new Promise((resolve) => {
			this._resolve = resolve;
			this._activePurchase = null;

			const { skill = 'skill', price } = payload;

			this._el.querySelector('.skill-pay-skill').textContent = skill;
			this._renderPrice(price);
			const { offsite, checkoutURL } = checkoutContext(this._apiOrigin, this._agentId, skill);
			const openLink = this._el.querySelector('.skill-pay-open-link');
			openLink.href = checkoutURL;
			openLink.textContent = offsite ? 'Unlock on three.ws →' : 'Open in marketplace →';
			openLink.classList.toggle('is-primary', offsite);
			for (const sel of ['.skill-pay-steps', '.skill-pay-wallet-area', '.skill-pay-confirm']) {
				this._el.querySelector(sel).hidden = offsite;
			}
			this._el.querySelector('.skill-pay-desc').textContent = offsite
				? 'This skill requires a one-time payment. Unlock it on three.ws, then come back and ask again.'
				: 'This skill requires a one-time payment to unlock.';

			// Promo: ask the server what the quote will actually charge.
			// When a first-N rule is live, show the real price (list struck through)
			// and the live spots-left count; when the passed-in price is already
			// current, this renders nothing and costs one cached GET.
			const listEl = this._el.querySelector('.skill-pay-list');
			const promoEl = this._el.querySelector('.skill-pay-promo');
			listEl.hidden = true;
			promoEl.hidden = true;
			fetch(`${this._apiOrigin}/api/marketplace/skill-promo?agent_id=${encodeURIComponent(this._agentId)}&skill=${encodeURIComponent(skill)}`)
				.then((r) => (r.ok ? r.json() : null))
				.then(async (j) => {
					const state = j?.data;
					// Once a purchase exists, its own price is the one on screen.
					const stale = () => this._resolve !== resolve || this._activePurchase;
					if (!state || stale()) return;
					const effective = state.effective_amount;
					if (effective != null && String(effective) !== String(price?.amount ?? '')) {
						this._renderPrice({ ...price, amount: effective });
					}
					const promo = state.promo;
					if (!promo) return;
					const list = await priceQuote({ ...price, amount: promo.list_amount }, () => openChain(this));
					if (stale()) return;
					if (list) {
						listEl.textContent = list.text;
						listEl.hidden = false;
					}
					promoEl.textContent = '';
					const label = document.createElement('span');
					label.textContent =
						Number(promo.promo_amount) === 0
							? `Proof phase: first ${promo.threshold} buyers get it free`
							: `Proof phase: first ${promo.threshold} buyers at this price`;
					const spots = document.createElement('span');
					spots.className = 'skill-pay-promo-spots';
					spots.textContent = `${promo.spots_left} left`;
					promoEl.append(label, spots);
					promoEl.hidden = false;
				})
				.catch(() => {});

			const opener = this._root.activeElement || document.activeElement || null;
			this._setStatus('');
			this._el.querySelector('.skill-pay-confirm').disabled = true;
			this._updateWalletArea();
			this._setStep(this._wallet?.isConnected || window.solana?.isConnected ? 'approve' : 'connect');

			// Open with a fade/scale entrance. The trap makes the page behind the
			// dialog inert, cycles Tab inside it, closes on Escape, and hands focus
			// back to whatever opened the modal when it is released in hide().
			if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
			this._el.removeAttribute('hidden');
			const reveal = () => {
				this._el.classList.add('is-open');
				this._trap?.release(false);
				this._trap = trapFocus(this._el.querySelector('.skill-pay-box'), {
					onEscape: () => this._cancel(),
					initialFocus: () =>
						this._el.querySelector('#skill-pay-connect') ||
						this._el.querySelector('.skill-pay-confirm:not([disabled])') ||
						this._el.querySelector('.skill-pay-close'),
					returnTo: opener,
				});
			};
			if (this._prefersReducedMotion()) reveal();
			else requestAnimationFrame(reveal);
		});
	}

	/**
	 * Put a price on screen in its own token.
	 * @returns {Promise<object|null>} the quote now shown, or null when the price
	 *   is missing, its mint cannot be read, or a newer price replaced it
	 */
	async _renderPrice(price) {
		const seq = ++this._quoteSeq;
		this._quote = null;
		const amountEl = this._el.querySelector('.skill-pay-amount');
		const usdEqEl  = this._el.querySelector('.skill-pay-price .usd-eq');
		amountEl.textContent = '';
		// Show a shimmer placeholder while the USD equivalent resolves so the
		// price row doesn't shift when it arrives.
		usdEqEl.textContent = '';
		usdEqEl.hidden = false;
		usdEqEl.classList.add('is-loading');
		const quote = await priceQuote(price, () => openChain(this));
		if (seq !== this._quoteSeq) return null;
		this._quote = quote;
		amountEl.textContent = quote ? quote.text : PRICE_UNKNOWN;
		(quote ? quoteUsdEq(quote) : Promise.resolve('')).then((eq) => {
			if (seq !== this._quoteSeq) return;
			usdEqEl.classList.remove('is-loading');
			usdEqEl.textContent = eq;
			usdEqEl.hidden = !eq;
		});
		return quote;
	}

	hide() {
		const el = this._el;
		if (!el) return;
		el.classList.remove('is-open');
		this._trap?.release();
		this._trap = null;
		if (this._prefersReducedMotion()) {
			el.setAttribute('hidden', '');
			return;
		}
		// Defer the display:none until the fade-out transition finishes (with a
		// timeout fallback in case transitionend never fires).
		const finish = () => {
			if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
			el.removeEventListener('transitionend', onEnd);
			if (!el.classList.contains('is-open')) el.setAttribute('hidden', '');
		};
		const onEnd = (e) => { if (e.target === el) finish(); };
		el.addEventListener('transitionend', onEnd);
		this._hideTimer = setTimeout(finish, 280);
	}

	_cancel() {
		this.hide();
		this._resolve?.(false);
		this._resolve = null;
	}

	_setStatus(msg, kind = '') {
		const el = this._el.querySelector('.skill-pay-status');
		el.textContent = msg;
		el.className = 'skill-pay-status' + (kind ? ' ' + kind : '');
	}

	/**
	 * Advance the step tracker. Steps before `active` render done, `active`
	 * pulses, later ones stay idle. Pass 'done' to complete the whole row.
	 * The escalation mirrors the wire flow exactly: Connect (wallet) →
	 * Approve (signature) → Confirm (on-chain) → Record (server verdict).
	 */
	_setStep(active) {
		const order = ['connect', 'approve', 'confirm', 'record'];
		const activeIdx = active === 'done' ? order.length : order.indexOf(active);
		this._el.querySelectorAll('.skill-pay-step').forEach((li) => {
			const idx = order.indexOf(li.dataset.step);
			const done = idx < activeIdx;
			li.classList.toggle('is-done', done);
			li.classList.toggle('is-active', idx === activeIdx);
			li.classList.remove('is-err');
			const dot = li.querySelector('.skill-pay-step-dot');
			if (dot) dot.textContent = done ? '✓' : String(idx + 1);
			this._announceStep(li, done ? 'completed' : idx === activeIdx ? 'current step' : 'not started');
		});
	}

	/**
	 * Step state as text, not just a glyph and a tint (W3AG 1.4.1): screen
	 * readers hear "Connect, completed" and `aria-current` marks the live step.
	 */
	_announceStep(li, state) {
		let sr = li.querySelector('.skill-pay-step-state');
		if (!sr) {
			sr = document.createElement('span');
			sr.className = 'skill-pay-step-state';
			sr.style.cssText =
				'position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0';
			li.appendChild(sr);
		}
		sr.textContent = `, ${state}`;
		if (state === 'current step') li.setAttribute('aria-current', 'step');
		else li.removeAttribute('aria-current');
		li.querySelector('.skill-pay-step-dot')?.setAttribute('aria-hidden', 'true');
	}

	/** Mark the currently active step as failed (keeps earlier ✓s). */
	_stepError() {
		const li = this._el.querySelector('.skill-pay-step.is-active');
		if (li) {
			li.classList.remove('is-active');
			li.classList.add('is-err');
			const dot = li.querySelector('.skill-pay-step-dot');
			if (dot) dot.textContent = '!';
			this._announceStep(li, 'failed');
		}
	}

	_setStatusHTML(html, kind = '') {
		const el = this._el.querySelector('.skill-pay-status');
		el.innerHTML = html;
		el.className = 'skill-pay-status' + (kind ? ' ' + kind : '');
	}

	_showInsufficientFunds(walletAddress, quote, currentAtomic, confirmBtn) {
		this._setStatus(shortfallText(quote, currentAtomic), 'err');
		if (confirmBtn) confirmBtn.disabled = false;
		if (quote.symbol !== 'USDC') return; // the top-up only buys USDC

		const statusEl = this._el.querySelector('.skill-pay-status');
		const addBtn = document.createElement('button');
		addBtn.className = 'skill-pay-add-funds';
		addBtn.textContent = 'Add funds →';
		addBtn.addEventListener('click', async () => {
			const result = await showAddFunds({
				walletAddress: walletAddress || '',
				requiredUsdc: Number(quote.amount) / 1e6 || undefined,
				container: this._root.host?.getRootNode?.()?.body || document.body,
			});
			if (result?.usdc) {
				this._setStatus(`Balance updated: ${result.usdc.toFixed(2)} USDC — try again.`, 'ok');
				if (confirmBtn) confirmBtn.disabled = false;
			}
		});
		statusEl.appendChild(document.createTextNode(' '));
		statusEl.appendChild(addBtn);
	}

	_updateWalletArea() {
		const area = this._el.querySelector('.skill-pay-wallet-area');
		const confirm = this._el.querySelector('.skill-pay-confirm');
		if (this._wallet?.isConnected || window.solana?.isConnected) {
			const pub = (this._wallet?.publicKey || window.solana?.publicKey)?.toBase58?.() || '';
			area.innerHTML = `<div style="font-size:12px;color:rgba(255,255,255,.5);padding:8px 0">
				Connected: <code>${pub.slice(0, 6)}…${pub.slice(-4)}</code>
				<button id="skill-pay-disconnect" style="margin-left:8px;font-size:11px;background:none;border:1px solid rgba(255,255,255,.2);border-radius:6px;color:rgba(255,255,255,.5);cursor:pointer;padding:2px 6px">Disconnect</button>
			</div>`;
			area.querySelector('#skill-pay-disconnect')?.addEventListener('click', () => this._disconnect());
			confirm.disabled = false;
		} else {
			area.innerHTML = `<button class="skill-pay-btn" id="skill-pay-connect">Connect Phantom</button>`;
			area.querySelector('#skill-pay-connect')?.addEventListener('click', () => this._connectWallet());
			confirm.disabled = true;
		}
	}

	async _connectWallet() {
		const btn = this._el.querySelector('#skill-pay-connect');
		if (btn) { btn.textContent = 'Connecting…'; btn.disabled = true; }
		this._setStep('connect');
		try {
			// Try injected Phantom wallet first, then wallet adapter
			if (window.solana?.isPhantom || window.solana?.connect) {
				await window.solana.connect();
				this._wallet = window.solana;
			} else {
				this._setStatus('Phantom isn\'t installed. Get it at phantom.app — takes about a minute, then come back.', 'err');
				if (btn) {
					btn.textContent = 'Get Phantom';
					btn.disabled = false;
					btn.onclick = () => window.open('https://phantom.app/', '_blank', 'noopener');
				}
				return;
			}
			this._setStatus('');
			this._updateWalletArea();
			this._setStep('approve');
		} catch (e) {
			log.warn('[three.ws] payment-modal connect error:', e);
			this._stepError();
			if (/reject|denied|cancel|user.*declin/i.test(e.message || '')) {
				this._setStatus('Connection cancelled — try again when you\'re ready.', 'err');
			} else {
				this._setStatus('Couldn\'t connect to your wallet — try again.', 'err');
			}
			if (btn) { btn.textContent = 'Connect Phantom'; btn.disabled = false; }
		}
	}

	_disconnect() {
		this._wallet?.disconnect?.();
		this._wallet = null;
		this._updateWalletArea();
	}

	async _purchase() {
		const confirm = this._el.querySelector('.skill-pay-confirm');
		confirm.disabled = true;
		if (!(await ensureRiskAck({ context: 'skill-purchase' }))) {
			confirm.disabled = false;
			return;
		}

		const skill = this._el.querySelector('.skill-pay-skill').textContent;

		// Step 1: Create pending purchase record
		this._setStep('approve');
		this._setStatus('Creating purchase…');
		let purchase;
		try {
			const r = await apiFetch(`${this._apiOrigin}/api/marketplace/purchase`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ agent_id: this._agentId, skill }),
			});
			const j = await r.json();
			if (!r.ok) throw new Error(j.error_description || j.error || `HTTP ${r.status}`);
			purchase = j.data;
			if (purchase.already_owned) {
				this._setStep('done');
				this._setStatus('✓ Already purchased — access granted.', 'ok');
				await delay(1000);
				this.hide();
				this._resolve?.(true);
				this._resolve = null;
				return;
			}
			this._activePurchase = purchase;
			if (!isShownPrice(this._quote, purchase)) {
				const quote = await this._renderPrice(purchase);
				if (!quote) throw new Error('Couldn\'t read this skill\'s price — try again.');
				this._setStatus(`This skill costs ${quote.text}. Confirm again to pay.`);
				confirm.disabled = false;
				return;
			}
		} catch (e) {
			this._stepError();
			this._setStatus(e.message || 'Failed to start purchase', 'err');
			confirm.disabled = false;
			return;
		}

		// Step 2: Build + sign + send the SPL transfer
		const quote = this._quote;
		this._setStatus('Building transaction…');
		const txStartMs = Date.now();
		// Once the transfer is broadcast the money is in flight — any later error
		// (confirm timeout, server mismatch) must NOT re-arm the pay button, or the
		// user pays a second time. Only pre-broadcast failures are retryable.
		let broadcast = false;
		try {
			const chain = await openChain(this);
			const { web3, spl } = chain;
			const { PublicKey, Transaction } = web3;
			const { getAssociatedTokenAddressSync, createTransferInstruction, getAccount } = spl;

			const payer = this._wallet?.publicKey || window.solana?.publicKey;
			if (!payer) throw new Error('Wallet not connected');

			const payerKey = new PublicKey(payer.toBase58());
			const recipientKey = new PublicKey(purchase.recipient);
			const mintKey = new PublicKey(purchase.currency_mint);
			const referenceKey = new PublicKey(purchase.reference);

			// The seller picks the currency mint, so it may be Token-2022 (as $THREE is)
			// rather than classic SPL. Derive the ATAs and build the transfer against the
			// mint's real owning program; the spl-token default would produce addresses
			// that do not exist and a transfer the chain rejects at simulation.
			const tokenProgramId = await resolveTokenProgramId(this._connection, mintKey, spl);
			const fromAta = getAssociatedTokenAddressSync(mintKey, payerKey, false, tokenProgramId);
			const toAta = getAssociatedTokenAddressSync(mintKey, recipientKey, false, tokenProgramId);

			// Pre-flight balance check: surface "Add funds" before wallet prompt
			try {
				const ataInfo = await getAccount(this._connection, fromAta, 'confirmed', tokenProgramId);
				const balance = BigInt(ataInfo.amount);
				const required = BigInt(purchase.amount);
				if (balance < required) {
					this._showInsufficientFunds(payerKey.toBase58(), quote, balance, confirm);
					return;
				}
			} catch {
				// ATA may not exist yet — let the send surface the real error
			}

			const ix = createTransferInstruction(
				fromAta,
				toAta,
				payerKey,
				BigInt(purchase.amount),
				[],
				tokenProgramId,
			);
			ix.keys.push({ pubkey: referenceKey, isSigner: false, isWritable: false });

			const { blockhash, lastValidBlockHeight } = await this._connection.getLatestBlockhash('confirmed');
			const tx = new Transaction({ feePayer: payerKey, recentBlockhash: blockhash }).add(ix);

			this._setStatus('Approve in wallet…');
			const wallet = this._wallet || window.solana;
			const txid = await sendWithWallet(wallet, tx, chain);
			broadcast = true;

			this._setStep('confirm');
			this._setStatus('Waiting for confirmation…');
			// Bind confirmation to the blockhash's expiry so a dropped tx fails fast
			// instead of polling the signature for the full default timeout.
			await this._connection.confirmTransaction({ signature: txid, blockhash, lastValidBlockHeight }, 'confirmed');

			this._setStep('record');
			this._setStatus('Verifying with server…');
			const ok = await this._pollConfirm(purchase.reference);
			if (!ok) {
				log.warn('[three.ws] payment-modal: verification failed, tx:', txid);
				throw new Error('verification_failed');
			}

			const receiptHtml = buildReceiptHTML({
				...receiptAmount(quote),
				recipientLabel: 'creator',
				elapsedMs: Date.now() - txStartMs,
				explorerUrl: `https://solscan.io/tx/${txid}`,
				signature: txid,
			});
			this._setStep('done');
			this._setStatusHTML(receiptHtml, 'ok');
			await delay(1800);
			this.hide();
			this._resolve?.(true);
			this._resolve = null;
		} catch (e) {
			log.warn('[three.ws] payment-modal purchase error:', e);
			this._stepError();
			const msg = e.message || '';
			const payerAddr = (this._wallet?.publicKey || window.solana?.publicKey)?.toBase58?.() || null;
			// After broadcast the transfer is irreversible — present a terminal state
			// and leave the pay button disabled so the user can't double-pay.
			if (broadcast || e?.maybeSent) {
				if (!broadcast) {
					this._setStatus(MAYBE_SENT, 'err');
				} else if (e?.code === 'mismatch') {
					this._setStatus('Payment was sent but didn\'t match the expected amount or recipient. Don\'t pay again — contact support with this transaction.', 'err');
				} else {
					this._setStatus('Payment was sent but couldn\'t be confirmed in time. Don\'t pay again — check your wallet, and contact support if funds were deducted.', 'err');
				}
				return;
			}
			if (/reject|denied|cancel|user.*declin/i.test(msg)) {
				this._setStatus('Transaction cancelled — try again whenever you\'re ready.', 'err');
			} else if (/insufficient|balance|funds/i.test(msg)) {
				this._showInsufficientFunds(payerAddr, quote, null, confirm);
				return;
			} else if (/network|fetch|econnrefused/i.test(msg)) {
				this._setStatus('Connection problem — check your internet and try again.', 'err');
			} else {
				this._setStatus('Purchase didn\'t go through — try again.', 'err');
			}
			confirm.disabled = false;
		}
	}

	async _pollConfirm(reference, maxMs = 60_000) {
		const deadline = Date.now() + maxMs;
		while (Date.now() < deadline) {
			const r = await apiFetch(`${this._apiOrigin}/api/marketplace/purchase/${reference}/confirm`, {
				method: 'POST',
				credentials: 'include',
			});
			const j = await r.json().catch(() => ({}));
			if (r.ok && j.data?.status === 'confirmed') return true;
			if (r.status === 409) {
				// Definitive server verdict: the on-chain transfer didn't match.
				// Tag it so the caller renders a terminal "don't pay again" state.
				const err = new Error(j.error_description || 'Transfer mismatch');
				err.code = 'mismatch';
				throw err;
			}
			await delay(2500);
		}
		return false;
	}

	destroy() {
		if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
		this._el?.remove();
		this._el = null;
	}
}

/**
 * PaymentChip — compact inline payment card that renders inside the chat thread.
 * Replaces the blocking SkillPaymentModal overlay with a conversational flow.
 * The agent narrates before/after; the chip handles wallet connection + SPL transfer.
 */
export class PaymentChip {
	/**
	 * @param {string} agentId  seller agent UUID
	 * @param {{ apiOrigin?: string }} [opts]  see SkillPaymentModal
	 */
	constructor(agentId, { apiOrigin = '' } = {}) {
		this._agentId = agentId;
		this._apiOrigin = apiOrigin;
		this._wallet = null;
		this._connection = null;
	}

	/**
	 * Inject a payment chip into chatEl and return a promise that resolves
	 * true (purchased) or false (dismissed / failed).
	 * @param {Element} chatEl
	 * @param {{ skill: string, price?: { amount: string|number, currency_mint: string, chain: string } }} payload
	 * @returns {Promise<boolean>}
	 */
	show(chatEl, payload) {
		return new Promise((resolve) => {
			const { skill = 'skill', price } = payload;

			const wrapper = document.createElement('div');
			wrapper.className = 'msg';
			wrapper.innerHTML = `
				<div class="role">agent</div>
				<div class="body">
					<div class="pay-chip">
						<div class="pay-chip-head">
							<span class="pay-chip-label">Payment required</span>
						</div>
						<div class="pay-chip-skill">${escHtml(skill)}</div>
						<div class="pay-chip-price"><span class="pay-chip-amount"></span><span class="usd-eq" hidden></span></div>
						<div class="pay-chip-actions"></div>
						<div class="pay-chip-status"></div>
					</div>
				</div>
			`;
			let shownQuote = null; // the price on screen
			let quoteSeq = 0;
			const payLabel = () => (shownQuote ? `Pay ${shownQuote.text}` : 'See price');
			// Same contract as SkillPaymentModal._renderPrice.
			const renderPrice = async (next) => {
				const seq = ++quoteSeq;
				shownQuote = null;
				const amountEl = wrapper.querySelector('.pay-chip-amount');
				const usdEqEl = wrapper.querySelector('.pay-chip-price .usd-eq');
				amountEl.textContent = '…';
				usdEqEl.hidden = true;
				const quote = await priceQuote(next, () => openChain(this));
				if (seq !== quoteSeq) return null;
				shownQuote = quote;
				amountEl.textContent = quote ? quote.text : PRICE_UNKNOWN;
				const payBtn = wrapper.querySelector('button.pay-chip-btn-pay');
				if (payBtn) payBtn.textContent = payLabel();
				if (quote) {
					quoteUsdEq(quote).then((eq) => {
						if (seq !== quoteSeq) return;
						usdEqEl.textContent = eq;
						usdEqEl.hidden = !eq;
					});
				}
				return quote;
			};

			const setStatus = (msg, kind = '') => {
				const el = wrapper.querySelector('.pay-chip-status');
				el.textContent = msg;
				el.className = 'pay-chip-status' + (kind ? ' ' + kind : '');
			};

			const dismiss = (result) => {
				wrapper.remove();
				resolve(result);
			};

			const { offsite, checkoutURL } = checkoutContext(this._apiOrigin, this._agentId, skill);

			const updateActions = () => {
				const actions = wrapper.querySelector('.pay-chip-actions');
				if (offsite) {
					actions.innerHTML = `
						<a class="pay-chip-btn pay-chip-btn-pay" href="${escHtml(checkoutURL)}" target="_blank" rel="noopener">Unlock on three.ws</a>
						<button class="pay-chip-btn pay-chip-btn-cancel">Dismiss</button>
					`;
					setStatus('Unlock it on three.ws, then ask again.');
					actions.querySelector('.pay-chip-btn-cancel').addEventListener('click', () => dismiss(false));
					return;
				}
				const connected = this._wallet?.isConnected || window.solana?.isConnected;
				if (connected) {
					actions.innerHTML = `
						<button class="pay-chip-btn pay-chip-btn-pay">${escHtml(payLabel())}</button>
						<button class="pay-chip-btn pay-chip-btn-cancel">Cancel</button>
					`;
					actions.querySelector('.pay-chip-btn-pay').addEventListener('click', () => runPurchase());
				} else {
					actions.innerHTML = `
						<button class="pay-chip-btn pay-chip-btn-connect">Connect Phantom</button>
						<button class="pay-chip-btn pay-chip-btn-cancel">Dismiss</button>
					`;
					actions.querySelector('.pay-chip-btn-connect').addEventListener('click', () => connectWallet());
				}
				actions.querySelector('.pay-chip-btn-cancel').addEventListener('click', () => dismiss(false));
			};

			const connectWallet = async () => {
				setStatus('Connecting…');
				try {
					if (window.solana?.isPhantom || window.solana?.connect) {
						await window.solana.connect();
						this._wallet = window.solana;
						setStatus('');
						updateActions();
					} else {
						setStatus('Phantom isn\'t installed. Get it at phantom.app — takes about a minute.', 'err');
						const connectBtn = wrapper.querySelector('.pay-chip-btn-connect');
						if (connectBtn) {
							connectBtn.textContent = 'Get Phantom';
							connectBtn.onclick = () => window.open('https://phantom.app/', '_blank', 'noopener');
						}
					}
				} catch (e) {
					log.warn('[three.ws] payment-chip connect error:', e);
					if (/reject|denied|cancel|user.*declin/i.test(e.message || '')) {
						setStatus('Connection cancelled — try again when you\'re ready.', 'err');
					} else {
						setStatus('Couldn\'t connect to your wallet — try again.', 'err');
					}
				}
			};

			const runPurchase = async () => {
				const payBtn = wrapper.querySelector('.pay-chip-btn-pay');
				if (payBtn) payBtn.disabled = true;
				if (!(await ensureRiskAck({ context: 'skill-purchase' }))) {
					if (payBtn) payBtn.disabled = false;
					return;
				}

				setStatus('Creating purchase…');
				let purch;
				try {
					const r = await apiFetch(`${this._apiOrigin}/api/marketplace/purchase`, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						credentials: 'include',
						body: JSON.stringify({ agent_id: this._agentId, skill }),
					});
					const j = await r.json();
					if (!r.ok) throw new Error(j.error_description || j.error || `HTTP ${r.status}`);
					purch = j.data;
					if (purch.already_owned) {
						setStatus('Already purchased.', 'ok');
						await delay(800);
						dismiss(true);
						return;
					}
					if (!isShownPrice(shownQuote, purch)) {
						const quote = await renderPrice(purch);
						if (!quote) throw new Error('Couldn\'t read this skill\'s price — try again.');
						setStatus(`This skill costs ${quote.text}. Press Pay to continue.`);
						if (payBtn) payBtn.disabled = false;
						return;
					}
				} catch (e) {
					setStatus(e.message || 'Failed to start purchase', 'err');
					if (payBtn) payBtn.disabled = false;
					return;
				}

				setStatus('Building transaction…');
				const chipTxStart = Date.now();
				const chipPayerAddr = (this._wallet?.publicKey || window.solana?.publicKey)?.toBase58?.() || '';

				const showChipAddFunds = (currentAtomic) => {
					setStatus(shortfallText(shownQuote, currentAtomic), 'err');
					if (payBtn) payBtn.disabled = false;
					if (shownQuote.symbol !== 'USDC') return; // the top-up only buys USDC

					// Inject "Add funds" button after the status text
					const statusEl = wrapper.querySelector('.pay-chip-status');
					const btn = document.createElement('button');
					btn.className = 'pay-chip-add-funds';
					btn.textContent = 'Add funds →';
					btn.addEventListener('click', async () => {
						const result = await showAddFunds({
							walletAddress: chipPayerAddr,
							requiredUsdc: Number(shownQuote.amount) / 1e6 || undefined,
						});
						if (result?.usdc) {
							setStatus(`Balance updated: ${result.usdc.toFixed(2)} USDC — try again.`, 'ok');
							if (payBtn) payBtn.disabled = false;
						}
					});
					statusEl.appendChild(document.createTextNode(' '));
					statusEl.appendChild(btn);
				};

				// Once broadcast, the transfer is irreversible — never re-arm the pay
				// button on a later error, or the user double-pays.
				let broadcast = false;
				try {
					const chain = await openChain(this);
					const { web3, spl } = chain;
					const { PublicKey, Transaction } = web3;
					const { getAssociatedTokenAddressSync, createTransferInstruction, getAccount } = spl;

					const payer = this._wallet?.publicKey || window.solana?.publicKey;
					if (!payer) throw new Error('Wallet not connected');

					const payerKey = new PublicKey(payer.toBase58());
					const recipientKey = new PublicKey(purch.recipient);
					const mintKey = new PublicKey(purch.currency_mint);
					const referenceKey = new PublicKey(purch.reference);

					// Same Token-2022 rule as the modal path above: build against the
					// program that actually owns the seller's chosen mint.
					const tokenProgramId = await resolveTokenProgramId(this._connection, mintKey, spl);
					const fromAta = getAssociatedTokenAddressSync(mintKey, payerKey, false, tokenProgramId);
					const toAta = getAssociatedTokenAddressSync(mintKey, recipientKey, false, tokenProgramId);

					// Pre-flight balance check before showing the wallet prompt
					try {
						const ataInfo = await getAccount(this._connection, fromAta, 'confirmed', tokenProgramId);
						if (BigInt(ataInfo.amount) < BigInt(purch.amount)) {
							showChipAddFunds(ataInfo.amount);
							return;
						}
					} catch {
						// ATA not yet created — proceed; the send will surface the error
					}

					const ix = createTransferInstruction(
						fromAta,
						toAta,
						payerKey,
						BigInt(purch.amount),
						[],
						tokenProgramId,
					);
					ix.keys.push({ pubkey: referenceKey, isSigner: false, isWritable: false });

					const { blockhash, lastValidBlockHeight } = await this._connection.getLatestBlockhash('confirmed');
					const tx = new Transaction({ feePayer: payerKey, recentBlockhash: blockhash }).add(ix);

					setStatus('Approve in your wallet…');
					const wallet = this._wallet || window.solana;
					const txid = await sendWithWallet(wallet, tx, chain);
					broadcast = true;

					setStatus('Confirming…');
					await this._connection.confirmTransaction({ signature: txid, blockhash, lastValidBlockHeight }, 'confirmed');

					setStatus('Verifying…');
					const ok = await this._pollConfirm(purch.reference);
					if (!ok) {
						log.warn('[three.ws] payment-chip: verification failed, tx:', txid);
						throw new Error('verification_failed');
					}

					const chipReceiptHtml = buildReceiptHTML({
						...receiptAmount(shownQuote),
						recipientLabel: 'creator',
						elapsedMs: Date.now() - chipTxStart,
						explorerUrl: `https://solscan.io/tx/${txid}`,
						signature: txid,
					});
					const statusEl = wrapper.querySelector('.pay-chip-status');
					if (statusEl) {
						statusEl.innerHTML = chipReceiptHtml;
						statusEl.className = 'pay-chip-status ok';
					}
					await delay(1400);
					dismiss(true);
				} catch (e) {
					log.warn('[three.ws] payment-chip purchase error:', e);
					const msg = e.message || '';
					// After broadcast the money is in flight — terminal state, pay
					// button stays disabled so the user can't pay a second time.
					if (broadcast || e?.maybeSent) {
						if (!broadcast) {
							setStatus(MAYBE_SENT, 'err');
						} else if (e?.code === 'mismatch') {
							setStatus('Payment was sent but didn\'t match the expected amount or recipient. Don\'t pay again — contact support with this transaction.', 'err');
						} else {
							setStatus('Payment was sent but couldn\'t be confirmed in time. Don\'t pay again — check your wallet, and contact support if funds were deducted.', 'err');
						}
						return;
					}
					if (/reject|denied|cancel|user.*declin/i.test(msg)) {
						setStatus('Transaction cancelled — try again whenever you\'re ready.', 'err');
					} else if (/insufficient|balance|funds/i.test(msg)) {
						showChipAddFunds(null);
						return;
					} else if (/network|fetch|econnrefused/i.test(msg)) {
						setStatus('Connection problem — check your internet and try again.', 'err');
					} else {
						setStatus("Purchase didn't go through — try again.", 'err');
					}
					if (payBtn) payBtn.disabled = false;
				}
			};

			updateActions();
			renderPrice(price);
			chatEl.appendChild(wrapper);
			chatEl.scrollTop = chatEl.scrollHeight;
		});
	}

	async _pollConfirm(reference, maxMs = 60_000) {
		const deadline = Date.now() + maxMs;
		while (Date.now() < deadline) {
			const r = await apiFetch(`${this._apiOrigin}/api/marketplace/purchase/${reference}/confirm`, {
				method: 'POST',
				credentials: 'include',
			});
			const j = await r.json().catch(() => ({}));
			if (r.ok && j.data?.status === 'confirmed') return true;
			if (r.status === 409) {
				const err = new Error(j.error_description || 'Transfer mismatch');
				err.code = 'mismatch';
				throw err;
			}
			await delay(2500);
		}
		return false;
	}
}

function delay(ms) {
	return new Promise((r) => setTimeout(r, ms));
}
