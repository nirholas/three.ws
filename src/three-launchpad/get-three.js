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
