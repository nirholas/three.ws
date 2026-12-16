// Apple Pay top-ups through Coinbase: the owner pays by Apple Pay, and USDC arrives in the
// owner's own wallet. The watch starts a top-up; Apple Pay itself opens on the phone,
// because Coinbase's button needs a web view and watchOS does not have one.
// Reference: https://docs.cdp.coinbase.com/onramp/headless-onramp/overview

import { randomBytes } from 'node:crypto';
import { HttpError } from '../../coinbase-checkout-agent/src/app.js';
import { CoinbaseError, cdpRequest } from '../../coinbase-checkout-agent/src/coinbase.js';
import { money } from '../../coinbase-checkout-agent/src/shop.js';

const ORDERS = 'https://api.cdp.coinbase.com/platform/v2/onramp/orders';
const MIN_CENTS = 500;
const MAX_CENTS = 10_000;
const OPEN_FOR_MS = 15 * 60_000;

// Coinbase accepts any well-formed number for sandbox orders.
const SANDBOX_OWNER = { phoneNumber: '+12345678901', email: 'test@example.com' };

export function createTopups({ auth, wallet, publicUrl, live, owner, now = Date.now }) {
	const topups = new Map();
	const site = new URL(publicUrl);

	const find = (id) => {
		const topup = topups.get(id);
		if (!topup) throw new HttpError(404, 'unknown_topup', 'This top-up does not exist. Start a new one on your watch.');
		if (!topup.orderId && now() - topup.createdAt > OPEN_FOR_MS) {
			topups.delete(id);
			throw new HttpError(410, 'expired_topup', 'This top-up expired. Start a new one on your watch.');
		}
		return topup;
	};
	const view = (t) => ({
		id: t.id,
		amount: money(t.cents),
		currency: 'USD',
		wallet,
		status: t.status,
		arrived: t.status === 'COMPLETED',
		sandbox: !live,
	});

	function contact() {
		const at = new Date(now()).toISOString();
		if (!live) return { ...SANDBOX_OWNER, phoneNumberVerifiedAt: at };
		if (!owner?.phone || !owner?.email || !owner?.verifiedAt) return {}; // Coinbase verifies the owner itself
		return { phoneNumber: owner.phone, email: owner.email, phoneNumberVerifiedAt: owner.verifiedAt };
	}

	return {
		begin(cents) {
			if (!wallet) throw new HttpError(503, 'no_wallet', 'Set WALLET_ADDRESS first, so the top-up has somewhere to go.');
			if (!Number.isInteger(cents) || cents < MIN_CENTS || cents > MAX_CENTS) {
				throw new HttpError(400, 'bad_amount', `Top up between $${MIN_CENTS / 100} and $${MAX_CENTS / 100}.`);
			}
			const topup = { id: randomBytes(16).toString('hex'), cents, status: 'NEW', createdAt: now() };
			topups.set(topup.id, topup);
			if (topups.size > 200) topups.delete(topups.keys().next().value);
			return { ...view(topup), url: new URL(`/topup/#${topup.id}`, site).href };
		},

		/** Opens the Coinbase order. Called from the phone, after the owner accepts the terms. */
		async start(id, { agreed, clientIp }) {
			const topup = find(id);
			if (agreed !== true) throw new HttpError(400, 'terms', 'Accept the Coinbase terms to continue.');
			if (topup.status !== 'NEW') throw new HttpError(409, 'already_started', 'This top-up was already opened. Start a new one on your watch.');
			topup.status = 'OPENING'; // set before waiting, so a double tap cannot open two orders
			const made = await cdpRequest(auth, 'POST', ORDERS, {
				body: {
					paymentAmount: money(topup.cents),
					paymentCurrency: 'USD',
					purchaseCurrency: 'USDC',
					paymentMethod: 'GUEST_CHECKOUT_APPLE_PAY',
					destinationAddress: wallet,
					destinationNetwork: 'solana',
					partnerUserRef: `${live ? '' : 'sandbox-'}watch-owner`,
					partnerOrderRef: topup.id,
					agreementAcceptedAt: new Date(now()).toISOString(),
					domain: site.hostname,
					...(clientIp ? { clientIp } : {}),
					...contact(),
				},
			}).catch((err) => {
				topup.status = 'NEW';
				throw err;
			});
			const link = made?.paymentLink?.url;
			if (!made?.order?.orderId || !/^https:\/\/pay\.coinbase\.com\//.test(link || '')) {
				throw new CoinbaseError('Coinbase answered without an Apple Pay link');
			}
			topup.orderId = made.order.orderId;
			topup.status = 'WAITING';
			const url = new URL(link);
			if (!live) url.searchParams.set('useApplePaySandbox', 'true');
			return { ...view(topup), applePayUrl: url.href };
		},

		async status(id) {
			const topup = find(id);
			if (topup.orderId && !['COMPLETED', 'FAILED'].includes(topup.status)) {
				const { order } = await cdpRequest(auth, 'GET', `${ORDERS}/${encodeURIComponent(topup.orderId)}`);
				const status = String(order?.status || '').replace('ONRAMP_ORDER_STATUS_', '');
				if (status === 'COMPLETED' || status === 'FAILED' || status === 'PROCESSING') topup.status = status;
			}
			return view(topup);
		},
	};
}
