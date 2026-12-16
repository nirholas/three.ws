// The shop: what is for sale, and the checkouts this server created.
//
// Prices live here and nowhere else. The agent and the page send a product code and a
// quantity; neither can name a price, so a confused model cannot give a discount.

import { CoinbaseError } from './coinbase.js';

const MAX_QUANTITY = 20;
const KEEP_CHECKOUTS = 500;
const FINAL = new Set(['COMPLETED', 'EXPIRED', 'DEACTIVATED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED']);

const cents = (price) => {
	if (!/^\d+(\.\d{1,2})?$/.test(String(price))) throw new Error(`"${price}" is not a price`);
	const [whole, part = ''] = String(price).split('.');
	return Number(whole) * 100 + Number(part.padEnd(2, '0'));
};
export const money = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

export function createShop({ catalog, checkouts }) {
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
		if (!/^https:\/\/([a-z0-9-]+\.)*coinbase\.com\//.test(made?.url || '')) {
			throw new CoinbaseError('Coinbase answered without a usable checkout link');
		}
		const order = {
			id: made.id,
			item,
			amount,
			currency,
			status: made.status,
			url: made.url,
			x402Url: made.x402_url,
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
		catalog,

		async buy({ sku, quantity = 1 }) {
			const product = bySku.get(sku);
			if (!product) {
				throw new CoinbaseError(`There is no product "${sku}". Available: ${[...bySku.keys()].join(', ')}.`, {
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

		/** For the shop owner only: ask for any amount. Never expose this to shoppers. */
		request: ({ amountCents, note }) =>
			open({
				amount: money(amountCents),
				currency: catalog.currency,
				item: note,
				metadata: { kind: 'request' },
			}),

		async status(id) {
			const order = orders.get(id);
			if (!order) {
				throw new CoinbaseError('That checkout was not created here.', { status: 404, code: 'unknown_checkout' });
			}
			if (!FINAL.has(order.status)) order.status = (await checkouts.get(id)).status;
			return view(order);
		},

		/** Called after a webhook signature has been verified. */
		applyWebhook(event) {
			const order = orders.get(event?.id);
			if (order && typeof event.status === 'string') order.status = event.status;
			return Boolean(order);
		},
	};
}
