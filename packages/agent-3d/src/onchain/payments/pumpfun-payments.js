/**
 * PumpfunPaymentsAdapter — frontend facade for the Pump.fun agent-payments-sdk.
 *
 * Two responsibilities:
 *   • Owner side: enableForAgent() — one-time, registers the agent's token to
 *     accept payments. Backend builds the create tx; user signs in Phantom.
 *   • Payer side: payAgent() — creates an invoice intent, builds the
 *     accept-payment tx, user signs and submits.
 *
 * Same prep/sign/submit/confirm shape as the deploy and launch flows. We
 * never trust the wallet's RPC for cluster correctness — Connection is built
 * from the cluster recorded on the agent's payments config.
 */

import { Connection, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAdapter as getWalletAdapter } from '../adapters/index.js';
import { checkTransaction, sendSigned, waitForFinalStatus, withTimeout } from '../../shared/solana-tx-status.js';

// Route through our same-origin proxy. The public mainnet RPC returns 403 to
// most browser origins; the proxy forwards from
// the server. Absolute URL because Connection() derives a WS URL.
const RPC_ORIGIN =
	typeof window !== 'undefined' && window.location?.origin
		? window.location.origin
		: 'https://three.ws';
const SOLANA_RPC = {
	mainnet: `${RPC_ORIGIN}/api/solana-rpc`,
	devnet: `${RPC_ORIGIN}/api/solana-rpc?net=devnet`,
};

function decodeTx(b64) {
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	try {
		return VersionedTransaction.deserialize(bytes);
	} catch {
		return Transaction.from(bytes);
	}
}

// How long to wait for the server check. Its answer can still be asked for later.
const PAY_CONFIRM_TIMEOUT_MS = 30_000;

async function waitForConfirmation(conn, sig) {
	const status = await waitForFinalStatus(conn, sig);
	if (!status) throw txError('Confirmation timed out. The transaction may have gone through.', 'TX_TIMEOUT', sig);
	if (status.err) throw txError(`Tx failed: ${JSON.stringify(status.err)}`, 'TX_FAILED', sig);
}

/** An error about a transaction that was already sent. Always names its signature. */
function txError(message, code, signature) {
	return Object.assign(new Error(message), { code, signature, mayHaveLanded: code === 'TX_TIMEOUT' });
}

// Codes that settle a sent payment as "no funds moved, and none will".
const NOT_PAID = new Set(['TX_FAILED', 'TX_EXPIRED']);

/**
 * Mark an error raised after a payment was sent. Unless the payment is known to
 * have failed, the caller gets what checkPayment() needs to settle it. Once the
 * payment was seen on chain, no code in a server reply can make it unpaid.
 */
function afterSend(err, payment) {
	if (!payment.confirmed && NOT_PAID.has(err.code)) return err;
	return Object.assign(err, { signature: payment.signature, mayHaveLanded: true, payment });
}

export class PumpfunPaymentsAdapter {
	get provider() {
		return 'pumpfun';
	}

	/**
	 * Owner-side: register the agent's token to accept payments.
	 * Pre: agent.token.mint must exist; caller must own the agent.
	 */
	async enableForAgent({ agent, onProgress = () => {} }) {
		if (!agent?.token?.mint && !agent?.meta?.token?.mint) {
			const e = new Error('Launch the agent token first.');
			e.code = 'PRECONDITION_FAILED';
			throw e;
		}
		const cluster = agent.token?.cluster || agent.meta?.token?.cluster || 'mainnet';
		const wallet = getWalletAdapter('solana');
		if (!wallet.isAvailable()) {
			const e = new Error('No Solana wallet detected.');
			e.code = 'NO_PROVIDER';
			e.installUrl = wallet.installUrl();
			throw e;
		}

		onProgress('connect');
		const { address } = await wallet.connect({ ensureLinked: true, cluster });

		onProgress('prep');
		const prepResp = await fetch('/api/agents/payments/create-prep', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ agent_id: agent.id, wallet_address: address, cluster }),
		});
		if (!prepResp.ok) throw await asError(prepResp, 'create-prep');
		const prep = await prepResp.json();

		onProgress('sign');
		const provider =
			window.phantom?.solana || window.solana || window.backpack?.solana || window.solflare;
		const signed = await provider.signTransaction(decodeTx(prep.tx_base64));

		onProgress('submit');
		const conn = new Connection(SOLANA_RPC[cluster], 'confirmed');
		const sig = await conn.sendRawTransaction(signed.serialize(), {
			preflightCommitment: 'confirmed',
		});
		await waitForConfirmation(conn, sig);

		onProgress('confirm');
		const confirmResp = await fetch('/api/agents/payments/create-confirm', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				prep_id: prep.prep_id,
				tx_signature: sig,
				wallet_address: address,
			}),
		});
		if (!confirmResp.ok) throw await asError(confirmResp, 'create-confirm');
		return await confirmResp.json();
	}

	/**
	 * Payer-side: pay an agent. Caller need not own the agent.
	 *
	 * An error with `mayHaveLanded: true` was raised after the payment was sent
	 * (a confirmation timeout, or a server check that failed or did not answer). A
	 * lost reply to the send itself counts as sent. The error carries `signature` and
	 * `payment`. Pass `payment` to checkPayment(); calling payAgent() again could pay
	 * twice.
	 * @param {{ agent: object, currencyMint: string, amount: string, memo?: string, onProgress?: Function }} opts
	 */
	async payAgent({ agent, currencyMint, amount, memo, onProgress = () => {} }) {
		if (!agent?.payments?.configured && !agent?.meta?.payments?.configured) {
			const e = new Error('This agent has not enabled payments.');
			e.code = 'PRECONDITION_FAILED';
			throw e;
		}
		const cluster =
			agent.payments?.cluster || agent.meta?.payments?.cluster || 'mainnet';

		const wallet = getWalletAdapter('solana');
		if (!wallet.isAvailable()) {
			const e = new Error('No Solana wallet detected.');
			e.code = 'NO_PROVIDER';
			e.installUrl = wallet.installUrl();
			throw e;
		}

		onProgress('connect');
		const { address } = await wallet.connect({ ensureLinked: true, cluster });

		onProgress('prep');
		const prepResp = await fetch('/api/agents/payments/pay-prep', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				agent_id: agent.id,
				currency_mint: currencyMint,
				amount: String(amount),
				memo,
				wallet_address: address,
				cluster,
			}),
		});
		if (!prepResp.ok) throw await asError(prepResp, 'pay-prep');
		const prep = await prepResp.json();

		onProgress('sign');
		const provider =
			window.phantom?.solana || window.solana || window.backpack?.solana || window.solflare;
		const signed = await provider.signTransaction(decodeTx(prep.tx_base64));

		onProgress('submit');
		const conn = new Connection(SOLANA_RPC[cluster], 'confirmed');
		const sig = await sendSigned(conn, signed, {
			preflightCommitment: 'confirmed',
		});
		const payment = {
			intentId: prep.intent_id,
			signature: sig,
			address,
			cluster,
			blockhash: signed.message?.recentBlockhash ?? signed.recentBlockhash,
		};
		try {
			await waitForConfirmation(conn, sig);
			return await this.#confirmPayment(payment, onProgress);
		} catch (err) {
			throw afterSend(err, payment);
		}
	}

	/**
	 * Settle a payment that payAgent() sent but could not finish. Never sends a
	 * transaction. Resolves like payAgent() when the payment landed. Rejects without
	 * `payment` (code TX_FAILED or TX_EXPIRED) when it did not and never will, so
	 * paying again is safe. Any other error keeps `mayHaveLanded: true` and
	 * `payment`; go by those, as its `code` may come from the server.
	 * @param {{ payment: object, onProgress?: Function }} opts  `payment` from the payAgent() error.
	 */
	async checkPayment({ payment, onProgress = () => {} }) {
		const { signature, cluster } = payment;
		try {
			const conn = new Connection(SOLANA_RPC[cluster], 'confirmed');
			const result = payment.confirmed ? 'confirmed' : await checkTransaction(conn, payment);
			if (result === 'failed') throw txError('The payment failed on-chain.', 'TX_FAILED', signature);
			if (result === 'expired') throw txError('The payment did not go through.', 'TX_EXPIRED', signature);
			if (result === 'pending') {
				throw txError('The payment is still not confirmed. It may have gone through.', 'TX_TIMEOUT', signature);
			}
			return await this.#confirmPayment(payment, onProgress);
		} catch (err) {
			throw afterSend(err, payment);
		}
	}

	async #confirmPayment(payment, onProgress) {
		// Seen on chain. If the server check fails, a later checkPayment() repeats only
		// that check: a node that lacks the transaction must not make it look unpaid.
		payment.confirmed = true;
		const { intentId, signature, address } = payment;
		onProgress('confirm');
		const request = async () => {
			const confirmResp = await fetch('/api/agents/payments/pay-confirm', {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					intent_id: intentId,
					tx_signature: signature,
					wallet_address: address,
				}),
			});
			if (!confirmResp.ok) throw await asError(confirmResp, 'pay-confirm');
			return await confirmResp.json();
		};
		const confirmed = await withTimeout(request(), PAY_CONFIRM_TIMEOUT_MS, 'The payment check timed out.');
		return { ...confirmed, txSignature: signature, intentId };
	}
}

async function asError(resp, where) {
	const data = await resp.json().catch(() => ({}));
	const err = new Error(data.error_description || `${where} returned ${resp.status}`);
	err.status = resp.status;
	err.code = data.error;
	return err;
}
