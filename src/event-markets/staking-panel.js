// Stake panel for /event-markets/:slug. Staked event markets are a closed
// product (api/_lib/closed-products.js, key `event_market_stakes`): where the
// server says a market carries a stake pool, this panel shows the closed notice
// in place of the stake form. The exits stay: a winner can still claim and a
// voided market still refunds, signed in the person's own wallet.
//
// The server builds an UNSIGNED transaction; the wallet signs it here. Staked
// standings are never merged with the free-to-play leaderboard.
// Guide: docs/event-markets-staking.md.

import { api, h } from './common.js';
import { mountClosedNotice } from '../shared/closed-product.js';

const PROVIDERS = [
	{ name: 'Phantom', detect: () => window.phantom?.solana || (window.solana?.isPhantom && window.solana) },
	{ name: 'Solflare', detect: () => window.solflare },
	{ name: 'Backpack', detect: () => window.backpack?.solana || (window.solana?.isBackpack && window.solana) },
];

const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** "12.5" -> 12500000n for a token with `decimals`. Returns null when the text is not a valid amount. */
export function toBaseUnits(text, decimals) {
	const m = /^(\d{1,15})(?:\.(\d{1,18}))?$/.exec(String(text).trim());
	if (!m || (m[2] || '').length > decimals) return null;
	return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] || '').padEnd(decimals, '0') || '0');
}

export function fromBaseUnits(v, decimals) {
	const s = BigInt(v).toString().padStart(decimals + 1, '0');
	const frac = s.slice(-decimals).replace(/0+$/, '');
	return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

export function stakingPanel({ slug, toast }) {
	const box = h('div', { 'data-staking': '' });
	const S = { view: null, wallet: null, busy: false, error: '', note: '' };
	const path = (suffix) => `/${encodeURIComponent(slug)}/staking${suffix}`;

	async function load() {
		try {
			S.view = await api(path(S.wallet ? `?wallet=${encodeURIComponent(S.wallet.address)}` : ''));
		} catch {
			S.view = { offered: false };
		}
		draw();
	}

	async function connect() {
		const entry = PROVIDERS.map((p) => ({ ...p, provider: p.detect() })).find((p) => p.provider);
		if (!entry) throw new Error('No Solana wallet found. Install Phantom, Solflare or Backpack.');
		const r = await entry.provider.connect();
		const pk = r?.publicKey ?? entry.provider.publicKey;
		S.wallet = { provider: entry.provider, name: entry.name, address: typeof pk === 'string' ? pk : pk.toBase58() };
	}

	async function signAndSend(base64Tx) {
		const { Transaction } = await import('@solana/web3.js');
		const tx = Transaction.from(b64ToBytes(base64Tx));
		const res = await S.wallet.provider.signAndSendTransaction(tx);
		return res?.signature ?? res;
	}

	async function guard(fn) {
		S.busy = true; S.error = ''; draw();
		try { await fn(); }
		catch (err) { S.error = err?.message || 'Something went wrong. Nothing was sent.'; }
		S.busy = false; draw();
	}

	const payout = (kind) => guard(async () => {
		if (!S.wallet) await connect();
		const built = await api(path('/payout'), { method: 'POST', body: { wallet: S.wallet.address, kind } });
		const signature = await signAndSend(built.transaction);
		await api(path('/record'), { method: 'POST', body: { signature } });
		S.note = kind === 'claim' ? 'Winnings claimed to your wallet.' : 'Refund sent to your wallet.';
		toast?.(S.note);
		await load();
	});

	function draw() {
		const v = S.view;
		if (!v) { box.replaceChildren(h('section', { class: 'em-panel' }, h('div', { class: 'em-skel', style: 'height:8rem' }))); return; }
		if (!v.offered || v.gate?.reason === 'disabled') { box.replaceChildren(); return; }
		const pos = v.position;
		const kids = [h('h2', { id: 'em-h-stake' }, 'Staked pool')];

		if (pos && (pos.claimable || pos.refundable)) {
			kids.push(
				h('p', null, pos.claimable
					? `You called it. Your payout is ${fromBaseUnits(pos.payout, v.token.decimals)} ${v.token.symbol}.`
					: `This market was voided. Your ${fromBaseUnits(pos.amount, v.token.decimals)} ${v.token.symbol} stake is refunded in full, with no fee.`),
				h('button', { class: 'em-btn primary', type: 'button', disabled: S.busy, onclick: () => payout(pos.claimable ? 'claim' : 'refund') }, pos.claimable ? 'Claim winnings' : 'Claim refund'));
		} else {
			const closed = h('div', { 'data-closed-product': 'event_market_stakes' });
			mountClosedNotice(closed, 'event_market_stakes');
			kids.push(closed);
			if (pos) kids.push(h('p', { class: 'em-note' }, `Your stake: ${fromBaseUnits(pos.amount, v.token.decimals)} ${v.token.symbol}.`));
		}
		if (S.error) kids.push(h('p', { class: 'em-err', role: 'alert' }, S.error));
		if (S.note) kids.push(h('p', { class: 'em-note', role: 'status' }, S.note));
		box.replaceChildren(h('section', { class: 'em-panel', 'aria-labelledby': 'em-h-stake' }, kids));
	}

	load();
	return { el: box, reload: load };
}
