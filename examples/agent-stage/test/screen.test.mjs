import { test } from 'node:test';
import assert from 'node:assert/strict';

// The page, run against just enough of a browser to read its cards and press its buttons.
class El {
	children = [];
	on = {};
	textContent = '';
	append(...c) { this.children.push(...c); }
	replaceChildren(...c) { this.children = c; }
	setAttribute() {}
	addEventListener(type, fn) { this.on[type] = fn; }
	cloneNode() { return new El(); }
	replaceWith(next) { for (const [id, el] of Object.entries(ids)) if (el === this) ids[id] = next; }
	remove() {}
	scrollIntoView() {}
	get text() { return [this.textContent, ...this.children.map((c) => (typeof c === 'string' ? c : c.text))].join(' '); }
	button(label) { return this.children.map((c) => (typeof c === 'string' ? null : c.textContent === label ? c : c.button(label))).find(Boolean); }
}
const ids = {};
let socket;
let mic;
Object.assign(globalThis, {
	document: { getElementById: (id) => (ids[id] ??= new El()), createElement: () => new El(), createTextNode: String, querySelector: () => null },
	location: { hash: `#${'a'.repeat(32)}`, origin: 'https://stage.test', href: '' },
	innerWidth: 1200,
	WebSocket: class {
		static OPEN = 1;
		readyState = 1;
		sent = [];
		constructor() { socket = this; }
		send(data) { this.sent.push(JSON.parse(data)); }
	},
});
globalThis.window = { SpeechRecognition: class { start() { mic = this; } abort() {} } };
await import('../public/stage.js');
const event = (e) => socket.onmessage({ data: JSON.stringify(e) });
const hear = (words) => (mic.onresult({ results: [[{ transcript: words }]] }), mic.onend());

test('a spoken yes answers the payout that was asked about, never the next one', () => {
	event({ type: 'approval', id: 'a1', amount: '1.00', to: 'Sam' });
	ids.card.button('Answer out loud').on.click();
	event({ type: 'decided', id: 'a1', status: 'declined' }); // on another screen
	event({ type: 'approval', id: 'a2', amount: '900.00', to: 'Eve' });
	hear('yes');
	assert.deepEqual(socket.sent, []);
	ids.card.button('Answer out loud').on.click();
	hear('yes');
	assert.deepEqual(socket.sent, [{ type: 'decide', id: 'a2', status: 'approved' }]);
	event({ type: 'decided', id: 'a2', status: 'approved' });
});

const deal = { type: 'deal', hash: '0x1', network: 'Base', testnet: false, payer: `0x${'2'.repeat(40)}`, receiver: `0x${'3'.repeat(40)}`, held: '5000000', paid_out: '0', returned: '0', status: 'held', escrow_link: '', events: [{ event: 'PaymentAuthorized', amount: '5000000', link: '' }] };

test('escrow amounts are dollars only when the token is USDC', () => {
	event({ ...deal, usdc: true, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' });
	assert.match(ids.card.text, /\$5\.00/);
	event({ ...deal, usdc: false, token: `0x${'9'.repeat(40)}` });
	assert.doesNotMatch(ids.card.text, /\$/);
	assert.match(ids.card.text, /5000000 units/);
	assert.match(ids.card.text, /0x9999…9999, which is not USDC/);
	event({ ...deal, usdc: false, token: null });
	assert.doesNotMatch(ids.card.text, /\$/);
});

test('a confirmed payout names the address Base shows, and says whose word the name is', () => {
	const to = `0x${'b'.repeat(40)}`;
	event({ type: 'payout', amount: '25.00', to: 'Sam', checked: true, recipients: [to], to_checked: false, tx: '0x1' });
	assert.match(ids.card.text, /Confirmed on Base: \$25\.00 to 0xbbbb…bbbb/);
	assert.match(ids.card.text, /The name is as told by your assistant/);
	event({ type: 'payout', amount: '25.00', to, checked: true, recipients: [to], to_checked: true, tx: '0x1' });
	assert.doesNotMatch(ids.card.text, /as told/);
});

test('the board says why a settlement does not count, and never calls an unseen token wrong', () => {
	const read = (settlement) => {
		const s = { network: 'Base', status: 'held', payer: null, receiver: null, also_claimed_by: [], ...settlement };
		event({ type: 'board', rule: 'r', offers: [{ id: 'o1', status: 'agreed', seller: 'Alpha', service: 's', url: '', pitch: 'p', network: 'Base', ask: '$1.00', listed: '$1.00', counters: [], deal: { price: '$1.00', buyer: 'Beta', seller: 'Alpha', how: 'h', settlement: s } }] });
		return ids.offers.text;
	};
	assert.doesNotMatch(read({ right_token: true, matches: true }), /\(/);
	assert.match(read({ right_token: true, matches: false }), /amount below the deal/);
	assert.match(read({ right_token: false, matches: false }), /not in the token of the deal/);
	assert.match(read({ right_token: null, matches: null }), /has not seen in which token/);
	assert.match(read({ right_token: true, matches: null, also_claimed_by: ['o2'] }), /also linked to o2, so it counts for none of them/);
});
