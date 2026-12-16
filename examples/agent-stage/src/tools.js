// What an assistant can do on the stage. None of these move money: the assistant's own
// Coinbase connection does that. The stage shows it, checks it, and asks a person.

import { ToolError, parseLink, readBaseTx, readCheckout } from './coinbase.js';
import { findObject } from './library.js';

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
			'Before sending a payout, ask the person at the stage to approve it. Returns an id. Then call check_approval until it is approved or declined. Do not send the payout unless it is approved. Moves no money.',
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
			'Show on the stage that a payout was sent. Call this only after your Coinbase connection confirms it. If you have the Base transaction hash, pass it and the stage checks it onchain.',
		inputSchema: obj({ amount: str('The amount sent.'), to: str('Who was paid.'), tx_hash: str('Base transaction hash, if you have one.') }, ['amount', 'to']),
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
];

/** Runs one tool. `room` can show an event, open an approval and wait for its answer. */
export async function runTool(name, args, room, fetchFn = fetch) {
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
			let checked = false;
			if (args.tx_hash) {
				const transfers = await readBaseTx(text(args.tx_hash, 80), fetchFn);
				if (!transfers) throw new ToolError('Base does not know that transaction yet. Try again in a few seconds.');
				checked = transfers.some((t) => Number(t.amount) === Number(amount));
				if (!checked) throw new ToolError(`That transaction has no USDC transfer of ${amount}.`);
			}
			await room.show({ type: 'payout', amount, to: text(args.to, 80), checked, tx: checked ? args.tx_hash : null });
			return { shown: true, confirmed_onchain: checked };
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
		default:
			return null;
	}
}
