// The Forge's wallet connect, loaded after the page is usable.
//
// src/wallet.js boots the Solana Mobile adapter on import, and that adapter
// statically imports @solana/web3.js, so a static import of wallet.js put the
// whole Solana vendor chunk (100 KB gzipped, spl-token included) on the
// Forge's first load. The landing state only needs the Connect button to look
// right; the code behind it can arrive a moment later.
//
// So the module loads when the browser is idle after the page has loaded, or
// at once when someone presses Connect first. A press that lands before the
// module does is not lost: it starts the load and then opens the wallet, the
// same as a press after it. Until the module is in, no wallet is connected as
// far as the page is concerned, which is also what a visitor without one sees.

import { announcePolite } from './forge-sr.js';

const IDLE_TIMEOUT_MS = 4000;

let walletModule = null;
let pending = null;

/** Import src/wallet.js once. A failed import is forgotten so it can be retried. */
export function loadWallet() {
	if (!pending) {
		pending = import('./wallet.js').then(
			(mod) => (walletModule = mod),
			(err) => {
				pending = null;
				throw err;
			},
		);
	}
	return pending;
}

/** The connected wallet's address, or null while none is connected or loaded. */
export function getConnectedWalletAddress() {
	return walletModule ? walletModule.getConnectedWalletAddress() : null;
}

function whenIdle(win, run) {
	const schedule = () => {
		if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
		// Safari has no requestIdleCallback; the next task after load is the
		// closest equivalent.
		else win.setTimeout(run, 0);
	};
	if (win.document.readyState === 'complete') schedule();
	else win.addEventListener('load', schedule, { once: true });
}

/**
 * Wire the Connect button and load the wallet module in the background.
 * Resolves with the module once the button is live; rejects only when the
 * background import fails, so a caller can ignore it safely.
 */
export function startForgeWallet({ win = window } = {}) {
	const doc = win.document;
	const btn = doc.getElementById('connect-wallet-btn');
	let initialised = null;

	const init = () => {
		if (!initialised) {
			initialised = loadWallet().then(
				(mod) => {
					mod.initWalletButton();
					return mod;
				},
				(err) => {
					initialised = null;
					throw err;
				},
			);
		}
		return initialised;
	};

	const onEarlyPress = () => {
		if (walletModule) return;
		btn.setAttribute('aria-busy', 'true');
		init()
			.then((mod) => mod.connectWallet())
			.catch(() => {
				announcePolite("Couldn't load the wallet connector. Check your connection and press Connect again.", doc);
				btn.addEventListener('click', onEarlyPress, { once: true });
			})
			.finally(() => btn.removeAttribute('aria-busy'));
	};
	if (btn) btn.addEventListener('click', onEarlyPress, { once: true });

	return new Promise((resolve, reject) => {
		whenIdle(win, () => init().then(resolve, reject));
	});
}
