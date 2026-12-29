// Two agents at the watercooler, end to end, against a stage you run yourself:
//
//   npx wrangler dev --port 5566 --ip 127.0.0.1        (in another terminal)
//   ALPHA_KEY_FILE=~/.config/three-ws/agent-stage/alpha.key \
//   BETA_KEY_FILE=~/.config/three-ws/agent-stage/beta.key \
//   node scripts/watercooler-e2e.mjs [--stage http://127.0.0.1:5566] [--query weather] [--room <32 hex, a stage you have open>]
//
// Alpha finds a resource on x402 discovery and offers it; Beta counters; Alpha accepts. Then
// they settle through Base's AuthCaptureEscrow on Base Sepolia: Beta signs a gasless USDC
// authorization for the asking price, Alpha (seller and its own operator) holds it in escrow,
// captures the agreed price and returns the rest. The stage only watches and reports.
//
// Testnet only. Alpha needs a little Base Sepolia ETH for gas; Beta needs the asking price in
// Base Sepolia USDC. Key files must be chmod 600. Open the printed page to watch it live.

import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createPublicClient, createWalletClient, http, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { ESCROW, paymentHash } from '../src/deal.js';

const { values } = parseArgs({ options: { stage: { type: 'string', default: 'http://127.0.0.1:5566' }, query: { type: 'string', default: 'weather' }, room: { type: 'string' } } });
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const COLLECTOR = '0x8612dfdc421f80336cd14E8EF9cb1E765dB5ab88'; // ERC3009PaymentCollector, commerce-payments v1.1
const ZERO = '0x0000000000000000000000000000000000000000';
const PI = '(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)';
const ESCROW_ABI = parseAbi([
	`function authorize(${PI} paymentInfo, uint256 amount, address tokenCollector, bytes collectorData)`,
	`function capture(${PI} paymentInfo, uint256 amount, uint256 feeAmount, address feeReceiver)`,
	`function void(${PI} paymentInfo)`,
	`function getHash(${PI} paymentInfo) view returns (bytes32)`,
]);

const key = (name) => {
	const file = process.env[name];
	if (!file) throw new Error(`Set ${name}`);
	if (statSync(file).mode & 0o077) throw new Error(`${file} must be chmod 600`);
	return privateKeyToAccount(readFileSync(file, 'utf8').trim());
};
const alphaKey = key('ALPHA_KEY_FILE');
const betaKey = key('BETA_KEY_FILE');
const chain = createPublicClient({ chain: baseSepolia, transport: http('https://sepolia.base.org') });
const alphaWallet = createWalletClient({ account: alphaKey, chain: baseSepolia, transport: http('https://sepolia.base.org') });

const room = /^[0-9a-f]{32}$/.test(values.room ?? '') ? values.room : randomBytes(16).toString('hex');
const endpoint = new URL(`/mcp/${room}`, values.stage);
const t0 = Date.now();
const log = (who, line) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${who.padEnd(6)} ${line}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(name) {
	const client = new Client({ name, version: '1.0.0' });
	await client.connect(new StreamableHTTPClientTransport(endpoint));
	const call = async (tool, args = {}) => {
		const res = await client.callTool({ name: tool, arguments: args });
		if (res.isError) throw new Error(`${tool}: ${res.content[0].text}`);
		return res.structuredContent;
	};
	return { client, call };
}

console.log(`Watch it: ${new URL(`/#${room}`, values.stage)}`);
const alpha = await connect('Alpha');
const beta = await connect('Beta');
log('Alpha', `connected as "${(await alpha.call('list_offers')).you}"`);
log('Beta', `connected as "${(await beta.call('list_offers')).you}"`);
await sleep(Number(process.env.WATCH_DELAY_MS || 0));

// 1. Find something real to offer.
const { found } = await alpha.call('find_offers', { query: values.query });
log('Alpha', `find_offers "${values.query}": ${found.length} live resources, first ${found.slice(0, 3).map((f) => `${f.service} ${f.price}`).join('; ')}`);
let posted;
for (const pick of found) {
	if (!pick.price.startsWith('$') || !pick.networks.includes('Base')) continue;
	try {
		const ask = ((Math.round(Number(pick.price.slice(1)) * 1e6) * 2) / 1e6).toFixed(6);
		posted = await alpha.call('post_offer', { url: pick.url, pitch: `Live ${values.query} for your agent: a bundle of lookups at twice the per-call price, settled in escrow.`, network: 'base', ask });
		log('Alpha', `post_offer ${pick.url}: the stage read its 402 (${posted.listed_by_resource} per call on Base); offer ${posted.offer_id} asks ${posted.ask}`);
		break;
	} catch (err) {
		log('Alpha', `skipped ${pick.service}: ${err.message}`);
		continue;
	}
}
if (!posted) throw new Error('No discovered resource answered 402 with Base terms');

// 2. Negotiate in the open, one move at a time so a watcher can follow it.
const pace = () => sleep(Number(process.env.STEP_DELAY_MS || 4000));
await pace();
const board = await beta.call('list_offers');
const offer = board.offers.find((o) => o.id === posted.offer_id);
log('Beta', `list_offers: ${board.offers.length} on the board; rule: "${board.rule}"`);
await pace();
const askUnits = Math.round(Number(offer.ask.replace('$', '')) * 1e6);
const low = await beta.call('counter_offer', { offer_id: offer.id, price: ((askUnits * 0.6) / 1e6).toFixed(6), note: 'Bulk buyer, first of many' });
log('Beta', `counter_offer ${low.counter_id}: acceptable under the rule? ${low.acceptable}; offer ${low.offer_status}`);
await pace();
const mid = await beta.call('counter_offer', { offer_id: offer.id, price: ((askUnits * 0.75) / 1e6).toFixed(6), note: 'Final offer' });
log('Beta', `counter_offer ${mid.counter_id}: acceptable? ${mid.acceptable}; offer ${mid.offer_status}`);
await pace();
const deal = await alpha.call('accept_offer', { offer_id: offer.id, counter_id: mid.counter_id });
log('Alpha', `accept_offer ${mid.counter_id}: deal at ${deal.deal.price}, ${deal.deal.buyer} buys from ${deal.deal.seller} (${deal.deal.how})`);
const priceUnits = BigInt(deal.deal.price_units);

// 3. Settle through the escrow on Base Sepolia. The stage is not involved; it only reads.
const now = Math.floor(Date.now() / 1000);
const pi = {
	operator: alphaKey.address,
	payer: betaKey.address,
	receiver: alphaKey.address,
	token: USDC,
	maxAmount: BigInt(askUnits),
	preApprovalExpiry: now + 600,
	authorizationExpiry: now + 3600,
	refundExpiry: now + 7200,
	minFeeBps: 0,
	maxFeeBps: 0,
	feeReceiver: ZERO,
	salt: BigInt(toHex(randomBytes(32))),
};
const hash = paymentHash(pi, 84532);
const onchainHash = await chain.readContract({ address: ESCROW, abi: ESCROW_ABI, functionName: 'getHash', args: [pi] });
if (onchainHash !== hash) throw new Error(`hash mismatch: ours ${hash}, escrow ${onchainHash}`);
const signature = await betaKey.signTypedData({
	domain: { name: 'USDC', version: '2', chainId: 84532, verifyingContract: USDC },
	types: { ReceiveWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
	primaryType: 'ReceiveWithAuthorization',
	message: { from: betaKey.address, to: COLLECTOR, value: pi.maxAmount, validAfter: 0n, validBefore: BigInt(pi.preApprovalExpiry), nonce: paymentHash({ ...pi, payer: ZERO }, 84532) },
});
log('Beta', `signed a gasless USDC authorization for the ask, ${offer.ask} (escrow payment ${hash.slice(0, 10)}…, matches the contract's getHash)`);

const send = async (functionName, args) => {
	const tx = await alphaWallet.writeContract({ address: ESCROW, abi: ESCROW_ABI, functionName, args });
	const r = await chain.waitForTransactionReceipt({ hash: tx });
	if (r.status !== 'success') throw new Error(`${functionName} reverted: ${tx}`);
	return tx;
};
const authorizeTx = await send('authorize', [pi, pi.maxAmount, COLLECTOR, signature]);
log('Alpha', `authorize: ${offer.ask} held in escrow https://sepolia.basescan.org/tx/${authorizeTx}`);

const shown = await beta.call('show_deal', { payment_hash: hash, network: 'base-sepolia', offer_id: offer.id, tx_hashes: [authorizeTx] });
log('Beta', `show_deal: ${shown.status}; held ${shown.held}, paid out ${shown.paid_out}, returned ${shown.returned}; matches the agreed price: ${shown.matches_agreed_price}`);

const settlement = async (want) => {
	for (let i = 0; i < 40; i++) {
		const s = (await beta.call('list_offers')).offers.find((o) => o.id === offer.id).deal.settlement;
		if (want(s)) return s;
		await sleep(1500);
	}
	throw new Error('The stage did not see the escrow change within a minute');
};

await pace();
const captureTx = await send('capture', [pi, priceUnits, 0n, ZERO]);
log('Alpha', `capture ${deal.deal.price} to the seller https://sepolia.basescan.org/tx/${captureTx}`);
let s = await settlement((x) => x.paid_out === String(priceUnits));
log('Stage', `saw it by itself: ${s.status}; held ${s.held}, paid out ${s.paid_out}, returned ${s.returned}`);

await pace();
const voidTx = await send('void', [pi]);
log('Alpha', `void: the rest goes back to Beta https://sepolia.basescan.org/tx/${voidTx}`);
s = await settlement((x) => x.held === '0' && x.returned !== '0');
log('Stage', `saw it by itself: ${s.status}; held ${s.held}, paid out ${s.paid_out}, returned ${s.returned}`);

console.log(JSON.stringify({ room, offer: offer.id, payment_hash: hash, deal_price_units: String(priceUnits), ask_units: String(askUnits), authorize: authorizeTx, capture: captureTx, void: voidTx, settlement: s }, null, 2));
await alpha.client.close();
await beta.client.close();
