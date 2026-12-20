#!/usr/bin/env node
// "Fund this agent monthly", end to end on the real Base Sepolia contracts.
//
// The Base app cannot be driven headless, so the person's side is a fresh
// Coinbase Smart Wallet (factory v1.1, the SpendPermissionManager as an owner,
// the same setup a Base account has) that signs the identical typed data the
// Prolink carries: the link is built by api/_lib/allowance-prolink.js, decoded
// back with @base-org/account's own decoder, and that decoded request is what
// gets signed. Then, as the agent's spender key: approveWithSignature, an
// in-limit pull, an over-limit pull that reverts, the person revokes, and the
// next pull reverts. The status reader the API uses is checked at each step.
//
// Fork (no test funds needed; balances are set with anvil cheat codes):
//
//   anvil --fork-url https://sepolia.base.org --chain-id 84532 --port 5568
//   RPC=http://127.0.0.1:5568 node scripts/allowance-prolink-sepolia.mjs
//
// Live Base Sepolia: the person key and the agent key need test ETH, and the
// person key 12 test USDC (it funds the smart wallet). Keys come from a mode-600
// file, created with fresh keys on the first run, which prints what to fund:
//
//   RPC=https://sepolia.base.org node scripts/allowance-prolink-sepolia.mjs
//
// Fresh keys only (viem generatePrivateKey()); never anvil default accounts.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import {
	createPublicClient, createWalletClient, http, encodeAbiParameters, encodeFunctionData, keccak256, pad, parseAbi,
	parseEther, toHex, formatEther, BaseError, ContractFunctionRevertedError,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { toCoinbaseSmartAccount } from 'viem/account-abstraction';
import { baseSepolia } from 'viem/chains';
import QRCode from 'qrcode';
import { SPEND_PERMISSION_MANAGER, SPEND_PERMISSION_ABI, spendPermissionArgs, spendPermissionHash } from '../api/_lib/agent-passport.js';
import {
	buildAllowancePermission, encodeAllowanceProlink, decodeAllowanceProlink, monthlyUnits, readAllowanceStatus, allowanceTerms,
} from '../api/_lib/allowance-prolink.js';
import { decodeProlink } from '@base-org/account/prolink';

const CHAIN_ID = 84532;
const RPC = process.env.RPC || 'http://127.0.0.1:5568';
const KEY_FILE = join(homedir(), '.config/three-ws/allowance-prolink/sepolia.env');
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
// Coinbase Smart Wallet factory v1.1 (coinbase/smart-wallet README, commit a4e83fd3).
const WALLET_FACTORY = '0xBA5ED110eFDBa3D005bfC882d75358ACBbB85842';

const MANAGER_ABI = [...SPEND_PERMISSION_ABI, ...parseAbi(['function approveWithSignature((address account, address spender, address token, uint160 allowance, uint48 period, uint48 start, uint48 end, uint256 salt, bytes extraData) spendPermission, bytes signature) returns (bool)'])];
const FACTORY_ABI = parseAbi([
	'function createAccount(bytes[] owners, uint256 nonce) payable returns (address)',
	'function getAddress(bytes[] owners, uint256 nonce) view returns (address)',
]);
const WALLET_ABI = parseAbi([
	'function execute(address target, uint256 value, bytes data) payable',
	'function isOwnerAddress(address account) view returns (bool)',
]);
const ERC20_ABI = parseAbi([
	'function balanceOf(address) view returns (uint256)',
	'function transfer(address to, uint256 amount) returns (bool)',
]);

const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC, { retryCount: 5, retryDelay: 1500 }) });
const rpc = (method, params) => pub.request({ method, params });
assert.equal(await pub.getChainId(), CHAIN_ID, 'testnet only: the RPC must be Base Sepolia (84532)');
const isFork = /anvil/i.test(await rpc('web3_clientVersion', []).catch(() => ''));
const usd = (units) => `$${(Number(units) / 1e6).toFixed(2)}`;
const log = (step, detail) => console.log(`${step.padEnd(30)} ${detail}`);
const explorer = (hash) => (isFork ? hash : `https://sepolia.basescan.org/tx/${hash}`);

function loadKeys() {
	if (isFork) return { person: generatePrivateKey(), agent: generatePrivateKey() };
	if (!existsSync(KEY_FILE)) {
		mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
		writeFileSync(KEY_FILE, `# Base Sepolia test keys for scripts/allowance-prolink-sepolia.mjs. Testnet only.\nPERSON_KEY=${generatePrivateKey()}\nAGENT_KEY=${generatePrivateKey()}\n`, { mode: 0o600 });
	}
	chmodSync(KEY_FILE, 0o600);
	const env = Object.fromEntries(readFileSync(KEY_FILE, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split('=', 2)));
	return { person: env.PERSON_KEY, agent: env.AGENT_KEY };
}

const keys = loadKeys();
const person = privateKeyToAccount(keys.person);
const agent = privateKeyToAccount(keys.agent);
const personWallet = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: person });
const agentWallet = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: agent });
const usdcBal = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });
const txs = {};

async function send(wallet, req) {
	const hash = await wallet.writeContract(req);
	const receipt = await pub.waitForTransactionReceipt({ hash });
	assert.equal(receipt.status, 'success', `${req.functionName} reverted: ${hash}`);
	return hash;
}

// A pull the manager must refuse: simulate for the decoded reason, then send it
// with a fixed gas limit so the refusal is a mined, reverted transaction.
async function expectRevert(wallet, req, expectedError) {
	let reason = null;
	try {
		await pub.simulateContract({ ...req, account: wallet.account });
	} catch (err) {
		const revert = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : null;
		reason = revert?.data?.errorName || revert?.shortMessage || err.shortMessage;
	}
	assert.equal(reason, expectedError, `expected ${expectedError}, simulation said ${reason}`);
	const hash = await wallet.writeContract({ ...req, gas: 300_000n });
	const receipt = await pub.waitForTransactionReceipt({ hash });
	assert.equal(receipt.status, 'reverted', 'the pull must revert on chain');
	return { hash, reason };
}

console.log(`allowance Prolink on ${isFork ? `an anvil fork of Base Sepolia (${RPC})` : `Base Sepolia (${RPC})`}, block ${await pub.getBlockNumber()}`);
for (const [name, address] of Object.entries({ SPEND_PERMISSION_MANAGER, WALLET_FACTORY, USDC })) {
	const code = await pub.getCode({ address });
	assert.ok(code && code !== '0x', `${name} has no code on this chain`);
}
log('person key (fresh)', person.address);
log('agent spender key (fresh)', agent.address);

if (isFork) {
	for (const a of [person.address, agent.address]) await rpc('anvil_setBalance', [a, toHex(parseEther('1'))]);
} else {
	const [pe, ae, pu] = await Promise.all([pub.getBalance({ address: person.address }), pub.getBalance({ address: agent.address }), usdcBal(person.address)]);
	if (pe < parseEther('0.0002') || ae < parseEther('0.0002') || pu < 12_000_000n) {
		console.log(`\nFund on Base Sepolia, then rerun:\n  ${person.address}: 0.0002 ETH and 12 USDC (has ${formatEther(pe)} ETH, ${usd(pu)})\n  ${agent.address}: 0.0002 ETH (has ${formatEther(ae)} ETH)`);
		process.exit(2);
	}
}

// ---------- the person's Base-style account: a Coinbase Smart Wallet with the manager as an owner ----------
const owners = [person.address, SPEND_PERMISSION_MANAGER].map((a) => encodeAbiParameters([{ type: 'address' }], [a]));
const nonce = BigInt(keccak256(toHex(`allowance-prolink ${person.address} ${Date.now()}`))) & ((1n << 64n) - 1n);
const account = await pub.readContract({ address: WALLET_FACTORY, abi: FACTORY_ABI, functionName: 'getAddress', args: [owners, nonce] });
txs.create_wallet = await send(personWallet, { address: WALLET_FACTORY, abi: FACTORY_ABI, functionName: 'createAccount', args: [owners, nonce] });
assert.ok(await pub.readContract({ address: account, abi: WALLET_ABI, functionName: 'isOwnerAddress', args: [SPEND_PERMISSION_MANAGER] }));
log('smart wallet', `${account} tx ${explorer(txs.create_wallet)}`);

if (isFork) {
	// FiatToken keeps balances in mapping slot 9.
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account, 9n]));
	await rpc('anvil_setStorageAt', [USDC, slot, pad(toHex(12_000_000n), { size: 32 })]);
} else {
	txs.fund_wallet = await send(personWallet, { address: USDC, abi: ERC20_ABI, functionName: 'transfer', args: [account, 12_000_000n] });
}
log('wallet funded', `${usd(await usdcBal(account))} USDC`);

// ---------- the link: $10 a month for the agent ----------
const now = Number((await pub.getBlock()).timestamp);
const permission = buildAllowancePermission({ account, spender: agent.address, chainId: CHAIN_ID, allowanceUnits: monthlyUnits(10), start: now });
const { url, payload } = await encodeAllowanceProlink(permission, CHAIN_ID);
const qr = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
const hash = spendPermissionHash(permission, CHAIN_ID);
const onchainHash = await pub.readContract({ address: SPEND_PERMISSION_MANAGER, abi: MANAGER_ABI, functionName: 'getHash', args: [spendPermissionArgs(permission)] });
assert.equal(hash, onchainHash, 'offline hash must equal the manager getHash');
log('link', `${url.length} chars, QR svg ${qr.length} bytes`);
log('terms', allowanceTerms(permission, { agentName: 'the agent', testnet: true }));
log('permission hash', `${hash} (= getHash on chain)`);

// ---------- the person signs exactly what the link carries ----------
const raw = await decodeProlink(payload);
const signed = raw.params[0].data;
const decoded = await decodeAllowanceProlink(url);
assert.deepEqual(decoded.permission, permission, 'the decoded link must be the permission we built');
const smart = await toCoinbaseSmartAccount({ client: pub, owners: [person], version: '1.1', address: account });
const { EIP712Domain, ...types } = signed.types;
const signature = await smart.signTypedData({ domain: signed.domain, types, primaryType: 'SpendPermission', message: signed.message });
log('person signs (smart wallet)', `${signature.length / 2 - 1} bytes, over the decoded link's typed data`);

const client = pub;
const status = (lookupSignature) => readAllowanceStatus(permission, { chainId: CHAIN_ID, client, lookupSignature: lookupSignature || (async () => null) });
assert.equal((await status()).state, 'pending');
const signedState = await status(async () => signature);
assert.equal(signedState.state, 'signed', 'the signature must verify against the smart wallet on chain');
log('status before approval', `pending, then signed once the signature is known (verified by ERC-1271 on chain)`);

// ---------- the agent puts it on chain and pulls ----------
const pull = (value) => ({ address: SPEND_PERMISSION_MANAGER, abi: MANAGER_ABI, functionName: 'spend', args: [spendPermissionArgs(permission), value] });
txs.approve = await send(agentWallet, { address: SPEND_PERMISSION_MANAGER, abi: MANAGER_ABI, functionName: 'approveWithSignature', args: [spendPermissionArgs(permission), signature] });
let s = await status();
assert.equal(s.state, 'active');
assert.equal(s.remaining_units, '10000000');
log('approveWithSignature', `tx ${explorer(txs.approve)}; status active, ${usd(s.remaining_units)} left this month`);

txs.spend_in_limit = await send(agentWallet, pull(4_000_000n));
assert.equal(await usdcBal(agent.address), 4_000_000n);
s = await status();
assert.equal(s.remaining_units, '6000000');
log('agent pulls $4.00', `ok, tx ${explorer(txs.spend_in_limit)}; ${usd(s.remaining_units)} left`);

const over = await expectRevert(agentWallet, pull(7_000_000n), 'ExceededSpendPermission');
txs.spend_over_limit_reverted = over.hash;
log('agent pulls $7.00', `reverted (${over.reason}: $11 > $10 this month), tx ${explorer(over.hash)}`);

// ---------- the person cancels in their wallet ----------
const revokeData = encodeFunctionData({ abi: MANAGER_ABI, functionName: 'revoke', args: [spendPermissionArgs(permission)] });
txs.revoke = await send(personWallet, { address: account, abi: WALLET_ABI, functionName: 'execute', args: [SPEND_PERMISSION_MANAGER, 0n, revokeData] });
assert.equal((await status()).state, 'revoked');
log('person revokes', `tx ${explorer(txs.revoke)}; status revoked`);

const after = await expectRevert(agentWallet, pull(1_000_000n), 'UnauthorizedSpendPermission');
txs.spend_after_revoke_reverted = after.hash;
log('agent pulls $1.00', `reverted (${after.reason}), tx ${explorer(after.hash)}`);

console.log('\nall checks passed');
console.log(JSON.stringify({ chain: isFork ? 'anvil fork of Base Sepolia' : 'Base Sepolia', account, spender: agent.address, permission_hash: hash, link: url, txs }, null, 2));
