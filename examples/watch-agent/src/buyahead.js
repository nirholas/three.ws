// "Buy the beans when my USDC arrives": the watch signs a USDC payment once, and Base Sepolia
// holds it until the spending wallet's USDC balance covers it. Nothing of ours has to be awake at
// the moment the money lands: within each window the chain itself decides.
//
// The spending wallet is a separate Base Sepolia key in its own file, never in .env and never in
// git. It pays one address only (BUY_AHEAD_PAY_TO), up to BUY_AHEAD_MAX_USD per order, and only
// after the owner confirms on the watch.

import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { getAddress, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HttpError } from '../../coinbase-checkout-agent/src/app.js';
import { ConditionalError, chain, createRpc, holdUntil, prepareUsdcTransfer, txLink, usdcBalanceAtLeast } from './conditional.js';

export const CHAIN_ID = 84532;
const ORDER_ID = /^[0-9a-f]{32}$/;
const KEEP = 20;
const cents = (units) => Number(units / 10_000n);
const dollars = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
export const shortAddress = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Reads the spending key. The file must be private to this user, like an ssh key. */
function loadKey(file) {
	const mode = statSync(file).mode & 0o077;
	if (mode) throw new Error(`${file} can be read by other users; run chmod 600 on it`);
	const key = readFileSync(file, 'utf8').trim();
	if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${file} does not hold a 0x private key`);
	return privateKeyToAccount(key);
}

/** null when the env does not turn buying ahead on. Throws on a half or unsafe setup. */
export function buyAheadConfig(env) {
	const file = env.BUY_AHEAD_KEY_FILE;
	const payTo = env.BUY_AHEAD_PAY_TO;
	if (!file && !payTo) return null;
	if (!file || !payTo) throw new Error('Buying ahead needs both BUY_AHEAD_KEY_FILE and BUY_AHEAD_PAY_TO');
	if (!isAddress(payTo)) throw new Error('BUY_AHEAD_PAY_TO is not a Base address');
	if (env.BUY_AHEAD_CHAIN_ID && Number(env.BUY_AHEAD_CHAIN_ID) !== CHAIN_ID) chain(Number(env.BUY_AHEAD_CHAIN_ID));
	const maxUsd = Number(env.BUY_AHEAD_MAX_USD || 25);
	const waitMinutes = Number(env.BUY_AHEAD_WAIT_MINUTES || 10);
	if (!(maxUsd > 0 && maxUsd <= 1000)) throw new Error('BUY_AHEAD_MAX_USD must be between 0 and 1000');
	if (!(waitMinutes >= 1 && waitMinutes <= 24 * 60)) throw new Error('BUY_AHEAD_WAIT_MINUTES must be between 1 and 1440');
	return {
		account: loadKey(file),
		payTo: getAddress(payTo),
		maxCents: Math.round(maxUsd * 100),
		waitMs: waitMinutes * 60_000,
		rpcUrls: env.BUY_AHEAD_RPC_URL ? [env.BUY_AHEAD_RPC_URL] : chain(CHAIN_ID).rpcUrls,
	};
}

const SAY = {
	signing: () => 'Signing.',
	confirm: (o) => `Pay $${o.amount} for ${o.item} on ${o.network} when your USDC reaches $${o.threshold}?`,
	waiting: (o) => `Signed. ${o.network} will hold it until your USDC reaches $${o.threshold}.`,
	landed: (o) => `Bought. ${o.item}, $${o.amount}.`,
	expired: (o) => `Your USDC did not reach $${o.threshold} in time, so nothing was paid.`,
	failed: (o) => `That payment did not go through. ${o.error || ''}`.trim(),
	cancelled: () => 'Cancelled. Nothing new will be signed.',
};

/**
 * @param {{ config: ReturnType<typeof buyAheadConfig>, fetchFn?: typeof fetch, now?: () => number, wait?: (ms: number) => Promise<void>, pollMs?: number }} options
 */
export function createBuyAhead({ config, fetchFn = fetch, now = Date.now, wait, pollMs = 1000 }) {
	const orders = new Map();
	const rpc = config && createRpc(config.rpcUrls, { fetchFn, ...(wait ? { wait } : {}) });
	const network = chain(CHAIN_ID).name;

	const off = () => new HttpError(503, 'buy_ahead_not_configured', 'Buying ahead is off. Set BUY_AHEAD_KEY_FILE and BUY_AHEAD_PAY_TO, then restart.');

	function view(order) {
		const state = order.hold?.state();
		const status = state?.status ?? order.status;
		const out = {
			id: order.id,
			status,
			item: order.item,
			amount: dollars(order.cents),
			threshold: dollars(order.thresholdCents),
			network,
			from: config.account.address,
			payTo: config.payTo,
			deadline: order.deadline,
			windows: state?.windows ?? 0,
			hash: state?.hash ?? null,
			link: state?.hash ? txLink(CHAIN_ID, state.hash) : null,
			block: state?.block ?? null,
			error: state?.error ?? order.error ?? null,
		};
		return { ...out, say: SAY[status](out) };
	}

	function get(id) {
		if (!config) throw off();
		const order = ORDER_ID.test(id) && orders.get(id);
		if (!order) throw new HttpError(404, 'no_order', 'There is no such order.');
		return order;
	}

	return {
		configured: Boolean(config),
		address: config?.account.address ?? null,

		/** Step one: what would be paid. Nothing is signed until confirm(). */
		propose({ item, cents: price, thresholdCents = price }) {
			if (!config) throw off();
			if (!(price >= 1)) throw new HttpError(400, 'bad_amount', 'How much should I pay?');
			if (price > config.maxCents) throw new HttpError(400, 'over_limit', `I can buy ahead up to $${dollars(config.maxCents)} at a time.`);
			if (thresholdCents < price) thresholdCents = price;
			const id = randomBytes(16).toString('hex');
			orders.set(id, { id, item, cents: price, thresholdCents, status: 'confirm', created: now(), deadline: null });
			for (const key of [...orders.keys()].slice(0, Math.max(0, orders.size - KEEP))) {
				if (orders.get(key).hold?.state().status !== 'waiting') orders.delete(key);
			}
			return view(orders.get(id));
		},

		/** Step two: sign the payment and hand it to Base with its condition, one window at a time. */
		async confirm(id) {
			const order = get(id);
			if (order.status !== 'confirm') return view(order);
			order.status = 'signing';
			try {
				const payment = await prepareUsdcTransfer({ account: config.account, rpc, chainId: CHAIN_ID, to: config.payTo, units: BigInt(order.cents) * 10_000n });
				order.deadline = now() + config.waitMs;
				order.hold = holdUntil({
					rpc,
					account: config.account,
					chainId: CHAIN_ID,
					payment,
					condition: [usdcBalanceAtLeast(config.account.address, BigInt(order.thresholdCents) * 10_000n, CHAIN_ID)],
					deadline: order.deadline,
					now,
					pollMs,
					...(wait ? { wait } : {}),
				});
				order.payment = payment;
				return view(order);
			} catch (err) {
				order.status = 'failed';
				order.error = err instanceof ConditionalError ? err.message : `Could not sign: ${err.message}`;
				return view(order);
			}
		},

		/**
		 * Stops new windows, and takes the payment's nonce with an empty transfer to itself so the
		 * signed payment can never land later. That empty transfer costs a little Sepolia gas.
		 */
		async cancel(id) {
			const order = get(id);
			if (!order.hold) {
				if (order.status === 'confirm') order.status = 'cancelled';
				return view(order);
			}
			if (order.hold.state().status !== 'waiting') return view(order);
			order.hold.stop();
			const { tx } = order.payment;
			try {
				const raw = await config.account.signTransaction({
					...tx,
					to: config.account.address,
					data: '0x',
					gas: 21_000n,
					maxFeePerGas: tx.maxFeePerGas * 2n,
					maxPriorityFeePerGas: tx.maxPriorityFeePerGas * 2n,
				});
				await rpc('eth_sendRawTransaction', [raw]);
			} catch (err) {
				// "nonce too low" means the payment landed first; the next status read says so.
				if (!/nonce too low|already known/i.test(err.message)) order.error = `Cancelled, but the payment can still land for up to a minute: ${err.message}`;
			}
			for (const hash of order.hold.hashes()) {
				const landed = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
				if (!landed) continue;
				const { windows } = order.hold.state();
				order.hold = { state: () => ({ status: landed.status === '0x1' ? 'landed' : 'failed', hash, block: String(BigInt(landed.blockNumber)), windows }), hashes: () => [hash] };
				break;
			}
			return view(order);
		},

		status: (id) => view(get(id)),

		/** The order "confirm" or "cancel" by voice means: the newest one still open. */
		latest(statuses) {
			const open = [...orders.values()].reverse().find((o) => statuses.includes(o.hold?.state().status ?? o.status));
			return open ? open.id : null;
		},
	};
}
