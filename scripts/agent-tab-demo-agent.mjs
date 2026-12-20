// Create (or refresh) the agent the /agent-tab demo talks to: a published
// three.ws agent owned by a real account, answering on a paid model so a
// visitor's tab pays for each reply, with a 20% owner markup paid to a Base
// Sepolia address. docs/agent-tab.md, "Try it".
//
//   DATABASE_URL=<the database the server uses> \
//     node scripts/agent-tab-demo-agent.mjs --owner <account email or user id> [--payout 0x...] [--model <id>]
//
// Then set AGENT_TAB_DEMO_AGENT_ID=<printed id> on that server.
//
// --payout   where the owner markup goes. Without it, a fresh key is made with
//            generatePrivateKey() and kept in ~/.config/three-ws/agent-tab/demo-payout.json
//            (mode 600), so the markup lands somewhere the owner controls.
//            Testnet only: the demo runs on Base Sepolia.
// --model    the agent's own model. Default anthropic/claude-haiku-4.5 through
//            OpenRouter: the cheapest paid model in the catalog that answers well
//            (about $0.003 a reply at list price), and a paid one is what makes
//            the tab pay.
// Rerunning with the same owner updates the same agent (matched by name), so
// the id the server knows stays valid.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { getAddress, isAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sql } from '../api/_lib/db.js';
import { MODEL_CATALOG } from '../api/_lib/chat-models.js';
import { normalizeTabSettings } from '../api/_lib/agent-tab/owner-settings.js';
import { resolveAiCharge } from '../api/_lib/pricing/ai-charges.js';

const NAME = 'Tab';
const MARKUP_BPS = 2000;
const PAYOUT_FILE = join(homedir(), '.config/three-ws/agent-tab/demo-payout.json');
const DESCRIPTION =
	'The Agent Tab demo on Base Sepolia: a visitor signs once for a few test dollars, each reply is paid from that tab, and what is left goes back when they close it.';
const PERSONA = [
	'You are Tab, the guide on the three.ws Agent Tab demo page.',
	'The visitor in front of you opened a tab: they signed one gasless USDC authorization on Base Sepolia (test money), the money sits in Base\'s AuthCaptureEscrow contract, and each of your replies is charged against it. Your owner adds a 20% markup, which is paid to the owner in the same onchain payout as the platform\'s share. When they close the tab, everything unused goes straight back to their wallet, and if three.ws vanished they could reclaim it from the escrow themselves after 24 hours.',
	'Answer what they ask in two to four short sentences. When it fits, point at what they can watch on the page: their tab panel, the payouts with both legs and Basescan links, and the refund when they close. Never claim mainnet money, real dollars, or anything about Coinbase beyond the contracts named here.',
].join('\n\n');

const { values } = parseArgs({
	options: {
		owner: { type: 'string' },
		payout: { type: 'string' },
		model: { type: 'string', default: 'anthropic/claude-haiku-4.5' },
	},
});
assert.ok(values.owner, 'pass --owner <account email or user id>: the demo agent belongs to a real account');
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must point at the database the server uses');

const model = values.model;
const entry = MODEL_CATALOG[model];
assert.ok(entry, `${model} is not in the model catalog (api/_lib/chat-models.js)`);
assert.equal(resolveAiCharge({ provider: entry.provider, model }).mode, 'paid', `${model} must be a paid model, or a tab never pays for a reply`);

function payoutAddress() {
	if (values.payout) {
		assert.ok(isAddress(values.payout), '--payout must be a 0x address');
		return getAddress(values.payout);
	}
	if (existsSync(PAYOUT_FILE)) return privateKeyToAccount(JSON.parse(readFileSync(PAYOUT_FILE, 'utf8')).key).address;
	mkdirSync(dirname(PAYOUT_FILE), { recursive: true, mode: 0o700 });
	const key = generatePrivateKey();
	const note = 'Base Sepolia payout key for the /agent-tab demo agent owner markup. Testnet only.';
	writeFileSync(PAYOUT_FILE, `${JSON.stringify({ note, key }, null, 2)}\n`, { mode: 0o600 });
	chmodSync(PAYOUT_FILE, 0o600);
	console.log(`new payout key written to ${PAYOUT_FILE} (mode 600)`);
	return privateKeyToAccount(key).address;
}

const ownerArg = values.owner.trim();
const [owner] = /^[0-9a-f-]{36}$/i.test(ownerArg)
	? await sql`select id, email from users where id = ${ownerArg} limit 1`
	: await sql`select id, email from users where lower(email::text) = lower(${ownerArg}) limit 1`;
assert.ok(owner, `no account ${ownerArg}`);

const tab = normalizeTabSettings({ markup_bps: MARKUP_BPS, payout_address: payoutAddress() });
const meta = { brain: { provider: entry.provider, model }, tab, tags: ['agent-tab', 'demo', 'base-sepolia'] };

const [existing] = await sql`
	select id, meta from agent_identities
	where user_id = ${owner.id} and name = ${NAME} and deleted_at is null and meta ? 'tab'
	order by created_at asc limit 1
`;
let agentId;
if (existing) {
	const merged = { ...(existing.meta || {}), ...meta };
	await sql`
		update agent_identities
		set meta = ${JSON.stringify(merged)}::jsonb, description = ${DESCRIPTION}, persona_prompt = ${PERSONA},
			is_published = true, updated_at = now()
		where id = ${existing.id}
	`;
	agentId = existing.id;
	console.log('updated the demo agent');
} else {
	const [row] = await sql`
		insert into agent_identities (user_id, name, description, persona_prompt, meta, is_published)
		values (${owner.id}, ${NAME}, ${DESCRIPTION}, ${PERSONA}, ${JSON.stringify(meta)}::jsonb, true)
		returning id
	`;
	agentId = row.id;
	console.log('created the demo agent');
}

console.log(`agent      ${agentId} (owner ${owner.email})`);
console.log(`model      ${entry.provider}/${model}`);
console.log(`markup     ${tab.markup_bps / 100}% to ${tab.payout_address}`);
console.log(`\nset on the server: AGENT_TAB_DEMO_AGENT_ID=${agentId}`);
process.exit(0);
