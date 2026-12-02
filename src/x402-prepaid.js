// /x402-prepaid: fund, read and withdraw a prepaid x402 balance.
//
// Deposit: the page shows the deposit wallet (GET /api/x402-prepaid/deposit).
// The buyer sends USDC on Solana to it from their own wallet, then pastes the
// transaction signature; the server reads the finalized transfer and credits
// the wallet that sent it (POST /api/x402-prepaid/deposit). Nothing is moved by
// this page.
//
// Withdraw: connect the wallet that funded the balance, read the balance and a
// server-issued challenge (GET /api/x402-prepaid/withdraw), show amount and
// destination, and only after an explicit confirm ask the wallet to sign the
// challenge and POST it. The destination is always the connected wallet; the
// server pays no other address.

import { injectedProvider } from './launch/launch-wallet.js';

const API = '/api/x402-prepaid/withdraw';
const DEPOSIT_API = '/api/x402-prepaid/deposit';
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
	body.replaceChildren(...nodes.filter((n) => n != null));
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
		el('p', { class: 'xp-note', text: 'Connect the wallet you pay from. We read its prepaid balance, show where to deposit, and show you exactly what will be sent before you sign anything.' }),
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
			el('p', { class: 'xp-msg', text: 'This wallet has no prepaid balance yet. Deposit USDC below to pay for x402 calls without signing each one.' }),
			recent,
			el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Check again' })),
			depositSection(provider, address),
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
		depositSection(provider, address),
	);
}

// Plain-language answers for the deposit refusals prepaid-chain.js can give.
const DEPOSIT_ERRORS = {
	tx_not_found: 'That transaction was not found on Solana. Copy the full signature of your transfer, wait until it confirms, and try again.',
	tx_failed: 'That transaction failed on-chain, so no USDC arrived. Send the transfer again and paste the new signature.',
	no_deposit_found: 'That transaction did not send USDC to the deposit wallet. Check the recipient and token, then paste the signature of the right transfer.',
	bad_request: 'That does not look like a Solana transaction signature. Copy the full signature from your wallet or an explorer.',
};

let depositInfo = null;

async function depositWallet() {
	if (depositInfo) return depositInfo;
	const r = await api(DEPOSIT_API);
	if (!r.res.ok) throw new Error(r.data?.error_description || 'Deposits are not available right now. Try again shortly.');
	depositInfo = r.data;
	return depositInfo;
}

// The deposit block renders into its own container, so a slow or failed lookup
// never blocks the balance and withdraw view above it.
function depositSection(provider, address) {
	const box = el('section', { class: 'xp-deposit', 'aria-labelledby': 'xp-dep-title' });
	const fill = (...nodes) => box.replaceChildren(el('h2', { id: 'xp-dep-title', class: 'xp-subtitle', text: 'Add funds' }), ...nodes);
	fill(el('div', { class: 'xp-skeleton', 'aria-label': 'Loading deposit wallet' }, el('span', { class: 'xp-sk xp-sk-line' })));

	depositWallet().then(
		(info) => {
			const status = el('div', { 'aria-live': 'polite' });
			const input = el('input', {
				class: 'xp-input',
				id: 'xp-dep-sig',
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: 'Transaction signature',
			});
			const submit = el('button', { class: 'xp-btn xp-btn-primary', type: 'submit', text: 'Credit deposit' });
			const form = el(
				'form',
				{
					class: 'xp-form',
					onsubmit: (e) => {
						e.preventDefault();
						creditDeposit({ provider, address, signature: input.value.trim(), status, submit });
					},
				},
				el('label', { class: 'xp-label', for: 'xp-dep-sig', text: 'After the transfer confirms, paste its signature' }),
				el('div', { class: 'xp-form-row' }, input, submit),
			);
			const copy = el('button', {
				class: 'xp-btn',
				type: 'button',
				text: 'Copy address',
				onclick: async () => {
					try {
						await navigator.clipboard.writeText(info.deposit_wallet);
						copy.textContent = 'Copied';
					} catch {
						copy.textContent = 'Select and copy it';
					}
					setTimeout(() => (copy.textContent = 'Copy address'), 1600);
				},
			});
			fill(
				el('p', { class: 'xp-note' }, 'Send USDC on Solana ', el('strong', { text: 'from this connected wallet' }), ' to the deposit wallet. The balance belongs to the wallet that sends the transfer, and only that wallet can spend or withdraw it.'),
				el('p', { class: 'xp-label', text: 'Deposit wallet (USDC, Solana)' }),
				el('p', { class: 'xp-addr', text: info.deposit_wallet }),
				el('div', { class: 'xp-actions' }, copy),
				form,
				status,
			);
		},
		(err) => fill(el('p', { class: 'xp-msg xp-msg-warn', role: 'status', text: err.message })),
	);
	return box;
}

async function creditDeposit({ provider, address, signature, status, submit }) {
	const say = (cls, text, role = 'status') => status.replaceChildren(el('p', { class: `xp-msg ${cls}`, role, text }));
	if (!signature) return say('xp-msg-err', 'Paste the signature of your USDC transfer to the deposit wallet.', 'alert');
	submit.disabled = true;
	submit.textContent = 'Checking transfer';
	let r;
	try {
		r = await api(DEPOSIT_API, { method: 'POST', body: JSON.stringify({ tx_signature: signature }) });
	} catch (e) {
		submit.disabled = false;
		submit.textContent = 'Credit deposit';
		return say('xp-msg-err', e.message, 'alert');
	}
	submit.disabled = false;
	submit.textContent = 'Credit deposit';
	const d = r.data;
	if (r.res.status === 202) return say('xp-msg-warn', `${d.message} Press Credit deposit again in a few seconds.`);
	if (!r.res.ok) return say('xp-msg-err', DEPOSIT_ERRORS[d.error] || d.error_description || 'That transfer could not be credited. Check the signature and try again.', 'alert');
	if (d.payer !== address) {
		return say('xp-msg-warn', `That transfer was sent from ${d.payer}, so its ${usd(d.deposited_atomics)} USDC belongs to that wallet, not the one connected here. Connect ${d.payer} to see it.`);
	}
	status.replaceChildren(
		el('p', { class: 'xp-msg xp-msg-ok', role: 'status', text: d.credited ? `Credited ${usd(d.deposited_atomics)} USDC. Your balance is ${usd(d.balance_atomics)} USDC.` : `That transfer was already credited. Your balance is ${usd(d.balance_atomics)} USDC.` }),
		el('div', { class: 'xp-actions' }, el('button', { class: 'xp-btn', type: 'button', onclick: () => load(provider, address), text: 'Show updated balance' })),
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
