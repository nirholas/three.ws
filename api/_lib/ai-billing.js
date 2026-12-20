// Charge a person's credits for a model call, by the rules in
// pricing/ai-charges.js. Guide: docs/ai-charges.md.
//
// Call openAiCharge() before the model, settle() with the real usage after it, and
// close() at the end. openAiCharge refuses before anything is spent: a model that is off, a
// signed-out caller on a paid model, or too little credit. Otherwise it sets the
// expected price aside, and settle() takes the real one.
//
// A person never pays for more than they picked:
//   - A free lane that steps in for a paid model costs nothing.
//   - A dearer model that steps in costs what the picked one would have.
//   - A call that was free to start with stays free, whatever answers it.

import { randomUUID } from 'node:crypto';
import { holdCredits, releaseHold } from './credits.js';
import { InferenceBillingError, assertInferenceAllowed, chargeInference, getInferenceBudget } from './inference-billing.js';
import { costMicroUsd, modelPrice } from './llm-pricing.js';
import { insertNotification } from './notify.js';
import { INFERENCE_USD_PER_MTOK } from './pricing/catalog.js';
import { isFreeToUs, resolveAiCharge } from './pricing/ai-charges.js';

// Replies are far shorter than the ceiling callers ask for. Holding the ceiling
// would lock people with a few dollars out of models they can afford.
const HOLD_OUTPUT_TOKENS = 2_000;
const CREDITS_URL = 'https://three.ws/credits';

const micro = (usd) => Math.ceil(usd * 1e6 - 1e-9) / 1e6;

/**
 * What one call costs the person, in USD.
 * @param {{ rule: object, provider: string, model: string, input?: number, output?: number,
 *   cacheWrite?: number, cacheRead?: number, reportedCostUsd?: number|null }} call
 */
export function priceAiCall({ rule, provider, model, input = 0, output = 0, cacheWrite = 0, cacheRead = 0, reportedCostUsd = null }) {
	if (rule.mode !== 'paid') return 0;
	const servedFree = isFreeToUs(provider, model);
	if (servedFree && !rule.free) return 0;
	if (rule.usdPerRequest != null) return rule.usdPerRequest;
	if (servedFree) return 0;
	const tokens = input + cacheWrite + cacheRead;
	if (rule.usdPerMTok) return micro(((tokens * rule.usdPerMTok[0] + output * rule.usdPerMTok[1]) / 1e6) * rule.markup);
	const cost = costMicroUsd({ provider, model, input, output, cacheWrite, cacheRead, reportedCostUsd });
	// A model we hold no price for is sold at the published agent rate, which
	// already carries a margin. It is never given away by accident.
	if (cost === null) return micro((tokens * INFERENCE_USD_PER_MTOK.input + output * INFERENCE_USD_PER_MTOK.output) / 1e6);
	return micro((cost / 1e6) * rule.markup);
}

/**
 * What people pay for a model, as [input, output] USD per million tokens, for the
 * catalogs that publish prices. Null when there is no per-token price to show.
 */
export function sellPrice(provider, model) {
	const rule = resolveAiCharge({ provider, model });
	if (rule.mode === 'off' || (rule.mode === 'paid' && rule.usdPerRequest != null)) return null;
	if (rule.mode !== 'paid') return [0, 0];
	const list = rule.usdPerMTok || modelPrice(model);
	return list && list.map((usd) => Math.round(usd * rule.markup * 1e4) / 1e4);
}

const NOTHING = Object.freeze({ chargedUsd: 0, shortfallUsd: 0, balanceUsd: null });

function unbilled(rule) {
	return { billed: false, rule, settle: async () => NOTHING, close: async () => {} };
}

/** A charge for calls nobody is billed for. */
export const NO_CHARGE = Object.freeze(unbilled(null));

function notEnough(err, model) {
	const need = err.required_usd;
	const price = need < 0.01 ? 'less than a cent' : `about $${need.toFixed(2)}`;
	// Enough for this call, and never an amount too small to bother buying.
	const amount = Math.max(5, Math.ceil(need * 10));
	return new InferenceBillingError(
		402,
		'insufficient_credits',
		`${model} is paid from credits. This message needs ${price} and your balance is $${err.available_usd.toFixed(2)}. Add credits at ${CREDITS_URL}, or pick a free model.`,
		{
			model,
			balance_usd: err.available_usd,
			required_usd: need,
			recover: { action: 'topup', url: `${CREDITS_URL}?amount=${amount}` },
		},
	);
}

/**
 * Decide who pays for a call and reserve the money.
 *
 * @param {object} call
 * @param {string|null} call.userId   whose credits pay
 * @param {object|null} [call.agent]  set when the call runs for one of the payer's own
 *   agents, which then counts it against that agent's budget and token ceilings
 * @param {string} call.provider
 * @param {string} call.model         the model the person picked
 * @param {boolean} [call.ownKey]     it runs on the caller's own provider key
 * @param {number} [call.inputTokens] an estimate, used only to size the hold
 * @param {number} [call.maxOutputTokens]
 * @returns {Promise<{ billed: boolean, rule: object,
 *   settle: (served: object) => Promise<{ chargedUsd: number, shortfallUsd: number, balanceUsd: number|null }>,
 *   close: () => Promise<void> }>}
 * @throws {InferenceBillingError} 401, 402 or 403, each written for the person
 */
export async function openAiCharge({ userId, agent = null, provider, model, ownKey = false, inputTokens = 0, maxOutputTokens = HOLD_OUTPUT_TOKENS }) {
	const rule = resolveAiCharge({ provider, model, ownKey });
	if (rule.mode === 'off') {
		throw new InferenceBillingError(403, 'model_off', `${model} is not offered here. Pick another model, or add your own key for it in your account settings.`);
	}
	if (rule.mode !== 'paid') return unbilled(rule);

	const expected = priceAiCall({ rule, provider, model, input: inputTokens, output: Math.min(maxOutputTokens, HOLD_OUTPUT_TOKENS) });
	if (!(expected > 0)) return unbilled(rule);
	if (!userId) throw new InferenceBillingError(401, 'unauthorized', `${model} is paid from credits. Sign in to use it, or pick a free model.`);

	let holdId;
	try {
		holdId = await holdCredits({ userId, amountUsd: expected });
	} catch (err) {
		throw err?.code === 'insufficient_credits' ? notEnough(err, model) : err;
	}
	const close = async () => {
		const id = holdId;
		holdId = null;
		await releaseHold(id).catch((err) => console.warn('[ai-billing] hold not released, it will expire:', err?.message));
	};
	if (agent) {
		try {
			await assertInferenceAllowed({ userId, agent });
		} catch (err) {
			await close();
			throw err;
		}
	}

	return {
		billed: true,
		rule,
		close,
		/** Take the real price. Call it once per model call, and before close(). Never throws. */
		async settle({ provider: servedBy, model: served, input = 0, output = 0, cacheWrite = 0, cacheRead = 0, reportedCostUsd = null, estimated = false, ownKey: servedOnOwnKey = false, callId = randomUUID() }) {
			if (servedOnOwnKey) return NOTHING;
			const usage = { input, output, cacheWrite, cacheRead };
			const price = priceAiCall({ rule, provider: servedBy, model: served, ...usage, reportedCostUsd });
			const asPicked = priceAiCall({ rule, provider, model, ...usage });
			// The provider's own figure for the picked model is the truth, even above list price.
			const owed = served === model || !(asPicked > 0) ? price : Math.min(price, asPicked);
			if (!(owed > 0)) return NOTHING;
			try {
				return await chargeInference({
					userId,
					agentId: agent?.id ?? null,
					callId,
					inputTokens: input + cacheWrite + cacheRead,
					outputTokens: output,
					estimated,
					provider: servedBy,
					model: served,
					priceUsd: owed,
					billedModel: model,
				});
			} catch (err) {
				// The answer is already with the person, so this is our loss, not their error.
				console.error('[ai-billing] charge failed', { model, owed, message: err?.message });
				return NOTHING;
			}
		},
	};
}

// Agents whose owner already heard today that a free model is answering.
const toldToday = new Map();

function tellOwner(agent, model, reason) {
	const day = new Date().toISOString().slice(0, 10);
	if (toldToday.get(agent.id) === day) return;
	if (toldToday.size > 5_000) toldToday.clear();
	toldToday.set(agent.id, day);
	void insertNotification(agent.user_id, 'agent_model_unfunded', {
		agent_id: agent.id,
		agent_name: agent.name || null,
		model,
		reason,
		link: reason === 'insufficient_credits' ? '/credits' : `/spend?agent=${agent.id}`,
	});
}

const UNITS_PER_USD = 1_000_000;
const usdOfUnits = (units) => Number(units) / UNITS_PER_USD;

/**
 * What a visitor's tab pays for a call the platform prices at `priceUsd`, in
 * USDC base units: the price times (1 + markup), rounded up to the unit. Of
 * that, the capture fee (meter.js planCaptures) sends floor(units * share) to
 * the owner, so the platform always keeps at least its own price.
 * @param {number} priceUsd
 * @param {number} markupBps 0 to 10000
 * @returns {bigint}
 */
export function tabChargeUnits(priceUsd, markupBps = 0) {
	const price = BigInt(Math.ceil(priceUsd * UNITS_PER_USD - 1e-6));
	const m = BigInt(Math.min(10_000, Math.max(0, Math.trunc(Number(markupBps) || 0))));
	return (price * (10_000n + m) + 9_999n) / 10_000n;
}

/**
 * The charge for a visitor who brought an Agent Tab (docs/agent-tab.md), or
 * null when the tab cannot pay for this call. It prices the call exactly as a
 * credit charge does, adds the owner markup the tab was opened with, and
 * records the use on the tab; nothing is held from anyone's credits. What
 * happened is written to `tab.outcome` so the caller can tell the visitor.
 */
async function openTabCharge({ agent, tab, rule, call }) {
	const { agentTabConfig, chargeTab, findActiveTab, getTab, markupShareBps } = await import('./agent-tab/service.js');
	if (!agentTabConfig()) {
		tab.outcome = { status: 'off' };
		return null;
	}
	const found = await findActiveTab({ agentId: agent.id, tabId: tab.id, token: tab.token }).catch((err) => {
		console.warn('[ai-billing] tab lookup failed:', err?.message);
		return null;
	});
	if (!found) {
		tab.outcome = { status: 'inactive' };
		return null;
	}
	const { provider, model, inputTokens = 0, maxOutputTokens = HOLD_OUTPUT_TOKENS } = call;
	const markupBps = found.owner_payout ? found.markup_bps : 0;
	const expected = priceAiCall({ rule, provider, model, input: inputTokens, output: Math.min(maxOutputTokens, HOLD_OUTPUT_TOKENS) });
	const expectedUnits = expected > 0 ? tabChargeUnits(expected, markupBps) : 0n;
	if (BigInt(found.remaining_units) < expectedUnits) {
		tab.outcome = { status: 'exhausted', tab_id: found.id, remaining_usd: found.remaining_usd, needed_usd: usdOfUnits(expectedUnits) };
		return null;
	}
	tab.outcome = { status: 'billing', tab_id: found.id, remaining_usd: found.remaining_usd, markup_bps: markupBps };
	return {
		billed: true,
		rule,
		payer: 'tab',
		tabId: found.id,
		close: async () => {},
		/** Record the real price on the tab. Call it once per model call. Never throws. */
		async settle({ provider: servedBy, model: served, input = 0, output = 0, cacheWrite = 0, cacheRead = 0, reportedCostUsd = null, ownKey: servedOnOwnKey = false, callId = randomUUID() }) {
			if (servedOnOwnKey) return NOTHING;
			const usage = { input, output, cacheWrite, cacheRead };
			const price = priceAiCall({ rule, provider: servedBy, model: served, ...usage, reportedCostUsd });
			const asPicked = priceAiCall({ rule, provider, model, ...usage });
			const owed = served === model || !(asPicked > 0) ? price : Math.min(price, asPicked);
			if (!(owed > 0)) return NOTHING;
			const units = tabChargeUnits(owed, markupBps);
			try {
				await chargeTab({
					tabId: found.id,
					amountUnits: units,
					creator: markupBps > 0 ? found.owner_payout : null,
					creatorShareBps: markupShareBps(markupBps),
					memo: `${servedBy}/${served}`,
					callId,
				});
			} catch (err) {
				// The answer is already with the visitor; a tab that ran short mid-call is our loss.
				tab.outcome = { status: err?.code === 'tab_exhausted' ? 'exhausted' : 'charge_failed', tab_id: found.id };
				console.error('[ai-billing] tab charge failed', { tab: found.id, units: String(units), code: err?.code, message: err?.message });
				return NOTHING;
			}
			const after = await getTab(found.id).catch(() => null);
			const chargedUsd = usdOfUnits(units);
			tab.outcome = { status: 'charged', tab_id: found.id, charged_usd: chargedUsd, remaining_usd: after?.remaining_usd ?? null };
			return { chargedUsd, shortfallUsd: 0, balanceUsd: null, tab: { id: found.id, charged_usd: chargedUsd, remaining_usd: after?.remaining_usd ?? null } };
		},
	};
}

/**
 * Open the charge for a turn on an agent's own configured model. The owner pays.
 *
 * Anyone else's message is billed to the owner only once the owner has put a
 * dollar budget on the agent (/spend): that is the owner saying how much other
 * people may spend for them. A visitor who brings an active Agent Tab for this
 * agent (`tab`, from readTabHeader in api/_lib/agent-tab/header.js) pays for
 * themselves instead, plus the owner's markup; when the tab cannot cover the
 * call, the turn falls back to those owner rules, and `tab.outcome` says why.
 * One call is never billed to both the tab and the owner.
 *
 * @param {{ agent: { id: string, user_id: string, name?: string, meta?: object }|null,
 *   callerId?: string|null, tab?: { id: string, token: string, outcome?: object }|null,
 *   provider: string, model: string, ownKey?: boolean,
 *   inputTokens?: number, maxOutputTokens?: number }} call
 * @returns {Promise<object|null>} the charge, or null when a free model must answer
 *   instead. The owner is told once a day when that happens.
 */
export async function openAgentCharge({ agent, callerId = null, tab = null, ...call }) {
	const rule = resolveAiCharge(call);
	if (rule.mode !== 'paid' && rule.mode !== 'off') return unbilled(rule);
	if (!agent?.user_id) return null;
	if (tab && callerId !== agent.user_id && rule.mode === 'paid') {
		const paidByTab = await openTabCharge({ agent, tab, rule, call });
		if (paidByTab) return paidByTab;
	}
	if (callerId !== agent.user_id && !getInferenceBudget(agent.meta)) {
		tellOwner(agent, call.model, 'no_budget');
		return null;
	}
	try {
		return await openAiCharge({ ...call, userId: agent.user_id, agent });
	} catch (err) {
		if (!(err.status >= 400 && err.status < 500)) throw err;
		// A spent budget or token ceiling already sends its own notice.
		if (err.code === 'insufficient_credits') tellOwner(agent, call.model, err.code);
		return null;
	}
}
