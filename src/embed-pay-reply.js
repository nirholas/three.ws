// Pay per reply inside <agent-3d pay="reply">: the visitor pays each reply of an
// embedded agent from their own Solana wallet, over x402.
//
// The first paid reply opens a `batch-settlement` channel with one deposit
// (one wallet transaction); every later reply is paid with an off-chain voucher
// the wallet signs (a message signature, no transaction, no fee). "Close and
// refund the rest" closes the channel cooperatively and returns what the
// replies did not use. When the deployment does not run channels, each reply is
// a plain Solana `exact` payment instead.
//
// Everything that signs or builds a payment is the official x402 client code
// (@x402/fetch, @x402/svm batch-settlement and exact clients, the
// sign-in-with-x client helpers); this module only adapts the injected wallet
// to the signer shape they take and draws the panel. Server side:
// api/agents/[id]/reply.js and api/agents/[id]/reply-session.js. Guide:
// docs/x402-batch-settlement.md, "Pay per reply".

import { injectedProvider } from './launch/launch-wallet.js';

const BATCH = 'batch-settlement';
const DEPOSIT_REPLIES = 100;
const SOLANA_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const STORE_PREFIX = 'three-ws:pay-reply:';

const CSS = `
.pay-reply {
	margin: 0 0 6px;
	padding: 8px 10px;
	border-radius: 10px;
	background: color-mix(in srgb, var(--agent-surface, #111) 88%, transparent);
	color: var(--agent-on-surface, #f3f4f6);
	font: 12px/1.4 var(--agent-chat-font, system-ui, sans-serif);
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 10px;
}
.pay-reply[hidden] { display: none; }
.pay-reply .pr-price { font-weight: 600; }
.pay-reply .pr-note { flex: 1 1 160px; min-width: 0; opacity: 0.85; }
.pay-reply .pr-msg { flex: 1 1 100%; margin: 0; }
.pay-reply .pr-err { color: #fca5a5; }
.pay-reply .pr-ok { color: #86efac; }
.pay-reply .pr-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.pay-reply button {
	font: inherit;
	font-weight: 600;
	border-radius: 8px;
	padding: 5px 10px;
	cursor: pointer;
	border: 1px solid color-mix(in srgb, var(--agent-accent, #6366f1) 70%, transparent);
	background: var(--agent-accent, #6366f1);
	color: #fff;
	transition: filter 0.12s ease, transform 0.12s ease;
}
.pay-reply button.pr-secondary {
	background: transparent;
	color: var(--agent-on-surface, #f3f4f6);
}
.pay-reply button:hover:not(:disabled) { filter: brightness(1.12); }
.pay-reply button:active:not(:disabled) { transform: translateY(1px); }
.pay-reply button:focus-visible { outline: 2px solid var(--agent-accent, #6366f1); outline-offset: 2px; }
.pay-reply button:disabled { opacity: 0.55; cursor: progress; }
.pay-reply .pr-skeleton {
	flex: 1 1 100%;
	height: 14px;
	border-radius: 6px;
	background: linear-gradient(90deg, rgba(255,255,255,0.06), rgba(255,255,255,0.16), rgba(255,255,255,0.06));
	background-size: 200% 100%;
	animation: pr-shimmer 1.2s linear infinite;
}
@keyframes pr-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .pay-reply .pr-skeleton { animation: none; } }
`;

const usd = (atomics) => {
	const n = Number(atomics) / 1e6;
	// Exact to the USDC atomic unit: sub-cent prices and refunds must not round.
	return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
};
const short = (a) => (a ? `${a.slice(0, 4)}...${a.slice(-4)}` : '');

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

function payError(message) {
	return Object.assign(new Error(message), { code: 'pay_per_reply' });
}

// Durable client channel records (the official BatchClientChannelStorage
// shape), per wallet, in this browser. Storage can be unavailable (private
// mode, blocked site data); the client then keeps state in memory only.
function channelStorage(address) {
	const k = (key) => `${STORE_PREFIX}${address}:${key}`;
	return {
		async get(key) {
			try {
				const raw = localStorage.getItem(k(key));
				return raw ? JSON.parse(raw) : undefined;
			} catch {
				return undefined;
			}
		},
		async set(key, record) {
			try {
				localStorage.setItem(k(key), JSON.stringify(record));
			} catch {
				/* storage unavailable: the channel stays in memory for this page */
			}
		},
		async delete(key) {
			try {
				localStorage.removeItem(k(key));
			} catch {
				/* storage unavailable */
			}
		},
	};
}

// The key the official batch client files a channel under (its channelKey).
function channelKeyFor(accept) {
	const x = accept.extra || {};
	return [accept.network, accept.asset, accept.payTo, x.feePayer, x.withdrawDelay, x.receiverAuthorizer ?? '', x.voucherSigner ?? 'client', x.operator ?? ''].join(':');
}

// The injected wallet (Phantom, Backpack, Solflare, the three.ws wallet) as the
// @solana/kit signer the x402 clients take: it signs voucher messages and the
// channel-open transaction, and never sends anything itself.
async function kitSigner(provider, address) {
	const [{ getTransactionEncoder }, { VersionedTransaction }] = await Promise.all([
		import('@solana/kit'),
		import('@solana/web3.js'),
	]);
	const encoder = getTransactionEncoder();
	return {
		address,
		async signMessages(messages) {
			const out = [];
			for (const m of messages) {
				const res = await provider.signMessage(m.content);
				const sig = res?.signature || res;
				if (!(sig instanceof Uint8Array) || sig.length !== 64) throw payError('Your wallet returned an unreadable signature.');
				out.push({ [address]: sig });
			}
			return out;
		},
		async signTransactions(transactions) {
			const out = [];
			for (const tx of transactions) {
				const vt = VersionedTransaction.deserialize(new Uint8Array(encoder.encode(tx)));
				const signed = await provider.signTransaction(vt);
				const keys = signed.message.staticAccountKeys.map((k) => k.toBase58());
				const at = keys.indexOf(address);
				const sig = at >= 0 ? signed.signatures[at] : null;
				if (!sig) throw payError('Your wallet did not sign the deposit.');
				out.push({ [address]: new Uint8Array(sig) });
			}
			return out;
		},
	};
}

/**
 * Mount the pay-per-reply panel above the composer and return the controller,
 * or null when this agent does not sell replies (the embed then talks as usual).
 * @param {{ composer: HTMLElement, shadowRoot: ShadowRoot, apiOrigin: string, agentId: string,
 *   setComposerEnabled: (enabled: boolean, placeholder?: string) => void }} opts
 */
export async function mountPayPerReply({ composer, shadowRoot, apiOrigin, agentId, setComposerEnabled }) {
	const replyUrl = `${apiOrigin}/api/agents/${encodeURIComponent(agentId)}/reply`;
	const sessionUrl = `${apiOrigin}/api/agents/${encodeURIComponent(agentId)}/reply-session`;
	if (!shadowRoot.querySelector('style[data-pay-reply]')) {
		shadowRoot.append(el('style', { 'data-pay-reply': '', text: CSS }));
	}
	const panel = el('div', { class: 'pay-reply', part: 'pay-reply', role: 'region', 'aria-label': 'Pay per reply', 'aria-live': 'polite' });
	composer.prepend(panel);

	const state = {
		accepts: null,
		batch: null,
		price: null,
		provider: null,
		address: null,
		payFetch: null,
		batchScheme: null,
		replies: 0,
		paid: 0n,
		channel: null,
		busy: false,
		locked: false,
		message: null,
		resuming: null,
	};

	const show = (...nodes) => panel.replaceChildren(...nodes.filter(Boolean));
	const msg = () =>
		state.message ? el('p', { class: `pr-msg ${state.message.kind === 'error' ? 'pr-err' : 'pr-ok'}`, role: state.message.kind === 'error' ? 'alert' : 'status', text: state.message.text }) : null;

	async function probe() {
		show(el('div', { class: 'pr-skeleton', 'aria-label': 'Loading the reply price' }));
		let res;
		try {
			res = await fetch(replyUrl, { method: 'GET' });
		} catch {
			return 'unreachable';
		}
		if (res.status === 404) return 'off';
		const body = await res.json().catch(() => null);
		if (res.status !== 402 || !Array.isArray(body?.accepts)) return 'unreachable';
		state.accepts = body.accepts;
		state.batch = body.accepts.find((a) => a.scheme === BATCH) || null;
		const priced = state.batch || body.accepts.find((a) => a.scheme === 'exact' && a.network.startsWith('solana:'));
		if (!priced) return 'unreachable';
		state.price = BigInt(priced.amount);
		return 'ready';
	}

	function render() {
		const price = el('span', { class: 'pr-price', text: `${usd(state.price)} per reply` });
		if (!state.address) {
			state.locked = true;
			setComposerEnabled(false, 'Connect a wallet to pay per reply');
			if (!injectedProvider()) {
				show(
					price,
					el('span', { class: 'pr-note', text: 'Replies here are paid in USDC on Solana. Install Phantom, Backpack or Solflare, fund it with a little USDC, and reload to talk.' }),
					msg(),
				);
				return;
			}
			show(
				price,
				el('span', {
					class: 'pr-note',
					text: state.batch
						? `One deposit of ${usd(state.price * BigInt(DEPOSIT_REPLIES))} covers ${DEPOSIT_REPLIES} replies; you sign each reply in your wallet (no fee) and get the unused part back when you close.`
						: 'Each reply is one USDC payment from your wallet.',
				}),
				el('div', { class: 'pr-actions' }, el('button', { type: 'button', onclick: connect, disabled: state.busy, text: state.busy ? 'Connecting...' : 'Pay per reply' })),
				msg(),
			);
			return;
		}
		if (state.locked) {
			state.locked = false;
			setComposerEnabled(true);
		}
		const total = `This session: ${state.replies} ${state.replies === 1 ? 'reply' : 'replies'}, ${usd(state.paid)}`;
		const left = state.channel?.deposit_usd != null && state.channel?.charged_usd != null
			? ` · ${usd(Math.round((state.channel.deposit_usd - state.channel.charged_usd) * 1e6))} left in your channel`
			: '';
		show(
			price,
			el('span', { class: 'pr-note', text: `${short(state.address)} · ${total}${left}` }),
			el(
				'div',
				{ class: 'pr-actions' },
				state.batch && !state.channel
					? el('button', { type: 'button', class: 'pr-secondary', onclick: startResume, disabled: state.busy, text: 'Resume an earlier session' })
					: null,
				state.batch && state.channel
					? el('button', { type: 'button', class: 'pr-secondary', onclick: closeChannel, disabled: state.busy, text: state.busy ? 'Working...' : 'Close and refund the rest' })
					: null,
			),
			msg(),
		);
	}

	function fail(text) {
		state.message = { kind: 'error', text };
		state.busy = false;
		render();
	}

	// The official x402 client over the connected wallet: batch-settlement
	// first when the route offers it, Solana exact otherwise. Rebuilt after a
	// resume so the client reads the adopted channel record.
	async function buildClient() {
		const [{ x402Client, wrapFetchWithPayment }, batchClient, exactClient] = await Promise.all([
			import('@x402/fetch'),
			import('@x402/svm/batch-settlement/client'),
			import('@x402/svm/exact/client'),
		]);
		const signer = await kitSigner(state.provider, state.address);
		// The same-origin RPC proxy, on the cluster the offer names.
		const rpcUrl = `${apiOrigin}/api/solana-rpc${state.accepts.some((a) => a.network === SOLANA_DEVNET) ? '?net=devnet' : ''}`;
		const client = new x402Client((_v, accepts) => accepts.find((a) => a.scheme === BATCH) || accepts[0]);
		const solanaAccepts = state.accepts.filter((a) => a.network.startsWith('solana:'));
		const networks = new Set(solanaAccepts.map((a) => a.network));
		// The wallet never pays more per reply than the price shown, and the
		// deposit cap is that price times DEPOSIT_REPLIES.
		client.setSpendControls({
			allowedAssets: solanaAccepts.map((a) => ({ network: a.network, asset: a.asset, maxAmountPerPayment: String(state.price) })),
		});
		if (state.batch) {
			state.batchScheme = new batchClient.BatchSvmScheme(signer, {
				depositAmount: state.price * BigInt(DEPOSIT_REPLIES),
				depositPolicy: { depositMultiplier: DEPOSIT_REPLIES },
				// Resume runs over SIWX (reply-session); the RPC proxy refuses the
				// unbounded program scan discovery would send.
				discoverChannels: false,
				rpcUrl,
				transactionVersions: [0],
				channelStorage: channelStorage(state.address),
			});
			client.register(state.batch.network, state.batchScheme);
		}
		const exact = new exactClient.ExactSvmScheme(signer, { rpcUrl, transactionVersions: [0] });
		for (const n of networks) if (!state.batch || n !== state.batch.network) client.register(n, exact);
		state.payFetch = wrapFetchWithPayment(fetch, client);
		if (state.batch) await readSavedChannel();
	}

	// The open's settle answer carries no channel balance yet; the client's
	// own record (written as it opened the channel) does.
	async function readSavedChannel() {
		const saved = await channelStorage(state.address).get(channelKeyFor(state.batch));
		state.channel = saved ? { deposit_usd: Number(saved.deposit) / 1e6, charged_usd: Number(saved.chargedCumulativeAmount) / 1e6 } : null;
	}

	async function connect() {
		state.busy = true;
		state.message = null;
		render();
		const provider = injectedProvider();
		try {
			const res = await provider.connect();
			const pk = res?.publicKey || provider.publicKey;
			state.address = pk?.toBase58 ? pk.toBase58() : String(pk);
			state.provider = provider;
		} catch {
			return fail('The wallet did not connect. Open it, approve three.ws, and try again.');
		}
		try {
			await buildClient();
		} catch {
			state.address = null;
			return fail('Pay per reply could not start in this browser. Reload the page and try again.');
		}
		state.busy = false;
		render();
	}

	// A returning wallet proves itself with sign-in-with-x (a message signature,
	// no payment) and gets its open channel back, with its own newest voucher
	// signature as proof. The official client check verifies that proof before
	// the channel is adopted, so this can never raise what the wallet owes.
	// A reply sent while the resume is in flight waits for it, so it pays into
	// the adopted channel instead of opening a second one.
	function startResume() {
		setComposerEnabled(false, 'Resuming your session...');
		state.resuming = resume().finally(() => {
			state.resuming = null;
			setComposerEnabled(true);
		});
		return state.resuming;
	}

	async function resume() {
		state.busy = true;
		state.message = null;
		render();
		try {
			const [{ createSIWxPayload, encodeSIWxHeader, SIGN_IN_WITH_X }, batchClient] = await Promise.all([
				import('@x402/extensions/sign-in-with-x'),
				import('@x402/svm/batch-settlement/client'),
			]);
			const first = await fetch(sessionUrl);
			const challenge = await first.json().catch(() => null);
			const ext = challenge?.extensions?.[SIGN_IN_WITH_X];
			if (first.status !== 401 || !ext) throw payError('three.ws did not offer a sign-in. Try again in a moment.');
			const chainId = ext.supportedChains?.find((c) => c.chainId.startsWith('solana:'))?.chainId || state.batch.network;
			const payload = await createSIWxPayload(
				{ ...ext.info, chainId, type: 'ed25519' },
				{
					publicKey: state.address,
					signMessage: async (m) => {
						const r = await state.provider.signMessage(m);
						return r?.signature || r;
					},
				},
				ext.info.uri,
			);
			const res = await fetch(sessionUrl, { headers: { 'sign-in-with-x': encodeSIWxHeader(payload) } });
			const body = await res.json().catch(() => null);
			if (!res.ok) throw payError(body?.error_description || 'Sign-in failed. Try again.');
			if (body.session?.replies) {
				state.message = { kind: 'ok', text: `Welcome back: ${body.session.replies} earlier ${body.session.replies === 1 ? 'reply' : 'replies'}, ${usd(Math.round(body.session.paid_usd * 1e6))} paid.` };
			}
			if (body.channel?.proof) {
				const adopted = await batchClient.checkCorrectiveState({
					channelId: body.channel.channelId,
					channelConfig: body.channel.channelConfig,
					accept: { extra: body.channel.proof },
					deposit: BigInt(body.channel.deposit),
				});
				await channelStorage(state.address).set(channelKeyFor(state.batch), {
					channelId: body.channel.channelId,
					channelConfig: body.channel.channelConfig,
					chargedCumulativeAmount: adopted.chargedCumulativeAmount.toString(),
					deposit: body.channel.deposit,
				});
				await buildClient();
			} else if (!state.message) {
				state.message = { kind: 'ok', text: 'No open session for this wallet. Your first reply opens one.' };
			}
		} catch (err) {
			return fail(err?.code === 'pay_per_reply' ? err.message : 'Could not resume. Your next reply opens or finds your channel anyway.');
		}
		state.busy = false;
		render();
	}

	async function closeChannel() {
		state.busy = true;
		state.message = null;
		render();
		try {
			const settled = await state.batchScheme.refund(replyUrl, { fetch });
			if (!settled?.success) throw payError('three.ws refused the close. Try again in a moment.');
			const refunded = state.channel ? Math.max(0, state.channel.deposit_usd - state.channel.charged_usd) : null;
			state.channel = null;
			state.message = { kind: 'ok', text: refunded != null ? `Channel closed. ${usd(Math.round(refunded * 1e6))} is on its way back to your wallet.` : 'Channel closed. The unused deposit is on its way back to your wallet.' };
		} catch (err) {
			return fail(err?.code === 'pay_per_reply' ? err.message : 'The close did not go through. Your deposit is safe; try again.');
		}
		state.busy = false;
		render();
	}

	// The fetch the agent's brain calls: pays the reply, then reads the
	// receipt the route returns to keep the running total.
	async function payingFetch(url, init) {
		if (state.resuming) await state.resuming;
		if (!state.payFetch) throw payError('Connect a wallet to pay for this reply.');
		state.busy = true;
		state.message = null;
		render();
		let res;
		try {
			res = await state.payFetch(url, init);
		} catch (err) {
			const text = /reject|denied|cancel/i.test(err?.message || '')
				? 'You declined the payment in your wallet, so the reply was not sent.'
				: /insufficient|balance|funds/i.test(err?.message || '')
					? 'Not enough USDC in this wallet for the deposit. Add some and send again.'
					: 'The payment did not go through. Check your wallet and send again.';
			fail(text);
			throw payError(text);
		}
		if (res.ok) {
			const data = await res.clone().json().catch(() => null);
			const p = data?.payment;
			if (p) {
				state.replies += 1;
				state.paid += BigInt(Math.round(Number(p.price_usd) * 1e6));
				if (p.channel?.deposit_usd != null && p.channel?.charged_usd != null) state.channel = p.channel;
				else if (state.batch) await readSavedChannel();
			}
			state.busy = false;
			render();
			return res;
		}
		const body = await res.clone().json().catch(() => null);
		fail(res.status === 402
			? 'The payment was not accepted. Send again to retry.'
			: body?.error_description || 'The agent could not answer. You were not charged.');
		return res;
	}

	const status = await probe();
	if (status === 'off') {
		panel.remove();
		return null;
	}
	if (status !== 'ready') {
		const retry = async () => {
			const again = await probe();
			if (again === 'ready') render();
			else if (again === 'off') panel.remove();
			else show(el('p', { class: 'pr-msg pr-err', role: 'alert', text: 'Could not load the reply price from three.ws.' }), el('div', { class: 'pr-actions' }, el('button', { type: 'button', onclick: retry, text: 'Try again' })));
		};
		state.locked = true;
		setComposerEnabled(false, 'Pay per reply is unavailable right now');
		show(el('p', { class: 'pr-msg pr-err', role: 'alert', text: 'Could not load the reply price from three.ws.' }), el('div', { class: 'pr-actions' }, el('button', { type: 'button', onclick: retry, text: 'Try again' })));
		return { replyUrl, fetch: payingFetch };
	}
	render();
	return { replyUrl, fetch: payingFetch };
}
