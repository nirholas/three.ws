// The Forge's wallet connect, loaded after the page is usable.
//
// src/wallet.js boots the Solana Mobile adapter on import, and that adapter
// statically imports @solana/web3.js, so a static import of wallet.js put the
// whole Solana vendor chunk (100 KB gzipped, spl-token included) on the
// Forge's first load. The landing state only needs the Connect button to look
// right; the code behind it can arrive a moment later.
//
// So the module loads at once when someone presses Connect, and in the
// background once the browser is idle after load only when there is a wallet to
// restore: an injected Solana wallet (window.solana), whose trusted session
// wallet.js reconnects silently, or a Solana Mobile device, where it installs the Seed Vault wallet and labels the button
// for it. A browser with neither has nothing to restore, and the background
// import there cost ~440 KB over the wire (the Solana SDK, ethers and the
// Mobile Wallet Adapter) plus a 160 ms main-thread task on a desktop, measured
// on production /forge on 2026-12-08.
//
// A press that lands before the module does is not lost: it starts the load
// and then opens the wallet, the same as a press after it. Until the module is
// in, no wallet is connected as far as the page is concerned, which is also
// what a visitor without one sees.

import { isSolanaMobileTwa, isSolanaMobileDevice } from '../solana-mobile/src/seeker-detect.js';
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

function onSolanaMobile() {
	try {
		return isSolanaMobileTwa() || isSolanaMobileDevice();
	} catch {
		return false;
	}
}

/**
 * True when loading wallet.js ahead of a press could do something: the page has
 * an injected Solana wallet (wallet.js decides whether it is one it drives) or
 * runs on a Solana Mobile device.
 */
export function hasWalletToRestore(win = window, isSolanaMobile = onSolanaMobile) {
	if (win.solana) return true;
	return Boolean(isSolanaMobile());
}

/**
 * Wire the Connect button and, when there is a wallet to restore, load the
 * wallet module in the background. Resolves with the module once the button is
 * live, or with null when the idle load was skipped because the browser has no
 * wallet (a Connect press still loads it); rejects only when the background
 * import fails, so a caller can ignore it safely.
 */
export function startForgeWallet({ win = window, isSolanaMobile = onSolanaMobile } = {}) {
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
		whenIdle(win, () => {
			if (walletModule || hasWalletToRestore(win, isSolanaMobile)) init().then(resolve, reject);
			else resolve(null);
		});
	});
}
