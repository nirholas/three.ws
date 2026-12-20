// Agent Tab through the real HTTP routes, against the REAL AuthCaptureEscrow
// v1.1 and USDC on a local anvil fork of Base mainnet. Fresh random keys only
// (never anvil's default accounts: forks of live chains carry sweepers on them).
//
// What runs for real: server/index.mjs with the vercel.json route table, the
// /api/tab/* handlers, the cron gate and /api/cron/agent-tab-sweep, the service,
// Postgres, viem, the escrow contract. Charges are recorded in-process with
// chargeTab (no public route charges a tab; the billing hook does that).
//
// Setup (see docs/agent-tab.md, "Run it locally against a fork"):
//   anvil --fork-url https://base-rpc.publicnode.com --port 8547
//   a throwaway Postgres behind the local Neon HTTP proxy (scripts/use-local-neon.mjs)
//     with api/_lib/migrations/20261218120000_agent_tabs.sql applied and an
//     agent_identities table
//   AGENT_TAB_OPERATOR_KEY, AGENT_TAB_TREASURY (fresh), AGENT_TAB_CHAIN_ID=8453,
//   AGENT_TAB_RPC_URL=http://127.0.0.1:8547, AGENT_TAB_SETTLE_THRESHOLD_USD=0.30,
//   CRON_SECRET, DATABASE_URL in the environment of BOTH the server and this script:
//   PORT=5553 node --import ./scripts/use-local-neon.mjs server/index.mjs
//   API=http://127.0.0.1:5553 RPC=http://127.0.0.1:8547 \
//     node --import ./scripts/use-local-neon.mjs scripts/agent-tab-routes-fork-run.mjs

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPublicClient, encodeAbiParameters, http, keccak256, pad, parseEther, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { CHAINS, ERC20_ABI, ESCROW, ESCROW_ABI, deserializePaymentInfo } from '../api/_lib/agent-tab/escrow.js';
import { usd } from '../api/_lib/agent-tab/meter.js';
import { chargeTab } from '../api/_lib/agent-tab/service.js';
import { sql } from '../api/_lib/db.js';

const API = process.env.API || 'http://127.0.0.1:5553';
const RPC = process.env.RPC || 'http://127.0.0.1:8547';
const CRON_SECRET = process.env.CRON_SECRET;
const USDC = CHAINS[8453].usdc;
assert.ok(CRON_SECRET, 'CRON_SECRET must be set (the same one the server has)');
assert.equal(Number(process.env.AGENT_TAB_CHAIN_ID), 8453, 'this run forks Base mainnet: AGENT_TAB_CHAIN_ID=8453');

const pub = createPublicClient({ chain: base, transport: http(RPC) });
assert.equal(await pub.getChainId(), 8453, 'RPC must be an anvil fork of Base mainnet');
const rpc = (method, params) => pub.request({ method, params });
const fresh = () => privateKeyToAccount(generatePrivateKey());
const operator = privateKeyToAccount(process.env.AGENT_TAB_OPERATOR_KEY);
const treasury = process.env.AGENT_TAB_TREASURY;
const payer = fresh();
const creatorA = fresh();
const creatorB = fresh();

const bal = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });
async function giveUsdc(to, amount) {
	// FiatToken balances live in mapping slot 9.
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, 9n]));
	await rpc('anvil_setStorageAt', [USDC, slot, pad(toHex(amount), { size: 32 })]);
	assert.equal(await bal(to), amount, 'storage write did not land');
}

async function call(methodName, path, { body, headers = {} } = {}) {
	const res = await fetch(`${API}${path}`, {
		method: methodName,
		headers: { 'content-type': 'application/json', ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = await res.json().catch(() => null);
	console.log(`${methodName} ${path} -> ${res.status}`);
	return { status: res.status, json };
}

const balances = async () => ({
	payer: await bal(payer.address),
	treasury: await bal(treasury),
	creatorA: await bal(creatorA.address),
	creatorB: await bal(creatorB.address),
});
const show = (label, b) =>
	console.log(`${label}: payer ${usd(b.payer)}  treasury ${usd(b.treasury)}  creatorA ${usd(b.creatorA)}  creatorB ${usd(b.creatorB)}`);

await rpc('anvil_setBalance', [operator.address, toHex(parseEther('1'))]);
await giveUsdc(payer.address, 5_000_000n);
const payerEth = await pub.getBalance({ address: payer.address });
const agentId = randomUUID();
await sql`insert into agent_identities (id, meta) values (${agentId}, ${JSON.stringify({ name: 'fork run agent' })}::jsonb)`;
console.log(`fork block ${await pub.getBlockNumber()}, escrow ${ESCROW}`);
console.log(`payer ${payer.address}\noperator ${operator.address}\ntreasury ${treasury}`);
const before = await balances();
show('before', before);

// 1. open
const opened = await call('POST', '/api/tab/open', { body: { agent_id: agentId, payer: payer.address, max_usd: 2 } });
assert.equal(opened.status, 201, JSON.stringify(opened.json));
const { tab, typed_data: td, token } = opened.json;
const header = { 'x-agent-tab': `${tab.id}.${token}` };

// The terms we stored hash to the same value the escrow computes.
const [row] = await sql`select payment_info from agent_tabs where id = ${tab.id}`;
const pi = deserializePaymentInfo(row.payment_info);
assert.equal(await pub.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'getHash', args: [pi] }), tab.payment_hash, 'stored hash equals escrow.getHash');

// 2. activate: a forged signature is refused, the payer's goes onchain
const message = { ...td.message, value: BigInt(td.message.value), validAfter: BigInt(td.message.validAfter), validBefore: BigInt(td.message.validBefore) };
const forged = await fresh().signTypedData({ ...td, message });
const refused = await call('POST', '/api/tab/activate', { body: { tab_id: tab.id, signature: forged } });
assert.equal(refused.status, 400);
assert.equal(refused.json.error, 'bad_signature');
const signature = await payer.signTypedData({ ...td, message });
const activated = await call('POST', '/api/tab/activate', { body: { tab_id: tab.id, signature } });
assert.equal(activated.status, 200, JSON.stringify(activated.json));
assert.equal(activated.json.tab.status, 'active');
console.log(`authorize tx ${activated.json.tab.authorize_tx}`);
assert.equal(await bal(payer.address), 3_000_000n, 'payer: $2 held in escrow');

const noToken = await call('GET', `/api/tab/${tab.id}`);
assert.equal(noToken.status, 401, 'reading a tab needs its token');

// 3. three charges (two creators and one platform-only use), plus a race
await chargeTab({ tabId: tab.id, amountUnits: 140_000n, creator: creatorA.address, creatorShareBps: 7000, memo: 'chat', callId: `fork-${tab.id}-1` });
await chargeTab({ tabId: tab.id, amountUnits: 250_000n, creator: creatorB.address, creatorShareBps: 9500, memo: 'voice', callId: `fork-${tab.id}-2` });
await chargeTab({ tabId: tab.id, amountUnits: 50_000n, memo: 'platform tts', callId: `fork-${tab.id}-3` });
const dup = await chargeTab({ tabId: tab.id, amountUnits: 50_000n, memo: 'platform tts', callId: `fork-${tab.id}-3` });
assert.equal(dup.duplicate, true, 'a retried call_id is not charged twice');

// Six concurrent $0.30 charges against $1.56 of headroom: exactly five fit.
const race = await Promise.allSettled(
	Array.from({ length: 6 }, (_, i) => chargeTab({ tabId: tab.id, amountUnits: 300_000n, memo: 'race', callId: `fork-${tab.id}-race-${i}` })),
);
const landed = race.filter((r) => r.status === 'fulfilled').length;
const exhausted = race.filter((r) => r.status === 'rejected' && r.reason?.code === 'tab_exhausted').length;
console.log(`race: ${landed} charges landed, ${exhausted} refused as tab_exhausted`);
assert.equal(landed, 5);
assert.equal(exhausted, 1);
// Drop the race charges again so the settlement below is the three uses.
await sql`delete from agent_tab_charges where tab_id = ${tab.id} and memo = 'race'`;

const read = await call('GET', `/api/tab/${tab.id}`, { headers: header });
assert.equal(read.status, 200);
console.log(`tab: pending ${read.json.pending_usd}, remaining ${read.json.remaining_usd}`);
assert.equal(read.json.pending_usd, '$0.44');

// 4. settle through the cron route (pending $0.44 is over the $0.30 threshold)
const unauth = await call('GET', '/api/cron/agent-tab-sweep');
assert.ok([401, 403].includes(unauth.status), 'cron route refuses without the secret');
const swept = await call('GET', '/api/cron/agent-tab-sweep', { headers: { authorization: `Bearer ${CRON_SECRET}` } });
assert.equal(swept.status, 200, JSON.stringify(swept.json));
console.log(`sweep: ${JSON.stringify(swept.json)}`);
assert.ok(swept.json.settled >= 1);
const captures = await sql`select distinct capture_tx from agent_tab_charges where tab_id = ${tab.id} order by capture_tx`;
for (const c of captures) console.log(`capture tx ${c.capture_tx}`);
assert.equal(captures.length, 3, 'one capture per creator plus the platform-only group');
assert.equal(await bal(creatorA.address), 98_000n, 'creator A: 70% of $0.14');
assert.equal(await bal(creatorB.address), 200_000n, 'creator B: 80% of $0.25 (share clamped to the signed 8000 bps)');

// 5. close: void returns the unused ceiling
const closed = await call('POST', `/api/tab/${tab.id}/close`, { headers: header });
assert.equal(closed.status, 200, JSON.stringify(closed.json));
console.log(`void tx ${closed.json.void_tx}`);
assert.equal(closed.json.tab.status, 'closed');
const after = await balances();
show('after', after);
assert.equal(after.payer, 5_000_000n - 440_000n, 'payer paid exactly the $0.44 used');
assert.equal(after.treasury - before.treasury, 440_000n - 98_000n - 200_000n, 'treasury got the rest');
assert.equal(await pub.getBalance({ address: payer.address }), payerEth, 'payer paid no gas');
const st = await pub.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'paymentState', args: [tab.payment_hash] });
assert.equal(st[1], 0n, 'escrow holds nothing for this tab');

console.log('\nAGENT TAB ROUTES FORK RUN PASSED');
