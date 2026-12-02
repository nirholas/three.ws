// /x402-prepaid: the way out of the closed prepaid x402 balance.
//
// Flow: connect the wallet that funded the balance, read the balance and a
// server-issued challenge (GET /api/x402-prepaid/withdraw), show amount and
// destination, and only after an explicit confirm ask the wallet to sign the
// challenge and POST it. The destination is always the connected wallet; the
// server pays no other address.

import { injectedProvider } from './launch/launch-wallet.js';

const API = '/api/x402-prepaid/withdraw';
const body = document.getElementById('xp-body');
const loading = document.getElementById('xp-loading');
const card = document.getElementById('xp-card');

const usd = (atomics) => (Number(atomics) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });

function el(tag, props = {}, ...children) {
	const n = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (k === 'class') n.className = v;
		else if (k === 'text') n.textContent = v;
		else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
		else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
	}
	for (const c of children) if (c != null) n.append(c);
	return n;
}

function show(...nodes) {
	loading.hidden = true;
	body.hidden = false;
	body.replaceChildren(...nodes);
	card.setAttribute('aria-busy', 'false');
}

function busy(label) {
	body.hidden = true;
	loading.hidden = false;
	loading.setAttribute('aria-label', label);
	card.setAttribute('aria-busy', 'true');
}

function signatureToBase64(sig) {
	const bytes = sig?.signature || sig;
	if (!(bytes instanceof Uint8Array) || bytes.length !== 64) throw new Error('Your wallet returned an unreadable signature.');
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin);
}

async function api(url, init) {
	let res;
	try {
		res = await fetch(url, { ...init, headers: { 'content-type': 'application/json' } });
	} catch {
		throw Object.assign(new Error('Could not reach three.ws. Check your connection and try again.'), { retry: true });
	}
	const data = await res.json().catch(() => ({}));
	return { res, data };
}

function connectView(message) {
	const provider = injectedProvider();
	show(
		el('p', { class: 'xp-note', text: 'Connect the wallet that funded your prepaid balance. We read its balance and show you exactly what will be sent before you sign anything.' }),
		message ? el('p', { class: 'xp-msg xp-msg-err', role: 'alert', text: message }) : null,
		provider
			? el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn xp-btn-primary', type: 'button', onclick: connect, text: 'Connect wallet' }))
			: el('p', { class: 'xp-msg xp-msg-warn', text: 'No Solana wallet found in this browser. Install Phantom, Backpack or Solflare, reload, and come back.' }),
	);
}

async function connect() {
	const provider = injectedProvider();
	if (!provider) return connectView();
	let address;
	try {
		busy('Connecting wallet');
		const resp = await provider.connect();
		address = (resp?.publicKey || provider.publicKey)?.toString();
	} catch {
		return connectView('The wallet connection was cancelled. Nothing was changed.');
	}
	if (!address) return connectView('Could not read your wallet address.');
	return load(provider, address);
}

async function load(provider, address) {
	busy('Reading balance');
	let r;
	try {
		r = await api(`${API}?payer=${encodeURIComponent(address)}`);
	} catch (e) {
		return errorView(e.message, () => load(provider, address));
	}
	if (!r.res.ok) return errorView(r.data?.error_description || 'Could not read the balance.', () => load(provider, address));
	const d = r.data;

	const recent = d.recent?.length
		? el(
				'div',
				{},
				el('p', { class: 'xp-label', text: 'Recent withdrawals' }),
				el(
					'ul',
					{ class: 'xp-recent' },
					...d.recent.map((w) =>
						el('li', { text: `${usd(w.amount_atomics)} USDC, ${w.status}, ${new Date(w.created_at).toLocaleString()}` }),
					),
				),
			)
		: null;

	if (BigInt(d.balance_atomics) === 0n) {
		return show(
			el('p', { class: 'xp-label', text: 'Connected wallet' }),
			el('p', { class: 'xp-addr', text: address }),
			el('p', { class: 'xp-msg', text: 'No balance to withdraw. This wallet has no unspent prepaid balance, so there is nothing to do here.' }),
			recent,
			el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Check again' })),
		);
	}

	const review = () => reviewView({ provider, address, data: d });
	show(
		el('p', { class: 'xp-label', text: 'Unspent prepaid balance' }),
		el('p', { class: 'xp-amount' }, usd(d.balance_atomics), el('small', { text: 'USDC' })),
		el('p', { class: 'xp-label', text: 'Returned to' }),
		el('p', { class: 'xp-addr', text: address }),
		d.withdrawals_live
			? null
			: el('p', { class: 'xp-msg xp-msg-warn', role: 'status', text: 'Withdrawals are not switched on yet. Your balance is untouched and still yours. Check back shortly.' }),
		recent,
		el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn xp-btn-primary', type: 'button', onclick: review, disabled: !d.withdrawals_live, text: 'Withdraw your balance' })),
	);
}

function reviewView({ provider, address, data }) {
	const go = () => signAndSend({ provider, address, data });
	show(
		el(
			'div',
			{ class: 'xp-preview' },
			el('p', { class: 'xp-label', text: 'You will receive' }),
			el('p', { class: 'xp-amount' }, usd(data.balance_atomics), el('small', { text: 'USDC' })),
			el('p', { class: 'xp-label', text: 'At this wallet, the one that funded the balance' }),
			el('p', { class: 'xp-addr', text: address }),
		),
		el('p', { class: 'xp-note' }, el('strong', { text: 'Confirm to sign. ' }), 'Your wallet will ask you to sign a message. It moves no funds by itself; the server then sends your whole balance to the address above.'),
		el(
			'div',
			{ class: 'xp-actions' },
			el('button', { class: 'xp-btn xp-btn-primary', type: 'button', onclick: go, text: 'Confirm and sign' }),
			el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Cancel' }),
		),
	);
}

async function signAndSend({ provider, address, data }) {
	let signature;
	try {
		busy('Waiting for your wallet');
		const signed = await provider.signMessage(new TextEncoder().encode(data.challenge.message), 'utf8');
		signature = signatureToBase64(signed);
	} catch {
		return errorView('The signature was cancelled or failed. Nothing was sent and your balance is unchanged.', () => load(provider, address));
	}
	busy('Sending your USDC');
	let r;
	try {
		r = await api(API, { method: 'POST', body: JSON.stringify({ message: data.challenge.message, signature }) });
	} catch (e) {
		return errorView(`${e.message} If you retry, check "Recent withdrawals" first so you are not surprised.`, () => load(provider, address));
	}
	const out = r.data;
	if (r.res.ok && out.status === 'sent') {
		return show(
			el('p', { class: 'xp-msg xp-msg-ok', role: 'status', text: `Sent ${usd(out.amount_atomics)} USDC to ${out.destination}.` }),
			el(
				'div',
				{ class: 'xp-actions' },
				el('a', { class: 'xp-btn', href: `https://solscan.io/tx/${encodeURIComponent(out.tx_signature)}`, target: '_blank', rel: 'noopener', text: 'View transaction' }),
				el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Done' }),
			),
		);
	}
	if (r.res.ok && out.status === 'empty') return load(provider, address);
	if (r.res.status === 202) {
		return show(el('p', { class: 'xp-msg xp-msg-warn', role: 'status', text: out.message }), el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Refresh status' }));
	}
	return errorView(out.error_description || 'The withdrawal did not complete. Your balance is unchanged.', () => load(provider, address));
}

function errorView(message, retry) {
	show(
		el('p', { class: 'xp-msg xp-msg-err', role: 'alert', text: message }),
		el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn', type: 'button', onclick: retry, text: 'Try again' })),
	);
}

connectView();
