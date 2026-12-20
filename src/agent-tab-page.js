// /agent-tab: the Agent Tab demo (docs/agent-tab.md, "Try it").
//
// A visitor connects a browser wallet on the chain the server runs Agent Tab
// on (Base Sepolia for the demo), signs one gasless USDC authorization, chats
// with the demo agent through /api/chat with `x-agent-tab` (so each reply is
// charged to the tab by the billing hook), pays out on demand, and closes the
// tab to get the rest back. Every number on the page comes from /api/tab/*;
// nothing is computed that the server did not record.
//
// Every string from the model or the API reaches the DOM through textContent.

import {
	amountChoices,
	balanceOfCall,
	chainParams,
	errorText,
	outcomeLine,
	parseSse,
	shortAddress,
	stepStates,
	tabNumbers,
	unitsFromHex,
	usdFromUnits,
	walletTypedData,
} from './agent-tab-page-core.js';

const SESSION_KEY = 'tws.agent-tab.v1';
const AVATAR_BODY = '/avatars/michelle.glb';
const HISTORY_LIMIT = 12;
const FAUCETS = [
	['CDP faucet', 'https://portal.cdp.coinbase.com/products/faucet'],
	['Circle faucet', 'https://faucet.circle.com'],
];

const $ = (id) => document.getElementById(id);

function h(tag, attrs = {}, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === null || v === undefined || v === false) continue;
		if (k === 'class') el.className = v;
		else if (k === 'text') el.textContent = v;
		else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
		else el.setAttribute(k, v === true ? '' : String(v));
	}
	for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
	return el;
}

class ApiError extends Error {
	constructor(status, body) {
		super(body?.message || body?.error_description || `Request failed (${status}).`);
		this.status = status;
		this.code = body?.error || null;
		this.body = body;
	}
}

async function api(path, { method = 'GET', body, tab = null } = {}) {
	const headers = { accept: 'application/json' };
	if (body !== undefined) headers['content-type'] = 'application/json';
	if (tab) headers['x-agent-tab'] = `${tab.id}.${tab.token}`;
	const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
	const json = await res.json().catch(() => null);
	if (!res.ok) throw new ApiError(res.status, json);
	return json;
}

function readSession() {
	try {
		const raw = sessionStorage.getItem(SESSION_KEY);
		const v = raw ? JSON.parse(raw) : null;
		return v && /^[0-9a-f-]{36}$/i.test(v.id) && /^[0-9a-f]{64}$/i.test(v.token) ? v : null;
	} catch {
		return null;
	}
}
function writeSession(v) {
	try {
		if (v) sessionStorage.setItem(SESSION_KEY, JSON.stringify(v));
		else sessionStorage.removeItem(SESSION_KEY);
	} catch {
		/* storage blocked: the tab still works for this page view */
	}
}

const state = {
	config: null,
	configError: null,
	provider: null,
	account: null,
	chainOk: false,
	balance: null,
	amount: null,
	busy: null,
	startError: null,
	held: null,
	tab: null,
	ledger: null,
	tabError: null,
	payError: null,
	messages: [],
	sending: false,
	agent: null,
	agentName: 'Tab',
};

// ── wallet ──────────────────────────────────────────────────────────────────

function walletProvider() {
	const eth = window.ethereum;
	if (!eth || typeof eth.request !== 'function') return null;
	// Several extensions installed side by side: prefer Coinbase Wallet, then the first.
	if (Array.isArray(eth.providers) && eth.providers.length) {
		return eth.providers.find((p) => p.isCoinbaseWallet) || eth.providers[0];
	}
	return eth;
}

async function ensureChain() {
	const want = chainParams(state.config);
	const current = await state.provider.request({ method: 'eth_chainId' });
	if (String(current).toLowerCase() === want.chainId) return true;
	try {
		await state.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want.chainId }] });
	} catch (err) {
		if (err?.code !== 4902 && err?.data?.originalError?.code !== 4902) throw err;
		await state.provider.request({ method: 'wallet_addEthereumChain', params: [want] });
	}
	const after = await state.provider.request({ method: 'eth_chainId' });
	return String(after).toLowerCase() === want.chainId;
}

async function readBalance() {
	if (!state.account || !state.chainOk) return;
	const hex = await state.provider.request({ method: 'eth_call', params: [balanceOfCall(state.config.usdc, state.account), 'latest'] });
	state.balance = unitsFromHex(hex);
}

async function connect() {
	state.startError = null;
	state.busy = 'connect';
	render();
	try {
		const accounts = await state.provider.request({ method: 'eth_requestAccounts' });
		state.account = accounts?.[0] || null;
		if (!state.account) throw new Error('Your wallet did not share an address. Unlock it and try again.');
		state.chainOk = await ensureChain();
		if (!state.chainOk) throw new Error(`Switch your wallet to ${state.config.chain_name} and try again.`);
		await readBalance();
	} catch (err) {
		state.startError = errorText(err);
	} finally {
		state.busy = null;
		render();
	}
}

async function recheckBalance() {
	state.startError = null;
	state.busy = 'balance';
	render();
	try {
		await readBalance();
	} catch (err) {
		state.startError = errorText(err);
	} finally {
		state.busy = null;
		render();
	}
}

// ── tab lifecycle ───────────────────────────────────────────────────────────

async function openAndSign() {
	state.startError = null;
	state.busy = 'sign';
	render();
	try {
		const opened = await api('/api/tab/open', {
			method: 'POST',
			body: { agent_id: state.config.demo_agent_id, payer: state.account, max_usd: Number(state.amount) / 1e6 },
		});
		const typed = walletTypedData(opened.typed_data);
		const signature = await state.provider.request({ method: 'eth_signTypedData_v4', params: [state.account, typed] });
		state.held = { id: opened.tab.id, token: opened.token, payer: state.account };
		writeSession(state.held);
		state.busy = 'activate';
		render();
		const activated = await api('/api/tab/activate', { method: 'POST', body: { tab_id: opened.tab.id, signature } });
		state.tab = activated.tab;
		await refreshTab();
		state.messages = [];
		await readBalance().catch(() => {});
	} catch (err) {
		state.startError = errorText(err);
		if (state.held && !state.tab) {
			state.held = null;
			writeSession(null);
		}
	} finally {
		state.busy = null;
		render();
		if (state.tab?.status === 'active') $('at-input')?.focus();
	}
}

async function refreshTab() {
	if (!state.held) return;
	try {
		const r = await api(`/api/tab/${state.held.id}`, { tab: state.held });
		state.tab = r.tab;
		state.ledger = { charges: r.charges || [], captures: r.captures || [], returned_units: r.returned_units, returned_usd: r.returned_usd };
		state.tabError = null;
	} catch (err) {
		if (err.status === 401 || err.status === 404) {
			state.held = null;
			state.tab = null;
			state.ledger = null;
			writeSession(null);
			return;
		}
		state.tabError = errorText(err);
	}
}

async function payOutNow() {
	state.payError = null;
	state.busy = 'settle';
	render();
	try {
		const before = state.ledger?.captures.length ?? 0;
		await api(`/api/tab/${state.held.id}/settle`, { method: 'POST', tab: state.held });
		await refreshTab();
		if ((state.ledger?.captures.length ?? 0) > before) celebrate();
	} catch (err) {
		state.payError = errorText(err);
	} finally {
		state.busy = null;
		render();
	}
}

async function closeTab() {
	state.payError = null;
	state.busy = 'close';
	render();
	try {
		await api(`/api/tab/${state.held.id}/close`, { method: 'POST', tab: state.held });
		await refreshTab();
		await readBalance().catch(() => {});
		celebrate();
	} catch (err) {
		state.payError = errorText(err);
		await refreshTab();
	} finally {
		state.busy = null;
		render();
	}
}

function startOver() {
	state.held = null;
	state.tab = null;
	state.ledger = null;
	state.messages = [];
	state.startError = null;
	state.payError = null;
	writeSession(null);
	render();
}

// ── chat ────────────────────────────────────────────────────────────────────

async function send(text) {
	if (state.sending || !text) return;
	state.sending = true;
	const history = state.messages
		.filter((m) => m.text && !m.error)
		.slice(-HISTORY_LIMIT)
		.map((m) => ({ role: m.role, content: m.text }));
	state.messages.push({ role: 'user', text });
	const reply = { role: 'assistant', text: '', meta: '', pending: true, error: false };
	state.messages.push(reply);
	renderChat();
	try {
		const res = await fetch('/api/chat', {
			method: 'POST',
			credentials: 'omit',
			headers: {
				'content-type': 'application/json',
				accept: 'text/event-stream',
				'x-agent-tab': `${state.held.id}.${state.held.token}`,
			},
			body: JSON.stringify({ message: text, agentId: state.config.demo_agent_id, history }),
		});
		if (!res.ok) {
			const body = await res.json().catch(() => null);
			throw new ApiError(res.status, body);
		}
		let outcome = null;
		const handle = (events) => {
			for (const evt of events) {
				if (evt.type === 'chunk' && typeof evt.text === 'string') {
					reply.text += evt.text;
					updateLastMessage(reply);
				} else if (evt.type === 'done') {
					if (!reply.text && typeof evt.reply === 'string') reply.text = evt.reply;
					outcome = evt.tab || null;
				} else if (evt.type === 'error') {
					throw Object.assign(new Error(evt.message || 'The reply was interrupted. Try again.'), { code: evt.code });
				}
			}
		};
		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const parsed = parseSse(buffer);
			buffer = parsed.rest;
			handle(parsed.events);
		}
		handle(parseSse(`${buffer}\n\n`).events);
		reply.meta = outcomeLine(outcome);
		if (!reply.text) reply.text = 'The agent had nothing to say. Try asking again.';
		state.agent?.speak?.(reply.text);
	} catch (err) {
		reply.error = true;
		reply.text = errorText(err);
	} finally {
		reply.pending = false;
		state.sending = false;
		await refreshTab();
		render();
		$('at-input')?.focus();
	}
}

// ── 3D agent ────────────────────────────────────────────────────────────────

async function mountAgent() {
	const stage = $('at-stage');
	try {
		await import('./element.js');
		const el = document.createElement('agent-3d');
		el.setAttribute('body', AVATAR_BODY);
		el.setAttribute('name', state.agentName);
		el.setAttribute('chat', 'off');
		el.setAttribute('name-plate', 'off');
		el.setAttribute('background', 'transparent');
		stage.prepend(el);
		state.agent = el;
	} catch {
		stage.prepend(h('div', { class: 'at-empty', style: 'margin:1rem', text: 'The 3D agent could not load in this browser. The chat works the same.' }));
	}
}

function celebrate() {
	try {
		state.agent?.playEmote?.('celebrate');
	} catch {
		/* the avatar is decoration; the payout is already on screen */
	}
}

// ── render ──────────────────────────────────────────────────────────────────

function render() {
	renderSteps();
	renderStart();
	renderChat();
	renderTab();
	renderPayouts();
}

function renderSteps() {
	const steps = stepStates({ account: state.account, chainOk: state.chainOk, tab: state.tab, uses: state.ledger?.charges.length ?? 0 });
	for (const li of document.querySelectorAll('#at-steps .at-step')) {
		const s = steps[li.dataset.step];
		li.dataset.state = s;
		if (s === 'current') li.setAttribute('aria-current', 'step');
		else li.removeAttribute('aria-current');
	}
}

function busyButton(label, busyKey, attrs = {}) {
	const busy = state.busy === busyKey;
	return h('button', { type: 'button', class: 'at-btn at-btn--primary', 'aria-busy': busy ? 'true' : null, disabled: Boolean(state.busy), ...attrs }, label);
}

function faucetHint(prefix) {
	return h(
		'p',
		{ class: 'at-hint' },
		prefix,
		...FAUCETS.flatMap(([label, url], i) => [i ? ' or the ' : ' Get free test USDC from the ', h('a', { href: url, target: '_blank', rel: 'noopener' }, label)]),
		` (pick ${state.config?.chain_name || 'Base Sepolia'}).`,
	);
}

function renderStart() {
	const box = $('at-start');
	const active = state.tab && (state.tab.status === 'active' || state.tab.status === 'closing');
	box.hidden = Boolean(active);
	if (active) return;
	box.replaceChildren();

	if (!state.config && !state.configError) {
		box.append(h('div', { class: 'skeleton at-sk-row' }), h('div', { class: 'skeleton at-sk-row', style: 'width:60%' }));
		return;
	}
	if (state.configError) {
		box.append(
			h('div', { class: 'at-error', role: 'alert' }, h('strong', { text: 'Could not load the demo' }), h('span', { text: state.configError }), h('div', {}, h('button', { type: 'button', class: 'at-btn', onclick: boot }, 'Try again'))),
		);
		return;
	}
	if (!state.config.enabled || !state.config.demo_agent_id) {
		box.append(
			h('h3', { text: 'Agent Tab is off on this server' }),
			h('p', {
				text: state.config.enabled
					? 'Tabs are on, but no demo agent is set (AGENT_TAB_DEMO_AGENT_ID). The operator sets it with scripts/agent-tab-demo-agent.mjs.'
					: 'The operator has not switched Agent Tab on here yet, so there is nothing to sign. Read how it works in the docs.',
			}),
			h('div', { class: 'at-row' }, h('a', { class: 'at-btn', href: '/docs/agent-tab' }, 'How Agent Tab works')),
		);
		return;
	}

	if (state.tab && !active) {
		const returned = state.ledger?.returned_usd || '$0.00';
		box.append(
			h('h3', { text: 'Tab closed' }),
			h('p', { text: `${returned} came back to your wallet in the same step. You paid only for the replies you got.` }),
			h('div', { class: 'at-row' }, h('button', { type: 'button', class: 'at-btn at-btn--primary', onclick: startOver }, 'Open another tab')),
		);
		return;
	}

	if (!state.provider) {
		box.append(
			h('h3', { text: 'Connect a wallet' }),
			h('p', { text: `This demo needs a browser wallet that can sign on ${state.config.chain_name}, such as Coinbase Wallet. Install one, then reload this page.` }),
		);
		return;
	}

	if (!state.account || !state.chainOk) {
		box.append(
			h('h3', { text: 'Connect a wallet' }),
			h('p', { text: `Connect a wallet on ${state.config.chain_name}. You will sign one message to open your tab; you never send a transaction or pay gas.` }),
			h('div', { class: 'at-row' }, busyButton('Connect wallet', 'connect', { onclick: connect, id: 'at-connect' })),
		);
	} else {
		const choices = amountChoices(state.config);
		if (!state.amount || !choices.includes(state.amount)) state.amount = choices[choices.length - 1];
		const enough = state.balance !== null && state.balance >= state.amount;
		box.append(
			h('h3', { text: 'Sign once to open your tab' }),
			h('p', { text: `Pick the most this tab may spend. It moves into Base's escrow when you sign, and whatever is left comes back when you close it. Up to ${state.config.max_uses || 'any number of'} replies.` }),
			h(
				'div',
				{ class: 'at-amounts', role: 'group', 'aria-label': 'Tab ceiling' },
				choices.map((u) =>
					h('button', {
						type: 'button',
						class: 'at-amount',
						'aria-pressed': u === state.amount ? 'true' : 'false',
						onclick: () => {
							state.amount = u;
							renderStart();
						},
					}, usdFromUnits(u)),
				),
			),
			h(
				'p',
				{ class: 'at-hint' },
				'Wallet ',
				h('span', { class: 'at-mono', title: state.account, text: shortAddress(state.account) }),
				' holds ',
				h('strong', { text: state.balance === null ? '...' : `${usdFromUnits(state.balance)} test USDC` }),
				` on ${state.config.chain_name}.`,
			),
		);
		if (state.balance !== null && !enough) {
			box.append(
				faucetHint(`You need ${usdFromUnits(state.amount)} of test USDC for this tab.`),
				h('div', { class: 'at-row' }, busyButton('Check balance again', 'balance', { onclick: recheckBalance })),
			);
		} else {
			const label = state.busy === 'activate' ? 'Moving it into escrow' : state.busy === 'sign' ? 'Waiting for your signature' : `Sign once for ${usdFromUnits(state.amount)} (no gas)`;
			box.append(h('div', { class: 'at-row' }, busyButton(label, state.busy === 'activate' ? 'activate' : 'sign', { onclick: openAndSign, id: 'at-sign', disabled: Boolean(state.busy) || !enough })));
			if (state.busy === 'activate') box.append(h('p', { class: 'at-hint', text: 'Signed. three.ws is now moving the ceiling into the escrow contract and pays the gas for it. This takes a few seconds.' }));
		}
	}
	if (state.startError) box.append(h('div', { class: 'at-error', role: 'alert' }, h('strong', { text: 'That did not work' }), h('span', { text: state.startError })));
}

function messageEl(m) {
	return h(
		'div',
		{ class: 'at-msg', 'data-role': m.role, 'data-pending': m.pending ? 'true' : null },
		h('span', { class: 'at-msg-text', text: m.text }),
		m.meta || m.error ? h('span', { class: 'at-msg-meta', text: m.error ? 'Not charged' : m.meta }) : null,
	);
}

function updateLastMessage(m) {
	const log = $('at-log');
	const last = log.lastElementChild;
	if (!last) return renderChat();
	last.querySelector('.at-msg-text').textContent = m.text;
	log.scrollTop = log.scrollHeight;
}

function renderChat() {
	const active = state.tab?.status === 'active';
	const shown = Boolean(state.tab && state.held);
	const log = $('at-log');
	const form = $('at-composer');
	const note = $('at-composer-note');
	log.hidden = !shown;
	form.hidden = !shown;
	note.hidden = !shown;
	if (!shown) return;
	log.replaceChildren(
		...(state.messages.length
			? state.messages.map(messageEl)
			: [h('div', { class: 'at-empty' }, h('strong', { text: active ? 'Your tab is open' : 'No messages' }), active ? `Say hello to ${state.agentName}. Each reply is charged to your tab at the model's real price plus the owner's markup.` : 'This tab is closed.')]),
	);
	log.scrollTop = log.scrollHeight;
	const uses = state.ledger?.charges.length ?? 0;
	const max = state.config?.max_uses || 0;
	const full = max > 0 && uses >= max;
	const input = $('at-input');
	input.disabled = !active || state.sending || full;
	$('at-send').disabled = !active || state.sending || full;
	$('at-send').setAttribute('aria-busy', state.sending ? 'true' : 'false');
	note.textContent = !active
		? 'The tab is closed, so the agent is not taking paid replies.'
		: full
			? `This tab has used all ${max} replies. Close it to get the rest back, then open another.`
			: `${uses} of ${max || 'unlimited'} replies used.`;
}

function statusBadge() {
	const el = $('at-tab-status');
	if (!state.tab) {
		el.hidden = true;
		return;
	}
	const s = state.tab.status;
	el.hidden = false;
	el.textContent = s === 'active' ? 'Open' : s === 'closing' ? 'Closing' : s === 'closed' ? 'Closed' : s;
	el.dataset.tone = s === 'active' ? 'ok' : s === 'closing' ? 'warn' : '';
}

function renderTab() {
	statusBadge();
	const body = $('at-tab-body');
	body.replaceChildren();
	if (!state.config && !state.configError) {
		body.append(h('div', { class: 'at-stats' }, [1, 2, 3].map(() => h('div', { class: 'skeleton at-sk-stat' }))), h('div', { class: 'skeleton at-sk-row' }), h('div', { class: 'skeleton at-sk-row' }));
		return;
	}
	if (!state.tab) {
		body.append(h('div', { class: 'at-empty' }, h('strong', { text: 'No tab yet' }), 'Connect a wallet and sign once. Your tab shows what is held, what each reply cost, and what is left.'));
		return;
	}
	const n = tabNumbers(state.tab);
	const closed = state.tab.status === 'closed';
	body.append(
		h(
			'dl',
			{ class: 'at-stats' },
			h('div', { class: 'at-stat' }, h('dt', { text: 'Held' }), h('dd', { text: usdFromUnits(n.held) })),
			h('div', { class: 'at-stat' }, h('dt', { text: 'Spent' }), h('dd', { text: usdFromUnits(n.spent) })),
			h('div', { class: 'at-stat' }, h('dt', { text: closed ? 'Returned' : 'Left' }), h('dd', { text: closed ? state.ledger?.returned_usd || '$0.00' : usdFromUnits(n.left) })),
		),
		h('div', { class: 'at-bar', role: 'progressbar', 'aria-label': 'Share of the tab spent', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(n.pct)) }, h('span', { style: `width:${Math.min(100, n.pct)}%` })),
	);
	if (state.tabError) body.append(h('div', { class: 'at-error', role: 'alert' }, h('strong', { text: 'Could not refresh your tab' }), h('span', { text: state.tabError }), h('div', {}, h('button', { type: 'button', class: 'at-btn', onclick: () => refreshTab().then(render) }, 'Try again'))));

	const charges = state.ledger?.charges || [];
	body.append(
		charges.length
			? h(
					'ul',
					{ class: 'at-list', 'aria-label': 'Uses on this tab' },
					[...charges].reverse().map((c) =>
						h(
							'li',
							{ class: 'at-item' },
							h('span', { class: 'at-item-title', title: c.memo, text: c.memo ? `Reply · ${c.memo.split('/').pop()}` : 'Use' }),
							h('span', { class: 'at-item-amount', text: c.amount_usd }),
							h(
								'span',
								{ class: 'at-item-sub' },
								h('span', { class: 'at-status', 'data-tone': c.status === 'paid' ? 'ok' : 'warn', text: c.status === 'paid' ? 'Paid out' : 'Pending' }),
								h('time', { datetime: c.created_at, text: new Date(c.created_at).toLocaleTimeString() }),
							),
						),
					),
				)
			: h('div', { class: 'at-empty' }, h('strong', { text: 'No uses yet' }), closed ? 'This tab closed before any reply.' : 'Each reply adds one here, pending until it is paid out.'),
	);
	if (state.tab.status === 'active' || state.tab.status === 'closing') {
		const pending = n.pending > 0n;
		body.append(
			h(
				'div',
				{ class: 'at-actions' },
				h('button', { type: 'button', class: 'at-btn', id: 'at-settle', disabled: Boolean(state.busy) || !pending, 'aria-busy': state.busy === 'settle' ? 'true' : null, onclick: payOutNow }, pending ? `Pay out ${usdFromUnits(n.pending)} now` : 'Nothing to pay out'),
				h('button', { type: 'button', class: 'at-btn at-btn--primary', id: 'at-close', disabled: Boolean(state.busy), 'aria-busy': state.busy === 'close' ? 'true' : null, onclick: closeTab }, 'Close and get the rest back'),
			),
		);
	}
	if (state.payError) body.append(h('div', { class: 'at-error', role: 'alert' }, h('strong', { text: 'That did not go through' }), h('span', { text: state.payError })));
}

function txLink(url, label = 'View on Basescan') {
	return url ? h('a', { class: 'at-link', href: url, target: '_blank', rel: 'noopener' }, label) : null;
}

function renderPayouts() {
	const body = $('at-pay-body');
	body.replaceChildren();
	if (!state.config && !state.configError) {
		body.append(h('div', { class: 'skeleton at-sk-row' }), h('div', { class: 'skeleton at-sk-row' }), h('div', { class: 'skeleton at-sk-row', style: 'width:70%' }));
		return;
	}
	if (!state.tab) {
		body.append(h('div', { class: 'at-empty' }, h('strong', { text: 'No payouts yet' }), "Each payout lands here with its two legs: the platform's part and the owner's markup, each with its Basescan link."));
		return;
	}
	const t = state.tab;
	if (t.authorize_url) {
		body.append(
			h(
				'div',
				{ class: 'at-payout', 'data-kind': 'hold' },
				h('div', { class: 'at-payout-head' }, h('strong', { text: 'Held in escrow' }), h('span', { text: t.held_usd })),
				h('div', { class: 'at-leg' }, h('span', { text: 'You signed once; three.ws paid the gas' }), h('span')),
				h('div', { class: 'at-row' }, txLink(t.authorize_url)),
			),
		);
	}
	const captures = state.ledger?.captures || [];
	captures.forEach((c, i) => {
		const markup = t.markup_bps ? ` (${t.markup_bps / 100}%)` : '';
		body.append(
			h(
				'div',
				{ class: 'at-payout', 'data-kind': 'capture' },
				h('div', { class: 'at-payout-head' }, h('strong', { text: `Payout ${i + 1} · ${c.charges} ${c.charges === 1 ? 'reply' : 'replies'}` }), h('span', { text: c.amount_usd })),
				h('div', { class: 'at-leg', 'data-leg': 'platform' }, h('span', { text: 'three.ws treasury' }), h('b', { text: c.receiver_usd }), h('span')),
				c.fee_receiver
					? h('div', { class: 'at-leg', 'data-leg': 'owner' }, h('span', { title: c.fee_receiver, text: `Owner markup${markup} to ${shortAddress(c.fee_receiver)}` }), h('b', { text: c.fee_usd }), h('span'))
					: null,
				h('div', { class: 'at-row' }, txLink(c.url)),
			),
		);
	});
	if (t.void_url) {
		body.append(
			h(
				'div',
				{ class: 'at-payout', 'data-kind': 'return' },
				h('div', { class: 'at-payout-head' }, h('strong', { text: 'Returned to you' }), h('span', { text: state.ledger?.returned_usd || '$0.00' })),
				h('div', { class: 'at-leg', 'data-leg': 'you' }, h('span', { title: t.payer, text: `Everything unused, back to ${shortAddress(t.payer)}` }), h('span')),
				h('div', { class: 'at-row' }, txLink(t.void_url)),
			),
		);
	}
	if (!captures.length && !t.void_url) {
		body.append(h('div', { class: 'at-empty' }, h('strong', { text: 'No payouts yet' }), 'Chat a little, then press Pay out now or close the tab. Each payout appears here with both legs.'));
	}
}

// ── boot ────────────────────────────────────────────────────────────────────

async function boot() {
	state.configError = null;
	state.config = null;
	render();
	try {
		state.config = await api('/api/tab/config');
	} catch (err) {
		state.configError = errorText(err);
		render();
		return;
	}
	if (state.config.enabled) {
		$('at-network').textContent = state.config.testnet ? `${state.config.chain_name} testnet` : state.config.chain_name;
		$('at-model').textContent = 'Paid per reply from your tab';
	}
	state.provider = walletProvider();
	if (state.config.enabled && state.config.demo_agent_id) {
		const saved = readSession();
		if (saved) {
			state.held = saved;
			await refreshTab();
			if (state.tab && state.tab.status === 'opened') startOver();
		}
		if (state.provider) {
			const accounts = await state.provider.request({ method: 'eth_accounts' }).catch(() => []);
			if (accounts?.[0]) {
				state.account = accounts[0];
				const chain = await state.provider.request({ method: 'eth_chainId' }).catch(() => null);
				state.chainOk = String(chain).toLowerCase() === chainParams(state.config).chainId;
				await readBalance().catch(() => {});
			}
			state.provider.on?.('accountsChanged', (accs) => {
				state.account = accs?.[0] || null;
				state.balance = null;
				readBalance().catch(() => {}).finally(render);
			});
			state.provider.on?.('chainChanged', (id) => {
				state.chainOk = String(id).toLowerCase() === chainParams(state.config).chainId;
				readBalance().catch(() => {}).finally(render);
			});
		}
		fetch(`/api/agents/${state.config.demo_agent_id}/manifest`, { credentials: 'omit' })
			.then((r) => (r.ok ? r.json() : null))
			.then((m) => {
				if (m?.name) {
					state.agentName = m.name;
					$('at-agent-name').textContent = m.name;
					state.agent?.setAttribute('name', m.name);
				}
			})
			.catch(() => {});
		mountAgent();
	}
	render();
}

$('at-composer')?.addEventListener('submit', (e) => {
	e.preventDefault();
	const input = $('at-input');
	const text = input.value.trim();
	if (!text) return;
	input.value = '';
	send(text);
});

boot();
