// A test-controlled `batch-settlement` facilitator for Solana.
//
// The real @x402/svm batch-settlement facilitator needs a live cluster with the
// payment-channels program deployed. This stand-in keeps every cryptographic
// check REAL and replaces only the chain with an in-memory ledger the test can
// read:
//
//   verify  deposit: decodes the buyer's signed channel-open transaction (built
//           by the real @x402/svm batch client), checks the buyer's ed25519
//           signature over the compiled message, the fee payer, the program,
//           that the deposit amount is encoded in the program instruction, and
//           the first voucher's ed25519 signature.
//           voucher / refund: checks the voucher signature against the
//           channel's payer authorizer and reports the on-chain snapshot.
//   settle  deposit: escrows the deposit (one transaction).
//           claim: one transaction for the whole batch; every voucher is
//           re-verified, may not exceed the deposit and never lowers the
//           claimed watermark.
//           settle: pays the claimed-but-unpaid amount to the receiver.
//           refund: claims the final voucher, pays the receiver, returns the
//           rest of the deposit to the buyer and closes the channel.
//           seal: finalizes a closing channel at its newest voucher.
//
// The voucher byte layout is rebuilt here independently of the package, so a
// drift in what the client signs fails the test instead of passing silently.
//
// `startLocalSolanaRpc()` answers the three JSON-RPC calls the batch client
// makes before it opens a channel (getAccountInfo for the mint, getLatestBlockhash,
// getSlot) from a local HTTP port, with a synthetic SPL mint owned by the
// classic token program.

import { createServer } from 'node:http';

import {
	getAddressEncoder,
	getBase58Decoder,
	getBase58Encoder,
	getBase64Encoder,
	getCompiledTransactionMessageDecoder,
	getTransactionDecoder,
} from '@solana/kit';

export const PAYMENT_CHANNELS_PROGRAM = 'CHNLxYvVA28MJP9PrFuDXccuoGXAx7jBacfLEkahyGsX';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SCHEME = 'batch-settlement';

async function ed25519Verify({ publicKey, signature, message }) {
	const key = await crypto.subtle.importKey('raw', publicKey, 'Ed25519', false, ['verify']);
	return crypto.subtle.verify('Ed25519', key, signature, message);
}

// magic, version, channel id, u64 cumulative amount, i64 expiry: 50 bytes.
export function voucherBytes({ channelId, cumulativeAmount, expiresAt }) {
	const out = new Uint8Array(50);
	out[0] = 86;
	out[1] = 1;
	out.set(getBase58Encoder().encode(channelId), 2);
	const view = new DataView(out.buffer);
	view.setBigUint64(34, BigInt(cumulativeAmount), true);
	view.setBigInt64(42, BigInt(expiresAt), true);
	return out;
}

function containsU64LE(bytes, value) {
	const needle = new Uint8Array(8);
	new DataView(needle.buffer).setBigUint64(0, BigInt(value), true);
	outer: for (let i = 0; i + 8 <= bytes.length; i++) {
		for (let j = 0; j < 8; j++) if (bytes[i + j] !== needle[j]) continue outer;
		return true;
	}
	return false;
}

async function voucherSigned(voucher, signer) {
	try {
		return await ed25519Verify({
			publicKey: getAddressEncoder().encode(signer),
			signature: getBase58Encoder().encode(voucher.signature),
			message: voucherBytes({
				channelId: voucher.channelId,
				cumulativeAmount: BigInt(voucher.maxClaimableAmount),
				expiresAt: voucher.expiresAt ?? 0,
			}),
		});
	} catch {
		return false;
	}
}

export class BatchLocalFacilitator {
	constructor({ feePayerAddress, network }) {
		this.feePayerAddress = feePayerAddress;
		this.network = network;
		this.channels = new Map();
		this.transactions = [];
		this.seq = 0;
		this.readSettledWatermark = async (channelId) => this.channels.get(channelId)?.settled;
		this.readPayoutWatermark = async (channelId) => this.channels.get(channelId)?.paidOut;
	}

	async getSupported() {
		return {
			kinds: [
				{
					x402Version: 2,
					scheme: SCHEME,
					network: this.network,
					extra: {
						feePayer: this.feePayerAddress,
						transactionVersions: [0],
						maxClaimChannels: 4,
						maxSettleChannels: 4,
					},
				},
			],
			extensions: [],
			signers: { [this.network]: [this.feePayerAddress] },
		};
	}

	/** On-chain transactions this ledger has confirmed, by kind. */
	countTransactions(kind) {
		return kind ? this.transactions.filter((t) => t.kind === kind).length : this.transactions.length;
	}

	snapshot(channelId) {
		const c = this.channels.get(channelId);
		return {
			channelId,
			balance: c.deposit.toString(),
			totalClaimed: c.settled.toString(),
			withdrawRequestedAt: c.closeRequestedAt ?? 0,
		};
	}

	confirm(kind, detail) {
		const transaction = `LOCAL-${kind.toUpperCase()}-${++this.seq}`;
		this.transactions.push({ kind, transaction, ...detail });
		return transaction;
	}

	async channelIdOf(channelConfig) {
		const { deriveBatchChannelId } = await import('@x402/svm');
		return deriveBatchChannelId(channelConfig, this.feePayerAddress);
	}

	async checkDeposit(raw, requirements) {
		const cfg = raw.channelConfig;
		const tx = getTransactionDecoder().decode(getBase64Encoder().encode(raw.deposit.transaction));
		const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
		const accounts = message.staticAccounts.map(String);
		if (accounts[0] !== this.feePayerAddress) return 'invalid_batch_settlement_svm_fee_payer';
		if (!accounts.includes(PAYMENT_CHANNELS_PROGRAM)) return 'invalid_batch_settlement_svm_program';
		const sig = tx.signatures[cfg.payer];
		if (!sig) return 'invalid_batch_settlement_svm_missing_payer_signature';
		const signedByPayer = await ed25519Verify({
			publicKey: getAddressEncoder().encode(cfg.payer),
			signature: sig,
			message: tx.messageBytes,
		});
		if (!signedByPayer) return 'invalid_batch_settlement_svm_payer_signature';
		const programIx = message.instructions.find((ix) => accounts[ix.programAddressIndex] === PAYMENT_CHANNELS_PROGRAM);
		if (!programIx?.data || !containsU64LE(programIx.data, raw.deposit.amount)) {
			return 'invalid_batch_settlement_svm_deposit_mismatch';
		}
		if (cfg.receiver !== requirements.payTo || cfg.token !== requirements.asset) {
			return 'invalid_batch_settlement_svm_channel_state';
		}
		if (raw.voucher && !(await voucherSigned(raw.voucher, cfg.payerAuthorizer))) {
			return 'invalid_batch_settlement_svm_voucher_signature';
		}
		return null;
	}

	async verify(payload, requirements) {
		const raw = payload?.payload;
		const payer = raw?.channelConfig?.payer || '';
		const bad = (invalidReason) => ({ isValid: false, invalidReason, payer });
		if (payload?.accepted?.scheme !== SCHEME || requirements.scheme !== SCHEME) return bad('unsupported_scheme');
		const channelId = await this.channelIdOf(raw.channelConfig);
		if (raw.type === 'deposit') {
			const reason = await this.checkDeposit(raw, requirements);
			if (reason) return bad(reason);
			return { isValid: true, payer, extra: { channelId } };
		}
		const channel = this.channels.get(channelId);
		if (!channel) return bad('invalid_batch_settlement_svm_channel_not_found');
		if (channel.status === 'closed') return bad('invalid_batch_settlement_svm_channel_closed');
		if (!raw.voucher || !(await voucherSigned(raw.voucher, channel.payerAuthorizer))) {
			return bad('invalid_batch_settlement_svm_voucher_signature');
		}
		return { isValid: true, payer, extra: this.snapshot(channelId) };
	}

	fail(reason) {
		return { success: false, errorReason: reason, transaction: '', network: this.network, payer: '' };
	}

	async settle(payload, requirements) {
		const raw = payload?.payload;
		if (payload?.accepted?.scheme !== SCHEME) return this.fail('unsupported_scheme');
		switch (raw?.type) {
			case 'deposit':
				return this.settleDeposit(raw, requirements);
			case 'claim':
				return this.settleClaim(raw);
			case 'settle':
				return this.settleDistribute(raw);
			case 'refund':
				return this.settleRefund(raw);
			case 'seal':
				return this.settleSeal(raw);
			default:
				return this.fail('invalid_batch_settlement_svm_payload_type');
		}
	}

	async settleDeposit(raw, requirements) {
		const reason = await this.checkDeposit(raw, requirements);
		if (reason) return this.fail(reason);
		const channelId = await this.channelIdOf(raw.channelConfig);
		const amount = BigInt(raw.deposit.amount);
		const existing = this.channels.get(channelId);
		if (existing) {
			existing.deposit += amount;
		} else {
			this.channels.set(channelId, {
				payer: raw.channelConfig.payer,
				payerAuthorizer: raw.channelConfig.payerAuthorizer,
				receiver: raw.channelConfig.receiver,
				mint: raw.channelConfig.token,
				deposit: amount,
				settled: 0n,
				paidOut: 0n,
				refunded: 0n,
				status: 'open',
			});
		}
		const transaction = this.confirm(existing ? 'top_up' : 'open', { channelId, amount });
		return {
			success: true,
			payer: raw.channelConfig.payer,
			transaction,
			network: this.network,
			amount: amount.toString(),
			extra: { channelState: this.snapshot(channelId) },
		};
	}

	async settleClaim(raw) {
		const accepted = [];
		const updates = [];
		for (const claim of raw.claims || []) {
			const channel = this.channels.get(claim.channelId);
			if (!channel || channel.status !== 'open') return this.fail('invalid_batch_settlement_svm_channel_closing');
			if (!(await voucherSigned(claim.voucher, channel.payerAuthorizer))) {
				return this.fail('invalid_batch_settlement_svm_voucher_signature');
			}
			const cumulative = BigInt(claim.voucher.maxClaimableAmount);
			if (cumulative > channel.deposit) return this.fail('invalid_batch_settlement_svm_cumulative_exceeds_deposit');
			updates.push([channel, cumulative]);
			accepted.push({ channelId: claim.channelId, totalClaimed: (cumulative > channel.settled ? cumulative : channel.settled).toString() });
		}
		for (const [channel, cumulative] of updates) {
			if (cumulative > channel.settled) channel.settled = cumulative;
		}
		const transaction = this.confirm('claim', { channels: accepted.map((a) => a.channelId) });
		return { success: true, transaction, network: this.network, payer: '', amount: '', extra: { accepts: accepted } };
	}

	async settleDistribute(raw) {
		const ids = [];
		for (const { channelId } of raw.channels || []) {
			const channel = this.channels.get(channelId);
			if (!channel) return this.fail('invalid_batch_settlement_svm_channel_not_found');
			channel.paidOut = channel.settled;
			ids.push(channelId);
		}
		const transaction = this.confirm('distribute', { channels: ids });
		return { success: true, transaction, network: this.network, payer: '', amount: '', extra: { channels: ids } };
	}

	async settleRefund(raw) {
		const channelId = await this.channelIdOf(raw.channelConfig);
		const channel = this.channels.get(channelId);
		if (!channel || channel.status !== 'open') return this.fail('invalid_batch_settlement_svm_channel_closed');
		if (!raw.voucher || !(await voucherSigned(raw.voucher, channel.payerAuthorizer))) {
			return this.fail('invalid_batch_settlement_svm_voucher_signature');
		}
		const final = BigInt(raw.voucher.maxClaimableAmount);
		if (final > channel.deposit || final < channel.settled) return this.fail('invalid_batch_settlement_svm_close_state');
		channel.settled = final;
		channel.paidOut = final;
		channel.refunded = channel.deposit - final;
		channel.status = 'closed';
		const transaction = this.confirm('refund', { channelId, paid: final, refunded: channel.refunded });
		return {
			success: true,
			payer: channel.payer,
			transaction,
			network: this.network,
			amount: '',
			extra: { channelState: { ...this.snapshot(channelId), withdrawRequestedAt: 0 } },
		};
	}

	async settleSeal(raw) {
		const { channelId } = raw;
		const channel = this.channels.get(channelId);
		if (!channel) return this.fail('invalid_batch_settlement_svm_channel_not_found');
		if (!(await voucherSigned(raw.voucher, channel.payerAuthorizer))) {
			return this.fail('invalid_batch_settlement_svm_voucher_signature');
		}
		const final = BigInt(raw.voucher.maxClaimableAmount);
		if (final > channel.settled) channel.settled = final;
		channel.paidOut = channel.settled;
		channel.refunded = channel.deposit - channel.settled;
		channel.status = 'closed';
		const transaction = this.confirm('seal', { channelId, paid: channel.settled });
		return {
			success: true,
			payer: channel.payer,
			transaction,
			network: this.network,
			amount: channel.settled.toString(),
			extra: {
				channelState: { ...this.snapshot(channelId), withdrawRequestedAt: 0 },
				paidToReceiver: channel.settled.toString(),
			},
		};
	}
}

// An initialized 82-byte SPL mint account: no mint authority, zero supply,
// 6 decimals, no freeze authority.
function syntheticMintData() {
	const data = new Uint8Array(82);
	data[44] = 6;
	data[45] = 1;
	return Buffer.from(data).toString('base64');
}

/**
 * A local JSON-RPC endpoint for the batch client's pre-open reads. Resolves
 * `{ url, calls, close }`; `calls` records every method served.
 */
export async function startLocalSolanaRpc({ mints = [] } = {}) {
	const known = new Set(mints);
	const calls = [];
	const blockhash = getBase58Decoder().decode(crypto.getRandomValues(new Uint8Array(32)));
	let slot = 400_000;
	const server = createServer((req, res) => {
		let body = '';
		req.on('data', (chunk) => {
			body += chunk;
		});
		req.on('end', () => {
			const message = JSON.parse(body || '{}');
			const answer = (one) => {
				calls.push(one.method);
				const context = { slot: slot };
				switch (one.method) {
					case 'getAccountInfo': {
						const address = one.params?.[0];
						if (!known.has(address)) return { jsonrpc: '2.0', id: one.id, result: { context, value: null } };
						return {
							jsonrpc: '2.0',
							id: one.id,
							result: {
								context,
								value: {
									data: [syntheticMintData(), 'base64'],
									executable: false,
									lamports: 1_461_600,
									owner: TOKEN_PROGRAM,
									rentEpoch: 0,
									space: 82,
								},
							},
						};
					}
					case 'getLatestBlockhash':
						return { jsonrpc: '2.0', id: one.id, result: { context, value: { blockhash, lastValidBlockHeight: slot + 150 } } };
					case 'getSlot':
						slot += 1;
						return { jsonrpc: '2.0', id: one.id, result: slot };
					default:
						return { jsonrpc: '2.0', id: one.id, error: { code: -32601, message: `method not served: ${one.method}` } };
				}
			};
			const out = Array.isArray(message) ? message.map(answer) : answer(message);
			res.setHeader('content-type', 'application/json');
			res.end(JSON.stringify(out));
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address();
	return {
		url: `http://127.0.0.1:${port}`,
		calls,
		close: () => new Promise((resolve) => server.close(resolve)),
	};
}
