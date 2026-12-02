// The agent's EVM wallet across every chain of the EVM leg: balances, and
// guarded transfers out to an allowlisted address.
//
// One custodial EVM address (agent_identities.wallet_address) holds funds on
// Base, Robinhood Chain, BNB Chain and Elysium; this module reads what it holds
// on each and moves the chain's gas coin, its USDC, or one of the chain's
// listed tokens (api/_lib/evm-leg/chains.js `tokens`) to an address the owner
// allowlisted. Solana stays the home leg and is untouched here.
//
// A transfer is quoted first (nothing signed: the amount, the USD value, the
// gas, the balances and every blocker), then sent with the same input. Sending
// re-runs the whole check, then enforces the owner's policy through
// enforceEvmSpend (frozen switch, ACTIVE allowlist entry, per-transaction and
// rolling 24h USD ceilings metered on this chain alone, per-destination caps),
// claims an idempotency slot that doubles as the custody ledger row, and only
// then recovers the key and signs.
//
// A balance that cannot be read is reported as an error for that chain, never
// as zero, so a dead RPC never looks like an empty wallet.

import { erc20Abi, formatUnits, getAddress, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { sql } from '../db.js';
import { getOrCreateAgentEvmWallet, recoverAgentKey } from '../agent-wallet.js';
import { assertPlatformSigningAllowed } from '../custody/signing.js';
import { activeAddresses } from '../destination-whitelist.js';
import { fetchCoinPriceUsdOrNull } from '../market-fallbacks.js';
import {
	EVM_LEG_CHAINS,
	EVM_LEG_SLUGS,
	EvmLegError,
	USDC_DECIMALS,
	evmLegChain,
	evmLegPublicClient,
	evmLegWalletClient,
	explorerAddress,
	explorerTx,
	nativeCurrency,
	nativePriceId,
} from './chains.js';
import { checkEvmSpend, enforceEvmSpend, getDailyEvmSpendUsd, getEvmSpendLimits, normalizeEvmAddress } from './guards.js';

const READ_DEADLINE_MS = 10_000;
const RECEIPT_TIMEOUT_MS = 60_000;
// Gas limit headroom over the estimate, and the share of the fee cap a "max"
// native send keeps back so the transfer itself can always pay for gas.
const GAS_HEADROOM_BPS = 13_000n;
const PRICE_TTL_MS = 60_000;

const priceCache = new Map();

/** USD price for a CoinGecko id, cached for a minute; null when no source answers. */
async function priceUsd(id) {
	if (!id) return null;
	const hit = priceCache.get(id);
	if (hit && Date.now() - hit.at < PRICE_TTL_MS) return hit.value;
	const value = await fetchCoinPriceUsdOrNull(id);
	if (value != null) priceCache.set(id, { value, at: Date.now() });
	return value;
}

function withDeadline(promise, ms, label) {
	let timer;
	return Promise.race([
		promise,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** The ERC-20s the wallet tracks on a chain: USDC first, then the chain's listed tokens. */
export function chainTokens(chain) {
	const out = [];
	const usdc = chain.usdc();
	if (usdc) out.push({ symbol: 'USDC', name: 'USD Coin', address: getAddress(usdc), decimals: USDC_DECIMALS, priceId: null, par: true });
	for (const t of chain.tokens || []) out.push({ ...t, address: getAddress(t.address), par: false });
	return out;
}

function money(raw, decimals, price) {
	const amount = Number(formatUnits(raw, decimals));
	return { raw: raw.toString(), amount, usd_price: price, usd: price == null ? null : amount * price };
}

/**
 * What one address holds on one chain of the leg.
 * @returns {Promise<object>} native coin, tracked tokens, USD total; `error` set (and amounts null) when the chain could not be read.
 */
export async function readChainBalances(chain, address) {
	const owner = getAddress(address);
	const coin = nativeCurrency(chain);
	const tokens = chainTokens(chain);
	const base = {
		chain: chain.slug,
		chain_id: chain.chainId,
		caip2: chain.caip2,
		name: chain.name,
		address: owner,
		explorer: explorerAddress(chain, owner),
		usdc_configured: Boolean(chain.usdc()),
	};
	try {
		const client = evmLegPublicClient(chain);
		const [nativeRaw, tokenRaws, nativePrice, tokenPrices] = await withDeadline(
			Promise.all([
				client.getBalance({ address: owner }),
				Promise.all(tokens.map((t) => client.readContract({ address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }))),
				priceUsd(nativePriceId(chain)),
				Promise.all(tokens.map((t) => (t.par ? 1 : priceUsd(t.priceId)))),
			]),
			READ_DEADLINE_MS,
			`${chain.name} balance read`,
		);
		const native = { symbol: coin.symbol, name: coin.name, decimals: coin.decimals, ...money(nativeRaw, coin.decimals, nativePrice) };
		const held = tokens.map((t, i) => ({
			symbol: t.symbol,
			name: t.name,
			address: t.address,
			decimals: t.decimals,
			...money(tokenRaws[i], t.decimals, tokenPrices[i]),
		}));
		const legs = [native, ...held];
		// A holding with no price makes the total unknown, not smaller.
		const unpriced = legs.some((l) => l.amount > 0 && l.usd == null);
		const usd_total = unpriced ? null : legs.reduce((sum, l) => sum + (l.usd || 0), 0);
		return { ...base, native, tokens: held, usd_total, error: null };
	} catch (err) {
		return {
			...base,
			native: { symbol: coin.symbol, name: coin.name, decimals: coin.decimals, raw: null, amount: null, usd_price: null, usd: null },
			tokens: [],
			usd_total: null,
			error: { code: 'rpc_unavailable', message: `Could not read ${chain.name} right now: ${String(err?.shortMessage || err?.message || err).slice(0, 200)}` },
		};
	}
}

/** Balances on every chain of the leg (or the listed slugs), in the leg's order. */
export async function readLegBalances(address, { chains = EVM_LEG_SLUGS } = {}) {
	const list = chains.map((slug) => {
		const c = evmLegChain(slug);
		if (!c) throw new EvmLegError('unsupported_chain', `chain must be one of ${EVM_LEG_SLUGS.join(', ')}`);
		return c;
	});
	return Promise.all(list.map((c) => readChainBalances(c, address)));
}

/** Agent row with its EVM wallet, provisioning the leg for agents that predate it. */
export async function loadAgentEvmWallet(agentId, { userId = null } = {}) {
	const [row] = await sql`
		SELECT id, user_id, name, wallet_address, meta
		FROM agent_identities
		WHERE id = ${agentId} AND deleted_at IS NULL
		LIMIT 1
	`;
	if (!row) throw new EvmLegError('not_found', 'agent not found', 404);
	if (userId != null && row.user_id !== userId) throw new EvmLegError('forbidden', 'not your agent', 403);
	if (row.wallet_address && row.meta?.encrypted_wallet_key) return row;
	if (userId == null) return row;
	const { address } = await getOrCreateAgentEvmWallet(agentId);
	const [fresh] = await sql`SELECT meta FROM agent_identities WHERE id = ${agentId}`;
	return { ...row, wallet_address: address, meta: fresh?.meta || row.meta };
}

/** Resolve the asset argument ('native', the gas coin's symbol, 'USDC', or a listed token) on a chain. */
export function resolveAsset(chain, asset) {
	const want = String(asset ?? 'native').trim();
	const coin = nativeCurrency(chain);
	if (!want || want.toLowerCase() === 'native' || want.toUpperCase() === coin.symbol.toUpperCase()) {
		return { kind: 'native', symbol: coin.symbol, name: coin.name, decimals: coin.decimals, address: null, priceId: nativePriceId(chain), par: false };
	}
	const token = chainTokens(chain).find((t) => t.symbol.toUpperCase() === want.toUpperCase() || t.address.toLowerCase() === want.toLowerCase());
	if (token) return { kind: 'erc20', ...token };
	const choices = [coin.symbol, ...chainTokens(chain).map((t) => t.symbol)];
	if (!chain.usdc() && want.toUpperCase() === 'USDC') {
		throw new EvmLegError('usdc_not_configured', `USDC is not configured on ${chain.name} yet. Assets available there: ${choices.join(', ')}.`);
	}
	throw new EvmLegError('unsupported_asset', `asset must be one of ${choices.join(', ')} on ${chain.name}`);
}

/** Parse a decimal amount string into raw units, refusing anything finer than the asset allows. */
export function parseAmount(amount, decimals) {
	const s = String(amount ?? '').trim();
	if (s.toLowerCase() === 'max') return { max: true, raw: null };
	if (!/^\d+(\.\d+)?$/.test(s)) throw new EvmLegError('invalid_amount', 'amount must be a positive decimal number or "max"');
	const frac = s.split('.')[1] || '';
	if (frac.length > decimals) throw new EvmLegError('invalid_amount', `amount has more than ${decimals} decimal places`);
	const raw = parseUnits(s, decimals);
	if (raw <= 0n) throw new EvmLegError('invalid_amount', 'amount must be greater than zero');
	return { max: false, raw };
}

async function estimateTransferGas(client, { from, to, asset, raw }) {
	const run = (value) =>
		asset.kind === 'native'
			? client.estimateGas({ account: from, to, value })
			: client.estimateContractGas({ account: from, address: asset.address, abi: erc20Abi, functionName: 'transfer', args: [to, value] });
	try {
		return { gas: await run(raw), estimated: true };
	} catch {
		// An unfunded wallet cannot estimate the real amount; a zero-value call
		// still prices the transaction (including a rollup's data fee) so the
		// quote can say how much gas to fund.
		return { gas: await run(0n), estimated: false };
	}
}

/**
 * Everything a transfer needs, without signing: the resolved amount, its USD
 * value, gas, balances, the owner's policy, and every blocker.
 */
async function prepareTransfer(agent, input) {
	const chain = evmLegChain(input.chain);
	if (!chain) throw new EvmLegError('unsupported_chain', `chain must be one of ${EVM_LEG_SLUGS.join(', ')}`);
	const from = getAddress(agent.wallet_address);
	const to = normalizeEvmAddress(input.to);
	if (!to) throw new EvmLegError('invalid_destination', 'to must be a 0x EVM address');
	if (to === from) throw new EvmLegError('invalid_destination', 'to is the agent wallet itself');
	const asset = resolveAsset(chain, input.asset);
	const parsed = parseAmount(input.amount, asset.decimals);

	const client = evmLegPublicClient(chain);
	const [nativeRaw, tokenRaw, fees, nativePrice, assetPrice] = await withDeadline(
		Promise.all([
			client.getBalance({ address: from }),
			asset.kind === 'erc20' ? client.readContract({ address: asset.address, abi: erc20Abi, functionName: 'balanceOf', args: [from] }) : Promise.resolve(null),
			client.estimateFeesPerGas(),
			priceUsd(nativePriceId(chain)),
			asset.par ? Promise.resolve(1) : priceUsd(asset.priceId),
		]),
		READ_DEADLINE_MS * 2,
		`${chain.name} transfer quote`,
	);
	const assetBalance = asset.kind === 'native' ? nativeRaw : tokenRaw;
	const maxFeePerGas = fees.maxFeePerGas ?? fees.gasPrice;

	let raw = parsed.max ? assetBalance : parsed.raw;
	const est = await estimateTransferGas(client, { from, to, asset, raw: raw > 0n ? raw : 1n });
	const gasLimit = (est.gas * GAS_HEADROOM_BPS) / 10_000n;
	const gasCost = gasLimit * maxFeePerGas;
	if (parsed.max && asset.kind === 'native') raw = nativeRaw > gasCost ? nativeRaw - gasCost : 0n;

	const coin = nativeCurrency(chain);
	const amount = Number(formatUnits(raw, asset.decimals));
	const usd = assetPrice == null ? null : amount * assetPrice;
	const gasNative = Number(formatUnits(gasCost, coin.decimals));

	const limits = getEvmSpendLimits(agent.meta);
	limits.withdraw_allowlist = (await activeAddresses(agent.id, 'evm')).map(normalizeEvmAddress).filter(Boolean);
	const spentTodayUsd = await getDailyEvmSpendUsd(agent.id, chain.slug);
	const policyBlock = checkEvmSpend({ limits, usdValue: usd, spentTodayUsd, destination: to, category: 'transfer', chainName: chain.name });

	const blockers = [];
	if (raw <= 0n) blockers.push(parsed.max ? `The wallet has no ${asset.symbol} to send on ${chain.name} after gas.` : 'The amount must be greater than zero.');
	if (raw > assetBalance) blockers.push(`The wallet holds ${formatUnits(assetBalance, asset.decimals)} ${asset.symbol} on ${chain.name}, less than the ${formatUnits(raw, asset.decimals)} requested.`);
	const needNative = gasCost + (asset.kind === 'native' ? raw : 0n);
	if (nativeRaw < needNative) {
		blockers.push(`The wallet needs ${formatUnits(needNative - nativeRaw, coin.decimals)} more ${coin.symbol} on ${chain.name} to cover ${asset.kind === 'native' ? 'the amount and ' : ''}gas. Fund ${from}.`);
	}
	if (policyBlock) blockers.push(policyBlock.message);

	return {
		chain,
		from,
		to,
		asset,
		raw,
		gasLimit,
		maxFeePerGas,
		usd,
		policyBlock,
		quote: {
			chain: chain.slug,
			chain_id: chain.chainId,
			chain_name: chain.name,
			from,
			to,
			asset: { symbol: asset.symbol, name: asset.name, address: asset.address, decimals: asset.decimals },
			amount: formatUnits(raw, asset.decimals),
			amount_raw: raw.toString(),
			usd,
			gas: {
				limit: gasLimit.toString(),
				max_fee_per_gas_wei: maxFeePerGas.toString(),
				max_cost: formatUnits(gasCost, coin.decimals),
				max_cost_symbol: coin.symbol,
				max_cost_usd: nativePrice == null ? null : gasNative * nativePrice,
				estimated_from_amount: est.estimated,
			},
			balances: {
				native: { symbol: coin.symbol, amount: formatUnits(nativeRaw, coin.decimals) },
				...(asset.kind === 'erc20' ? { asset: { symbol: asset.symbol, amount: formatUnits(assetBalance, asset.decimals) } } : {}),
			},
			policy: {
				allowlisted: limits.withdraw_allowlist.includes(to),
				per_tx_usd: limits.per_tx_usd,
				daily_usd: limits.daily_usd,
				spent_today_usd: spentTodayUsd,
				frozen: limits.frozen,
				refusal: policyBlock ? { code: policyBlock.code, message: policyBlock.message } : null,
			},
			blockers,
			explorer_from: explorerAddress(chain, from),
		},
	};
}

/** Quote a transfer out of the agent's EVM wallet. Signs nothing. */
export async function quoteLegTransfer({ agentId, userId, input }) {
	const agent = await loadAgentEvmWallet(agentId, { userId });
	const p = await prepareTransfer(agent, input);
	return p.quote;
}

async function claimSlot({ agentId, userId, p, idempotencyKey }) {
	const meta = { chain_id: p.chain.chainId, asset_address: p.asset.address, gas_limit: p.gasLimit.toString() };
	const [row] = await sql`
		INSERT INTO agent_custody_events
			(agent_id, user_id, event_type, category, network, asset, amount_raw, usd, destination,
			 reason, status, idempotency_key, meta)
		VALUES (
			${agentId}, ${userId}, 'spend', 'transfer', ${p.chain.slug}, ${p.asset.symbol}, ${p.raw.toString()},
			${p.usd ?? null}, ${p.to}, 'evm.transfer', 'pending', ${idempotencyKey}, ${JSON.stringify(meta)}::jsonb
		)
		ON CONFLICT (agent_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
		RETURNING id
	`;
	return row?.id ?? null;
}

async function existingTransfer(agentId, idempotencyKey) {
	const [row] = await sql`
		SELECT id, status, signature, network, asset, amount_raw, usd, destination
		FROM agent_custody_events
		WHERE agent_id = ${agentId} AND idempotency_key = ${idempotencyKey}
		LIMIT 1
	`;
	return row || null;
}

function replayResult(row) {
	const chain = EVM_LEG_CHAINS[row.network] || null;
	if (row.status === 'failed') {
		throw new EvmLegError('transfer_failed', 'This transfer already failed. Retry with a fresh idempotency key.', 409, { tx_hash: row.signature || null });
	}
	if (!row.signature) throw new EvmLegError('transfer_in_flight', 'This transfer is already being sent. Check again shortly.', 409);
	return {
		status: row.status === 'confirmed' ? 'confirmed' : 'submitted',
		replayed: true,
		chain: row.network,
		tx_hash: row.signature,
		explorer: chain ? explorerTx(chain, row.signature) : null,
		asset: row.asset,
		amount_raw: row.amount_raw,
		usd: row.usd == null ? null : Number(row.usd),
		to: row.destination,
		custody_id: row.id,
	};
}

/**
 * Send a transfer from the agent's custodial EVM wallet. The same input as the
 * quote; `idempotencyKey` makes a retry return the first send instead of paying
 * twice.
 */
export async function sendLegTransfer({ agentId, userId, input, idempotencyKey }) {
	if (!idempotencyKey) throw new EvmLegError('idempotency_key_required', 'send an idempotency key so a retry cannot pay twice');
	const prior = await existingTransfer(agentId, idempotencyKey);
	if (prior) return replayResult(prior);

	await assertPlatformSigningAllowed(agentId);
	const agent = await loadAgentEvmWallet(agentId, { userId });
	if (!agent.meta?.encrypted_wallet_key) throw new EvmLegError('wallet_unavailable', 'This agent has no custodial EVM key to sign with.', 409);

	// A balance promised to marketplace bidders belongs to the sale.
	const [promised] = await sql`
		SELECT l.id FROM agent_listings l
		WHERE l.agent_id = ${agentId} AND l.include_balance
		  AND (l.status = 'settling' OR (l.status = 'active' AND EXISTS (
		        SELECT 1 FROM agent_listing_bids b WHERE b.listing_id = l.id AND b.status = 'open')))
		LIMIT 1
	`;
	if (promised) {
		throw new EvmLegError('balance_listed', "This wallet's balance is part of a marketplace listing with open bids; delist it before sending.", 409);
	}

	const p = await prepareTransfer(agent, input);
	const unfunded = p.quote.blockers.filter((b) => !p.policyBlock || b !== p.policyBlock.message);
	if (unfunded.length) throw new EvmLegError('transfer_blocked', unfunded.join(' '), 409, { blockers: unfunded });
	await enforceEvmSpend({ agentId, meta: agent.meta, chain: { key: p.chain.slug, name: p.chain.name }, usdValue: p.usd, destination: p.to, category: 'transfer' });

	const custodyId = await claimSlot({ agentId, userId, p, idempotencyKey });
	if (!custodyId) return replayResult(await existingTransfer(agentId, idempotencyKey));

	const fail = async (code, message, status, extra = {}) => {
		await sql`
			UPDATE agent_custody_events
			SET status = 'failed', meta = meta || ${JSON.stringify({ error: code, ...extra })}::jsonb, updated_at = now()
			WHERE id = ${custodyId}
		`;
		return new EvmLegError(code, message, status, extra);
	};

	let account;
	try {
		const pk = await recoverAgentKey(agent.meta.encrypted_wallet_key, {
			agentId,
			userId,
			reason: 'evm.transfer',
			meta: { chain: p.chain.slug, asset: p.asset.symbol, to: p.to },
		});
		account = privateKeyToAccount(pk);
	} catch {
		throw await fail('key_recover_failed', 'The agent key could not be recovered, so nothing was sent.', 500);
	}
	if (getAddress(account.address) !== p.from) {
		throw await fail('wallet_mismatch', "The stored key does not match this agent's wallet address, so nothing was sent.", 500);
	}

	const wallet = evmLegWalletClient(p.chain, account);
	let hash;
	try {
		hash =
			p.asset.kind === 'native'
				? await wallet.sendTransaction({ to: p.to, value: p.raw, gas: p.gasLimit, maxFeePerGas: p.maxFeePerGas })
				: await wallet.writeContract({ address: p.asset.address, abi: erc20Abi, functionName: 'transfer', args: [p.to, p.raw], gas: p.gasLimit, maxFeePerGas: p.maxFeePerGas });
	} catch (err) {
		const reason = String(err?.shortMessage || err?.message || err).slice(0, 300);
		throw await fail('send_failed', `The transfer was not sent: ${reason}`, 502, { reason });
	}
	await sql`
		UPDATE agent_custody_events
		SET signature = ${hash}, meta = meta || ${JSON.stringify({ tx_hash: hash })}::jsonb, updated_at = now()
		WHERE id = ${custodyId}
	`;

	const result = {
		replayed: false,
		chain: p.chain.slug,
		chain_name: p.chain.name,
		tx_hash: hash,
		explorer: explorerTx(p.chain, hash),
		from: p.from,
		to: p.to,
		asset: p.quote.asset,
		amount: p.quote.amount,
		amount_raw: p.quote.amount_raw,
		usd: p.usd,
		custody_id: custodyId,
	};
	let receipt;
	try {
		receipt = await evmLegPublicClient(p.chain).waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
	} catch {
		// Sent but not yet mined inside the window: the row stays pending with
		// its hash, and a retry with the same key reports it.
		return { ...result, status: 'submitted' };
	}
	if (receipt.status !== 'success') {
		await fail('reverted', 'The transfer reverted on chain.', 502, { tx_hash: hash });
		return { ...result, status: 'failed', block_number: receipt.blockNumber.toString() };
	}
	await sql`
		UPDATE agent_custody_events
		SET status = 'confirmed', meta = meta || ${JSON.stringify({ block_number: receipt.blockNumber.toString() })}::jsonb, updated_at = now()
		WHERE id = ${custodyId}
	`;
	return { ...result, status: 'confirmed', block_number: receipt.blockNumber.toString() };
}
