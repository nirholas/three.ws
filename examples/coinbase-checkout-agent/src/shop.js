// The shop: what is for sale, and the checkouts this server created.
//
// Prices live here and nowhere else. The agent and the page send a product code and a
// quantity; neither can name a price, so a confused model cannot give a discount.

import { CoinbaseError } from './coinbase.js';

const MAX_QUANTITY = 20;
const KEEP_CHECKOUTS = 500;
const RECHECK_MS = 2000;
const FINAL = new Set(['COMPLETED', 'EXPIRED', 'DEACTIVATED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED']);

// Webhooks and polls can arrive out of order. A paid order may become refunded, never unpaid.
const RANK = { COMPLETED: 1, PARTIALLY_REFUNDED: 2, REFUNDED: 3 };
const setStatus = (order, status) => {
	if (typeof status === 'string' && (RANK[status] ?? 0) >= (RANK[order.status] ?? 0)) order.status = status;
};
const COINBASE_LINK = /^https:\/\/([a-z0-9-]+\.)*coinbase\.com\//;

const cents = (price) => {
	if (!/^\d+(\.\d{1,2})?$/.test(String(price))) throw new Error(`"${price}" is not a price`);
	const [whole, part = ''] = String(price).split('.');
	return Number(whole) * 100 + Number(part.padEnd(2, '0'));
};
const money = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

export function createShop({ catalog, checkouts, now = Date.now }) {
	const bySku = new Map(catalog.products.map((p) => [p.sku, { ...p, cents: cents(p.price) }]));
	/** @type {Map<string, object>} */
	const orders = new Map();

	const view = (o) => ({
		id: o.id,
		item: o.item,
		amount: o.amount,
		currency: o.currency,
		status: o.status,
		paid: o.status === 'COMPLETED',
		url: o.url,
		...(o.x402Url ? { x402Url: o.x402Url } : {}),
		sandbox: !checkouts.live,
	});

	async function open({ amount, currency, item, metadata }) {
		const made = await checkouts.create({
			amount,
			currency,
			description: `${catalog.shop}: ${item}`,
			metadata,
		});
		if (!made.id || !COINBASE_LINK.test(made.url || '')) {
			throw new CoinbaseError('Coinbase answered without a usable checkout link');
		}
		const order = {
			id: made.id,
			item,
			amount,
			currency,
			status: made.status,
			url: made.url,
			x402Url: COINBASE_LINK.test(made.x402_url || '') ? made.x402_url : undefined,
			checkedAt: 0,
			checking: null,
		};
		orders.set(order.id, order);
		if (orders.size > KEEP_CHECKOUTS) orders.delete(orders.keys().next().value);
		return view(order);
	}

	return {
		name: catalog.shop,
		currency: catalog.currency,
		live: checkouts.live,
		products: () => catalog.products.map(({ sku, name, price }) => ({ sku, name, price })),

		async buy({ sku, quantity = 1 }) {
			if (typeof sku !== 'string') {
				throw new CoinbaseError('Send a sku from the product list.', { status: 400, code: 'bad_sku' });
			}
			const product = bySku.get(sku);
			if (!product) {
				throw new CoinbaseError(`There is no product "${sku.slice(0, 64)}". Available: ${[...bySku.keys()].join(', ')}.`, {
					status: 404,
					code: 'unknown_product',
				});
			}
			if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
				throw new CoinbaseError(`Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`, {
					status: 400,
					code: 'bad_quantity',
				});
			}
			return open({
				amount: money(product.cents * quantity),
				currency: catalog.currency,
				item: quantity === 1 ? product.name : `${quantity} x ${product.name}`,
				metadata: { sku, quantity: String(quantity) },
			});
		},

		async status(id) {
			const order = orders.get(id);
			if (!order) {
				throw new CoinbaseError('That checkout was not created here.', { status: 404, code: 'unknown_checkout' });
			}
			// Many pages may watch one order; Coinbase is asked at most once every two seconds.
			if (!FINAL.has(order.status) && now() - order.checkedAt >= RECHECK_MS) {
				order.checking ??= checkouts
					.get(id)
					.then((found) => setStatus(order, found.status))
					.finally(() => {
						order.checkedAt = now(); // a failed answer counts too
						order.checking = null;
					});
				await order.checking;
			}
			return view(order);
		},

		/** Called after a webhook signature has been verified. */
		applyWebhook(event) {
			const order = orders.get(event?.id);
			if (order) setStatus(order, event.status);
			return Boolean(order);
		},
	};
}
