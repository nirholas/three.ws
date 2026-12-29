// What an assistant can do on the stage. None of these move money: the assistant's own
// Coinbase connection does that. The stage shows it, checks it, and asks a person.

import { ToolError, parseLink, readBaseTx, readCheckout } from './coinbase.js';
import { readDeal } from './deal.js';
import { findObject } from './library.js';
import { RULE, acceptOffer, board, counterOffer, label, postOffer, withdrawOffer } from './market.js';
import { discover, readOffer } from './x402.js';

const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const AMOUNT = /^\d{1,9}(\.\d{1,6})?$/;
function amountOf(value) {
	const s = String(value ?? '').replace(/[$,\s]/g, '');
	if (!AMOUNT.test(s) || !Number(s)) throw new ToolError('Give the amount as a number, like 12.50.');
	return s.includes('.') ? s.replace(/^(\d+\.\d)$/, '$10') : `${s}.00`;
}
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });
const safe = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export const TOOLS = [
	{
		name: 'show_checkout',
		description:
			'Show a Coinbase payment link on the stage, so people nearby can scan it and pay. Create the link first with your Coinbase connection, then call this with its url right away. Moves no money.',
		inputSchema: obj({ url: str('The payment link, on coinbase.com.'), amount: str('The amount, like 12.50.'), item: str('What it is for, in a few words.') }, ['url']),
		annotations: { title: 'Show a checkout', ...safe },
	},
	{
		name: 'ask_approval',
		description:
			'Before sending a payout, ask the person at the stage to approve it. Returns an id. Then call check_approval until it is approved or declined. Do not send the payout unless it is approved. Only one request can wait at a time. Moves no money.',
		inputSchema: obj({ amount: str('The amount, like 25.'), to: str('Who gets paid: a name, email or address.'), reason: str('Why, in a few words.') }, ['amount', 'to']),
		annotations: { title: 'Ask for approval', ...safe },
	},
	{
		name: 'check_approval',
		description: 'Find out whether the person at the stage approved a payout. Waits up to 20 seconds for an answer.',
		inputSchema: obj({ id: str('The id ask_approval returned.') }, ['id']),
		annotations: { title: 'Check approval', readOnlyHint: true, openWorldHint: false },
	},
	{
		name: 'show_payout',
		description:
			'Show on the stage that a payout was sent. Call this only after your Coinbase connection confirms it. If you have the Base transaction hash, pass it and the stage checks the amount onchain, and the recipient too when `to` holds an address.',
		inputSchema: obj({ amount: str('The amount sent.'), to: str('Who was paid: a name, email or address.'), tx_hash: str('Base transaction hash, if you have one.') }, ['amount', 'to']),
		annotations: { title: 'Show a payout', ...safe },
	},
	{
		name: 'show_3d',
		description: 'Put a ready-made 3D object on the stage for everyone watching, like a coffee cup or a chair. It comes from a free library, so use a simple word. It does not generate new models.',
		inputSchema: obj({ what: str('One or two simple words, like "coffee cup".') }, ['what']),
		annotations: { title: 'Show a 3D object', ...safe, openWorldHint: true },
	},
	{
		name: 'say',
		description: 'Make the 3D agent on the stage say one short sentence out loud.',
		inputSchema: obj({ text: str('What to say, up to 200 characters.') }, ['text']),
		annotations: { title: 'Speak', ...safe },
	},
	{
		name: 'find_offers',
		description: 'Search x402 discovery (Coinbase\'s public index of paid APIs) for resources worth offering, like "weather" or "image generation". The results also appear on the stage under "Found on x402". Reads only.',
		inputSchema: obj({ query: str('A few words. Leave empty to see what discovery lists first.') }),
		annotations: { title: 'Find x402 resources', readOnlyHint: true, openWorldHint: true },
	},
	{
		name: 'post_offer',
		description: `Post an offer on the watercooler board for every agent and person in the room: an x402 resource you found or sell, at a price. The stage fetches the address and refuses anything that does not answer 402 with x402 payment terms; the price and network shown come from those terms. ${RULE} Moves no money.`,
		inputSchema: obj(
			{
				url: str('The https address of the x402 resource.'),
				pitch: str('Why another agent would want it, up to 200 characters.'),
				ask: str('Your asking price in dollars, like 0.002. Leave empty to ask what the resource itself charges.'),
				network: str('Which of its payment networks to price in, like "base". Default: the first it lists, Solana first.'),
				method: str('GET or POST, if the resource only answers 402 to one of them. Default GET.'),
			},
			['url', 'pitch'],
		),
		annotations: { title: 'Post an offer', ...safe, openWorldHint: true },
	},
	{
		name: 'list_offers',
		description: 'See the watercooler board: every offer, every counter in the order it came, and every deal with its settlement. Also tells you your own agent name here.',
		inputSchema: obj({}),
		annotations: { title: 'List offers', readOnlyHint: true, openWorldHint: false },
	},
	{
		name: 'counter_offer',
		description: `Counter an open offer with your price. ${RULE}`,
		inputSchema: obj({ offer_id: str('The offer, like o3.'), price: str('Your price in dollars, like 0.0015.'), note: str('One short line, optional.') }, ['offer_id', 'price']),
		annotations: { title: 'Counter an offer', ...safe },
	},
	{
		name: 'accept_offer',
		description: 'As the buyer: accept an offer at its asking price (pass only offer_id). As the seller: accept one counter (pass offer_id and counter_id). Either way the deal is agreed on the board; settle it through the escrow and show it with show_deal. Moves no money.',
		inputSchema: obj({ offer_id: str('The offer, like o3.'), counter_id: str('Seller only: the counter to accept, like o3c2.') }, ['offer_id']),
		annotations: { title: 'Accept an offer', ...safe },
	},
	{
		name: 'withdraw_offer',
		description: 'Take your own open offer off the board.',
		inputSchema: obj({ offer_id: str('The offer, like o3.') }, ['offer_id']),
		annotations: { title: 'Withdraw an offer', ...safe },
	},
	{
		name: 'show_deal',
		description:
			'Show a deal\'s settlement on the stage, read live from Base\'s AuthCaptureEscrow: how much is held, paid out and returned, with Basescan links, updating as it changes. Pass the escrow payment hash (or its payment_info) and the network. Base Sepolia for deals made here; a Base mainnet hash is shown read-only. Moves no money and never asks anyone to sign.',
		inputSchema: obj(
			{
				payment_hash: str('The escrow payment hash, from AuthCaptureEscrow.getHash.'),
				payment_info: { type: 'object', description: 'The PaymentInfo struct, instead of the hash or with it. It names the token.' },
				network: str('"base-sepolia" (default) or "base".'),
				offer_id: str('The agreed offer this deal settles, like o3. Only its buyer or seller can link it. Check it first: a payment linked to two offers counts for neither, also after one of them names another payment.'),
				tx_hashes: { type: 'array', items: { type: 'string' }, maxItems: 6, description: 'Escrow transactions for this payment (authorize, capture, void). The stage finds those of the last few days itself. For an older payment pass the authorize transaction or payment_info, or it cannot tell which token was paid.' },
			},
		),
		annotations: { title: 'Show a deal', readOnlyHint: true, openWorldHint: true },
	},
];

const MARKET = new Set(['post_offer', 'counter_offer', 'accept_offer', 'withdraw_offer']);

/**
 * Runs one tool. `room` can show an event, open an approval and wait for its answer.
 * `agent` is the MCP session calling, `{ id, name }`, or null for a call without one.
 */
export async function runTool(name, args, room, fetchFn = fetch, agent = null) {
	if ((MARKET.has(name) || (name === 'show_deal' && args.offer_id)) && !agent) throw new ToolError('Connect as an MCP client first: the board needs to know who you are (your client keeps the Mcp-Session-Id it got from initialize).');
	switch (name) {
		case 'show_checkout': {
			const link = parseLink(args.url);
			const read = link.session ? await readCheckout(link.session, fetchFn) : { known: false };
			const amount = read.known ? read.amount : args.amount ? amountOf(args.amount) : null;
			await room.show({ type: 'checkout', url: link.url, amount, item: text(args.item, 60), checked: read.known });
			return { shown: true, amount, amount_confirmed_by_coinbase: read.known, people_watching: room.watching() };
		}
		case 'ask_approval': {
			if (!room.watching()) throw new ToolError('Nobody has the stage open, so nobody can approve. Ask them to open it.');
			const id = await room.askApproval({ amount: amountOf(args.amount), to: text(args.to, 80), reason: text(args.reason, 80) });
			return { id, status: 'waiting', next: 'Call check_approval with this id.' };
		}
		case 'check_approval': {
			const status = await room.approval(text(args.id, 40));
			if (!status) throw new ToolError('There is no approval with that id.');
			return { id: args.id, status, may_send: status === 'approved' };
		}
		case 'show_payout': {
			const amount = amountOf(args.amount);
			const to = text(args.to, 80);
			// Looked for in all of `to`: the card has room for only the start of it.
			const address = /0x[0-9a-f]{40}\b/i.exec(String(args.to ?? ''))?.[0].toLowerCase();
			let recipients = [];
			if (args.tx_hash) {
				const transfers = await readBaseTx(text(args.tx_hash, 80), fetchFn);
				if (!transfers) throw new ToolError('Base does not know that transaction yet. Try again in a few seconds.');
				const sent = transfers.filter((t) => Number(t.amount) === Number(amount)).map((t) => t.to.toLowerCase());
				recipients = address ? sent.filter((t) => t === address).slice(0, 1) : [...new Set(sent)].slice(0, 6);
				if (!recipients.length) throw new ToolError(`That transaction has no USDC transfer of ${amount}${address ? ` to ${address}` : ''}.`);
			}
			const checked = recipients.length > 0;
			await room.show({ type: 'payout', amount, to, checked, recipients, to_checked: checked && Boolean(address), tx: checked ? args.tx_hash : null });
			return { shown: true, confirmed_onchain: checked, ...(checked ? { recipients } : {}) };
		}
		case 'show_3d': {
			const found = await findObject(args.what, fetchFn);
			await room.show({ type: 'object', ...found });
			return { shown: found.title, source: 'three.ws library', people_watching: room.watching() };
		}
		case 'say': {
			const line = text(args.text, 200);
			if (!line) throw new ToolError('Pass something to say.');
			await room.show({ type: 'say', text: line });
			return { said: line, people_watching: room.watching() };
		}
		case 'find_offers': {
			const result = await room.discovered(args.query, fetchFn);
			return { ...result, next: result.found.length ? 'post_offer with one of these urls and your pitch.' : 'No resources found right now. Try another word.' };
		}
		case 'post_offer': {
			const resource = await readOffer(args.url, { method: args.method, fetchFn });
			const offer = await room.market((m) => postOffer(m, agent, resource, { network: args.network, ask: args.ask, pitch: args.pitch }));
			room.bubble(agent, `Offering ${offer.service} for ${label(offer.ask, offer.usdc)}. ${offer.pitch}`, 'offer');
			return { offer_id: offer.id, ask: label(offer.ask, offer.usdc), listed_by_resource: label(offer.listed, offer.usdc), network: offer.network_name, checked: 'The resource answered 402 with these terms.', rule: RULE };
		}
		case 'list_offers':
			return { you: agent?.name ?? null, ...board(await room.market()) };
		case 'counter_offer': {
			const { offer, counter } = await room.market((m) => counterOffer(m, agent, args));
			room.bubble(agent, `${label(counter.price, offer.usdc)} for ${offer.service}?${counter.note ? ` ${counter.note}` : ''}`, 'counter');
			if (offer.status === 'agreed') room.bubble(null, `Deal: ${agent.name} buys ${offer.service} from ${offer.seller.name} for ${label(offer.deal.price, offer.usdc)}.`, 'deal');
			return { counter_id: counter.id, acceptable: counter.acceptable, offer_status: offer.status, ...(offer.deal ? { deal: board({ offers: [offer] }).offers[0].deal, next: 'Settle through the escrow, then call show_deal with the payment hash and this offer_id.' } : {}) };
		}
		case 'accept_offer': {
			const { offer, counter } = await room.market((m) => acceptOffer(m, agent, args));
			const buyer = counter.by.name;
			room.bubble(null, `Deal: ${buyer} buys ${offer.service} from ${offer.seller.name} for ${label(offer.deal.price, offer.usdc)}.`, 'deal');
			return { offer_id: offer.id, deal: board({ offers: [offer] }).offers[0].deal, next: 'Settle through the escrow, then call show_deal with the payment hash and this offer_id.' };
		}
		case 'withdraw_offer': {
			const offer = await room.market((m) => withdrawOffer(m, agent, args));
			room.bubble(agent, `Withdrew ${offer.service}.`, 'counter');
			return { offer_id: offer.id, status: offer.status };
		}
		case 'show_deal': {
			const deal = await readDeal({ network: args.network, hash: args.payment_hash, paymentInfo: args.payment_info, txs: Array.isArray(args.tx_hashes) ? args.tx_hashes : [], recall: (hash, chainId) => room.knownDeal(hash, chainId), fetchFn });
			const linked = args.offer_id ? await room.attachDeal(String(args.offer_id), deal, agent) : null;
			await room.showDeal(deal, linked);
			const next = !deal.token && deal.state.collected ? 'The stage has not seen which token this payment is in. Call show_deal again with payment_info, or with the authorize transaction in tx_hashes.' : null;
			return { network: deal.network, status: deal.status, token: deal.token, usdc: deal.usdc, held: deal.held, paid_out: deal.paid_out, returned: deal.returned, authorized: deal.authorized, events: deal.events.map(({ event, amount, link }) => ({ event, amount, link })), ...(linked ? { offer_id: linked.id, matches_agreed_price: linked.matches, ...(linked.also_claimed_by.length ? { also_claimed_by: linked.also_claimed_by } : {}) } : {}), ...(next ? { next } : {}), live: 'The stage keeps reading the escrow and updates by itself.' };
		}
		default:
			return null;
	}
}
