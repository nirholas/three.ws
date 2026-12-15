// "Get $THREE" on the launchpad: swap SOL or USDC for $THREE without leaving the page.
//
// The buttons are ordinary links to /three-token, so they work before this module
// loads and for visitors with no wallet. With a wallet installed the click connects it
// and opens the shared Jupiter swap, already set to SOL to $THREE.

import { openSwapModal } from '../swap-jupiter.js';
import { injectedProvider, connectTradingWallet } from '../launch/launch-wallet.js';
import { THREE_MINT } from '../pump/three-token-data.js';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * The link's markup. data-no-transition keeps the site-wide transition script
 * (view-transitions.js), which takes link clicks before this page can, from
 * navigating away as the swap opens. `live` is false on devnet, where there is no $THREE to swap for.
 */
export const getThreeLink = (text, { cls = '', live = true } = {}) =>
	`<a${cls ? ` class="${cls}"` : ''} href="/three-token"${live ? ' data-get-three data-no-transition="1"' : ''}>${text}</a>`;

/**
 * Handle every click on a `[data-get-three]` link inside `root`.
 * @param {HTMLElement} root
 * @param {{
 *   getWallet: () => ({ address: string } | null),
 *   onWallet: (wallet: { address: string, name: string }) => void,
 *   onSwapped: () => void,
 *   onError: (message: string) => void,
 * }} page
 */
export function wireGetThree(root, { getWallet, onWallet, onSwapped, onError }) {
	root.addEventListener('click', async (e) => {
		const link = e.target.closest?.('[data-get-three]');
		// Leave new-tab clicks, and visitors with no wallet, to the link itself.
		if (!link || e.metaKey || e.ctrlKey || e.shiftKey || !injectedProvider()) return;
		e.preventDefault();
		let wallet = getWallet();
		if (!wallet) {
			try {
				wallet = await connectTradingWallet();
			} catch (err) {
				onError(err.code === 'USER_REJECTED' ? 'Wallet not connected. Nothing was sent.' : err.message);
				return;
			}
			if (!wallet) return;
			onWallet(wallet);
		}
		openSwapModal({
			wallet: wallet.address,
			getProvider: injectedProvider,
			defaultInputMint: SOL_MINT,
			defaultOutputMint: THREE_MINT,
			onSettled: onSwapped,
		});
	});
}
