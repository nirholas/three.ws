// /api/x402-prepaid/withdraw: take back an unspent prepaid x402 balance.
//
//   GET  ?payer=<solana address>
//        The balance, recent withdrawals, and a fresh challenge message to sign.
//   POST { message, signature }
//        Withdraw the whole balance of the wallet that signed the challenge, to
//        that same wallet. The destination is never a request field.
//
// Product x402_prepaid is closed to new money (api/_lib/closed-products.js); this
// is the way out and stays open. Design and invariants: prepaid-withdraw.js.
// Nothing is sent unless X402_PREPAID_SETTLE_LIVE=1 and the settler wallet is
// loadable, the same switch the seller settlement uses; until then the balance is
// untouched and the answer is 503 withdrawals_not_live.

import { cors, error, json, method, rateLimited, readJson, respondError, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import { getBalance, isLedgerUnavailable } from '../_lib/x402/prepaid-ledger.js';
import { PREPAID_ASSET, PREPAID_NETWORK, loadSettler, sendWithdrawal } from '../_lib/x402/prepaid-chain.js';
import { settleConfig } from '../_lib/x402/prepaid-settle.js';
import {
	buildWithdrawChallenge,
	recentWithdrawals,
	verifyWithdrawRequest,
	withdrawPrepaid,
} from '../_lib/x402/prepaid-withdraw.js';

const SOL_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const usd = (atomics) => Number(atomics) / 1e6;

async function withdrawalsLive() {
	if (!settleConfig().live) return false;
	return Boolean(await loadSettler());
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	try {
		if (req.method === 'GET') {
			const payer = String(req.query?.payer || new URL(req.url, 'http://x').searchParams.get('payer') || '');
			if (!SOL_ADDRESS.test(payer)) return error(res, 400, 'bad_request', 'payer must be a Solana address');
			const [balance, recent, challenge, live] = await Promise.all([
				getBalance({ payer, network: PREPAID_NETWORK, asset: PREPAID_ASSET }),
				recentWithdrawals(payer),
				buildWithdrawChallenge({ address: payer }),
				withdrawalsLive(),
			]);
			return json(res, 200, {
				payer,
				destination: payer,
				network: PREPAID_NETWORK,
				asset: PREPAID_ASSET,
				balance_atomics: balance.toString(),
				balance_usd: usd(balance),
				withdrawals_live: live,
				recent,
				challenge,
			});
		}

		const body = await readJson(req).catch(() => null);
		const { address, nonce } = await verifyWithdrawRequest({ message: body?.message, signature: body?.signature });

		if (!(await withdrawalsLive())) {
			return error(
				res,
				503,
				'withdrawals_not_live',
				'Withdrawals are not switched on yet. Your balance is untouched and still yours; try again shortly.',
			);
		}

		const out = await withdrawPrepaid({
			payer: address,
			nonce,
			send: sendWithdrawal,
			onUnconfirmed: ({ id, payer, amountAtomics, error: detail }) =>
				sendOpsAlert(
					'x402 prepaid withdrawal unconfirmed',
					`withdrawal ${id} of ${usd(amountAtomics)} USDC to ${payer} may have landed (${detail}). Look the id up in the memo of recent settler transactions before any retry; re-sending could pay twice.`,
				),
		});

		if (out.status === 'empty') {
			return json(res, 200, { ok: true, status: 'empty', message: 'There is no prepaid balance to withdraw.' });
		}
		if (out.status === 'sent') {
			return json(res, 200, {
				ok: true,
				status: 'sent',
				withdrawal_id: out.id,
				destination: out.destination,
				amount_atomics: out.amountAtomics.toString(),
				amount_usd: usd(out.amountAtomics),
				tx_signature: out.signature,
			});
		}
		if (out.status === 'failed') {
			return error(
				res,
				502,
				'payout_failed',
				'The payout did not go through, so your balance was put back untouched. Sign a new request to try again.',
				{ amount_atomics: out.amountAtomics.toString() },
			);
		}
		return json(res, 202, {
			ok: false,
			status: 'unconfirmed',
			withdrawal_id: out.id,
			amount_atomics: out.amountAtomics.toString(),
			message:
				'The payout may have landed. We are checking it on-chain before anything is sent again, so you are never paid twice. Your balance is held for this withdrawal.',
		});
	} catch (err) {
		if (isLedgerUnavailable(err)) {
			return error(res, 503, 'prepaid_unavailable', 'prepaid balances are not enabled on this deployment');
		}
		return respondError(res, err.status || 500, err.code || 'withdraw_failed', err);
	}
});
