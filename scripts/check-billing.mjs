// Show who pays for AI models under the rules in force, and what it costs them.
//
//   npm run billing:check                       the rules, and a few examples
//   npm run billing:check -- grok-4.7 claude-opus-5
//   AI_CHARGES="xai/*=paid@1.5" npm run billing:check -- grok-4.7
//
// Reads AI_CHARGES from the environment or .env. Guide: docs/ai-charges.md

import { MODEL_CATALOG, resolveModelId } from '../api/_lib/chat-models.js';
import { priceAiCall } from '../api/_lib/ai-billing.js';
import { costMicroUsd } from '../api/_lib/llm-pricing.js';
import { aiCharges, parseAiCharges, resolveAiCharge } from '../api/_lib/pricing/ai-charges.js';

const TYPICAL = { input: 2_000, output: 500 };
const usd = (n) => (n === 0 ? 'nothing' : `$${n.toFixed(n < 0.01 ? 5 : 4)}`);

function priceOf(rule, charges) {
	if (rule.mode !== 'paid') return '';
	if (rule.usdPerRequest != null) return ` $${rule.usdPerRequest} a call`;
	return ` ${rule.markup ?? charges['*'].markup} x what it costs us`;
}

const charges = aiCharges();
const { charges: fromEnv, invalid } = parseAiCharges(process.env.AI_CHARGES);
console.log('Rules in force:');
for (const [key, rule] of Object.entries(charges)) {
	console.log(`  ${key.padEnd(24)} ${rule.mode}${priceOf(rule, charges)}${fromEnv[key] ? '  (AI_CHARGES)' : ''}`);
}
for (const text of invalid) console.error(`IGNORED, cannot be read: ${text}`);

const asked = process.argv.slice(2);
const models = asked.length ? asked : ['grok-4.7', 'claude-opus-5', 'gpt-5.6-luna', 'openai/gpt-oss-120b'];
console.log(`\nA typical message (${TYPICAL.input.toLocaleString('en-US')} tokens in, ${TYPICAL.output} out):`);
for (const name of models) {
	const model = resolveModelId(name);
	const provider = MODEL_CATALOG[model]?.provider;
	if (!provider) {
		console.error(`  ${name.padEnd(28)} not in the model catalog (api/_lib/chat-models.js)`);
		process.exitCode = 1;
		continue;
	}
	const rule = resolveAiCharge({ provider, model });
	const cost = rule.free ? 0 : costMicroUsd({ provider, model, ...TYPICAL });
	const price = priceAiCall({ rule, provider, model, ...TYPICAL });
	const ours = cost == null ? 'an unknown amount' : usd(cost / 1e6);
	console.log(`  ${model.padEnd(28)} ${rule.mode.padEnd(10)} they pay ${usd(price).padEnd(9)} it costs us ${ours.padEnd(9)} rule ${rule.key}`);
}
if (invalid.length) process.exitCode = 1;
