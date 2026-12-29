// Builds a single axios instance wrapped with the @x402 client.
//
// Registers, in order of priority:
//   - eip155:* → BatchSettlementEvmScheme  (only with MCP_BRIDGE_ENABLE_BATCH=1:
//                                           cheaper per call, but it deposits
//                                           funds into a channel up front)
//   - eip155:* → ExactEvmScheme            (used when a server doesn't advertise
//                                           batch-settlement for the network)
//   - solana:* and the v1 Solana network strings (`solana`, `solana-devnet`,
//     `solana-testnet`) → ExactSvmScheme / ExactSvmSchemeV1, both registered in
//     one call by registerExactSvmScheme(). Many x402 sellers still speak v1;
//     the core client prefers the v2 `PAYMENT-REQUIRED` header over a v1 body
//     whenever a seller offers both.
//
// The @x402 core client picks scheme-per-network based on what the 402
// response advertises in `accepts[].scheme`, so registering both EVM schemes
// against the same wildcard is correct: the scheme whose name matches the
// server's selected accept wins.
//
// Spend controls: `onBeforePaymentCreation` aborts payload creation when any
// of these is violated:
//   - price:     the field the scheme signs, `amount` (v2) or
//                `maxAmountRequired` (v1), is not a positive whole number, or
//                the other field is also present with a different value
//   - per-call:  that price exceeds MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC
//                (default 100_000 = $0.10)
//   - session:   cumulative atomic spent this process would exceed
//                MCP_BRIDGE_MAX_TOTAL_ATOMIC (default 1_000_000 = $1.00)
//   - asset:     selected token is not USDC (see KNOWN_USDC) and not listed in
//                MCP_BRIDGE_ALLOWED_ASSETS. The caps count 6-decimal USDC units,
//                so they mean nothing for a token with another price or decimals.
//   - payee:     selected `payTo` not in MCP_BRIDGE_ALLOWED_PAYTO (when set)
// The session accumulator increments when a payment is approved, just before it
// is signed, and never goes down.
//
// Channel storage: `FileClientChannelStorage` persists voucher + cumulative
// amount per channel under `~/.x402-mcp-bridge/channels/client/`. Restart-safe.

import axios from 'axios';
import { createGuardedAgents } from './url-guard.js';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { wrapAxiosWithPayment } from '@x402/axios';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { BatchSettlementEvmScheme } from '@x402/evm/batch-settlement/client';
// @x402/evm >= 2.14 moved the Node file-backed storage to its own subpath so
// the main client entry stays runtime-agnostic.
import { FileClientChannelStorage } from '@x402/evm/batch-settlement/client/file-storage';
import { registerExactSvmScheme } from '@x402/svm/exact/client';

import { getEvmSigner, getSvmSigner } from './signers.js';
import { getChannelsDirectory } from './storage.js';
import { maxPriceAtomic, parsePriceAtomic } from './url-guard.js';

const DEFAULT_DEPOSIT_MULTIPLIER = 5;
const DEFAULT_MAX_DEPOSIT_ATOMIC = 5_000_000n; // $5.00 USDC cap on a single deposit
const DEFAULT_MAX_TOTAL_ATOMIC = 1_000_000n; // $1.00 USDC cumulative session ceiling

function maxTotalAtomic() {
	const raw = process.env.MCP_BRIDGE_MAX_TOTAL_ATOMIC;
	if (!raw) return DEFAULT_MAX_TOTAL_ATOMIC;
	const v = BigInt(raw);
	if (v < 0n) throw new Error('MCP_BRIDGE_MAX_TOTAL_ATOMIC must be non-negative');
	return v;
}

// Circle's native USDC on the networks this bridge supports.
const KNOWN_USDC = [
	'0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // Ethereum
	'0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // Base
	'0x036CbD53842c5426634e7929541eC2318f3dCF7e', // Base Sepolia
	'0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', // Polygon
	'0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // Arbitrum
	'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // Solana
	'4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', // Solana devnet
];

// EVM addresses are case-insensitive, Solana addresses are not.
const normalizeAsset = (a) => (/^0x/i.test(a) ? a.toLowerCase() : a);

function allowedAssets() {
	const extra = (process.env.MCP_BRIDGE_ALLOWED_ASSETS || '').split(',').map((a) => a.trim()).filter(Boolean);
	return new Set([...KNOWN_USDC, ...extra].map(normalizeAsset));
}

function allowedPayTo() {
	const raw = process.env.MCP_BRIDGE_ALLOWED_PAYTO;
	if (!raw || !raw.trim()) return null;
	return new Set(
		raw
			.split(',')
			.map((a) => a.trim().toLowerCase())
			.filter(Boolean),
	);
}

// The price the scheme will sign: v1 schemes pay `maxAmountRequired`, v2 schemes
// pay `amount`. Without a protocol version, the fields present decide.
function readSignedPrice(paymentRequired, requirements) {
	const { amount, maxAmountRequired } = requirements ?? {};
	const version = paymentRequired?.x402Version ?? (amount == null ? 1 : 2);
	const [signed, other] = version === 1 ? [maxAmountRequired, amount] : [amount, maxAmountRequired];
	const price = parsePriceAtomic(signed);
	// The reasons reach the model, so they never quote the seller's raw value.
	if (price === null) {
		const field = version === 1 ? 'maxAmountRequired' : 'amount';
		return { problem: `price (${field}) is not a positive whole number of atomic units` };
	}
	if (other != null && parsePriceAtomic(other) !== price) {
		return { problem: 'price fields conflict: amount and maxAmountRequired differ' };
	}
	return { price };
}

// Cumulative atomic spend across all payments approved in this process. It only
// ever goes up, and resets only on restart. The session ceiling guards against a
// compromised/looping LLM draining the signer one sub-cap call at a time.
let sessionSpentAtomic = 0n;

function maxDepositAtomic() {
	const raw = process.env.MCP_BRIDGE_MAX_DEPOSIT_ATOMIC;
	if (!raw) return DEFAULT_MAX_DEPOSIT_ATOMIC;
	return BigInt(raw);
}

function depositMultiplier() {
	const raw = process.env.MCP_BRIDGE_BATCH_DEPOSIT_MULTIPLIER;
	if (!raw) return DEFAULT_DEPOSIT_MULTIPLIER;
	const v = Number(raw);
	if (!Number.isFinite(v) || v < 1) {
		throw new Error('MCP_BRIDGE_BATCH_DEPOSIT_MULTIPLIER must be a number >= 1');
	}
	return v;
}

// Exported for direct testing: the hook is pure decision logic over env-derived
// caps plus the module-level session accumulator.
export function buildSpendingCapHook() {
	const perCallCap = maxPriceAtomic();
	const totalCap = maxTotalAtomic();
	const payToAllow = allowedPayTo();
	const assetAllow = allowedAssets();
	return async ({ paymentRequired, selectedRequirements }) => {
		const network = selectedRequirements?.network;
		const asset = selectedRequirements?.asset;
		const payTo = selectedRequirements?.payTo;

		// 0. Only USDC, because the caps below are counted in USDC units.
		if (!asset || !assetAllow.has(normalizeAsset(String(asset)))) {
			return {
				abort: true,
				reason: `payment refused: asset ${asset} is not USDC (set MCP_BRIDGE_ALLOWED_ASSETS to allow it) — network=${network}`,
			};
		}

		// 1. Per-call amount cap, on the amount that will be signed.
		const { price: amount, problem } = readSignedPrice(paymentRequired, selectedRequirements);
		if (problem) {
			return {
				abort: true,
				reason: `payment refused: ${problem} — network=${network}, asset=${asset}`,
			};
		}
		if (amount > perCallCap) {
			return {
				abort: true,
				reason: `payment refused: selected accept amount ${amount} exceeds per-call cap ${perCallCap} (set MCP_BRIDGE_MAX_PRICE_PER_CALL_ATOMIC to override) — network=${network}, asset=${asset}`,
			};
		}

		// 2. Payee allowlist — reject any payTo not explicitly trusted.
		if (payToAllow) {
			const normalized = String(payTo ?? '').toLowerCase();
			if (!normalized || !payToAllow.has(normalized)) {
				return {
					abort: true,
					reason: `payment refused: payee "${payTo}" is not in MCP_BRIDGE_ALLOWED_PAYTO allowlist — network=${network}`,
				};
			}
		}

		// 3. Cumulative session ceiling. Keep the check and the increment free of
		// any await between them, so two concurrent calls can't both pass the check
		// and jointly overshoot the cap.
		const nextTotal = sessionSpentAtomic + amount;
		if (nextTotal > totalCap) {
			return {
				abort: true,
				reason: `payment refused: would exceed session spend cap (would reach ${nextTotal} > ${totalCap}; already spent ${sessionSpentAtomic}). Set MCP_BRIDGE_MAX_TOTAL_ATOMIC to raise it.`,
			};
		}
		sessionSpentAtomic = nextTotal;
		return undefined;
	};
}

function buildDepositStrategy() {
	const cap = maxDepositAtomic();
	return ({ depositAmount }) => {
		const amt = BigInt(depositAmount);
		if (amt > cap) return cap.toString();
		return undefined;
	};
}

let cachedAxios;

export async function buildBuyerAxios() {
	if (cachedAxios) return cachedAxios;

	const client = new x402Client();
	client.onBeforePaymentCreation(buildSpendingCapHook());

	const evmSigner = getEvmSigner();
	if (evmSigner) {
		// Off by default: a channel deposit can be larger than the session cap and
		// stays in the channel until it is refunded. When on, it wins over
		// ExactEvmScheme for servers that advertise scheme="batch-settlement".
		if (process.env.MCP_BRIDGE_ENABLE_BATCH === '1') {
			const batchScheme = new BatchSettlementEvmScheme(evmSigner, {
				storage: new FileClientChannelStorage({ directory: getChannelsDirectory() }),
				depositPolicy: { depositMultiplier: depositMultiplier() },
				depositStrategy: buildDepositStrategy(),
			});
			client.register('eip155:*', batchScheme);
		}
		client.register('eip155:*', new ExactEvmScheme(evmSigner));
	}

	const svmSigner = await getSvmSigner();
	if (svmSigner) {
		registerExactSvmScheme(client, { signer: svmSigner });
	}

	if (!evmSigner && !svmSigner) {
		throw new Error(
			'No payment signers configured. Set MCP_BRIDGE_EVM_PRIVATE_KEY and/or MCP_BRIDGE_SVM_PRIVATE_KEY before starting the bridge.',
		);
	}

	const httpClient = new x402HTTPClient(client);
	const api = wrapAxiosWithPayment(
		axios.create({
			timeout: 60_000,
			// Surface 4xx/5xx as rejections so the bridge returns errors to the LLM
			// instead of silently producing a "success" tool result with an error body.
			validateStatus: (s) => s >= 200 && s < 300,
			// SSRF: never follow redirects. assertPayableUrl validates the request
			// URL, but a public host can 3xx-redirect to an internal target
			// (169.254.169.254, localhost, RFC1918) that bypasses that check. With
			// maxRedirects:0 a 3xx surfaces as an error instead of being chased.
			maxRedirects: 0,
			// SSRF: re-validate DNS answers at connect time (rebinding TOCTOU).
			...createGuardedAgents(),
		}),
		client,
	);

	cachedAxios = { api, client, httpClient };
	return cachedAxios;
}

export function extractReceipt(httpClient, response) {
	if (!response || !response.headers) return undefined;
	const getHeader = (name) => response.headers[name] ?? response.headers[name.toLowerCase()];
	try {
		return httpClient.getPaymentSettleResponse(getHeader);
	} catch {
		return undefined;
	}
}
