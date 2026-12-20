// Agent passport, end to end on Base Sepolia contracts.
//
// Runs against the REAL Spend Permission Manager, Coinbase Smart Wallet factory
// v1.1, ERC-8004 identity registry and basenames registrar deployed on Base
// Sepolia (84532). Fresh keys from generatePrivateKey() only.
//
// Fork (no test funds needed; balances are set with anvil cheat codes):
//
//   anvil --fork-url https://sepolia.base.org --chain-id 84532 --port 25561
//   RPC=http://127.0.0.1:25561 node scripts/agent-passport-sepolia.mjs
//
// Live Base Sepolia (both keys funded with test ETH, the owner key with test USDC):
//
//   RPC=https://sepolia.base.org PASSPORT_KEYS=~/.config/three-ws/agent-passport/sepolia.env \
//     node scripts/agent-passport-sepolia.mjs
//
// Steps: owner smart wallet created with the manager as an owner; USDC funded;
// owner approves a $5/day USDC spend permission for the agent key; the agent
// spends $2 (ok) and then $3.50 (reverts, over the daily allowance); ERC-8004
// registration by the agent key; a basetest.eth basename resolving to the agent
// key; the passport record built, signed and verified from chain; the owner
// revokes; the agent's next $1 spend reverts; the record verifies as revoked.
//
// Options:
//   --agent-id <uuid>   agent id written into the record (default: a fresh uuid)
//   --out <file>        also write the POST /api/agents/:id/passport body and the
//                       signed record to this JSON file
//   --no-revoke         stop before revoking (leaves an active grant on the fork,
//                       for exercising the API and the page against it)
//
// The record is signed with ATTEST_AGENT_SECRET_KEY when set; otherwise with an
// ed25519 key generated for this run (the output says which).

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import {
	createPublicClient, createWalletClient, http, encodeAbiParameters, encodeFunctionData, keccak256,
	pad, toHex, parseEther, parseAbi, namehash, decodeEventLog, BaseError, ContractFunctionRevertedError,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';
import {
	SPEND_PERMISSION_MANAGER, SPEND_PERMISSION_ABI, PASSPORT_CHAINS,
	normalizeSpendPermission, spendPermissionArgs, spendPermissionHash,
	buildPassportRecord, signPassport, verifyPassport, describeGrant, readPassportChain,
	builderCodeRequest,
} from '../api/_lib/agent-passport.js';
import { IDENTITY_REGISTRY_TESTNET } from '../api/_lib/erc8004-chains.js';

const CHAIN_ID = 84532;
const CHAIN = PASSPORT_CHAINS[CHAIN_ID];
const USDC = CHAIN.usdc;
const RPC = process.env.RPC || 'http://127.0.0.1:25561';
const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : null;
};
const agentId = opt('--agent-id') || randomUUID();
const outPath = opt('--out');
const doRevoke = !args.includes('--no-revoke');

// Coinbase Smart Wallet factory v1.1 (coinbase/smart-wallet README, commit a4e83fd3).
const WALLET_FACTORY = '0xBA5ED110eFDBa3D005bfC882d75358ACBbB85842';
// Basenames on Base Sepolia (base/basenames README, commit 1809bbc9).
const BASENAME_CONTROLLER = '0x82c858CDF64b3D893Fe54962680edFDDC37e94C8';
const BASENAME_RESOLVER = '0x85C87e548091f204C2d0350b39ce1874f02197c6';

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
const IDENTITY_ABI = parseAbi([
	'function register(string agentURI) returns (uint256 agentId)',
	'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
]);
const CONTROLLER_ABI = parseAbi([
	'struct RegisterRequest { string name; address owner; uint256 duration; address resolver; bytes[] data; bool reverseRecord; uint256[] coinTypes; uint256 signatureExpiry; bytes signature; }',
	'function register(RegisterRequest request) payable',
	'function registerPrice(string name, uint256 duration) view returns (uint256)',
	'function available(string name) view returns (bool)',
]);
const RESOLVER_ABI = parseAbi(['function setAddr(bytes32 node, address a)']);

const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC) });
const rpc = (method, params) => pub.request({ method, params });
const isFork = /anvil/i.test(await rpc('web3_clientVersion', []).catch(() => ''));
const usd = (units) => `$${(Number(units) / 1e6).toFixed(2)}`;
const log = (step, detail) => console.log(`${step.padEnd(28)} ${detail}`);

function loadKeys() {
	if (isFork) return { owner: generatePrivateKey(), agent: generatePrivateKey() };
	const file = (process.env.PASSPORT_KEYS || '').replace(/^~/, homedir());
	if (!file) throw new Error('Live Base Sepolia needs PASSPORT_KEYS=<mode-600 env file with OWNER_KEY and AGENT_KEY>');
	const env = Object.fromEntries(
		readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split('=', 2)),
	);
	return { owner: env.OWNER_KEY, agent: env.AGENT_KEY };
}

const keys = loadKeys();
const owner = privateKeyToAccount(keys.owner);
const agent = privateKeyToAccount(keys.agent);
const ownerWallet = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: owner });
const agentWallet = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: agent });
const usdcBal = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });

async function send(wallet, req) {
	const hash = await wallet.writeContract(req);
	const receipt = await pub.waitForTransactionReceipt({ hash });
	return { hash, receipt };
}

// A spend the manager must refuse: simulate for the decoded reason, then send it
// anyway with a fixed gas limit so the refusal is a mined, reverted transaction.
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
	assert.equal(receipt.status, 'reverted', 'the transaction must revert on chain');
	return { hash, reason };
}

console.log(`agent passport on ${isFork ? `an anvil fork of Base Sepolia (${RPC})` : `Base Sepolia (${RPC})`}`);
console.log(`block ${await pub.getBlockNumber()}, chain ${await pub.getChainId()}`);
for (const [name, address] of Object.entries({ SPEND_PERMISSION_MANAGER, WALLET_FACTORY, IDENTITY_REGISTRY_TESTNET, BASENAME_CONTROLLER, USDC })) {
	const code = await pub.getCode({ address });
	assert.ok(code && code !== '0x', `${name} has no code on this chain`);
}
log('contracts', 'manager, wallet factory, ERC-8004 registry, basenames controller and USDC all have code');
log('owner key (fresh)', owner.address);
log('agent key (fresh)', agent.address);

// ---------- 0. funds ----------
if (isFork) {
	for (const a of [owner.address, agent.address]) await rpc('anvil_setBalance', [a, toHex(parseEther('1'))]);
}

// ---------- 1. owner smart wallet with the manager as an owner ----------
const owners = [owner.address, SPEND_PERMISSION_MANAGER].map((a) => encodeAbiParameters([{ type: 'address' }], [a]));
const account = await pub.readContract({ address: WALLET_FACTORY, abi: FACTORY_ABI, functionName: 'getAddress', args: [owners, 0n] });
const created = await send(ownerWallet, { address: WALLET_FACTORY, abi: FACTORY_ABI, functionName: 'createAccount', args: [owners, 0n] });
assert.ok(await pub.readContract({ address: account, abi: WALLET_ABI, functionName: 'isOwnerAddress', args: [SPEND_PERMISSION_MANAGER] }));
log('smart wallet created', `${account} tx ${created.hash}`);

if (isFork) {
	// FiatToken keeps balances in mapping slot 9.
	const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account, 9n]));
	await rpc('anvil_setStorageAt', [USDC, slot, pad(toHex(20_000_000n), { size: 32 })]);
} else {
	await send(ownerWallet, { address: USDC, abi: ERC20_ABI, functionName: 'transfer', args: [account, 20_000_000n] });
}
assert.equal(await usdcBal(account), 20_000_000n);
log('wallet funded', `${usd(20_000_000n)} USDC`);

// ---------- 2. grant: $5 a day in USDC until 2027-01-31 ----------
const now = Number((await pub.getBlock()).timestamp);
const permission = normalizeSpendPermission({
	account,
	spender: agent.address,
	token: USDC,
	allowance: 5_000_000n,
	period: 86_400,
	start: now,
	end: Math.floor(Date.UTC(2027, 0, 31, 23, 59, 59) / 1000),
	salt: BigInt(keccak256(toHex(agentId))),
	extraData: '0x',
});
const onchainHash = await pub.readContract({ address: SPEND_PERMISSION_MANAGER, abi: SPEND_PERMISSION_ABI, functionName: 'getHash', args: [spendPermissionArgs(permission)] });
assert.equal(spendPermissionHash(permission, CHAIN_ID), onchainHash, 'offline hash must equal the manager getHash');
const approveData = encodeFunctionData({ abi: SPEND_PERMISSION_ABI, functionName: 'approve', args: [spendPermissionArgs(permission)] });
const grant = await send(ownerWallet, { address: account, abi: WALLET_ABI, functionName: 'execute', args: [SPEND_PERMISSION_MANAGER, 0n, approveData] });
assert.equal(grant.receipt.status, 'success');
log('grant approved', `hash ${onchainHash} tx ${grant.hash}`);

const spendReq = (value) => ({ address: SPEND_PERMISSION_MANAGER, abi: SPEND_PERMISSION_ABI, functionName: 'spend', args: [spendPermissionArgs(permission), value] });

// ---------- 3. in-limit spend ----------
const spend1 = await send(agentWallet, spendReq(2_000_000n));
assert.equal(spend1.receipt.status, 'success');
assert.equal(await usdcBal(agent.address), 2_000_000n);
log('agent spends $2.00', `ok, tx ${spend1.hash}`);

// ---------- 4. over-limit spend ----------
const over = await expectRevert(agentWallet, spendReq(3_500_000n), 'ExceededSpendPermission');
log('agent spends $3.50', `reverted (${over.reason}: $5.50 > $5.00 today), tx ${over.hash}`);

// ---------- 5. ERC-8004 identity, registered by the agent key ----------
const agentURI = `https://three.ws/api/agents/${agentId}/passport`;
const reg = await send(agentWallet, { address: IDENTITY_REGISTRY_TESTNET, abi: IDENTITY_ABI, functionName: 'register', args: [agentURI] });
const registered = reg.receipt.logs
	.filter((l) => l.address.toLowerCase() === IDENTITY_REGISTRY_TESTNET.toLowerCase())
	.map((l) => { try { return decodeEventLog({ abi: IDENTITY_ABI, ...l }); } catch { return null; } })
	.find((e) => e?.eventName === 'Registered');
assert.ok(registered, 'Registered event');
const erc8004AgentId = registered.args.agentId.toString();
log('ERC-8004 registered', `agent #${erc8004AgentId} tx ${reg.hash}`);

// ---------- 6. basename resolving to the agent key ----------
const label = `threews-${agentId.slice(0, 8)}`;
const basename = `${label}.${CHAIN.basenameRoot}`;
let basenameTx = null;
if (await pub.readContract({ address: BASENAME_CONTROLLER, abi: CONTROLLER_ABI, functionName: 'available', args: [label] })) {
	const duration = 365n * 86_400n;
	const price = await pub.readContract({ address: BASENAME_CONTROLLER, abi: CONTROLLER_ABI, functionName: 'registerPrice', args: [label, duration] });
	const node = namehash(basename);
	const request = {
		name: label, owner: owner.address, duration, resolver: BASENAME_RESOLVER,
		data: [encodeFunctionData({ abi: RESOLVER_ABI, functionName: 'setAddr', args: [node, agent.address] })],
		reverseRecord: false, coinTypes: [], signatureExpiry: 0n, signature: '0x',
	};
	const bn = await send(ownerWallet, { address: BASENAME_CONTROLLER, abi: CONTROLLER_ABI, functionName: 'register', args: [request], value: price });
	assert.equal(bn.receipt.status, 'success');
	basenameTx = bn.hash;
	log('basename registered', `${basename} -> agent key, paid ${Number(price) / 1e18} test ETH, tx ${bn.hash}`);
}

// ---------- 7. the record: build, sign, verify from chain ----------
let secretKey;
let signer;
if (process.env.ATTEST_AGENT_SECRET_KEY) {
	const { loadAttesterKeypair } = await import('../api/_lib/attest-event.js');
	secretKey = loadAttesterKeypair().secretKey;
	signer = 'platform attester (ATTEST_AGENT_SECRET_KEY)';
} else {
	secretKey = ed25519.utils.randomSecretKey();
	signer = 'an ed25519 key generated for this run (ATTEST_AGENT_SECRET_KEY unset)';
}
const issuer = bs58.encode(ed25519.getPublicKey(secretKey.slice(0, 32)));
const postBody = {
	chain_id: CHAIN_ID,
	account,
	grants: [{ kind: 'spend-permission', spend_permission: permission }],
	erc8004: { registry: IDENTITY_REGISTRY_TESTNET, agent_id: erc8004AgentId },
	...(basenameTx ? { basename } : {}),
};
const record = signPassport(
	buildPassportRecord({
		agentId, chainId: CHAIN_ID, actingKey: agent.address, account,
		grants: postBody.grants, erc8004: postBody.erc8004, basename: postBody.basename,
		issuedAt: new Date(now * 1000).toISOString(),
	}),
	secretKey,
);
log('record signed', `digest ${record.sig.digest} by ${signer} (${issuer})`);

const reads1 = await readPassportChain(record, pub);
console.log(`plain words:                 ${describeGrant(record.grants[0], reads1.tokens)} The owner can revoke this at any time.`);
const v1 = (await verifyPassport(record, pub, { issuer })).verification;
assert.equal(v1.ok, true, `verification problems: ${v1.problems.join('; ')}`);
assert.equal(v1.grants[0].status, 'active');
assert.equal(v1.grants[0].period.remaining, '3000000');
assert.equal(v1.erc8004.held_by, 'acting_key');
if (basenameTx) assert.equal(v1.basename.points_at, 'acting_key');
log('verified (before revoke)', `ok, grant active, ${usd(v1.grants[0].period.spent)} spent and ${usd(v1.grants[0].period.remaining)} left today, ERC-8004 held by the agent key${basenameTx ? ', basename resolves to the agent key' : ''}`);

// ---------- 8. builder code: the request only ----------
const bc = builderCodeRequest(agent.address);
log('builder code (not sent)', `${bc.method} ${bc.url} ${bc.body} (registers on Base mainnet: owner step)`);

let revokeTx = null;
let postRevoke = null;
if (doRevoke) {
	// ---------- 9. owner revokes ----------
	const revokeData = encodeFunctionData({ abi: SPEND_PERMISSION_ABI, functionName: 'revoke', args: [spendPermissionArgs(permission)] });
	const revoke = await send(ownerWallet, { address: account, abi: WALLET_ABI, functionName: 'execute', args: [SPEND_PERMISSION_MANAGER, 0n, revokeData] });
	assert.equal(revoke.receipt.status, 'success');
	revokeTx = revoke.hash;
	log('owner revokes', `tx ${revoke.hash}`);

	// ---------- 10. post-revoke spend ----------
	postRevoke = await expectRevert(agentWallet, spendReq(1_000_000n), 'UnauthorizedSpendPermission');
	log('agent spends $1.00', `reverted (${postRevoke.reason}), tx ${postRevoke.hash}`);

	const v2 = (await verifyPassport(record, pub, { issuer })).verification;
	assert.equal(v2.ok, true);
	assert.equal(v2.grants[0].status, 'revoked');
	log('verified (after revoke)', 'ok, grant status revoked');
}

const summary = {
	chain: isFork ? 'anvil fork of Base Sepolia' : 'Base Sepolia',
	rpc: RPC,
	agent_id: agentId,
	owner: owner.address,
	agent_key: agent.address,
	account,
	txs: {
		create_wallet: created.hash, approve: grant.hash, spend_in_limit: spend1.hash, spend_over_limit_reverted: over.hash,
		erc8004_register: reg.hash, basename_register: basenameTx, revoke: revokeTx, spend_after_revoke_reverted: postRevoke?.hash || null,
	},
	issuer,
	post_body: postBody,
	record,
};
if (outPath) {
	mkdirSync(dirname(resolve(outPath)), { recursive: true });
	writeFileSync(outPath, JSON.stringify(summary, null, 2));
	log('wrote', outPath);
}
console.log('all checks passed');
