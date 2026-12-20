// /credits: prepaid balance, deposit (SOL, USDC or $THREE into credits), and ledger.
//
// The asset picker, each asset's rate and the $THREE bonus come from
// /api/credits `deposit.assets` (live config); nothing about an asset or a
// bonus percentage is typed into this file.
//
// Deposit flow reuses the platform Solana adapter (src/onchain/adapters): connect
// + inline SIWS link (so the signing wallet is linked, which the deposit verifier
// requires), then we build the transfer with web3.js / spl-token, hand the
// unsigned tx to the adapter (it signs, submits via /api/solana-rpc, and waits for
// confirmation), and POST the signature to /api/credits/deposit for server-side
// verification + crediting. @solana/web3.js + spl-token are loaded on demand so the
// page paints instantly for the read-only balance view.

import { getAdapter } from './onchain/adapters/index.js';
import { resolveTokenProgramId } from './shared/spl-token-program.js';
import { solToUsd, getTokenPriceUsd } from './shared/usd-price.js';
import { leaveAppForPayment } from './shared/native-handoff.js';
import { confirmEarlyStart } from './shared/early-start.js';
import { mountAutorefillCard } from './credit-autorefill-card.js';

// Paying on Coinbase's hosted page. It sits in the same picker as the wallet
// assets but is not one: there is no transfer to sign here, so the amount is in
// dollars and the button leaves for a checkout page (docs/coinbase-business.md).
const COINBASE = 'COINBASE';

function coinbaseOption(options) {
	if (!options) return [];
	return [
		{
			asset: COINBASE,
			label: options.sandbox ? 'Coinbase (test)' : 'Coinbase',
			unit: 'USD',
			decimals: 2,
			native: false,
			rate: { kind: 'fixed', usd_per_unit: 1 },
			bonus_bps: 0,
			min: options.min_usd,
			max: options.max_usd,
		},
	];
}

const $ = (id) => document.getElementById(id);
const fmtUsd = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const origin = window.location.origin;

// Balances round to cents, but a UNIT price does not: $THREE trades well under a
// cent, and `$0.00` next to a live quote reads as broken. Keep enough decimals to
// show a real number, capped so the row never turns into scientific noise.
function fmtUnitPrice(n) {
	const v = Number(n) || 0;
	if (v >= 0.01) return `$${v.toFixed(2)}`;
	if (v <= 0) return '$0.00';
	const decimals = Math.min(10, Math.max(2, Math.ceil(-Math.log10(v)) + 3));
	return `$${v.toFixed(decimals).replace(/0+$/, '')}`;
}

let state = {
	asset: 'SOL',
	deposit: null,
	assets: [],
	prices: {},
	ledgerCursor: null,
	loadingMore: false,
	autorefill: null,
};

function fmtAmount(n, max = 6) {
	const v = Number(n) || 0;
	return v.toLocaleString(undefined, { maximumFractionDigits: max });
}

function fmtWhen(iso) {
	try {
		const d = new Date(iso);
		const diff = (Date.now() - d.getTime()) / 1000;
		if (diff < 60) return 'just now';
		if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
		if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
		return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	} catch {
		return '';
	}
}

const LEDGER_LABEL = {
	deposit: 'Deposit',
	spend: 'Spend',
	refund: 'Refund',
	grant: 'Credit grant',
	adjust: 'Adjustment',
};

const PURCHASE_LABEL = {
	'plan.buy': 'Plan',
	'plan.undo': 'Plan',
	'pass.buy': 'Data pass',
	'pass.undo': 'Data pass',
	'dev_plan.undo': 'Developer plan',
	'inference.agent': 'AI model call',
	'agent.model': 'AI model call',
};

function ledgerActivity(row) {
	if (row.kind === 'deposit' && row.ref_type === 'deposit_coinbase') return 'Deposit · Coinbase';
	if (row.kind === 'deposit' && row.ref_type === 'deposit_coinbase_mandate') return 'Automatic refill · Coinbase';
	if (row.kind === 'deposit') return `Deposit · ${row.asset || ''}`.trim();
	if (row.action === 'deposit.coinbase_refund') return 'Coinbase payment refunded';
	if (PURCHASE_LABEL[row.action]) return `${PURCHASE_LABEL[row.action]}${row.kind === 'refund' ? ' · refunded' : ''}`;
	if (row.kind === 'grant' && row.action === 'deposit.three_bonus') return 'Deposit bonus · $THREE';
	if (row.kind === 'spend') return row.action ? `Spend · ${row.action}` : 'Spend';
	if (row.kind === 'refund') return row.action ? `Refund · ${row.action}` : 'Refund';
	return LEDGER_LABEL[row.kind] || row.kind;
}

function setStatus(msg, kind = 'work') {
	const el = $('status');
	el.textContent = msg || '';
	el.className = `status ${kind}`;
}

// The page's headline promise is the $THREE holder discount, so the pill states
// the tier the caller is actually charged at, and nudges toward the next one
// when they are not yet at the top. Hidden only when the tier cannot be read.
function renderTier(holder) {
	const pill = $('tier-pill');
	if (!holder) {
		pill.hidden = true;
		return;
	}
	const bps = Number(holder.discount_bps) || 0;
	const label = holder.tier?.label || 'Member';
	if (bps > 0) {
		pill.textContent = `${label} · ${(bps / 100).toFixed(0)}% off every spend`;
	} else if (holder.next_tier && holder.usd_to_next > 0) {
		pill.textContent = `${label} · hold ${fmtUsd(holder.usd_to_next)} more $THREE for ${holder.next_tier.label}`;
	} else {
		pill.textContent = `${label} · no holder discount yet`;
	}
	pill.hidden = false;
}

function renderBuys(buys) {
	const host = $('buys');
	host.innerHTML = '';
	$('buys-empty').hidden = Boolean(buys?.length);
	if (!buys?.length) return;
	for (const b of buys.slice(0, 8)) {
		const row = document.createElement('div');
		row.className = 'buy-row';
		const label = document.createElement('span');
		label.className = 'label';
		label.textContent = b.label;
		const price = document.createElement('span');
		price.className = 'price';
		price.textContent = fmtUsd(b.usd);
		row.append(label, price);
		host.appendChild(row);
	}
}

function cell(tr, className, text) {
	const td = document.createElement('td');
	if (className) td.className = className;
	if (text != null) td.textContent = text;
	tr.appendChild(td);
	return td;
}

function renderLedger(items, { append = false } = {}) {
	const table = $('ledger');
	const empty = $('ledger-empty');
	const body = $('ledger-body');
	if (!append) body.innerHTML = '';
	if (!items?.length && !body.childElementCount) {
		table.hidden = true;
		empty.hidden = false;
		return;
	}
	empty.hidden = true;
	table.hidden = false;
	for (const r of items) {
		const tr = document.createElement('tr');
		const credit = r.amount_usd >= 0;
		cell(tr, 'muted', fmtWhen(r.created_at));
		const activity = cell(tr, null, ledgerActivity(r));
		// Built as a node with an encoded signature rather than interpolated
		// markup, so a ledger row can never inject HTML into the page.
		if (r.tx_signature) {
			activity.append(' ');
			const link = document.createElement('a');
			link.href = `https://solscan.io/tx/${encodeURIComponent(r.tx_signature)}`;
			link.target = '_blank';
			link.rel = 'noopener';
			link.textContent = 'view';
			activity.appendChild(link);
		}
		cell(
			tr,
			`amt ${credit ? 'pos' : 'neg'}`,
			`${credit ? '+' : '\u2212'}${fmtUsd(Math.abs(r.amount_usd))}`,
		);
		cell(tr, 'amt', fmtUsd(r.balance_after));
		body.appendChild(tr);
	}
}

// The ledger is keyset-paginated (25 per page). Show the button only while the
// API hands back a cursor, so the last page ends cleanly with no dead control.
// The label lives in a child <span data-i18n>, so the busy affordance is a class
// (`.is-busy` appends an ellipsis in CSS) and the catalog keeps owning the copy
// in every locale.
function renderLedgerMore() {
	const btn = $('ledger-more');
	if (!btn) return;
	btn.hidden = !state.ledgerCursor;
	btn.disabled = state.loadingMore;
	btn.setAttribute('aria-busy', state.loadingMore ? 'true' : 'false');
	btn.classList.toggle('is-busy', state.loadingMore);
}

async function loadMoreLedger() {
	if (!state.ledgerCursor || state.loadingMore) return;
	state.loadingMore = true;
	$('ledger-error').hidden = true;
	renderLedgerMore();
	try {
		const r = await fetchCredits(
			`/api/credits?cursor=${encodeURIComponent(state.ledgerCursor)}`,
		);
		if (!r.ok) throw new Error('Could not load older activity.');
		const data = await r.json();
		state.ledgerCursor = data.next_cursor || null;
		renderLedger(data.ledger, { append: true });
	} catch {
		// Reported next to the ledger, not in the deposit card's status line, so
		// the message sits where the failed control is. The button stays enabled
		// so the retry is one click.
		$('ledger-error').hidden = false;
	} finally {
		state.loadingMore = false;
		renderLedgerMore();
	}
}

function renderAll(data) {
	$('balance').textContent = fmtUsd(data.balance_usd);
	$('lifetime-dep').textContent = fmtUsd(data.lifetime_deposited_usd);
	$('lifetime-spent').textContent = fmtUsd(data.lifetime_spent_usd);
	const addr = $('deposit-addr');
	const wallet = data.deposit?.wallet || '';
	addr.textContent = wallet || 'Deposits are not configured right now.';
	// From here the script owns this element, so the catalog pass (which lands
	// after an async locale fetch) cannot revert a real address to its
	// placeholder copy.
	addr.dataset.i18nOwned = '1';
	$('copy-addr').disabled = !wallet;
	$('copy-addr').hidden = !wallet;
	renderTier(data.holder);
	renderBuys(data.buys);
	state.ledgerCursor = data.next_cursor || null;
	renderLedger(data.ledger);
	renderLedgerMore();
}

function currentAsset() {
	return state.assets.find((a) => a.asset === state.asset) || null;
}

// Amount presets per asset, in human units. Scaled off the asset's decimals and
// pricing kind rather than its symbol so a newly accepted asset gets sane chips.
function presetsFor(a) {
	if (!a) return [];
	if (a.native) return [0.05, 0.1, 0.25, 0.5, 1];
	if (a.rate?.kind === 'fixed') return [5, 10, 25, 50, 100];
	return [10000, 50000, 100000, 500000];
}

function unitPriceFor(a) {
	if (!a) return null;
	if (a.rate?.kind === 'fixed') return Number(a.rate.usd_per_unit) || null;
	return state.prices[a.mint] ?? null;
}

async function loadPrices() {
	// Best-effort live estimate; degrades silently to no number if blocked.
	const a = currentAsset();
	try {
		if (!a || a.rate?.kind === 'fixed' || state.prices[a.mint] != null) return updateEstimate();
		if (a.native) {
			// Shared five-feed SOL/USD chain (src/shared/usd-price.js), null when
			// every feed is down; never a single-source or hardcoded rate.
			const p = await solToUsd(1);
			if (p > 0) state.prices[a.mint] = p;
		} else {
			// Same shared chain as SOL, per mint: Jupiter -> DexScreener ->
			// GeckoTerminal -> DefiLlama, each bounded. A single un-timed Jupiter
			// call used to leave the estimate blank whenever Jupiter was slow.
			const p = await getTokenPriceUsd(a.mint);
			if (p > 0) state.prices[a.mint] = p;
		}
	} catch {
		/* estimate is a nicety */
	}
	updateEstimate();
	renderAssets();
}

function bonusPct(a) {
	const bps = Number(a?.bonus_bps) || 0;
	return bps > 0 ? bps / 100 : 0;
}

function updateEstimate() {
	const amt = Number($('amount').value);
	const a = currentAsset();
	const price = unitPriceFor(a);
	const el = $('estimate');
	const unit = a?.unit || a?.label || state.asset;
	const fallback = 'Credited at the live USD value when your deposit confirms.';
	el.textContent = '';
	if (!(amt > 0)) {
		el.textContent = price > 0 ? `1 ${unit} \u2248 ${fmtUnitPrice(price)}` : fallback;
		return;
	}
	if (!(price > 0)) {
		el.textContent = fallback;
		return;
	}
	const base = amt * price;
	const strong = document.createElement('b');
	strong.textContent = fmtUsd(base);
	el.append('\u2248 ', strong, ' in credits');
	const pct = bonusPct(a);
	if (pct > 0) {
		const bonus = document.createElement('b');
		bonus.textContent = `+${fmtUsd((base * pct) / 100)}`;
		el.append(' ', bonus, ` ${pct}% bonus for paying in ${unit}`);
	}
}

// A new amount answers the last complaint about the old one.
function onAmountChange() {
	if ($('status').classList.contains('err')) setStatus('');
	updateEstimate();
}

// One line per accepted asset: its rate rule and bonus, straight from the
// server catalog so the copy can never drift from what the verifier credits.
function rateCopy(a) {
	if (a.asset === COINBASE) {
		return 'pay USDC from a Coinbase account or any wallet, on Coinbase\u2019s page';
	}
	if (a.rate?.kind === 'fixed') {
		return `1 ${a.label} = ${fmtUsd(a.rate.usd_per_unit)} of credits`;
	}
	const p = state.prices[a.mint];
	return p > 0 ? `1 ${a.label} \u2248 ${fmtUnitPrice(p)}, live price` : 'live price at deposit';
}

function renderAssets() {
	const seg = $('asset-seg');
	const list = $('asset-rates');
	if (!seg || !list) return;
	const assets = state.assets;
	if (!assets.length) {
		list.innerHTML = '';
		return;
	}
	if (!assets.some((a) => a.asset === state.asset)) state.asset = assets[0].asset;
	seg.innerHTML = '';
	list.innerHTML = '';
	for (const a of assets) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.dataset.asset = a.asset;
		btn.textContent = a.label;
		btn.setAttribute('aria-pressed', String(a.asset === state.asset));
		btn.addEventListener('click', () => setAsset(a.asset));
		seg.appendChild(btn);

		const li = document.createElement('li');
		li.dataset.asset = a.asset;
		if (a.asset === state.asset) li.classList.add('is-active');
		const name = document.createElement('b');
		name.textContent = a.label;
		li.append(name, document.createTextNode(rateCopy(a)));
		const pct = bonusPct(a);
		if (pct > 0) {
			const bonus = document.createElement('span');
			bonus.className = 'bonus';
			bonus.textContent = `+${pct}% bonus`;
			li.append(' ', bonus);
		}
		list.appendChild(li);
	}
}

function setAsset(asset) {
	state.asset = asset;
	const a = currentAsset();
	for (const btn of document.querySelectorAll('#asset-seg button')) {
		btn.setAttribute('aria-pressed', String(btn.dataset.asset === asset));
	}
	for (const li of document.querySelectorAll('#asset-rates li')) {
		li.classList.toggle('is-active', li.dataset.asset === asset);
	}
	const label = a?.unit || a?.label || asset;
	const isCoinbase = asset === COINBASE;
	// The manual path verifies a Solana signature, which a Coinbase payment has not got.
	document.querySelector('details.manual').hidden = isCoinbase;
	$('deposit-btn').hidden = isCoinbase;
	$('coinbase-btn').hidden = !isCoinbase;
	$('amount-label').textContent = `Amount (${label})`;
	$('amount-unit').textContent = label;
	const decimals = Number(a?.decimals ?? 9);
	$('amount').step = a?.native ? '0.001' : a?.rate?.kind === 'fixed' ? '0.01' : '1';
	$('amount').placeholder = decimals > 2 ? '0.0' : '0';
	const quick = $('quick');
	quick.innerHTML = '';
	for (const p of presetsFor(a)) {
		const b = document.createElement('button');
		b.type = 'button';
		if (isCoinbase) b.textContent = `$${p}`;
		else b.textContent = a?.native || a?.rate?.kind === 'fixed' ? `${p} ${label}` : fmtAmount(p, 0);
		b.addEventListener('click', () => {
			$('amount').value = String(p);
			onAmountChange();
		});
		quick.appendChild(b);
	}
	loadPrices();
}

// Exactly one of loading / signed-out / error / app is visible at any moment.
function showState(name) {
	$('loading-state').hidden = name !== 'loading';
	$('signin-state').hidden = name !== 'signin';
	$('error-state').hidden = name !== 'error';
	$('app-state').hidden = name !== 'app';
}

// A failed load used to hide every panel and leave the page blank below the
// heading, because the only status line lives inside the (hidden) app panel.
function showError(message) {
	const el = $('error-msg');
	el.textContent =
		message ||
		'The credits service did not respond. Your balance and history are safe; this page just could not read them.';
	el.dataset.i18nOwned = '1';
	showState('error');
}

// A dropped connection rejects with the browser's own "Failed to fetch", which
// is not a message anyone can act on. Every throw out of here is designed copy.
async function fetchCredits(path) {
	try {
		return await fetch(path, { credentials: 'include' });
	} catch {
		throw new Error(
			navigator.onLine === false
				? 'You appear to be offline. Reconnect, then try again.'
				: 'We could not reach three.ws. Check your connection, then try again.',
		);
	}
}

async function refresh() {
	const r = await fetchCredits('/api/credits');
	if (r.status === 401) {
		showState('signin');
		return null;
	}
	if (!r.ok) {
		const body = await r.json().catch(() => ({}));
		throw new Error(
			body.error_description ||
				(r.status === 429
					? 'Too many requests. Wait a moment, then try again.'
					: 'We could not read your balance and history. Try again in a moment.'),
		);
	}
	const data = await r.json();
	state.deposit = data.deposit;
	state.autorefill = data.autorefill || null;
	state.assets = [
		...(Array.isArray(data.deposit?.assets) ? data.deposit.assets : []),
		...coinbaseOption(data.deposit?.coinbase),
	];
	showState('app');
	renderAll(data);
	renderAssets();
	return data;
}

async function reload() {
	const btn = $('retry-btn');
	btn.disabled = true;
	btn.classList.add('is-busy');
	try {
		showState('loading');
		await refresh();
	} catch (err) {
		showError(err?.message);
	} finally {
		btn.disabled = false;
		btn.classList.remove('is-busy');
	}
}

async function buildSolTransfer({ web3, conn, from, to, amountSol }) {
	const lamports = BigInt(Math.round(amountSol * web3.LAMPORTS_PER_SOL));
	if (lamports <= 0n) throw new Error('Enter an amount greater than zero.');
	const tx = new web3.Transaction().add(
		web3.SystemProgram.transfer({
			fromPubkey: new web3.PublicKey(from),
			toPubkey: new web3.PublicKey(to),
			lamports,
		}),
	);
	return tx;
}

async function buildTokenTransfer({ web3, spl, conn, from, to, amount, mintStr, decimals, label }) {
	const atomics = BigInt(Math.round(amount * 10 ** decimals));
	if (atomics <= 0n) throw new Error('Enter an amount greater than zero.');
	const owner = new web3.PublicKey(from);
	const dest = new web3.PublicKey(to);
	const mint = new web3.PublicKey(mintStr);

	// $THREE is a Token-2022 mint and USDC a legacy SPL mint, so every derivation
	// and instruction below must target the mint's real owning program. The
	// spl-token defaults (legacy TOKEN_PROGRAM_ID) derive the wrong ATAs for a
	// Token-2022 mint and fail simulation with "incorrect program id for instruction".
	const tokenProgramId = await resolveTokenProgramId(conn, mint, spl);
	const ataArgs = [false, tokenProgramId, spl.ASSOCIATED_TOKEN_PROGRAM_ID];
	const srcAta = await spl.getAssociatedTokenAddress(mint, owner, ...ataArgs);
	const dstAta = await spl.getAssociatedTokenAddress(mint, dest, ...ataArgs);

	const [srcInfo, dstInfo] = await Promise.all([
		conn.getAccountInfo(srcAta),
		conn.getAccountInfo(dstAta),
	]);
	if (!srcInfo) throw new Error(`This wallet holds no ${label}. Fund it first, then deposit.`);
	const held = BigInt((await conn.getTokenAccountBalance(srcAta)).value.amount);
	if (held < atomics) {
		throw new Error(
			`Not enough ${label}. This wallet holds ${fmtAmount(Number(held) / 10 ** decimals)}.`,
		);
	}

	const tx = new web3.Transaction();
	if (!dstInfo) {
		tx.add(
			spl.createAssociatedTokenAccountInstruction(
				owner,
				dstAta,
				dest,
				mint,
				tokenProgramId,
				spl.ASSOCIATED_TOKEN_PROGRAM_ID,
			),
		);
	}
	tx.add(
		spl.createTransferCheckedInstruction(
			srcAta,
			mint,
			dstAta,
			owner,
			atomics,
			decimals,
			[],
			tokenProgramId,
		),
	);
	return tx;
}

async function doDeposit() {
	if (leaveAppForPayment()) return;
	const btn = $('deposit-btn');
	const amount = Number($('amount').value);
	if (!(amount > 0)) return setStatus('Enter an amount greater than zero.', 'err');
	if (!state.deposit?.wallet) return setStatus('Deposits are not configured right now.', 'err');

	btn.disabled = true;
	try {
		if (!(await confirmEarlyStart({ item: 'credits', name: 'your credits' }))) return;
		setStatus('Connecting wallet…');
		const adapter = getAdapter('solana');
		if (!adapter.isAvailable()) {
			setStatus('No Solana wallet detected. Install Phantom to deposit.', 'err');
			window.open(adapter.installUrl(), '_blank', 'noopener');
			return;
		}
		const { address, ref } = await adapter.connect({ ensureLinked: true, cluster: 'mainnet' });

		setStatus('Building transaction…');
		const web3 = await import('@solana/web3.js');
		const conn = new web3.Connection(`${origin}/api/solana-rpc`, 'confirmed');
		const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');

		const a = currentAsset();
		if (!a) throw new Error('Pick an asset to deposit.');
		let tx;
		if (a.native) {
			tx = await buildSolTransfer({
				web3,
				conn,
				from: address,
				to: state.deposit.wallet,
				amountSol: amount,
			});
		} else {
			const spl = await import('@solana/spl-token');
			tx = await buildTokenTransfer({
				web3,
				spl,
				conn,
				from: address,
				to: state.deposit.wallet,
				amount,
				mintStr: a.mint,
				decimals: Number(a.decimals) || 6,
				label: a.label,
			});
		}
		tx.feePayer = new web3.PublicKey(address);
		tx.recentBlockhash = blockhash;
		tx.lastValidBlockHeight = lastValidBlockHeight;

		const txBase64 = btoa(
			String.fromCharCode(
				...tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
			),
		);

		setStatus('Confirm the transfer in your wallet…');
		const { txHash } = await adapter.signAndSend({ txBase64 }, ref);

		setStatus('Verifying deposit on-chain…');
		await verifyAndApply(txHash, state.asset);
	} catch (err) {
		setStatus(err?.message || 'Deposit failed. Please try again.', 'err');
	} finally {
		btn.disabled = false;
	}
}

async function coinbaseApi(query = '', init = {}) {
	let r;
	try {
		r = await fetch(`/api/credits/coinbase${query}`, { credentials: 'include', ...init });
	} catch {
		throw new Error('We could not reach three.ws. Check your connection, then try again.');
	}
	const data = await r.json().catch(() => ({}));
	if (!r.ok) throw new Error(data.error_description || 'Coinbase payments are not responding. Try again in a moment.');
	return data;
}

async function doCoinbaseCheckout() {
	if (leaveAppForPayment()) return;
	const a = currentAsset();
	const amount = Number($('amount').value);
	if (!(amount >= a.min && amount <= a.max)) {
		return setStatus(`Enter an amount from $${a.min} to $${fmtAmount(a.max, 0)}.`, 'err');
	}
	const btn = $('coinbase-btn');
	btn.disabled = true;
	try {
		if (!(await confirmEarlyStart({ item: 'credits', name: 'your credits' }))) return;
		setStatus('Opening Coinbase…');
		const { topup } = await coinbaseApi('', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ amount_usd: amount.toFixed(2) }),
		});
		window.location.assign(topup.url);
	} catch (err) {
		setStatus(err?.message, 'err');
	} finally {
		btn.disabled = false;
	}
}

// Coinbase sends the buyer back before the payment is final, so the top-up is
// polled until Coinbase reports an outcome. Giving up here loses nothing: the
// webhook, or the next visit to this page, still collects it.
const COINBASE_POLL_MS = 4000;
const COINBASE_MAX_TRIES = 30; // 2 minutes

async function followCoinbaseTopup(id) {
	for (let attempt = 0; attempt < COINBASE_MAX_TRIES; attempt += 1) {
		if (attempt) await sleep(COINBASE_POLL_MS);
		const { topup, balance_usd: balance } = await coinbaseApi(`?id=${encodeURIComponent(id)}`);
		if (topup.status === 'credited') {
			await refresh().catch(() => {});
			if (topup.purchase) return setStatus(...purchaseOutcome(topup, balance));
			return setStatus(`Added ${fmtUsd(topup.amount_usd)}. New balance ${fmtUsd(balance)}.`, 'ok');
		}
		if (topup.status === 'refunded') return setStatus('This Coinbase payment was refunded.', 'work');
		if (topup.status !== 'pending') {
			return setStatus('This Coinbase checkout closed without a payment. You can start a new one.', 'err');
		}
		setStatus('Waiting for Coinbase to confirm your payment…');
	}
	setStatus(
		'Coinbase has not confirmed a payment yet. If you paid, your credits arrive on their own once it does.',
		'work',
	);
}

function purchaseOutcome({ amount_usd: paid, purchase }, balance) {
	if (purchase.status === 'done') {
		const until = new Date(purchase.active_until).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
		const key = purchase.kind === 'pass' ? ' Your API key is under Dashboard, Data API: rotate it there to see it.' : '';
		return [`${purchase.label} is active until ${until}.${key}`, 'ok'];
	}
	return [
		`Your ${fmtUsd(paid)} arrived as credits, but ${purchase.label} could not be started: ${purchase.error || 'please contact support'}. Your balance is ${fmtUsd(balance)}, so you can buy it again or spend it on anything else.`,
		'err',
	];
}

async function settleCoinbase() {
	if (!state.deposit?.coinbase) return;
	const url = new URL(window.location.href);
	const id = url.searchParams.get('topup');
	try {
		if (id) {
			url.searchParams.delete('topup');
			window.history.replaceState(null, '', url);
			setAsset(COINBASE);
			await followCoinbaseTopup(id);
			return;
		}
		const { topups, balance_usd: balance } = await coinbaseApi();
		const credited = topups.filter((t) => t.status === 'credited');
		if (!credited.length) return;
		await refresh();
		const bought = credited.find((t) => t.purchase);
		if (bought) return setStatus(...purchaseOutcome(bought, balance));
		const total = credited.reduce((sum, t) => sum + t.amount_usd, 0);
		setStatus(`Your Coinbase payment arrived: ${fmtUsd(total)} added.`, 'ok');
	} catch (err) {
		// Only someone who just came back from paying is waiting on this answer.
		if (id) setStatus(`${err?.message} If you paid, your credits are safe and will arrive.`, 'err');
	}
}

// Solana finalization (rooting) lands a few seconds after confirmation. The
// server credits only finalized deposits, returning a `pending` result until
// then; we poll the same endpoint on a real interval (not a fake progress bar)
// so credits apply automatically without the user re-submitting.
const FINALIZE_POLL_MS = 3000;
const FINALIZE_MAX_TRIES = 12; // ~36s, which covers finalization with margin
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function verifyAndApply(txSignature, asset, attempt = 0) {
	const r = await fetch('/api/credits/deposit', {
		method: 'POST',
		credentials: 'include',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ asset, tx_signature: txSignature, network: 'mainnet' }),
	});
	const data = await r.json().catch(() => ({}));
	if (!r.ok) {
		throw Object.assign(new Error(data.error_description || 'Deposit could not be verified.'), {
			data,
		});
	}
	if (data.pending) {
		if (attempt >= FINALIZE_MAX_TRIES) {
			setStatus(
				'Your deposit is confirmed. It credits the moment it finalizes on-chain, so leave this page open and it updates automatically.',
				'work',
			);
			return;
		}
		setStatus('Confirmed. Finalizing on-chain…');
		await sleep(FINALIZE_POLL_MS);
		return verifyAndApply(txSignature, asset, attempt + 1);
	}
	if (data.replay) {
		setStatus(`Already credited. Balance ${fmtUsd(data.balance_usd)}.`, 'ok');
	} else {
		const label = currentAsset()?.label || asset;
		const bonus = Number(data.bonus_usd) > 0 ? ` plus a ${fmtUsd(data.bonus_usd)} bonus` : '';
		setStatus(
			`Added ${fmtUsd(data.credited_usd)} (${fmtAmount(data.amount)} ${label})${bonus}. New balance ${fmtUsd(data.balance_usd)}.`,
			'ok',
		);
	}
	$('amount').value = '';
	$('manual-sig').value = '';
	updateEstimate();
	await refresh().catch(() => {});
}

async function doManualVerify() {
	const sig = $('manual-sig').value.trim();
	if (!sig) return setStatus('Paste a transaction signature to verify.', 'err');
	const btn = $('verify-btn');
	btn.disabled = true;
	try {
		setStatus('Verifying deposit on-chain…');
		await verifyAndApply(sig, state.asset);
	} catch (err) {
		setStatus(err?.message || 'Could not verify that signature.', 'err');
	} finally {
		btn.disabled = false;
	}
}

// Deposit addresses are 44 characters of base58 that nobody should retype.
// Restores its own label after a moment so the control never looks stuck.
let copyResetTimer = 0;
async function copyDepositAddress() {
	const wallet = state.deposit?.wallet;
	if (!wallet) return;
	const btn = $('copy-addr');
	try {
		await navigator.clipboard.writeText(wallet);
		btn.textContent = 'Copied';
	} catch {
		// Clipboard permission denied (or an insecure origin): select the address
		// so the copy is still one keystroke away.
		const range = document.createRange();
		range.selectNodeContents($('deposit-addr'));
		const sel = window.getSelection();
		sel.removeAllRanges();
		sel.addRange(range);
		btn.textContent = 'Selected';
	}
	btn.dataset.i18nOwned = '1';
	clearTimeout(copyResetTimer);
	copyResetTimer = setTimeout(() => {
		btn.textContent = 'Copy';
	}, 1800);
}

function wire() {
	$('amount').addEventListener('input', onAmountChange);
	$('deposit-btn').addEventListener('click', doDeposit);
	$('coinbase-btn').addEventListener('click', doCoinbaseCheckout);
	$('verify-btn').addEventListener('click', doManualVerify);
	$('ledger-more').addEventListener('click', loadMoreLedger);
	$('copy-addr').addEventListener('click', copyDepositAddress);
	$('retry-btn').addEventListener('click', reload);
}

async function main() {
	wire();
	try {
		if (!(await refresh())) return;
		// A link can carry the amount someone needs: /credits?amount=10. It is in
		// dollars, so it picks a way to pay that is too.
		const asked = Number(new URLSearchParams(window.location.search).get('amount'));
		const dollars = state.assets.find((a) => a.asset === COINBASE) || state.assets.find((a) => a.rate?.kind === 'fixed');
		const prefill = asked > 0 && dollars;
		setAsset(prefill ? dollars.asset : state.asset);
		if (prefill) {
			$('amount').value = String(asked);
			onAmountChange();
		}
		settleCoinbase();
		// Off (null) until Coinbase Mandates are configured; the card stays hidden.
		if (state.autorefill) mountAutorefillCard({ host: $('autorefill-card'), options: state.autorefill, onChange: () => refresh().catch(() => {}) });
	} catch (err) {
		showError(err?.message);
	}
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', main);
} else {
	main();
}
