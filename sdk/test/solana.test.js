/**
 * Solana helpers: where the API calls go, and attestations without a global
 * Buffer. The wallet, the API and the RPC node are fakes; the attestation
 * wallet declines after it has serialized the transaction, so nothing is sent.
 */

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	confirmSolanaPayment,
	registerSolanaAgent,
	startSolanaCheckout,
} from '../src/solana.js';

const originalFetch = globalThis.fetch;
let requests;
let signAndSendTransaction;

// A plain object, because Node's own Response needs the global Buffer.
const answer = (data) => ({
	ok: true,
	status: 200,
	json: async () => data,
	text: async () => JSON.stringify(data),
});
globalThis.fetch = async (url, { body }) => {
	const request = JSON.parse(body);
	requests.push(String(url));
	if (request.method === 'getLatestBlockhash') {
		const value = { blockhash: BLOCKHASH, lastValidBlockHeight: 1 };
		return answer({ jsonrpc: '2.0', id: request.id, result: { context: { slot: 1 }, value } });
	}
	return answer({ tx_base64: btoa('tx'), asset_pubkey: 'asset' });
};
// web3.js keeps the fetch it finds when it is loaded, so it is loaded after the fake.
const { Keypair, Transaction } = await import('@solana/web3.js');
const BLOCKHASH = Keypair.generate().publicKey.toBase58();
const { publicKey } = Keypair.generate();

beforeEach(() => {
	requests = [];
	signAndSendTransaction = async () => ({ signature: 'sig' });
	const solana = {
		isPhantom: true,
		publicKey,
		connect: async () => ({ publicKey }),
		signAndSendTransaction: (tx) => signAndSendTransaction(tx),
	};
	globalThis.window = { phantom: { solana } };
});
after(() => {
	delete globalThis.window;
	globalThis.fetch = originalFetch;
});

const PATHS = [
	'/api/agents/solana-register-prep',
	'/api/agents/solana-register-confirm',
	'/api/payments/solana/checkout',
	'/api/payments/solana/confirm',
];

async function callApi(opts) {
	await registerSolanaAgent({ name: 'A', ...opts });
	await startSolanaCheckout({ plan: 'pro', ...opts });
	await confirmSolanaPayment({ intentId: 'i', txSignature: 's', ...opts });
}

test('the API calls stay on the page origin by default', async () => {
	await callApi();
	assert.deepEqual(requests, PATHS);
});

test('baseUrl sends the API calls to another origin', async () => {
	await callApi({ baseUrl: 'https://api.example/' });
	assert.deepEqual(requests, PATHS.map((path) => `https://api.example${path}`));
});

test('an attestation is built without a global Buffer', async () => {
	const { attestFeedback } = await import('../src/solana-attestations.js');
	const agentAsset = Keypair.generate().publicKey;
	let wire;
	signAndSendTransaction = async (tx) => {
		wire = tx.serialize({ requireAllSignatures: false });
		throw new Error('declined');
	};

	const { Buffer } = globalThis;
	delete globalThis.Buffer;
	try {
		await assert.rejects(
			attestFeedback({ agentAsset: agentAsset.toBase58(), score: 5, taskId: 'tâche' }),
			/declined/,
		);
	} finally {
		globalThis.Buffer = Buffer;
	}

	assert.deepEqual(requests, ['https://api.devnet.solana.com'], 'answered by the fake');
	const [carrier, memo] = Transaction.from(wire).instructions;
	assert.ok(carrier.keys[0].pubkey.equals(agentAsset));
	assert.equal(memo.programId.toBase58(), 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
	const payload = JSON.parse(memo.data.toString('utf8'));
	assert.equal(payload.kind, 'threews.feedback.v1');
	assert.equal(payload.agent, agentAsset.toBase58());
	assert.equal(payload.task_id, 'tâche');
});
