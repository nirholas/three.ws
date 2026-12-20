// The owner's Agent Tab settings on an agent: meta.tab (docs/agent-tab.md,
// "Owner markup"). Written only through PATCH /api/agents/:id { tabMarkup },
// never by a raw meta merge, so a stored value has always passed these checks.
//
//   meta.tab.markup_bps       0 to 10000 (2500 = 25%) added to what a visitor's
//                             tab pays for each reply
//   meta.tab.payout_address   optional checksummed EVM address for the markup;
//                             unset means the agent's first 0x payout wallet

import { getAddress, isAddress } from 'viem';
import { agentPayoutWallets } from '../agent-payout-wallets.js';
import { agentTabConfig, markupShareBps } from './service.js';

const DEFAULT_MAX_FEE_BPS = 8000;

function invalid(message) {
	return Object.assign(new Error(message), { status: 400, code: 'validation_error' });
}

/**
 * Validate `{ markup_bps, payout_address? }` (or null to clear). Returns the
 * value to store at meta.tab, or null. Throws a 400 error with a readable message.
 * @param {unknown} input
 * @returns {{ markup_bps: number, payout_address?: string }|null}
 */
export function normalizeTabSettings(input) {
	if (input === null) return null;
	if (!input || typeof input !== 'object' || Array.isArray(input)) {
		throw invalid('tabMarkup must be an object like { "markup_bps": 2500 }, or null to clear it.');
	}
	const raw = input.markup_bps ?? input.markupBps;
	const bps = Number(raw);
	if (raw === undefined || raw === null || raw === '' || !Number.isInteger(bps) || bps < 0 || bps > 10_000) {
		throw invalid('markup_bps must be a whole number from 0 to 10000 (2500 is 25%).');
	}
	const maxFeeBps = agentTabConfig()?.maxFeeBps ?? DEFAULT_MAX_FEE_BPS;
	if (markupShareBps(bps) > maxFeeBps) {
		throw invalid('That markup is larger than a tab can carry. Pick a lower one.');
	}
	const out = { markup_bps: bps };
	const addr = input.payout_address ?? input.payoutAddress;
	if (addr !== undefined && addr !== null && String(addr).trim() !== '') {
		const a = String(addr).trim();
		if (!isAddress(a, { strict: false })) throw invalid('payout_address must be an EVM address (0x followed by 40 hex characters).');
		out.payout_address = getAddress(a);
	}
	return out;
}

/**
 * Where the markup goes and where that address came from, for the settings UI.
 * Mirrors the service's choice when a tab opens.
 * @returns {Promise<{ address: string|null, source: 'setting'|'payout_wallet'|null }>}
 */
export async function tabPayoutFor(agentId, meta) {
	const set = meta?.tab?.payout_address;
	if (typeof set === 'string' && isAddress(set)) return { address: getAddress(set), source: 'setting' };
	const evm = (await agentPayoutWallets(agentId)).find((w) => /^0x[0-9a-fA-F]{40}$/.test(w));
	return evm ? { address: getAddress(evm), source: 'payout_wallet' } : { address: null, source: null };
}

// One example visitor message for the settings card: a short question with
// the agent's context, and a few sentences back.
export const EXAMPLE_MESSAGE = Object.freeze({ input: 1_500, output: 400 });

/**
 * The Agent Tab block of an agent's /spend card: the markup, where it goes,
 * and what one example message costs a visitor on the agent's own model.
 * `models` are the models a visitor's message may run on (the embed brain, the
 * agent's default); the example uses the first one visitors pay for, and is
 * null when every one is free.
 */
export async function tabSettingsCard({ agentId, meta, models = [] }) {
	const { priceAiCall, tabChargeUnits } = await import('../ai-billing.js');
	const { resolveAiCharge } = await import('../pricing/ai-charges.js');
	const { MODEL_CATALOG } = await import('../chat-models.js');
	const markupBps = Math.min(10_000, Math.max(0, Math.trunc(Number(meta?.tab?.markup_bps) || 0)));
	const payout = await tabPayoutFor(agentId, meta);
	const effectiveBps = payout.address ? markupBps : 0;
	const config = agentTabConfig();
	let example = null;
	for (const model of models) {
		const provider = model ? MODEL_CATALOG[model]?.provider : null;
		if (!provider) continue;
		const rule = resolveAiCharge({ provider, model });
		const price = priceAiCall({ rule, provider, model, ...EXAMPLE_MESSAGE });
		if (price > 0) {
			const units = tabChargeUnits(price, effectiveBps);
			const ownerUnits = (units * BigInt(markupShareBps(effectiveBps))) / 10_000n;
			example = {
				model,
				input_tokens: EXAMPLE_MESSAGE.input,
				output_tokens: EXAMPLE_MESSAGE.output,
				price_usd: Number(tabChargeUnits(price, 0)) / 1e6,
				visitor_usd: Number(units) / 1e6,
				owner_usd: Number(ownerUnits) / 1e6,
			};
			break;
		}
	}
	return {
		enabled: Boolean(config),
		chain_id: config?.chainId ?? null,
		markup_bps: markupBps,
		effective_markup_bps: effectiveBps,
		payout_address: typeof meta?.tab?.payout_address === 'string' ? meta.tab.payout_address : null,
		payout,
		max_fee_bps: config?.maxFeeBps ?? DEFAULT_MAX_FEE_BPS,
		example,
	};
}
