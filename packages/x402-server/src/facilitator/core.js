// createFacilitator: the three.ws Solana x402 "exact" facilitator as a library.
//
// It validates a buyer-signed SPL TransferChecked, co-signs it with the sponsor
// fee payer, broadcasts it, and answers success, settlement_pending, or a refusal
// with a machine-readable reason. Guards are individually configurable:
//
//   sponsorSolFloorLamports   refuse to settle when the fee wallet would fall below it
//   feeBudget                 rolling-window cap on sponsor SOL burned per period
//   minSponsoredSettleAtomic  refuse sponsored settles too small to cover their own fee
//   payToAllowlist            the only recipients that may be settled to
//   settleableMints           the only mints that may be settled
//   maxCuLimit / maxCuPriceMicroLamports / maxPriorityLamports   priority-fee ceilings
//   maxRequiredSignatures     signatures a payment may require (each is a sponsor base fee)
//
// Everything is read through the options at call time, so an operator can rotate a
// value without rebuilding the facilitator.

import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';
import {
	getAssociatedTokenAddressSync,
	ASSOCIATED_TOKEN_PROGRAM_ID,
} from '@solana/spl-token';

import {
	DEFAULT_POLICY,
	ataRentLamports,
	blockhashIsLive,
	isFeePayerRentFailure,
	txBase64FromPayload,
	validateRingTransaction,
	verifyBuyerSignatures,
} from './validate.js';
import { defaultTokenPrograms } from './tokens.js';
import {
	MemoryDecisionLog,
	MemoryPendingStore,
	SETTLEMENT_PENDING_REASON,
	pendingSettlementKey,
	recordPendingOrTerminal,
} from './store.js';
import { createFeeBudget } from './guards.js';
import { createFailoverConnection } from './connection.js';

const call = (v) => (typeof v === 'function' ? v() : v);

/**
 * @param {import('./index.js').FacilitatorOptions} options
 */
export function createFacilitator(options = {}) {
	const clock = options.clock?.now ? () => options.clock.now() : Date.now;

	const g = options.guards || {};
	const num = (v, d) => {
		const n = Number(call(v));
		return Number.isFinite(n) ? n : d;
	};
	// Getters, not snapshots: a function-valued guard is re-read on every use.
	const guards = {
		get sponsorSolFloorLamports() {
			return Math.max(0, num(g.sponsorSolFloorLamports, 20_000_000));
		},
		get minSponsoredSettleAtomic() {
			return Math.max(0, num(g.minSponsoredSettleAtomic, 1000));
		},
		get confirmTimeoutMs() {
			return g.confirmTimeoutMs ?? 12_000;
		},
	};
	const policy = () => ({
		maxCuLimit: num(g.maxCuLimit, DEFAULT_POLICY.maxCuLimit),
		maxCuPriceMicroLamports: num(g.maxCuPriceMicroLamports, DEFAULT_POLICY.maxCuPriceMicroLamports),
		maxPriorityLamports: num(g.maxPriorityLamports, DEFAULT_POLICY.maxPriorityLamports),
		maxRequiredSignatures: num(g.maxRequiredSignatures, DEFAULT_POLICY.maxRequiredSignatures),
	});

	const feeBudget = g.feeBudget?.lamports
		? createFeeBudget({ lamports: g.feeBudget.lamports, windowMs: g.feeBudget.windowMs, clock })
		: null;

	const tokenPrograms = options.tokenPrograms || defaultTokenPrograms();
	const cfgFeeMeter = options.feeMeter || null;

	// Pending store: undefined gets the in-process default, null means none (the
	// caller supplies one per settle, for example backed by Postgres).
	const cfgStore = options.store === undefined ? new MemoryPendingStore({ clock }) : options.store;
	const decisionLog =
		options.decisionLog === undefined ? new MemoryDecisionLog({ clock }) : options.decisionLog;

	let _connection = null;
	function getConnection() {
		const c = call(options.connection);
		if (c) return c;
		if (!_connection) {
			if (!options.rpcUrls?.length) {
				throw new Error('facilitator: provide a connection or rpcUrls');
			}
			_connection = createFailoverConnection(options.rpcUrls);
		}
		return _connection;
	}

	function feePayerSigner() {
		return call(options.feePayer) || null;
	}
	function sponsorAddress() {
		const explicit = call(options.sponsorAddress);
		if (explicit) return String(explicit);
		let signer = null;
		try {
			signer = feePayerSigner();
		} catch {
			signer = null;
		}
		return signer?.publicKey ? signer.publicKey.toBase58() : null;
	}
	function loadFeePayer() {
		const signer = feePayerSigner();
		if (!signer) throw new Error('facilitator: no fee payer configured (the sponsor key that co-signs and pays SOL)');
		const advertised = call(options.sponsorAddress);
		if (advertised && signer.publicKey.toBase58() !== String(advertised)) {
			throw new Error(
				`facilitator: fee-payer pubkey ${signer.publicKey.toBase58()} != advertised sponsor ${advertised}`,
			);
		}
		return signer;
	}
	// A signer is either a Keypair (signs in process) or an object exposing
	// signTransaction(tx), so a KMS or hardware-backed key never has to be loaded.
	async function cosign(signer, tx) {
		if (typeof signer.signTransaction === 'function') {
			const signed = await signer.signTransaction(tx);
			return signed || tx;
		}
		tx.sign([signer]);
		return tx;
	}

	function payToAllowlist() {
		return new Set(Array.from(call(options.payToAllowlist) || []).filter(Boolean).map(String));
	}
	function settleableMints() {
		return new Set(Array.from(call(options.settleableMints) || []).filter(Boolean).map(String));
	}
	const validationPolicy = () => ({
		settleableMints: Array.from(settleableMints()),
		policy: policy(),
		tokenPrograms,
	});

	// ── Sponsor SOL guard ────────────────────────────────────────────────────────
	// Cache the sponsor SOL balance briefly so a high-throughput settle stream does
	// not hit getBalance on every payment. The floor check is the hard stop that
	// keeps sponsored settles from draining the fee wallet: below the floor, settle
	// refuses until the sponsor is topped up.
	const _solCache = new Map(); // pubkeyB58 -> { lamports, at }
	const SOL_CACHE_MS = 20_000;

	// Last observed floor state, readable synchronously. A 402 challenge builder is
	// sync, so it cannot await a balance read, but it can call sponsorKnownBelowFloor()
	// and stop advertising a sponsored Solana accept that cannot settle. The state
	// outlives the balance cache so it holds between refreshes.
	const FLOOR_STATE_MS = 60_000;
	let _floorState = { below: false, at: 0 };

	function sponsorKnownBelowFloor(now = clock()) {
		return _floorState.below && now - _floorState.at < FLOOR_STATE_MS;
	}

	function noteFloorState(lamports, now) {
		_floorState = { below: lamports < guards.sponsorSolFloorLamports, at: now };
	}

	/**
	 * Record floor state only for the advertised sponsor wallet.
	 *
	 * `_floorState` decides whether the sponsored Solana accept is still offered, so
	 * the balance of a self-pay buyer's wallet must never change it.
	 */
	function noteFloorStateFor(pubkeyB58, lamports, now) {
		if (pubkeyB58 === sponsorAddress()) noteFloorState(lamports, now);
	}

	/**
	 * Trip the floor guard from a settle failure instead of a balance read.
	 *
	 * A rent-exemption failure on the sponsor is the chain's own verdict that it is
	 * out of SOL, and it is available even when getBalance is not answering.
	 *
	 * Only the sponsor counts. In a self-pay settle the buyer is the fee payer, and
	 * one buyer without SOL must not withdraw the sponsored accept for everyone.
	 * @param {unknown} simErr
	 * @param {string|null|undefined} feePayer the transaction's fee payer
	 * @param {number} [now]
	 * @returns {boolean} true when the guard was tripped
	 */
	function noteSponsorRentFailure(simErr, feePayer, now = clock()) {
		if (!isFeePayerRentFailure(simErr)) return false;
		const sponsor = sponsorAddress();
		if (!sponsor || !feePayer || String(feePayer) !== String(sponsor)) return false;
		_floorState = { below: true, at: now };
		return true;
	}

	// Keep the floor state warm in processes that serve challenges but never settle.
	//
	// Call it from the challenge path without awaiting. It refreshes at most once per
	// SOL_CACHE_MS, swallows every error, and leaves the state untouched on failure, so
	// an unreachable RPC never blocks a challenge. The default before the first refresh
	// is "not below the floor".
	let _floorRefreshInFlight = null;

	function refreshSponsorFloorState(now = clock()) {
		const pubkey = sponsorAddress();
		if (!pubkey) return;
		if (_floorRefreshInFlight) return;
		const hit = _solCache.get(pubkey);
		if (hit && hit.lamports != null && now - hit.at < SOL_CACHE_MS) return;

		_floorRefreshInFlight = (async () => {
			try {
				const conn = getConnection();
				const lamports = await conn.getBalance(new PublicKey(pubkey), 'confirmed');
				_solCache.set(pubkey, { lamports, at: clock() });
				noteFloorState(lamports, clock());
			} catch {
				/* RPC unreachable: keep the last known state, fail open */
			} finally {
				_floorRefreshInFlight = null;
			}
		})();
	}

	async function sponsorSolLamports(conn, feePayerPubkey, now = clock()) {
		const key = feePayerPubkey.toBase58();
		const hit = _solCache.get(key);
		if (hit && hit.lamports != null && now - hit.at < SOL_CACHE_MS) return hit.lamports;
		const lamports = await conn.getBalance(feePayerPubkey, 'confirmed');
		_solCache.set(key, { lamports, at: now });
		noteFloorStateFor(key, lamports, now);
		return lamports;
	}

	// Debit the cache right after a settle so the next check sees the balance
	// approaching the floor without another RPC round-trip.
	function bumpSolCache(pubkeyB58, deltaLamports) {
		const hit = _solCache.get(pubkeyB58);
		if (hit && hit.lamports != null) {
			hit.lamports = Math.max(0, hit.lamports - deltaLamports);
			noteFloorStateFor(pubkeyB58, hit.lamports, clock());
		}
	}

	// How long a settle waits for confirmation before it answers `settlement_pending`.
	// 12s covers most Solana confirmations while staying short enough for an HTTP
	// client to wait through. Read on every call, so a function-valued
	// `confirmTimeoutMs` can change at runtime, for example while an RPC is slow.
	function settleConfirmTimeoutMs() {
		const raw = Number(typeof guards.confirmTimeoutMs === 'function' ? guards.confirmTimeoutMs() : guards.confirmTimeoutMs);
		return Number.isFinite(raw) && raw > 0 ? raw : 12_000;
	}
	// Status poll cadence. It bounds the extra latency added to a fast confirmation.
	const CONFIRM_POLL_MS = 800;

	// Wait for a signature's fate.
	//
	// Three answers, not two, because "we do not know yet" is a real state and the
	// caller's response to it differs completely from a rejection:
	//   { confirmed: true }                    landed, no error.
	//   { confirmed: false, terminal: true }   landed and FAILED on chain. It ran
	//                                            and reverted, so there is nothing
	//                                            to wait for; report the failure.
	//   { confirmed: false, terminal: false }  the wait ran out, or the RPC could
	//                                            not answer. The transaction may
	//                                            still land. NEVER report failure
	//                                            here: this is `settlement_pending`.
	//
	// A transaction that was dropped without landing looks identical to the third
	// case from inside the wait, and it is the reconcile pass
	// (probeSettlementSignature) that later distinguishes the two, once the
	// blockhash can no longer be valid.
	async function confirmSignature(conn, signature, timeoutMs) {
		const deadline = clock() + (timeoutMs ?? settleConfirmTimeoutMs());
		let lastRpcError = null;
		for (;;) {
			try {
				const { value } = await conn.getSignatureStatuses([signature]);
				const st = value?.[0];
				if (st) {
					if (st.err) {
						// An on-chain error is definitive: this transaction ran and reverted.
						return { confirmed: false, terminal: true, err: JSON.stringify(st.err) };
					}
					if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') {
						return { confirmed: true };
					}
				}
				lastRpcError = null;
			} catch (err) {
				// An RPC that cannot answer tells us nothing about the transaction. Keep
				// polling until the deadline, then report UNKNOWN, not failure.
				lastRpcError = String(err?.message || err).slice(0, 160);
			}
			if (clock() > deadline) {
				return {
					confirmed: false,
					terminal: false,
					err: lastRpcError ? `confirm_rpc_unavailable:${lastRpcError}` : 'confirm_timeout',
				};
			}
			await new Promise((r) => setTimeout(r, CONFIRM_POLL_MS));
		}
	}

	// Finish a settle whose transaction is already on the wire: re-await THIS
	// signature instead of verifying, co-signing, and broadcasting a second
	// transaction.
	//
	// Reached when settleRingPayment finds the payload in the pending store, i.e. a
	// retry of a payload that was already broadcast. The original may still land, so a
	// second transfer would be a double charge. probeSettlementSignature answers the
	// same question later, without the payload in hand.
	async function awaitBroadcastSettlement({
		connection,
		signature,
		network,
		payer,
		decoded,
		pendingStore,
		key,
		meta,
	}) {
		const conf = await confirmSignature(connection, signature);
		if (conf.confirmed) {
			if (pendingStore && key) await pendingStore.delete(key);
			return {
				success: true,
				transaction: signature,
				network,
				payer,
				feeLamports: decoded?.estFeeLamports ?? meta?.feeLamports ?? 0,
				feePayer: decoded?.feePayer ?? meta?.feePayer ?? null,
				selfPay: decoded?.selfPay ?? false,
				reconciled: true,
			};
		}
		if (conf.terminal) {
			if (pendingStore && key) await pendingStore.delete(key);
			return { success: false, reason: `not_confirmed:${conf.err}`, transaction: signature };
		}
		// Still unknown. Re-record (refreshing the row's error detail) and stay pending.
		return recordPendingOrTerminal({
			store: pendingStore,
			key,
			signature,
			network,
			payer,
			meta,
			cause: conf.err,
		});
	}

	// Settle a validated payment: co-sign with the sponsor, broadcast, confirm.
	// Returns the x402-wire settle shape { success, transaction, network, payer } plus
	// feeLamports for burn accounting and feePayer/selfPay for per-wallet fee
	// attribution. Never throws for a rejected payment: a refusal is a clean
	// { success:false, reason }.
	//
	// `feeMeter` is an optional hook, called after the hard SOL floor passes, with the
	// wallet that will pay this transaction's fee. A { ok:false } verdict refuses the
	// settle before any co-sign or broadcast. A hook error does not block the settle:
	// the floor is the hard protection, the meter is pacing.
	//
	// `pendingStore` is an x402 PendingSettlementStore (see store.js). With one, a
	// confirmation wait that ends unknown records the broadcast signature and answers
	// `settlement_pending`, and a retry of the same payload re-awaits that signature
	// instead of broadcasting a second transaction.
	async function settleInner({
		paymentPayload,
		requirement,
		conn,
		feePayer,
		feeMeter,
		pendingStore,
		idempotencyKey,
	}) {
		const network = requirement.network;
		const connection = conn || getConnection();

		const txBase64 = txBase64FromPayload(paymentPayload);
		if (!txBase64) return { success: false, reason: 'missing_transaction' };

		// The sponsor pubkey only authorizes SPONSOR-mode payments; a self-pay tx
		// carries its own fee payer and needs no sponsor key at all.
		const signerNow = feePayer || null;
		const sponsorPubkey = signerNow?.publicKey?.toBase58() || sponsorAddress() || null;
		const program = await resolveRingTokenProgram(connection, requirement);
		if (!program.ok) return { success: false, reason: program.reason };
		const validation = validateRingTransaction({
			txBase64,
			requirement,
			feePayerPubkey: sponsorPubkey,
			allowlist: payToAllowlist(),
			tokenProgramId: program.tokenProgramId,
			...validationPolicy(),
		});
		if (!validation.ok) return { success: false, reason: validation.reason };
		const decoded = validation.decoded;
		let { tx } = decoded;
		const { payer, estFeeLamports, selfPay } = decoded;
		const sigCheck = verifyBuyerSignatures(decoded);
		if (!sigCheck.ok) return { success: false, reason: sigCheck.reason };

		// Metadata every pending record and reconcile pass needs, assembled once.
		const pendingKey = pendingSettlementKey(txBase64);
		const pendingMeta = {
			network,
			payer,
			payTo: requirement.payTo,
			mint: requirement.asset,
			amountAtomic: decoded.amountAtomic,
			feeLamports: estFeeLamports,
			feePayer: decoded.feePayer,
			// The caller's settle idempotency key, stored so a later reconcile pass can
			// credit the payment under the same key the resource server used.
			idempotencyKey: idempotencyKey || null,
		};

		// A retry of a payload that was already broadcast: re-await that signature.
		// Placed before the balance reads, the fee meter, the co-sign, and the
		// broadcast, because none of them should run twice.
		if (pendingStore && pendingKey) {
			const cachedSignature = await pendingStore.get(pendingKey);
			if (cachedSignature) {
				return awaitBroadcastSettlement({
					connection,
					signature: cachedSignature,
					network,
					payer,
					decoded,
					pendingStore,
					key: pendingKey,
					meta: pendingMeta,
				});
			}
		}

		// Anti fee-burn: a sponsor-mode settle must move at least enough to cover the SOL
		// fee the sponsor pays for it, so dust transfers cannot drain the sponsor. Self-pay
		// settles pay their own fee and are exempt.
		if (!selfPay && decoded.amountAtomic < guards.minSponsoredSettleAtomic) {
			return {
				success: false,
				reason: `amount_below_min_settle:${decoded.amountAtomic}<${guards.minSponsoredSettleAtomic}`,
			};
		}

		// Hard stop: never settle if the fee-paying wallet is below its SOL floor.
		// Self-pay → the payer pays its own fee; sponsor mode → the sponsor pays.
		const feeWallet = new PublicKey(decoded.feePayer);
		const solLamports = await sponsorSolLamports(connection, feeWallet);
		// The floor is a reserve for the sponsor wallet. In self-pay the fee wallet is the
		// buyer's own, and it only has to afford the fee it is about to pay, which the
		// affordability check below enforces.
		const floorFor = selfPay ? 0 : guards.sponsorSolFloorLamports;
		if (solLamports < floorFor) {
			return {
				success: false,
				reason: `fee_wallet_below_floor:${solLamports}<${floorFor}`,
				sponsorSolLamports: solLamports,
				feePayer: decoded.feePayer,
				payer,
				selfPay,
			};
		}

		// The floor must survive this settle, so the wallet has to clear it by the cost of
		// the settle itself. estFeeLamports includes the ATA-create rent ceiling
		// (~0.00204 SOL) when the recipient has no token account for this mint yet;
		// without that check the settle would fail on chain with InsufficientFundsForRent.
		if (solLamports - estFeeLamports < floorFor) {
			return {
				success: false,
				// Distinct reason per mode: in sponsor mode the sponsor is short and the
				// buyer can retry later; in self-pay the buyer's own wallet cannot cover
				// the network fee.
				reason: selfPay
					? `buyer_cannot_cover_fee:${solLamports}<${estFeeLamports}`
					: `fee_wallet_cannot_cover_settle:${solLamports}-${estFeeLamports}<${floorFor}`,
				sponsorSolLamports: solLamports,
				estFeeLamports,
				feePayer: decoded.feePayer,
				payer,
				selfPay,
			};
		}

		// Rolling fee budget: bounds the RATE of sponsor SOL burn, where the floor
		// above bounds the balance. Self-pay settles spend the buyer's own SOL.
		if (feeBudget && !selfPay && !feeBudget.allows(estFeeLamports)) {
			return {
				success: false,
				reason: `fee_budget_exhausted:${feeBudget.used()}+${estFeeLamports}>${feeBudget.lamports}`,
				sponsorSolLamports: solLamports,
				feePayer: decoded.feePayer,
				payer,
				selfPay,
			};
		}

		// Optional fee meter: lets the operator refuse a settle per fee-paying wallet, for
		// example when several services share one wallet and a daily fee allowance.
		const meterHook = feeMeter || cfgFeeMeter;
		if (meterHook) {
			let meterVerdict = null;
			try {
				meterVerdict = await meterHook({
					feeWalletB58: decoded.feePayer,
					buyerB58: decoded.payer,
					solLamports,
					estFeeLamports,
					selfPay,
				});
			} catch { /* meter fault → fail open; the SOL floor above is the hard stop */ }
			if (meterVerdict && meterVerdict.ok === false) {
				return {
					success: false,
					reason: meterVerdict.reason || 'fee_runway_exhausted',
					sponsorSolLamports: solLamports,
					feePayer: decoded.feePayer,
					// Named so a refusal in the decision log can be traced to a buyer.
					payer,
					selfPay,
				};
			}
		}

		// Sponsor mode co-signs the fee payer (buyer already signed); a self-pay tx is
		// already fully signed and just needs broadcasting.
		if (!selfPay) {
			let sponsor;
			try {
				sponsor = feePayer || loadFeePayer();
			} catch (err) {
				return { success: false, reason: `sponsor_key_unconfigured:${err.message}` };
			}
			try {
				tx = await cosign(sponsor, tx);
			} catch (err) {
				return { success: false, reason: `cosign_failed:${err.message}` };
			}
		}

		let signature;
		// Set only when the preflight-off resend below also fails, so the reported reason
		// separates a lagging read node from a payment that cannot be sent.
		let preflightRetryNote = '';
		let preflightBlockhashRejected = false;
		try {
			signature = await connection.sendRawTransaction(tx.serialize(), {
				skipPreflight: false,
				maxRetries: 5,
			});
		} catch (err) {
			const m = String(err?.message || err);
			const sig = tx.signatures?.[0] ? bs58.encode(tx.signatures[0]) : null;
			// A resent settle (idempotent replay) hits "already processed", the prior
			// broadcast landed. Recover the signature from the tx and report success.
			if (/already been processed|AlreadyProcessed|already processed/i.test(m)) {
				if (sig) {
					return {
						success: true,
						transaction: sig,
						network,
						payer,
						feeLamports: estFeeLamports,
						feePayer: decoded.feePayer,
						selfPay,
						replayed: true,
					};
				}
			}
			// web3.js drops the structured preflight cause (res.error.data.err), so on some
			// RPCs a duplicate-signature rejection arrives as a bare "Transaction simulation
			// failed" with empty logs, including when the maxRetries resend races the first
			// landing. Probe the signature: if it already landed with no error, this payment
			// settled. A signature covers one exact transaction, so no other payment can match.
			// Only a blockhash rejection proves the transaction never reached a validator.
			// Every other failure, including a reply web3.js cannot parse, leaves its fate
			// unknown, so probe on all of them.
			const provablyNeverLanded = /blockhash not found/i.test(m);
			let alreadyLanded = false;
			if (sig && !provablyNeverLanded) {
				try {
					// searchTransactionHistory so a tx that landed a moment earlier and aged
					// out of the recent-status cache is still found, else the probe returns
					// null and we wrongly fail a settled payment.
					const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true }))
						?.value?.[0];
					alreadyLanded = st != null && st.err == null;
				} catch { /* probe is best-effort; the generic reason below stands */ }
			}
			if (alreadyLanded) {
				return {
					success: true,
					transaction: sig,
					network,
					payer,
					feeLamports: estFeeLamports,
					feePayer: decoded.feePayer,
					selfPay,
					replayed: true,
				};
			}
			// A preflight "blockhash not found" is often a false rejection: the buyer signed
			// against another RPC, and a node a few slots behind has not seen that hash yet.
			// Resend with preflight off so the validator decides. If the hash is live the
			// settle lands; if it expired the transaction is dropped without a fee. Resending
			// the identical signed bytes cannot double-settle, because Solana dedupes by
			// signature.
			if (provablyNeverLanded) {
				preflightBlockhashRejected = true;
				try {
					signature = await connection.sendRawTransaction(tx.serialize(), {
						skipPreflight: true,
						maxRetries: 5,
					});
				} catch (retryErr) {
					preflightRetryNote = ` preflight_retry_failed:${String(retryErr?.message || retryErr).slice(0, 120)}`;
				}
			}
			// Only report a broadcast failure if the preflight-off resend above did not
			// produce a signature; otherwise fall through to the confirm step below.
			if (signature == null) {
				// web3.js can report a preflight rejection as "Transaction simulation failed.
				// Logs: []" without the structured cause, and its getLogs() only reads landed
				// transactions. Simulate again to recover the cause. replaceRecentBlockhash is
				// false, unlike in assertSettleable, to see whether the blockhash this send
				// carried is unknown to the answering node.
				let cause = '';
				if (!/Logs: \[[^\]]/.test(m)) {
					try {
						const sim = await connection.simulateTransaction(tx, {
							sigVerify: false,
							replaceRecentBlockhash: false,
							commitment: 'confirmed',
						});
						const simErr = sim?.value?.err ?? null;
						const simLogs = Array.isArray(sim?.value?.logs) ? sim.value.logs : [];
						if (simErr) {
							cause = ` cause:${typeof simErr === 'object' ? JSON.stringify(simErr) : String(simErr)}`;
						} else {
							// The re-simulation passed, so the transaction is valid and the node
							// that answered the send rejected it anyway. This happens with several
							// RPC endpoints when one lags behind the node that issued the blockhash.
							cause = ' cause:resim_clean_preflight_false_negative';
						}
						if (simLogs.length) cause += ` logs:${simLogs.slice(-3).join(' | ')}`;
					} catch (reSimErr) {
						cause = ` cause_probe_failed:${String(reSimErr?.message || reSimErr).slice(0, 120)}`;
					}
				}
				// web3.js appends the last simulation-log lines to the message, so the cause sits
				// at the end. Keep the head (error class) and the tail (cause).
				const detail = `${m}${cause}${preflightRetryNote}`.replace(/\s+/g, ' ').trim();
				const full = `broadcast_failed:${detail}`;
				const reason = full.length <= 480 ? full : `${full.slice(0, 200)} … ${full.slice(-276)}`;
				return { success: false, reason };
			}
		}

		// The broadcast committed the sponsor to this fee whether or not the wait
		// below resolves, so the budget is charged here.
		if (feeBudget && !selfPay) feeBudget.record(estFeeLamports, signature);

		const conf = await confirmSignature(connection, signature);
		if (!conf.confirmed) {
			// Landed and reverted, or provably dropped: a real failure.
			if (conf.terminal) {
				if (pendingStore && pendingKey) await pendingStore.delete(pendingKey);
				return { success: false, reason: `not_confirmed:${conf.err}`, transaction: signature };
			}
			// A send our node rejected as "blockhash not found" and that still has not
			// landed is pending only if that blockhash can still be included. A dead
			// or made-up hash never lands, and answering pending would deliver the paid
			// good for a payment that can never settle, as often as the buyer likes.
			if (preflightBlockhashRejected) {
				const live = await blockhashIsLive(connection, tx.message.recentBlockhash, { recheckMs: 0 });
				if (live === false) {
					if (pendingStore && pendingKey) await pendingStore.delete(pendingKey);
					return { success: false, reason: 'blockhash_expired', transaction: signature };
				}
			}
			// Outcome unknown: the transaction is broadcast and may still land, so this is
			// not a failure. Record the signature and answer `settlement_pending`; a retry of
			// the payload or probeSettlementSignature resolves it. The SOL cache is not
			// debited, because whether the fee was spent is not known yet.
			return recordPendingOrTerminal({
				store: pendingStore,
				key: pendingKey,
				signature,
				network,
				payer,
				meta: pendingMeta,
				cause: conf.err,
			});
		}

		if (pendingStore && pendingKey) await pendingStore.delete(pendingKey);
		bumpSolCache(feeWallet.toBase58(), estFeeLamports);

		// Best-effort: read the real network fee for accurate burn accounting.
		let feeLamports = estFeeLamports;
		try {
			const parsed = await connection.getParsedTransaction(signature, {
				maxSupportedTransactionVersion: 1,
				commitment: 'confirmed',
			});
			const meta = parsed?.meta;
			if (meta?.fee != null) {
				// The fee payer is account 0, so its balance drop is the exact cost of
				// the settle: network fee plus any ATA rent at the rate the chain
				// charged, which can be below the constant ceiling.
				const pre = Number(meta.preBalances?.[0]);
				const post = Number(meta.postBalances?.[0]);
				feeLamports = Number.isFinite(pre) && Number.isFinite(post) && pre >= post
					? Math.max(meta.fee, pre - post)
					: meta.fee + (decoded.ataCreatePresent ? ataRentLamports(decoded.tokenProgram) : 0);
			}
		} catch { /* estimate stands */ }

		return {
			success: true,
			transaction: signature,
			network,
			payer,
			feeLamports,
			feePayer: decoded.feePayer,
			selfPay,
		};
	}

	// Prove a shape-valid payment can actually settle before verify returns valid.
	//
	// validateRingTransaction() is a static decode: it proves the transaction is shaped
	// right (amount, mint, recipient, authority, bounded fee), not that broadcasting it
	// would succeed. A buyer can sign a well-formed TransferChecked from an empty token
	// account; without this check the paid handler would run and the settle would then
	// fail with `insufficient funds`.
	//
	// Primary check is a full simulation (sigVerify:false so the sponsor's co-signature
	// isn't required yet; replaceRecentBlockhash:true so an aged blockhash isn't the
	// failure), it catches a zero/low source balance, a frozen ATA, and an unfundable
	// fee payer in one RPC. If simulation itself is unavailable (RPC blip) we fall back
	// to a direct source-ATA balance read so the zero-balance vector stays closed, and
	// fail CLOSED only when neither can run, an unverifiable payment must never reach
	// the handler.
	async function assertSettleable({ tx, connection, requirement, decoded }) {
		try {
			const sim = await connection.simulateTransaction(tx, {
				sigVerify: false,
				replaceRecentBlockhash: true,
				commitment: 'confirmed',
			});
			const simErr = sim?.value?.err ?? null;
			if (simErr) {
				const s = typeof simErr === 'object' ? JSON.stringify(simErr) : String(simErr);
				// A dry sponsor is a platform condition, not this payment's fault: record
				// it so the 402 challenge stops advertising a Solana accept that cannot
				// settle, rather than rejecting one payment and inviting the next.
				const sponsorDry = noteSponsorRentFailure(simErr, decoded?.feePayer);
				// Give the fee-payer verdict its own reason CLASS, because consumers group on
				// the token before the first ':'. Folding this into `simulation_failed` would
				// mix an unfunded sponsor with a buyer signing from an empty token account.
				// Account index 0 is the fee payer by definition, so the split is
				// exact, not a heuristic: `sponsor_fee_unfunded` is ours to fund,
				// `payer_fee_unfunded` is the buyer's own wallet and needs nothing.
				if (isFeePayerRentFailure(simErr)) {
					const cls = sponsorDry ? 'sponsor_fee_unfunded' : 'payer_fee_unfunded';
					const who = decoded?.feePayer ? String(decoded.feePayer) : 'unknown';
					return { ok: false, reason: `${cls}:${who}`.slice(0, 160) };
				}
				return { ok: false, reason: `simulation_failed:${s}`.slice(0, 160) };
			}
			return { ok: true };
		} catch (simUnavailable) {
			// Simulation RPC unreachable, do not fail open. Read the source ATA balance
			// directly; this alone still stops a transfer signed from a zero-balance ATA.
			try {
				const mint = new PublicKey(decoded.mint);
				const authority = new PublicKey(decoded.payer);
				const sourceAta = getAssociatedTokenAddressSync(
					mint, authority, false, new PublicKey(decoded.tokenProgram), ASSOCIATED_TOKEN_PROGRAM_ID,
				);
				const bal = await connection.getTokenAccountBalance(sourceAta, 'confirmed');
				const have = BigInt(bal?.value?.amount ?? '0');
				const need = BigInt(requirement.amount);
				if (have < need) {
					return { ok: false, reason: `insufficient_source_balance:${have}<${need}` };
				}
				return { ok: true };
			} catch (balUnavailable) {
				return {
					ok: false,
					reason: `settle_precheck_unavailable:${String(
						balUnavailable?.message || simUnavailable?.message || balUnavailable,
					).slice(0, 100)}`,
				};
			}
		}
	}

	// Resolve the token program for the requirement's mint before static validation.
	// Mints the token table already knows are a map read; any other settleable mint
	// costs one cached account read. Mints outside the settleable set are left
	// unresolved on purpose: the requirement is caller-supplied, and validation refuses
	// them as `mint_not_settleable` without spending an RPC call.
	async function resolveRingTokenProgram(connection, requirement) {
		const mint = String(requirement?.asset || '');
		const known = tokenPrograms.known(mint);
		if (known) return { ok: true, tokenProgramId: known };
		const settleable = Array.from(settleableMints());
		if (!settleable.includes(mint)) return { ok: true, tokenProgramId: null };
		try {
			return { ok: true, tokenProgramId: await tokenPrograms.resolve(connection, mint) };
		} catch (err) {
			return {
				ok: false,
				reason: `token_program_unresolved:${String(err?.code || err?.message || err).slice(0, 100)}`,
			};
		}
	}

	// Verify shape for /verify, validate statically, then prove settleability on-chain
	// WITHOUT broadcasting. Async: the settleability proof is one RPC round-trip.
	async function verifyInner({ paymentPayload, requirement, feePayerPubkey, conn }) {
		const txBase64 = txBase64FromPayload(paymentPayload);
		if (!txBase64) return { isValid: false, invalidReason: 'missing_transaction' };
		const connection =
			conn || getConnection();
		const program = await resolveRingTokenProgram(connection, requirement);
		if (!program.ok) return { isValid: false, invalidReason: program.reason };
		const validation = validateRingTransaction({
			txBase64,
			requirement,
			feePayerPubkey: feePayerPubkey || sponsorAddress() || null,
			allowlist: payToAllowlist(),
			tokenProgramId: program.tokenProgramId,
			...validationPolicy(),
		});
		if (!validation.ok) return { isValid: false, invalidReason: validation.reason };

		const sigCheck = verifyBuyerSignatures(validation.decoded);
		if (!sigCheck.ok) return { isValid: false, invalidReason: sigCheck.reason };
		// The settleability simulation swaps in a fresh blockhash, so it cannot see a
		// dead one. Refuse it here, before the paid handler runs.
		if ((await blockhashIsLive(connection, validation.decoded.tx.message.recentBlockhash)) === false) {
			return { isValid: false, invalidReason: 'blockhash_expired' };
		}

		const settleable = await assertSettleable({
			tx: validation.decoded.tx,
			connection,
			requirement,
			decoded: validation.decoded,
		});
		if (!settleable.ok) return { isValid: false, invalidReason: settleable.reason };

		return {
			isValid: true,
			network: requirement.network,
			asset: validation.decoded.mint,
			payer: validation.decoded.payer,
		};
	}
	// A transaction can only be included while its blockhash is live (150 slots,
	// ~60-90s). Past that a signature the ledger has never seen can never appear, so
	// "not found" stops meaning "not yet" and starts meaning "dropped". Held well
	// clear of the real limit so a lagging history index is never mistaken for a
	// dropped payment.
	const SETTLEMENT_DROP_HORIZON_MS = 180_000;

	// The reconcile pass's read: what does the chain say about a signature we
	// broadcast and never confirmed?
	//
	// Strictly read-only: it never signs, re-sends, or touches a wallet. Returns
	// the state the pending row should take:
	//   'confirmed': landed, no error. feeLamports carries the real fee when the
	//                 parsed transaction is available, so the burn meter records
	//                 what was actually spent rather than the estimate.
	//   'failed':    landed with an on-chain error.
	//   'abandoned': no trace, and too old for its blockhash to still be valid.
	//   'pending':   no trace yet, still inside the horizon, or the RPC could not
	//                 answer. Ask again next pass.
	async function probeSettlementSignature({ conn, signature, broadcastAtMs }) {
		const connection = conn || getConnection();
		let status;
		try {
			status = (
				await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })
			)?.value?.[0];
		} catch (err) {
			return { state: 'pending', error: `probe_rpc_failed:${String(err?.message || err).slice(0, 160)}` };
		}

		if (status && status.err) {
			return { state: 'failed', error: JSON.stringify(status.err).slice(0, 400) };
		}
		if (status && !status.err) {
			let feeLamports = null;
			try {
				const parsed = await connection.getParsedTransaction(signature, {
					maxSupportedTransactionVersion: 1,
					commitment: 'confirmed',
				});
				if (parsed?.meta?.fee != null) feeLamports = parsed.meta.fee;
			} catch { /* the stored estimate stands */ }
			return { state: 'confirmed', feeLamports };
		}

		const ageMs = broadcastAtMs ? clock() - broadcastAtMs : 0;
		if (ageMs > SETTLEMENT_DROP_HORIZON_MS) {
			return { state: 'abandoned', error: `not_found_after_${Math.round(ageMs / 1000)}s` };
		}
		return { state: 'pending', error: 'not_found_yet' };
	}
	function emit(action, input, result) {
		const requirement = input.requirement || {};
		const ok = action === 'verify' ? Boolean(result.isValid) : Boolean(result.success);
		const entry = {
			action,
			ok,
			reason: ok ? null : (result.invalidReason || result.reason || null),
			pending: Boolean(result.pending),
			replayed: Boolean(result.replayed),
			network: requirement.network || null,
			payTo: requirement.payTo || null,
			mint: requirement.asset || null,
			amountAtomic: Number(requirement.amount) || null,
			payer: result.payer || null,
			txSig: result.transaction || null,
			feeLamports: result.feeLamports ?? null,
			feePayer: result.feePayer || null,
		};
		try {
			decisionLog?.log(entry);
			options.onDecision?.(entry);
		} catch { /* a log sink fault must never change a settle outcome */ }
	}

	async function verifyRingPayment(input) {
		const result = await verifyInner(input);
		emit('verify', input, result);
		return result;
	}

	async function settleRingPayment(input) {
		const result = await settleInner({
			...input,
			pendingStore: input.pendingStore !== undefined ? input.pendingStore : cfgStore,
		});
		emit('settle', input, result);
		return result;
	}

	return {
		SETTLEMENT_PENDING_REASON,
		guards,
		feeBudget,
		decisionLog,
		tokenPrograms,
		getConnection,
		loadFeePayer,
		sponsorAddress,
		payToAllowlist,
		settleableMints,
		verifyRingPayment,
		settleRingPayment,
		probeSettlementSignature,
		sponsorKnownBelowFloor,
		noteSponsorRentFailure,
		refreshSponsorFloorState,
		sponsorSolLamports,
		isFeePayerRentFailure,
		blockhashIsLive,
		txBase64FromPayload,
		verifyBuyerSignatures,
		validateRingTransaction(args) {
			return validateRingTransaction({
				allowlist: payToAllowlist(),
				feePayerPubkey: sponsorAddress(),
				...validationPolicy(),
				...args,
			});
		},
		/** The settle drop horizon the reconcile pass uses, in ms. */
		settlementDropHorizonMs: SETTLEMENT_DROP_HORIZON_MS,
	};
}
