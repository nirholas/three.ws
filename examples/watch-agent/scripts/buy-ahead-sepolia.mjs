// Proves a held payment on Base Sepolia: the buyer signs a USDC payment that cannot land yet,
// Base holds it, a second wallet sends the buyer USDC, and only then does the payment land.
//
//   BUY_AHEAD_KEY_FILE=~/.config/three-ws/watch-agent/buyer.key \
//   FUNDER_KEY_FILE=~/.config/three-ws/watch-agent/funder.key \
//   node scripts/buy-ahead-sepolia.mjs [--amount 0.25] [--hold 20] [--to 0x...]
//
// Testnet only. The buyer needs a little Sepolia ETH for gas; the funder needs Sepolia ETH and
// at least --amount USDC. Both key files must be chmod 600.

import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createWalletClient, encodeFunctionData, http } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { CHAINS, createRpc, holdUntil, prepareUsdcTransfer, txLink, usdcBalanceAtLeast } from '../src/conditional.js';

const CHAIN_ID = 84532;
const { usdc, rpcUrls } = CHAINS[CHAIN_ID];
const { values } = parseArgs({ options: { amount: { type: 'string', default: '0.25' }, hold: { type: 'string', default: '20' }, to: { type: 'string' } } });

const key = (name) => {
	const file = process.env[name];
	if (!file) throw new Error(`Set ${name}`);
	if (statSync(file).mode & 0o077) throw new Error(`${file} must be chmod 600`);
	return privateKeyToAccount(readFileSync(file, 'utf8').trim());
};
const buyer = key('BUY_AHEAD_KEY_FILE');
const funder = key('FUNDER_KEY_FILE');
const to = values.to || privateKeyToAccount(generatePrivateKey()).address;
const units = BigInt(Math.round(Number(values.amount) * 1e6));
const rpc = createRpc(process.env.BUY_AHEAD_RPC_URL ? [process.env.BUY_AHEAD_RPC_URL] : rpcUrls);
const t0 = Date.now();
const log = (...line) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s]`, ...line);
const head = async () => BigInt(await rpc('eth_blockNumber'));
const usdcOf = async (who) => BigInt(await rpc('eth_call', [{ to: usdc, data: `0x70a08231${who.slice(2).toLowerCase().padStart(64, '0')}` }, 'latest']));

const before = await usdcOf(buyer.address);
const threshold = before + units;
log(`buyer ${buyer.address} holds ${before} USDC units; the payment waits until it holds ${threshold}`);
log(`pays ${units} units to ${to}`);

const payment = await prepareUsdcTransfer({ account: buyer, rpc, chainId: CHAIN_ID, to, units });
log(`payment prepared under nonce ${payment.tx.nonce}; each window signs its own copy`);

const hold = holdUntil({
	rpc,
	account: buyer,
	chainId: CHAIN_ID,
	payment,
	condition: [usdcBalanceAtLeast(buyer.address, threshold, CHAIN_ID)],
	deadline: Date.now() + 5 * 60_000,
	onChange: async (s) => log(`status ${s.status}, window ${s.windows}${s.hash ? ` ${s.hash.slice(0, 12)}` : ''}${s.bound ? ` (held through block ${s.bound})` : ''}${s.block ? `, block ${s.block}` : ''}${s.error ? `, ${s.error}` : ''}`),
});

const holdMs = Number(values.hold) * 1000;
const checks = [];
while (Date.now() - t0 < holdMs) {
	await new Promise((r) => setTimeout(r, 4000));
	const [h, nonceNow] = await Promise.all([head(), rpc('eth_getTransactionCount', [buyer.address, 'latest'])]);
	const r = Number(BigInt(nonceNow)) > payment.tx.nonce;
	checks.push({ block: h, receipt: r });
	log(`block ${h}: ${r ? 'nonce USED' : 'nonce unused'} (still held)`);
	if (r) throw new Error('The payment landed before its condition held');
}

const wallet = createWalletClient({ account: funder, chain: baseSepolia, transport: http(rpcUrls[0]) });
const fundHash = await wallet.sendTransaction({
	to: usdc,
	data: encodeFunctionData({ abi: [{ type: 'function', name: 'transfer', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }], stateMutability: 'nonpayable' }], functionName: 'transfer', args: [buyer.address, units] }),
});
log(`funder sent ${units} units to the buyer: ${fundHash}`);

const end = await hold.done;
let fundReceipt = null;
while (!fundReceipt) fundReceipt = await rpc('eth_getTransactionReceipt', [fundHash]);
const fundBlock = BigInt(fundReceipt.blockNumber);
log(`funding landed in block ${fundBlock}; payment ${end.status} in block ${end.block}`);
if (end.status !== 'landed') throw new Error(`The payment ended as ${end.status}`);
if (BigInt(end.block) < fundBlock) throw new Error('The payment landed before the money arrived');
console.log(JSON.stringify({
	held_checks: checks.length,
	held_from_block: String(checks[0]?.block ?? ''),
	funding: { tx: fundHash, block: String(fundBlock), link: txLink(CHAIN_ID, fundHash) },
	payment: { tx: end.hash, block: end.block, windows: end.windows, copies_signed: hold.hashes().length, link: txLink(CHAIN_ID, end.hash) },
	blocks_after_funding: String(BigInt(end.block) - fundBlock),
}, null, 2));
