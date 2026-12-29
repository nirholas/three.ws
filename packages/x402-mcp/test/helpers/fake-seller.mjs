// Offline stand-ins for a paid endpoint and the Solana RPC. The real @x402
// client signs against them, so a test can read back the transfer that was
// actually signed. Any request to another host throws: nothing leaves the
// machine and no signature is ever broadcast.
import { generateKeyPairSync } from 'node:crypto';

import bs58 from 'bs58';
import { getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from '@solana/kit';

export const USDC_SOL = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT_SOL = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
export const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const SELLER_URL = 'https://seller.invalid/x';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TRANSFER_CHECKED = 12;

/** A fresh throwaway key; it never holds funds. */
export function throwawaySecret() {
	const { privateKey, publicKey } = generateKeyPairSync('ed25519');
	const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url');
	const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
	return bs58.encode(Buffer.concat([seed, pub]));
}

const randomAddress = () => bs58.encode(generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));
const PAY_TO = randomAddress();
const FEE_PAYER = randomAddress();

/** One v2 `accepts[]` entry. `extra` and any other field can be overridden. */
export function accept({ asset = USDC_SOL, amount = '10000', extra = {}, ...rest } = {}) {
	return {
		scheme: 'exact',
		network: SOLANA,
		asset,
		amount,
		payTo: PAY_TO,
		maxTimeoutSeconds: 60,
		extra: { feePayer: FEE_PAYER, ...extra },
		...rest,
	};
}

/** A v2 402: the offer in the PAYMENT-REQUIRED header, and in the body unless one is given. */
export function offerV2(accepts, body) {
	const challenge = { x402Version: 2, resource: { url: SELLER_URL }, accepts };
	return new Response(JSON.stringify(body ?? challenge), {
		status: 402,
		headers: {
			'content-type': 'application/json',
			'payment-required': Buffer.from(JSON.stringify(challenge)).toString('base64'),
		},
	});
}

/** A v1 402: the offer in the body only. */
export function offerV1(accepts) {
	return Response.json({ x402Version: 1, accepts }, { status: 402 });
}

function rpcResult(method) {
	const context = { slot: 1 };
	if (method === 'getLatestBlockhash') return { context, value: { blockhash: randomAddress(), lastValidBlockHeight: 100 } };
	if (method === 'getAccountInfo') {
		const mint = Buffer.alloc(82);
		mint[44] = 6; // decimals
		mint[45] = 1; // initialized
		return {
			context,
			value: { data: [mint.toString('base64'), 'base64'], executable: false, lamports: 1, owner: TOKEN_PROGRAM, rentEpoch: 0, space: 82 },
		};
	}
	throw new Error(`unexpected RPC method ${method}`);
}

function signedTransfer(header) {
	const payment = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
	const tx = getTransactionDecoder().decode(getBase64Encoder().encode(payment.payload.transaction));
	const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
	const ix = message.instructions.find((i) => i.data?.[0] === TRANSFER_CHECKED && i.accountIndices?.length >= 4);
	return {
		mint: String(message.staticAccounts[ix.accountIndices[1]]),
		amount: Buffer.from(ix.data).readBigUInt64LE(1),
	};
}

/**
 * Install a fetch that serves `quotes` in order (the last one repeats) to unpaid
 * requests and accepts any signed one.
 * @returns {{ signed: {mint: string, amount: bigint}[], unpaid: number, restore(): void }}
 */
export function installSeller(...quotes) {
	const original = globalThis.fetch;
	const seller = { signed: [], unpaid: 0, restore: () => (globalThis.fetch = original) };
	globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		const { hostname } = new URL(request.url);
		if (hostname === 'api.mainnet-beta.solana.com') {
			const { id, method } = await request.json();
			return Response.json({ jsonrpc: '2.0', id, result: rpcResult(method) });
		}
		if (hostname !== new URL(SELLER_URL).hostname) throw new Error(`unexpected request to ${hostname}`);
		const header = request.headers.get('payment-signature') || request.headers.get('x-payment');
		if (header) {
			seller.signed.push(signedTransfer(header));
			return Response.json({ data: 'paid result' });
		}
		const quote = quotes[Math.min(seller.unpaid, quotes.length - 1)];
		seller.unpaid += 1;
		return quote();
	};
	return seller;
}
