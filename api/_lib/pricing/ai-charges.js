// Who pays for an AI model call, and how much.
//
// This is the file to edit when you add a provider key and want to decide
// whether people pay for it. Guide with recipes: docs/ai-charges.md. To see what
// a model costs under the rules in force: `npm run billing:check -- grok-4.7`.
//
// Every rule can also be set from the environment, without a code change:
//
//   AI_CHARGES="xai/*=paid@1.5; groq/*=free; openai/o3-pro=off"
//
// Modes:
//   free       costs nothing.
//   allowance  free within the daily limits the surface already has.
//   paid       paid from credits. Signed-out callers cannot use it.
//   off        our key is never used. People can still use their own key.
//
// Other fields:
//   markup         multiplies what the provider charges us. 1 means at cost.
//   usdPerRequest  a flat price per call, in place of the token price.
//   usdPerMTok     [input, output] provider price, for a model we have no price for.
//
// The three-ws/agent model is the one exception: it is sold at the published
// rate in catalog.js (INFERENCE_USD_PER_MTOK) whichever lane answers.

import { MODEL_CATALOG, isFreeTierModel, resolveModelId } from '../chat-models.js';
import { isFreeLane } from '../llm-pricing.js';
import { INFERENCE_MIN_MARGIN } from './inference-models.js';

/**
 * Keys, from most to least specific:
 *   own-key                             the caller brought their own provider key
 *   provider/model, provider/prefix*    the longest match wins
 *   free-models                         models that cost us nothing
 *   provider/*                          everything else from that provider
 *   *                                   everything else; must exist
 */
export const AI_CHARGES = Object.freeze({
	// The margin the published three-ws/agent rate already has to clear.
	'*': { mode: 'paid', markup: 1 + INFERENCE_MIN_MARGIN },
	'free-models': { mode: 'allowance' },
	'own-key': { mode: 'free' },
	// IBM bills these against a trial entitlement, not per token.
	'watsonx/*': { mode: 'allowance' },
	'orchestrate/*': { mode: 'allowance' },
});

const MODES = new Set(['free', 'allowance', 'paid', 'off']);
const ENTRY = /^([^\s=]+)\s*=\s*([a-z]+)(?:@(\d+(?:\.\d+)?))?(?:#(\d+(?:\.\d+)?))?$/i;

// One vendor, several names: the transport that serves a model is not what an
// owner thinks of when they write a rule for "Claude" or "Grok".
const VENDOR_ALIASES = { grok: 'xai', 'x-ai': 'xai', 'vertex-anthropic': 'anthropic' };
const vendor = (name) => {
	const base = String(name || '').toLowerCase().split(/[#:]/)[0];
	return VENDOR_ALIASES[base] || base;
};

/**
 * Read AI_CHARGES. Entries are separated by `;` or `,` and look like
 * `key=mode`, with an optional `@markup` and `#usd per request`.
 * @returns {{ charges: Record<string, object>, invalid: string[] }} `invalid`
 *   entries are ignored, so report them.
 */
export function parseAiCharges(value) {
	const charges = {};
	const invalid = [];
	for (const entry of String(value ?? '').split(/[;,]/)) {
		const text = entry.trim();
		if (!text) continue;
		const [, rawKey, mode, markup, flat] = ENTRY.exec(text) ?? [];
		const isKey = rawKey === '*' || rawKey === 'own-key' || rawKey === 'free-models' || rawKey?.includes('/');
		if (!isKey || !MODES.has(mode.toLowerCase())) {
			invalid.push(text);
			continue;
		}
		const slash = rawKey.indexOf('/');
		const key = slash === -1 ? rawKey : `${vendor(rawKey.slice(0, slash))}${rawKey.slice(slash).toLowerCase()}`;
		charges[key] = {
			mode: mode.toLowerCase(),
			...(markup ? { markup: Number(markup) } : {}),
			...(flat ? { usdPerRequest: Number(flat) } : {}),
		};
	}
	return { charges, invalid };
}

/** The rules in force: the ones above, with the environment's on top. */
export function aiCharges(value = process.env.AI_CHARGES) {
	return { ...AI_CHARGES, ...parseAiCharges(value).charges };
}

/** Whether serving this model costs us nothing. */
export function isFreeToUs(provider, model) {
	return isFreeTierModel(model) || isFreeLane(provider, model);
}

// Every name a rule may know this model by: as served, by the vendor in an
// OpenRouter id (anthropic/claude-opus-5), and by the catalog's own provider.
function ruleIds(provider, model) {
	const id = String(model || '').toLowerCase();
	const ids = [`${vendor(provider)}/${id}`];
	const slash = id.indexOf('/');
	if (slash > 0) ids.push(`${vendor(id.slice(0, slash))}${id.slice(slash)}`);
	const home = MODEL_CATALOG[resolveModelId(model)]?.provider;
	if (home) ids.push(`${vendor(home)}/${id}`);
	return [...new Set(ids)];
}

/**
 * Find the rule for one call.
 * @param {{ provider: string, model: string, ownKey?: boolean, charges?: Record<string, object> }} call
 * @returns {{ key: string, mode: string, markup: number, usdPerRequest?: number, usdPerMTok?: number[], free: boolean }}
 */
export function resolveAiCharge({ provider, model, ownKey = false, charges = aiCharges() }) {
	const ids = ruleIds(provider, model);
	const free = isFreeToUs(provider, model);
	const providerKeys = ids.map((id) => `${id.slice(0, id.indexOf('/'))}/*`);
	const modelKey = Object.keys(charges)
		.filter((key) => {
			if (!key.includes('/') || providerKeys.includes(key)) return false;
			return key.endsWith('*') ? ids.some((id) => id.startsWith(key.slice(0, -1))) : ids.includes(key);
		})
		.sort((a, b) => b.length - a.length)[0];
	const key =
		(ownKey && 'own-key') ||
		modelKey ||
		(free && 'free-models') ||
		providerKeys.find((k) => charges[k]) ||
		'*';
	const rule = charges[key];
	return { ...rule, key, free, markup: rule.markup ?? charges['*'].markup ?? 1 };
}
