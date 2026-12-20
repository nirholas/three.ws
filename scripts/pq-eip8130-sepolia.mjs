#!/usr/bin/env node
// The ML-DSA-44 EIP-8130 authenticator, proven against the live Base Sepolia
// Keystore. TESTNET ONLY: refuses any chain but Base Sepolia (84532).
//
// Fork (no test ETH needed; the deployer is funded with an anvil cheat code):
//
//   anvil --fork-url https://sepolia.base.org --chain-id 84532 --port 5567
//   RPC=http://127.0.0.1:5567 node scripts/pq-eip8130-sepolia.mjs
//
// Live Base Sepolia (the deployer in ~/.config/three-ws/pq-eip8130/keys.env
// needs about 0.0002 test ETH; the first run creates that file and prints the
// address to fund):
//
//   RPC=https://sepolia.base.org node scripts/pq-eip8130-sepolia.mjs
//
// Steps, each idempotent (CREATE2 addresses; a rerun skips what exists):
//   1. contracts: the Keccak-f[1600] helper, MLDSA44Verifier, MLDSA44Authenticator,
//      through the deterministic CREATE2 factory (same addresses as
//      contracts/script/eip8130/DeployMLDSA44Authenticator.s.sol);
//   2. the agent's ML-DSA-44 key: prepared blob deployed the same way;
//   3. authenticate(hash, blob || sig) by eth_call, as the Keystore calls it;
//   4. Keystore.createAccount with the ML-DSA key as the account's only actor
//      (admin scope), then getActorConfig reads it back;
//   5. Keystore.authenticateActor resolves the actor from a raw signature, and
//      Keystore.validateSignature accepts a signature over the account-bound
//      envelope digest; a tampered signature is refused.
//
// Keys are fresh: the deployer from viem generatePrivateKey(), the ML-DSA key
// from 32 random bytes. Live runs keep both in a mode-600 file; fork runs make
// throwaway keys. Neither ever enters git.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
	createPublicClient, createWalletClient, http, concat, encodeAbiParameters, encodeFunctionData, getCreate2Address, keccak256,
	parseAbi, toHex, formatEther, parseEther, BaseError, ContractFunctionRevertedError,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { buildPkBlob, isNonDegenerate } from './lib/mldsa44-blob.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHAIN_ID = 84532;
const RPC = process.env.RPC || 'https://sepolia.base.org';
const KEY_FILE = join(homedir(), '.config/three-ws/pq-eip8130/keys.env');

// Deterministic deployment proxy, the factory base/eip-8130 deploys through.
const CREATE2_FACTORY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const SALT = `0x${'00'.repeat(32)}`;
// base/eip-8130 Base Sepolia deployment (broadcast/Deploy.s.sol/84532/run-latest.json, commit 97b5203).
const KEYSTORE = '0x8130b291585518d44a6250952b7385d00db900ac';
const DEFAULT_ACCOUNT_IMPL = '0x8130920597e715374c513c0b77d1e2bd0a7aadef';
const SIG_TYPE_LOCAL = 1;

// The slice of the Keystore ABI this proof uses, as deployed at commit 97b5203
// (contracts/script/eip8130/IKeystoreSepolia.sol). PR #114 will change it.
const KEYSTORE_ABI = parseAbi([
	'struct InitialActor { bytes32 actorId; address authenticator; uint16 scope; bytes policyData; }',
	'struct ActorConfig { address authenticator; uint48 expiry; uint16 scope; }',
	'function createAccount(bytes32 userSalt, bytes bytecode, InitialActor[] initialActors) returns (address)',
	'function computeAddress(bytes32 userSalt, bytes bytecode, InitialActor[] initialActors) view returns (address)',
	'function getActorConfig(address account, bytes32 actorId) view returns (ActorConfig)',
	'function authenticateActor(address account, bytes32 hash, bytes auth) view returns (bytes32 actorId, uint16 scope)',
	'function validateSignature(address account, bytes32 hash, bytes auth) view returns (bytes32 actorId, uint16 scope)',
	'function envelopeDigest(uint8 sigType, address account, bytes32 hash) view returns (bytes32)',
	'error AuthenticationFailed()',
	'error AuthenticatorMismatch()',
]);
const AUTH_ABI = parseAbi([
	'function authenticate(bytes32 hash, bytes data) view returns (bytes32 actorId)',
	'function actorIdOf(address pkBlob) view returns (bytes32)',
]);

const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC, { retryCount: 5, retryDelay: 1500 }) });
const rpc = (method, params) => pub.request({ method, params });
const log = (step, detail) => console.log(`${step.padEnd(30)} ${detail}`);
const txs = [];

const chainId = await pub.getChainId();
if (chainId !== CHAIN_ID) throw new Error(`Testnet only: RPC is chain ${chainId}, this script runs on Base Sepolia (${CHAIN_ID}).`);
const isFork = /anvil/i.test(await rpc('web3_clientVersion', []).catch(() => ''));

function loadKeys() {
	if (isFork) return { deployer: generatePrivateKey(), mldsaSeed: toHex(crypto.getRandomValues(new Uint8Array(32))) };
	if (!existsSync(KEY_FILE)) {
		mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
		const body = [
			'# Base Sepolia test keys for scripts/pq-eip8130-sepolia.mjs. Testnet only, never fund on mainnet.',
			`DEPLOYER_KEY=${generatePrivateKey()}`,
			`MLDSA_SEED=${toHex(crypto.getRandomValues(new Uint8Array(32)))}`,
			'',
		].join('\n');
		writeFileSync(KEY_FILE, body, { mode: 0o600 });
	}
	chmodSync(KEY_FILE, 0o600);
	const env = Object.fromEntries(
		readFileSync(KEY_FILE, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split('=', 2)),
	);
	return { deployer: env.DEPLOYER_KEY, mldsaSeed: env.MLDSA_SEED };
}

function artifact(name) {
	const file = join(root, `contracts/out-eip8130/${name}.sol/${name}.json`);
	if (!existsSync(file)) {
		execFileSync('forge', ['build'], { cwd: join(root, 'contracts'), env: { ...process.env, FOUNDRY_PROFILE: 'eip8130' }, stdio: 'inherit' });
	}
	return JSON.parse(readFileSync(file, 'utf8')).bytecode.object;
}

const rawInitCode = (code) => {
	const len = (code.length - 2) / 2;
	return concat([`0x61${len.toString(16).padStart(4, '0')}80600a3d393df3`, code]);
};

const keys = loadKeys();
const deployer = privateKeyToAccount(keys.deployer);
const wallet = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: deployer });

log('network', `${isFork ? 'anvil fork of ' : ''}Base Sepolia (${chainId}) via ${RPC}`);
log('deployer', deployer.address);
if (isFork) await rpc('anvil_setBalance', [deployer.address, toHex(parseEther('1'))]);
const balance = await pub.getBalance({ address: deployer.address });
log('deployer balance', `${formatEther(balance)} ETH`);
if (balance < parseEther('0.0001')) {
	console.log(`\nFund ${deployer.address} with about 0.0002 Base Sepolia ETH, then rerun.`);
	process.exit(2);
}
for (const [label, addr] of [['Keystore', KEYSTORE], ['DefaultAccount', DEFAULT_ACCOUNT_IMPL], ['CREATE2 factory', CREATE2_FACTORY]]) {
	assert.ok(((await pub.getCode({ address: addr })) || '0x').length > 2, `${label} ${addr} has no code on this chain`);
}

async function create2(label, initCode) {
	const address = getCreate2Address({ from: CREATE2_FACTORY, salt: SALT, bytecodeHash: keccak256(initCode) });
	if (((await pub.getCode({ address })) || '0x').length > 2) {
		log(label, `${address} (already deployed)`);
		return address;
	}
	const hash = await wallet.sendTransaction({ to: CREATE2_FACTORY, data: concat([SALT, initCode]) });
	const receipt = await pub.waitForTransactionReceipt({ hash });
	assert.equal(receipt.status, 'success', `${label} deploy reverted (${hash})`);
	assert.ok(((await pub.getCode({ address })) || '0x').length > 2, `${label} has no code after ${hash}`);
	txs.push({ label, hash, gasUsed: receipt.gasUsed });
	log(label, `${address} tx ${hash} gas ${receipt.gasUsed}`);
	return address;
}

// 1. contracts
const helper = await create2('F1600 helper', rawInitCode(`0x${readFileSync(join(root, 'contracts/src/eip8130/vendor/mldsa44/f1600_170.hex'), 'utf8').trim()}`));
const verifier = await create2('MLDSA44Verifier', concat([artifact('MLDSA44Verifier'), encodeAbiParameters([{ type: 'address' }], [helper])]));
const authenticator = await create2('MLDSA44Authenticator', concat([artifact('MLDSA44Authenticator'), encodeAbiParameters([{ type: 'address' }], [verifier])]));

// 2. the ML-DSA-44 key and its prepared blob
const { publicKey, secretKey } = ml_dsa44.keygen(Uint8Array.from(Buffer.from(keys.mldsaSeed.slice(2), 'hex')));
assert.ok(isNonDegenerate(publicKey), 'the ML-DSA key failed the degenerate-key floor; refusing to register it');
const blob = buildPkBlob(publicKey);
const pkBlob = await create2('prepared key (blob)', rawInitCode(toHex(blob)));
const actorId = keccak256(blob);
assert.equal(await pub.readContract({ address: authenticator, abi: AUTH_ABI, functionName: 'actorIdOf', args: [pkBlob] }), actorId);
log('actorId', `${actorId} (keccak256 of the prepared key)`);

const sign = (digest) => toHex(ml_dsa44.sign(Uint8Array.from(Buffer.from(digest.slice(2), 'hex')), secretKey));
const authData = (sig) => concat([pkBlob, sig]);

// 3. authenticate, the call the Keystore makes
const hash = keccak256(toHex(`three.ws eip8130 ml-dsa-44 proof ${new Date().toISOString()}`));
const sig = sign(hash);
const got = await pub.readContract({ address: authenticator, abi: AUTH_ABI, functionName: 'authenticate', args: [hash, authData(sig)] });
assert.equal(got, actorId, 'authenticate must return the actorId');
const authGas = await pub.estimateGas({ to: authenticator, data: encodeFunctionData({ abi: AUTH_ABI, functionName: 'authenticate', args: [hash, authData(sig)] }) });
log('authenticate (eth_call)', `${got} (estimateGas ${authGas}, incl. 21000 base and calldata)`);
const tampered = `${sig.slice(0, 2)}${(parseInt(sig.slice(2, 4), 16) ^ 1).toString(16).padStart(2, '0')}${sig.slice(4)}`;
const rejected = await pub.readContract({ address: authenticator, abi: AUTH_ABI, functionName: 'authenticate', args: [hash, authData(tampered)] });
assert.equal(rejected, `0x${'00'.repeat(32)}`);
log('authenticate (tampered)', `${rejected}`);

// 4. an EIP-8130 account whose only actor is the ML-DSA key
const actors = [{ actorId, authenticator, scope: 0, policyData: '0x' }];
const clone = concat(['0x363d3d373d3d3d363d73', DEFAULT_ACCOUNT_IMPL, '0x5af43d82803e903d91602b57fd5bf3']);
const userSalt = keccak256(concat([deployer.address, actorId]));
const account = await pub.readContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'computeAddress', args: [userSalt, clone, actors] });
if (((await pub.getCode({ address: account })) || '0x').length > 2) {
	log('Keystore.createAccount', `${account} (already created)`);
} else {
	const txHash = await wallet.writeContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'createAccount', args: [userSalt, clone, actors] });
	const receipt = await pub.waitForTransactionReceipt({ hash: txHash });
	assert.equal(receipt.status, 'success', `createAccount reverted (${txHash})`);
	txs.push({ label: 'Keystore.createAccount', hash: txHash, gasUsed: receipt.gasUsed });
	log('Keystore.createAccount', `${account} tx ${txHash} gas ${receipt.gasUsed}`);
}
const config = await pub.readContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'getActorConfig', args: [account, actorId] });
assert.equal(config.authenticator.toLowerCase(), authenticator.toLowerCase());
log('Keystore.getActorConfig', `authenticator ${config.authenticator} scope ${config.scope} expiry ${config.expiry}`);

// 5. the Keystore resolving the ML-DSA actor
const viaKeystore = await pub.readContract({
	address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'authenticateActor', args: [account, hash, concat([authenticator, authData(sig)])],
});
assert.equal(viaKeystore[0], actorId);
log('Keystore.authenticateActor', `actorId ${viaKeystore[0]} scope ${viaKeystore[1]}`);

const appHash = keccak256(toHex('three.ws: an app message an EIP-8130 account approves'));
const envelope = await pub.readContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'envelopeDigest', args: [SIG_TYPE_LOCAL, account, appHash] });
const envelopeAuth = concat([toHex(SIG_TYPE_LOCAL, { size: 1 }), authenticator, authData(sign(envelope))]);
const validated = await pub.readContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'validateSignature', args: [account, appHash, envelopeAuth] });
assert.equal(validated[0], actorId);
log('Keystore.validateSignature', `actorId ${validated[0]} scope ${validated[1]} (Local envelope)`);

let refusal = null;
try {
	await pub.readContract({ address: KEYSTORE, abi: KEYSTORE_ABI, functionName: 'authenticateActor', args: [account, hash, concat([authenticator, authData(tampered)])] });
} catch (err) {
	const revert = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : null;
	refusal = revert?.data?.errorName || err.shortMessage;
}
assert.equal(refusal, 'AuthenticationFailed');
log('Keystore (tampered)', `reverts ${refusal}`);
secretKey.fill(0);

console.log('\nAll checks passed.');
console.log(JSON.stringify({
	chainId, fork: isFork, keystore: KEYSTORE, helper, verifier, authenticator, pkBlob, actorId, account,
	authenticateEstimateGas: authGas.toString(),
	transactions: txs.map((t) => ({ ...t, gasUsed: t.gasUsed.toString() })),
}, null, 2));
