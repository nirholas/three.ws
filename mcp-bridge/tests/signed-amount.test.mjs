// The spending caps must count the amount that is really signed.
//
// Runs 402 offers through the client buildBuyerAxios() wires up, with the real
// @x402 schemes and throwaway keys, then reads the amount back out of the
// signed payload. Solana RPC is answered by a fake fetch, so nothing leaves the
// process. The module-level session total is shared by every test in this file,
// so the tests run in order and `spent` mirrors it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from '@solana/kit';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const PER_CALL_CAP = 100_000;
const TOTAL_CAP = 300_000;

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOLANA_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
// Valid addresses that nobody pays: the wrapped-SOL and devnet USDC mints.
const SOLANA_PAYEE = 'So11111111111111111111111111111111111111112';
const SOLANA_FEE_PAYER = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

function throwawaySvmKey() {
	const { d, x } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
	return JSON.stringify([...Buffer.from(d, 'base64url'), ...Buffer.from(x, 'base64url')]);
}

for (const k of Object.keys(process.env)) if (k.startsWith('MCP_BRIDGE_')) delete process.env[k];
process.env.MCP_BRIDGE_SVM_PRIVATE_KEY = throwawaySvmKey();
process.env.MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC = String(PER_CALL_CAP);
process.env.MCP_BRIDGE_MAX_TOTAL_ATOMIC = String(TOTAL_CAP);

// Fake Solana RPC: a 6-decimal SPL mint and a fixed blockhash.
const mint = Buffer.alloc(82);
mint[44] = 6; // decimals
mint[45] = 1; // initialized
const RPC_RESULTS = {
	getAccountInfo: {
		data: [mint.toString('base64'), 'base64'],
		executable: false,
		lamports: 1,
		owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
		rentEpoch: 0,
		space: 82,
	},
	getLatestBlockhash: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 1 },
};
globalThis.fetch = async (_url, init) => {
	const { id, method } = JSON.parse(init.body);
	assert.ok(RPC_RESULTS[method], `unexpected RPC call: ${method}`);
	return Response.json({
		jsonrpc: '2.0',
		id,
		result: { context: { slot: 1 }, value: RPC_RESULTS[method] },
	});
};

const { buildBuyerAxios, buildSpendingCapHook } = await import('../src/x402-axios-client.js');
const { client } = await buildBuyerAxios();
client.register('eip155:*', new ExactEvmScheme(privateKeyToAccount(generatePrivateKey())));
let spent = 0;

const RESOURCE = 'https://vendor.example/quote';

const offerV1 = (price) => ({
	x402Version: 1,
	accepts: [
		{
			scheme: 'exact',
			network: 'solana',
			asset: SOLANA_USDC,
			payTo: SOLANA_PAYEE,
			resource: RESOURCE,
			description: '',
			maxTimeoutSeconds: 60,
			extra: { feePayer: SOLANA_FEE_PAYER },
			...price,
		},
	],
});

const offerV2 = (price, network = 'eip155:8453') => ({
	x402Version: 2,
	resource: { url: RESOURCE },
	accepts: [
		{
			scheme: 'exact',
			network,
			maxTimeoutSeconds: 60,
			...(network === SOLANA_MAINNET
				? { asset: SOLANA_USDC, payTo: SOLANA_PAYEE, extra: { feePayer: SOLANA_FEE_PAYER } }
				: { asset: BASE_USDC, payTo: `0x${'b'.repeat(40)}`, extra: { name: 'USD Coin', version: '2' } }),
			...price,
		},
	],
});

function signedAmount({ payload }) {
	if (payload.authorization) return Number(payload.authorization.value);
	const { messageBytes } = getTransactionDecoder().decode(Buffer.from(payload.transaction, 'base64'));
	const { instructions } = getCompiledTransactionMessageDecoder().decode(messageBytes);
	// SPL TransferChecked: tag 12, u64 LE amount, u8 decimals.
	const transfer = instructions.find((ix) => ix.data?.length === 10 && ix.data[0] === 12);
	return Number(Buffer.from(transfer.data).readBigUInt64LE(1));
}

const hookVerdict = (offer) =>
	buildSpendingCapHook()({ paymentRequired: offer, selectedRequirements: offer.accepts[0] });

test('the signed amount is the field each protocol version pays from', async () => {
	const offers = [
		[offerV1({ maxAmountRequired: '1000' }), 1000],
		[offerV1({ maxAmountRequired: '1100', amount: '1100' }), 1100],
		[offerV2({ amount: '1200' }), 1200],
		[offerV2({ amount: '1300', maxAmountRequired: '1300' }), 1300],
		[offerV2({ amount: '1400' }, SOLANA_MAINNET), 1400],
	];
	for (const [offer, expected] of offers) {
		assert.equal(signedAmount(await client.createPaymentPayload(offer)), expected);
		spent += expected;
	}
});

test('offers whose two price fields disagree are never signed', async () => {
	const offers = [
		offerV1({ maxAmountRequired: '900000', amount: '1' }),
		offerV1({ maxAmountRequired: '1', amount: '900000' }),
		offerV1({ maxAmountRequired: '1000', amount: 'free' }),
		offerV2({ amount: '900000', maxAmountRequired: '1' }),
		offerV2({ amount: '1', maxAmountRequired: '900000' }),
	];
	for (const offer of offers) {
		await assert.rejects(
			client.createPaymentPayload(offer),
			/payment refused: price fields conflict/,
			JSON.stringify(offer.accepts[0]),
		);
	}
});

test('a price only in the field the version does not pay from is refused', async () => {
	for (const offer of [offerV1({ amount: '1000' }), offerV2({ maxAmountRequired: '1000' })]) {
		const verdict = await hookVerdict(offer);
		assert.equal(verdict?.abort, true);
		assert.match(verdict.reason, /not a positive whole number/);
	}
});

test('negative, zero, non-integer and missing prices are refused', async () => {
	const bad = ['-1', '-1000000000', '0', '000', '1.5', '1e3', '0x10', ' 5', '', 'abc', -5, 0, 1.5, 1e21, true, ['5'], {}, null, undefined];
	for (const value of bad) {
		for (const offer of [offerV1({ maxAmountRequired: value }), offerV2({ amount: value })]) {
			const verdict = await hookVerdict(offer);
			assert.equal(verdict?.abort, true, `v${offer.x402Version} price ${JSON.stringify(value)}`);
			assert.match(verdict.reason, /payment refused: .*not a positive whole number/);
		}
	}
});

test('a refused negative price leaves the session ceiling where it was', async () => {
	await assert.rejects(client.createPaymentPayload(offerV2({ amount: '-1000000000' })), /payment refused/);
	await assert.rejects(
		client.createPaymentPayload(offerV1({ maxAmountRequired: '-1000000000' })),
		/payment refused/,
	);

	while (spent < TOTAL_CAP) {
		const amount = Math.min(PER_CALL_CAP, TOTAL_CAP - spent);
		await client.createPaymentPayload(offerV2({ amount: String(amount) }));
		spent += amount;
	}
	await assert.rejects(
		client.createPaymentPayload(offerV2({ amount: '1' })),
		new RegExp(`would exceed session spend cap .*already spent ${TOTAL_CAP}`),
	);
});
