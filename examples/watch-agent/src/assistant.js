// Carries out one spoken command and says what happened.

import { HttpError } from '../../coinbase-checkout-agent/src/app.js';
import { CoinbaseError } from '../../coinbase-checkout-agent/src/coinbase.js';
import { money } from '../../coinbase-checkout-agent/src/shop.js';
import { parseCommand } from './commands.js';

const MAX_REQUEST_CENTS = 100_000;
const HELP = 'Try "sell a flat white", "charge 12 dollars for a haircut", "show my payments", "top up 20 dollars", or "buy coffee beans when my USDC arrives".';
const dollars = (amount) => `$${amount}`;

export function createAssistant({ shop, activity, topups, buyAhead, now = Date.now }) {
	let last = null;

	const sold = (order) => {
		last = order.id;
		return { say: `${order.item}, ${dollars(order.amount)}. Show them the code to pay.`, show: 'order', order };
	};

	async function act(command, { tzOffset }) {
		switch (command.type) {
			case 'sell':
				return sold(await shop.buy(command));
			case 'request':
				if (command.cents < 1 || command.cents > MAX_REQUEST_CENTS) {
					return { say: `I can ask for up to ${dollars(money(MAX_REQUEST_CENTS))} at a time.` };
				}
				return sold(await shop.request({ amountCents: command.cents, note: command.note }));
			case 'status': {
				if (!last) return { say: 'There is no payment waiting. Ask me to charge someone first.' };
				const order = await shop.status(last);
				return { say: order.paid ? `Yes. ${dollars(order.amount)} is paid.` : 'Not yet.', show: 'order', order };
			}
			case 'balance': {
				const { balance } = await activity();
				return { say: `You have ${balance} USDC.` };
			}
			case 'activity': {
				const found = await activity();
				const dayOf = (time) => Math.floor((time - tzOffset * 60_000) / 86_400_000);
				const today = found.payments.filter((p) => dayOf(p.time) === dayOf(now()));
				const list = command.today ? today : found.payments;
				const count = `${list.length} payment${list.length === 1 ? '' : 's'}`;
				const say = list.length
					? command.today ? `${count} today.` : `Your last ${count}.`
					: command.today ? 'No payments today.' : 'No USDC payments yet.';
				return { say, show: 'activity', activity: { ...found, payments: list } };
			}
			case 'topup': {
				if (command.cents === null) return { say: 'How much should I add?', show: 'topup' };
				const topup = topups.begin(command.cents);
				return { say: `Adding ${dollars(topup.amount)}. Scan this with your phone for Apple Pay.`, show: 'topup', topup };
			}
			case 'buy_when': {
				const product = command.sku && shop.catalog.products.find((p) => p.sku === command.sku);
				const unit = product ? Math.round(Number(product.price) * 100) : null;
				const price = command.cents ?? (unit === null ? null : unit * command.quantity);
				if (price === null) return { say: `How much should I pay for ${command.note ? command.note.toLowerCase() : 'it'}? Say "buy it for 10 dollars when my USDC arrives".` };
				const item = product ? (command.quantity > 1 ? `${command.quantity} × ${product.name}` : product.name) : command.note || 'Purchase';
				const ahead = buyAhead.propose({ item, cents: price, thresholdCents: command.thresholdCents ?? price });
				return { say: ahead.say, show: 'ahead', ahead };
			}
			case 'confirm':
			case 'cancel': {
				if (!buyAhead.configured) return { say: 'There is nothing to confirm.' };
				const id = buyAhead.latest(command.type === 'confirm' ? ['confirm'] : ['confirm', 'waiting']);
				if (!id) return { say: command.type === 'confirm' ? 'There is nothing to confirm.' : 'There is nothing to cancel.' };
				const ahead = command.type === 'confirm' ? await buyAhead.confirm(id) : await buyAhead.cancel(id);
				return { say: ahead.say, show: 'ahead', ahead };
			}
			default:
				return { say: `I did not catch that. ${HELP}` };
		}
	}

	return async function ask({ text, tzOffset = 0 }) {
		if (typeof text !== 'string' || text.length > 300) throw new HttpError(400, 'bad_text', 'Send the words as text.');
		if (!Number.isFinite(tzOffset) || Math.abs(tzOffset) > 900) throw new HttpError(400, 'bad_timezone', 'Bad time zone.');
		try {
			return { heard: text, show: null, ...(await act(parseCommand(text, shop.catalog), { tzOffset })) };
		} catch (err) {
			// A spoken assistant answers with words, not status codes.
			if (err instanceof HttpError || err instanceof CoinbaseError) return { heard: text, show: null, say: err.message, error: err.code };
			throw err;
		}
	};
}
