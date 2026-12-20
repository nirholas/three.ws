// "Open a tab" inside <agent-3d tab="on">: a visitor pays for their own replies
// from USDC on Base they sign for once (docs/agent-tab.md, "For visitors").
//
// Flow: pick a ceiling, connect a wallet (EIP-6963 discovery, window.ethereum as
// the fallback), switch it to the tab's chain, POST /api/tab/open, sign the
// returned ReceiveWithAuthorization with eth_signTypedData_v4 (a signature, no
// gas), POST /api/tab/activate. While the tab is open every chat request carries
// `x-agent-tab: <tab id>.<token>` and the balance left is read back from
// GET /api/tab/:id after each reply. Close voids the rest back to the wallet.
// The tab id and token live in sessionStorage for this agent only, so a reload
// keeps the tab and closing the browser tab forgets the token.
//
// Mounted lazily by src/element.js only when the tab attribute is "on"; it
// returns null (and draws nothing) when the server has Agent Tab switched off.

import { formatUsd, hexChainId, parseTabAmount, walletTypedData, withTabHeader } from './typed-data.js';

const STORE_PREFIX = 'three-ws:agent-tab:';
const PRESETS = [1, 2, 5];
const CHAIN_PARAMS = {
	8453: { chainName: 'Base', rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
	84532: { chainName: 'Base Sepolia', rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] },
};

const CSS = `
.agent-tab {
	margin: 0 0 6px;
	padding: 9px 10px;
	border-radius: 10px;
	background: color-mix(in srgb, var(--agent-surface, #111) 88%, transparent);
	color: var(--agent-on-surface, #f3f4f6);
	font: 12px/1.45 var(--agent-chat-font, system-ui, sans-serif);
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.agent-tab .at-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.agent-tab .at-title { font-weight: 600; flex: 1 1 auto; min-width: 0; }
.agent-tab .at-note { margin: 0; opacity: 0.8; }
.agent-tab .at-msg { margin: 0; }
.agent-tab .at-err { color: color-mix(in srgb, #ef4444 70%, var(--agent-on-surface, #f3f4f6)); }
.agent-tab .at-ok { color: color-mix(in srgb, #22c55e 70%, var(--agent-on-surface, #f3f4f6)); }
.agent-tab a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.agent-tab a:hover { opacity: 0.85; }
.agent-tab a:focus-visible { outline: 2px solid var(--agent-accent, #6366f1); outline-offset: 2px; border-radius: 3px; }
.agent-tab button, .agent-tab input {
	font: inherit;
	border-radius: 8px;
	padding: 5px 10px;
	border: 1px solid color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 22%, transparent);
	background: transparent;
	color: var(--agent-on-surface, #f3f4f6);
}
.agent-tab button { font-weight: 600; cursor: pointer; transition: filter 0.12s ease, transform 0.12s ease, background 0.12s ease; }
.agent-tab button.at-primary {
	background: var(--agent-accent, #6366f1);
	border-color: color-mix(in srgb, var(--agent-accent, #6366f1) 70%, transparent);
	color: #fff;
}
.agent-tab button:hover:not(:disabled) { filter: brightness(1.15); background-color: color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 8%, transparent); }
.agent-tab button.at-primary:hover:not(:disabled) { background-color: var(--agent-accent, #6366f1); }
.agent-tab button:active:not(:disabled) { transform: translateY(1px); }
.agent-tab button:focus-visible, .agent-tab input:focus-visible { outline: 2px solid var(--agent-accent, #6366f1); outline-offset: 2px; }
.agent-tab button:disabled { opacity: 0.55; cursor: progress; }
.agent-tab button[aria-pressed="true"] {
	border-color: var(--agent-accent, #6366f1);
	background: color-mix(in srgb, var(--agent-accent, #6366f1) 22%, transparent);
}
.agent-tab input { width: 74px; }
.agent-tab input[aria-invalid="true"] { border-color: #ef4444; }
.agent-tab .at-wallet { display: inline-flex; align-items: center; gap: 6px; }
.agent-tab .at-wallet img { width: 16px; height: 16px; border-radius: 4px; }
.agent-tab .at-meter { flex: 1 1 100%; height: 5px; border-radius: 999px; background: color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 14%, transparent); overflow: hidden; }
.agent-tab .at-meter span { display: block; height: 100%; background: var(--agent-accent, #6366f1); transition: width 0.4s ease; }
.agent-tab .at-spin {
	width: 12px; height: 12px; border-radius: 50%;
	border: 2px solid color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 25%, transparent);
	border-top-color: var(--agent-accent, #6366f1);
	animation: at-spin 0.8s linear infinite;
}
.agent-tab .at-skeleton {
	height: 14px; border-radius: 6px;
	background: linear-gradient(90deg, color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 6%, transparent), color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 16%, transparent), color-mix(in srgb, var(--agent-on-surface, #f3f4f6) 6%, transparent));
	background-size: 200% 100%;
	animation: at-shimmer 1.2s linear infinite;
}
@keyframes at-spin { to { transform: rotate(360deg); } }
@keyframes at-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .agent-tab .at-spin, .agent-tab .at-skeleton { animation: none; } }
`;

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

const short = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : '');

function store(agentId) {
	const key = STORE_PREFIX + agentId;
	return {
		read() {
			try {
				const v = JSON.parse(sessionStorage.getItem(key) || 'null');
				return v && v.tab_id && v.token ? v : null;
			} catch {
				return null;
			}
		},
		write(v) {
			try {
				sessionStorage.setItem(key, JSON.stringify(v));
			} catch {
				// Storage blocked: the tab still works until this page reloads.
			}
		},
		clear() {
			try {
				sessionStorage.removeItem(key);
			} catch {
				// Nothing stored.
			}
		},
	};
}

/**
 * Browser wallets on this page: EIP-6963 announcements first (several wallets
 * side by side), then window.ethereum when no wallet announces itself. The
 * announce events answer the request synchronously or within a frame.
 * @returns {Promise<Array<{ id: string, name: string, icon: string|null, provider: object }>>}
 */
function discoverWallets() {
	return new Promise((resolve) => {
		const found = new Map();
		const onAnnounce = (e) => {
			const { info, provider } = e.detail || {};
			if (info?.uuid && provider?.request) found.set(info.uuid, { id: info.uuid, name: info.name || 'Wallet', icon: info.icon || null, provider });
		};
		window.addEventListener('eip6963:announceProvider', onAnnounce);
		window.dispatchEvent(new Event('eip6963:requestProvider'));
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				window.removeEventListener('eip6963:announceProvider', onAnnounce);
				const list = [...found.values()];
				if (!list.length && window.ethereum?.request) list.push({ id: 'injected', name: 'Browser wallet', icon: null, provider: window.ethereum });
				resolve(list);
			}),
		);
	});
}

class TabError extends Error {
	constructor(message, code = 'agent_tab') {
		super(message);
		this.code = code;
	}
}

function walletMessage(err, chainName) {
	const code = err?.code;
	const text = String(err?.message || '');
	if (code === 4001 || /reject|denied|cancel/i.test(text)) return 'You declined in your wallet, so no tab was opened and nothing was charged.';
	if (code === -32002) return 'Your wallet already has a request waiting. Open the wallet, finish or dismiss it, then try again.';
	if (code === 4902 || /chain|network/i.test(text)) return `Your wallet could not switch to ${chainName}. Switch it to ${chainName} yourself, then try again.`;
	return 'Your wallet did not answer. Unlock it and try again.';
}

/**
 * Mount the tab control at the top of the composer and return the fetch the
 * agent's brain should use, or null when Agent Tab is off on the server.
 * @param {{ composer: HTMLElement, shadowRoot: ShadowRoot, apiOrigin: string, agentId: string }} opts
 * @returns {Promise<{ fetch: typeof fetch, refresh: () => Promise<void> }|null>}
 */
export async function mountAgentTab({ composer, shadowRoot, apiOrigin, agentId }) {
	const api = (path) => `${apiOrigin}${path}`;
	let terms;
	try {
		const r = await fetch(api(`/api/tab/open?agent_id=${encodeURIComponent(agentId)}`), { credentials: 'omit' });
		if (!r.ok) return null;
		terms = await r.json();
	} catch {
		return null;
	}

	if (!shadowRoot.querySelector('style[data-agent-tab]')) shadowRoot.append(el('style', { 'data-agent-tab': '', text: CSS }));
	const panel = el('div', { class: 'agent-tab', part: 'agent-tab', role: 'region', 'aria-label': 'Pay with a tab', 'aria-live': 'polite' });
	composer.prepend(panel);

	// The element's "Running ..." pill floats a fixed distance above the
	// composer; keep it above this bar instead of over its text.
	const indicator = shadowRoot.querySelector('.tool-indicator');
	if (indicator && typeof ResizeObserver === 'function') {
		const lift = () => {
			if (!panel.offsetHeight) return indicator.style.removeProperty('bottom');
			const gap = shadowRoot.host.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 8;
			if (gap > 96) indicator.style.bottom = `${Math.round(gap)}px`;
			else indicator.style.removeProperty('bottom');
		};
		new ResizeObserver(lift).observe(panel);
	}

	const saved = store(agentId);
	const state = {
		phase: 'idle',
		amount: PRESETS.find((p) => p >= terms.min_usd && p <= terms.max_usd) ?? terms.min_usd,
		custom: '',
		customOpen: false,
		wallets: null,
		wallet: null,
		tab: null,
		session: saved.read(),
		message: null,
		closed: null,
		uses: null,
	};
	const chainName = terms.chain_name;
	const docsUrl = api('/docs/agent-tab#taking-your-money-back-without-us');
	const show = (...nodes) => panel.replaceChildren(...nodes.filter(Boolean));
	const msg = () =>
		state.message
			? el('p', { class: `at-msg ${state.message.kind === 'error' ? 'at-err' : 'at-ok'}`, role: state.message.kind === 'error' ? 'alert' : 'status', text: state.message.text })
			: null;
	const spinner = (text) => el('div', { class: 'at-row' }, el('span', { class: 'at-spin', 'aria-hidden': 'true' }), el('span', { class: 'at-title', text }));
	const markupNote = terms.markup_bps > 0 ? ` Replies include the agent owner's ${terms.markup_bps / 100}% markup.` : '';

	function renderIdle() {
		const chips = PRESETS.filter((p) => p >= terms.min_usd && p <= terms.max_usd).map((p) =>
			el('button', {
				type: 'button',
				'aria-pressed': String(!state.customOpen && state.amount === p),
				onclick: () => {
					state.amount = p;
					state.customOpen = false;
					render();
				},
				text: `$${p}`,
			}),
		);
		const custom = state.customOpen
			? el('input', {
					type: 'number',
					min: String(terms.min_usd),
					max: String(terms.max_usd),
					step: '0.5',
					inputmode: 'decimal',
					value: state.custom,
					'aria-label': `Tab amount in dollars, ${terms.min_usd} to ${terms.max_usd}`,
					'aria-invalid': String(state.custom !== '' && parseTabAmount(state.custom, { min: terms.min_usd, max: terms.max_usd }) === null),
					oninput: (e) => {
						state.custom = e.target.value;
						const ok = parseTabAmount(state.custom, { min: terms.min_usd, max: terms.max_usd });
						e.target.setAttribute('aria-invalid', String(state.custom !== '' && ok === null));
						openBtn.disabled = ok === null;
					},
					onkeydown: (e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							if (!openBtn.disabled) openTab();
						}
					},
				})
			: el('button', {
					type: 'button',
					'aria-pressed': 'false',
					onclick: () => {
						state.customOpen = true;
						render();
						panel.querySelector('input')?.focus();
					},
					text: 'Other',
				});
		const amount = state.customOpen ? parseTabAmount(state.custom, { min: terms.min_usd, max: terms.max_usd }) : state.amount;
		const openBtn = el('button', { type: 'button', class: 'at-primary', onclick: openTab, disabled: amount === null, text: 'Open a tab' });
		show(
			el('div', { class: 'at-row' }, el('span', { class: 'at-title', text: 'Pay for your replies with a tab' }), ...chips, custom, openBtn),
			el('p', {
				class: 'at-note',
				text: `You sign once, with no gas. Unused money comes back when you close or after ${terms.hours} hours. USDC on ${chainName}, ${formatUsd(terms.min_usd)} to ${formatUsd(terms.max_usd)}${terms.max_uses ? `, up to ${terms.max_uses} replies per tab` : ''}.${markupNote}`,
			}),
			msg(),
		);
	}

	function renderNoWallet() {
		show(
			el('div', { class: 'at-row' }, el('span', { class: 'at-title', text: 'Pay for your replies with a tab' })),
			el('p', { class: 'at-note', text: `Opening a tab needs a browser wallet holding USDC on ${chainName}. Install one, add a little USDC, and reload this page. You can keep chatting without a tab.` }),
			el('div', { class: 'at-row' }, el('button', { type: 'button', onclick: () => { state.phase = 'idle'; state.message = null; render(); }, text: 'Back' })),
		);
	}

	function renderPicker() {
		show(
			el('div', { class: 'at-row' }, el('span', { class: 'at-title', text: 'Choose a wallet' })),
			el(
				'div',
				{ class: 'at-row' },
				...state.wallets.map((w) =>
					el(
						'button',
						{ type: 'button', class: 'at-wallet', onclick: () => { state.wallet = w; runOpen(); } },
						w.icon ? el('img', { src: w.icon, alt: '' }) : null,
						el('span', { text: w.name }),
					),
				),
				el('button', { type: 'button', onclick: () => { state.phase = 'idle'; render(); }, text: 'Cancel' }),
			),
		);
	}

	function renderActive() {
		const t = state.tab;
		const held = Number(t.held_units || t.max_units) / 1e6;
		const left = Number(t.remaining_units ?? t.held_units) / 1e6;
		const pct = held > 0 ? Math.max(0, Math.min(100, (left / held) * 100)) : 0;
		const expires = t.expires_at ? new Date(t.expires_at) : null;
		const used = state.phase === 'exhausted';
		const left_uses = usesLeft();
		const outOfUses = used && left_uses === 0;
		show(
			el(
				'div',
				{ class: 'at-row' },
				el('span', { class: 'at-title', text: used ? 'Tab used up' : `Tab: ${formatUsd(left)} left of ${formatUsd(held)}` }),
				used ? el('button', { type: 'button', class: 'at-primary', onclick: () => closeTab({ reopen: true }), text: 'Open again' }) : null,
				el('button', { type: 'button', onclick: () => closeTab(), text: 'Close tab' }),
			),
			el('div', { class: 'at-meter', role: 'progressbar', 'aria-label': 'Tab balance left', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, el('span', { style: `width:${pct}%` })),
			el(
				'p',
				{ class: 'at-note' },
				used
					? `${outOfUses ? (terms.max_uses === 1 ? 'This tab has paid for its one reply' : `This tab has paid for all ${terms.max_uses} of its replies`) : 'Too little is left for another reply'}, so replies are back on the agent's usual model rules. Close to get ${formatUsd(left)} back to ${short(t.payer)}, or close and open a new tab. `
					: `Replies are paid from ${short(t.payer)} on ${chainName}.${left_uses !== null ? ` ${left_uses} of ${terms.max_uses} replies left.` : ''}${expires ? ` Open until ${expires.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''} `,
				used || !t.authorize_url ? null : el('a', { href: t.authorize_url, target: '_blank', rel: 'noopener', text: 'Hold transaction' }),
				used || !t.authorize_url ? null : ' · ',
				el('a', { href: docsUrl, target: '_blank', rel: 'noopener', text: 'Reclaim it yourself after expiry' }),
			),
			msg(),
		);
	}

	function renderClosed() {
		const c = state.closed;
		show(
			el('div', { class: 'at-row' }, el('span', { class: 'at-title', text: `Tab closed. ${formatUsd(c.returned)} went back to ${short(c.payer)}.` }), el('button', { type: 'button', class: 'at-primary', onclick: () => { state.phase = 'idle'; state.closed = null; render(); }, text: 'Open a new tab' })),
			el(
				'p',
				{ class: 'at-note' },
				`You paid ${formatUsd(c.used)} for replies. `,
				c.void_url ? el('a', { href: c.void_url, target: '_blank', rel: 'noopener', text: 'Refund transaction' }) : null,
			),
			msg(),
		);
	}

	function renderReclaim() {
		show(
			el('div', { class: 'at-row' }, el('span', { class: 'at-title', text: 'Closing your tab' })),
			el('p', { class: 'at-note' }, 'three.ws could not finish closing it right now. It closes itself within minutes, and if it does not, you can take the money back from the escrow yourself after it expires. ', el('a', { href: docsUrl, target: '_blank', rel: 'noopener', text: 'How to reclaim it' })),
			el('div', { class: 'at-row' }, el('button', { type: 'button', onclick: () => closeTab(), text: 'Try closing again' })),
			msg(),
		);
	}

	function render() {
		switch (state.phase) {
			case 'loading':
				return show(el('div', { class: 'at-skeleton', 'aria-label': 'Loading your tab' }));
			case 'nowallet':
				return renderNoWallet();
			case 'picker':
				return renderPicker();
			case 'connecting':
				return show(spinner('Connecting your wallet...'), msg());
			case 'switching':
				return show(spinner(`Switching your wallet to ${chainName}...`));
			case 'opening':
				return show(spinner('Preparing your tab...'));
			case 'signing':
				return show(spinner('Sign the tab in your wallet. It is a signature, not a transaction.'), el('p', { class: 'at-note', text: `It lets three.ws hold up to ${formatUsd(state.pendingAmount)} USDC for this chat. Nothing else can be taken.` }));
			case 'activating':
				return show(spinner(`Holding ${formatUsd(state.pendingAmount)} in escrow on ${chainName}...`));
			case 'closing':
				return show(spinner('Closing your tab and returning the rest...'));
			case 'active':
			case 'exhausted':
				return renderActive();
			case 'closed':
				return renderClosed();
			case 'reclaim':
				return renderReclaim();
			default:
				return renderIdle();
		}
	}

	const fail = (text, phase = 'idle') => {
		state.message = { kind: 'error', text };
		state.phase = phase;
		render();
	};

	async function request(path, init = {}) {
		let res;
		try {
			res = await fetch(api(path), { credentials: 'omit', ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
		} catch {
			throw new TabError('Could not reach three.ws. Check your connection and try again.', 'network');
		}
		const body = await res.json().catch(() => null);
		if (!res.ok) throw new TabError(body?.error_description || body?.message || `Request failed (${res.status}).`, body?.error || String(res.status));
		return body;
	}

	const tabHeaders = () => ({ 'x-agent-tab': `${state.session.tab_id}.${state.session.token}` });

	async function readTab() {
		const body = await request(`/api/tab/${state.session.tab_id}`, { method: 'GET', headers: tabHeaders() });
		state.uses = Array.isArray(body.charges) ? body.charges.length : null;
		return body.tab;
	}

	// A tab can carry a use limit (testnets default to 20 replies).
	function usesLeft() {
		if (!terms.max_uses || state.uses === null || state.uses === undefined) return null;
		return Math.max(0, terms.max_uses - state.uses);
	}

	function forget(text) {
		saved.clear();
		state.session = null;
		state.tab = null;
		state.message = text ? { kind: 'error', text } : null;
		state.phase = 'idle';
		render();
	}

	async function switchChain(provider) {
		const chainId = hexChainId(terms.chain_id);
		const current = await provider.request({ method: 'eth_chainId' }).catch(() => null);
		if (current && Number(current) === Number(terms.chain_id)) return;
		state.phase = 'switching';
		render();
		try {
			await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
		} catch (err) {
			if (err?.code !== 4902 || !CHAIN_PARAMS[terms.chain_id]) throw err;
			await provider.request({
				method: 'wallet_addEthereumChain',
				params: [{ chainId, nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, ...CHAIN_PARAMS[terms.chain_id] }],
			});
		}
	}

	async function openTab() {
		state.message = null;
		const amount = state.customOpen ? parseTabAmount(state.custom, { min: terms.min_usd, max: terms.max_usd }) : state.amount;
		if (amount === null) return fail(`Pick an amount from ${formatUsd(terms.min_usd)} to ${formatUsd(terms.max_usd)}.`);
		state.pendingAmount = amount;
		state.wallets = await discoverWallets();
		if (!state.wallets.length) {
			state.phase = 'nowallet';
			return render();
		}
		if (state.wallets.length > 1 && !state.wallet) {
			state.phase = 'picker';
			return render();
		}
		state.wallet = state.wallet && state.wallets.some((w) => w.id === state.wallet.id) ? state.wallet : state.wallets[0];
		return runOpen();
	}

	async function runOpen() {
		const { provider } = state.wallet;
		let payer;
		try {
			state.phase = 'connecting';
			render();
			[payer] = await provider.request({ method: 'eth_requestAccounts' });
			if (!payer) throw new TabError('Your wallet shared no account. Unlock it and try again.');
			await switchChain(provider);
		} catch (err) {
			return fail(err instanceof TabError ? err.message : walletMessage(err, chainName));
		}

		let opened;
		try {
			state.phase = 'opening';
			render();
			opened = await request('/api/tab/open', { method: 'POST', body: JSON.stringify({ agent_id: agentId, payer, max_usd: state.pendingAmount }) });
		} catch (err) {
			if (err.code === 'agent_tab_not_configured') {
				panel.remove();
				return undefined;
			}
			return fail(err.message);
		}

		let signature;
		try {
			state.phase = 'signing';
			render();
			signature = await provider.request({ method: 'eth_signTypedData_v4', params: [payer, walletTypedData(opened.typed_data)] });
		} catch (err) {
			return fail(walletMessage(err, chainName));
		}

		try {
			state.phase = 'activating';
			render();
			const { tab } = await request('/api/tab/activate', { method: 'POST', body: JSON.stringify({ tab_id: opened.tab.id, signature }) });
			state.session = { tab_id: tab.id, token: opened.token, chain_id: tab.chain_id, expires_at: tab.expires_at, payer: tab.payer };
			saved.write(state.session);
			state.tab = tab;
			state.phase = 'active';
			state.message = { kind: 'ok', text: `Tab open. ${formatUsd(Number(tab.held_units) / 1e6)} is held for this chat.` };
			render();
		} catch (err) {
			const text = err.code === 'authorize_failed'
				? `${err.message} Your wallet needs that much USDC on ${chainName}.`
				: err.code === 'bad_signature'
					? 'That signature did not match the tab. Open the tab again and sign the new request.'
					: err.message;
			fail(text);
		}
		return undefined;
	}

	async function closeTab({ reopen = false } = {}) {
		if (!state.session) return;
		state.message = null;
		state.phase = 'closing';
		render();
		try {
			const before = state.tab;
			const out = await request(`/api/tab/${state.session.tab_id}/close`, { method: 'POST', headers: tabHeaders(), body: '{}' });
			const held = BigInt(out.tab.held_units || before?.held_units || 0);
			const captured = BigInt(out.tab.captured_units || 0);
			state.closed = {
				payer: out.tab.payer,
				used: Number(captured) / 1e6,
				returned: Number(held - captured) / 1e6,
				void_url: out.tab.void_url,
			};
			saved.clear();
			state.session = null;
			state.tab = null;
			state.phase = reopen ? 'idle' : 'closed';
			if (reopen) state.message = { kind: 'ok', text: `Tab closed and ${formatUsd(state.closed.returned)} returned. Pick an amount for the new tab.` };
			render();
		} catch (err) {
			if (err.code === 'settle_failed' || err.code === 'void_failed' || err.code === 'network') {
				state.message = { kind: 'error', text: err.message };
				state.phase = 'reclaim';
				return render();
			}
			state.message = { kind: 'error', text: err.message };
			state.phase = 'active';
			render();
		}
	}

	async function refresh() {
		if (!state.session) return;
		try {
			const tab = await readTab();
			if (tab.status !== 'active') {
				if (tab.status === 'closed') return forget('This tab was closed.');
				return forget(`This tab is ${tab.status}. Open a new one to keep paying for your replies.`);
			}
			state.tab = tab;
			if (usesLeft() === 0) state.phase = 'exhausted';
			else if (state.phase !== 'exhausted') state.phase = 'active';
			render();
		} catch (err) {
			if (err.code === 'not_found' || err.code === 'tab_token_required') forget('This tab is no longer available. Open a new one.');
		}
	}

	// After a reply the server records its price on the tab as the stream ends;
	// read the balance then, and once more if the charge had not landed yet.
	async function refreshAfterReply(pendingBefore) {
		if (state.message?.kind === 'ok') state.message = null;
		await refresh();
		if (state.tab && state.phase === 'active' && state.tab.pending_units === pendingBefore) {
			await new Promise((r) => setTimeout(r, 1200));
			await refresh();
		}
	}

	/** The fetch the agent's brain calls: adds the tab header and reads what the server did with it. */
	async function tabFetch(url, init = {}) {
		if (!state.session || (state.phase !== 'active' && state.phase !== 'exhausted')) return fetch(url, init);
		const pendingBefore = state.tab?.pending_units ?? null;
		const res = await fetch(url, { ...init, headers: withTabHeader(init.headers, state.session) });
		const status = res.headers.get('x-agent-tab-status');
		if (status === 'exhausted') {
			state.phase = 'exhausted';
			render();
		} else if (status === 'inactive') {
			refresh();
		}
		if (status !== 'billing' || !res.body) return res;
		const done = () => refreshAfterReply(pendingBefore);
		const body = res.body.pipeThrough(new TransformStream({ flush: done }));
		return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
	}

	if (state.session) {
		state.phase = 'loading';
		render();
		await refresh();
		if (!state.tab && state.phase === 'loading') {
			state.phase = 'idle';
			render();
		}
	} else {
		render();
	}
	return { fetch: tabFetch, refresh };
}
