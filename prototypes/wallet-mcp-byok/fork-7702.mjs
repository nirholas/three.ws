// Fork proof of our side of the Wallet MCP smart-wallet setup: a fresh key
// signs an EIP-7702 authorization to the Coinbase Smart Wallet delegation proxy
// and the proxy's setImplementation (hashes from byok.mjs, the same ones the
// server would list), then the key's own address runs a batched call as a
// Coinbase Smart Wallet. No Coinbase server is involved.
//
//   anvil --fork-url https://base-rpc.publicnode.com --chain-id 8453 --port 25562
//   RPC=http://127.0.0.1:25562 node prototypes/wallet-mcp-byok/fork-7702.mjs
//
// This is the self-paid variant (the key pays its own gas on the fork). In the
// sponsored flow the server's paymaster sends the same authorization and call;
// the signatures are identical except the authorization nonce, which is the
// account's current nonce there and current + 1 here, because here the key also
// sends the transaction.

import assert from 'node:assert/strict';
import {
	createPublicClient, createWalletClient, http, encodeFunctionData, parseAbi, parseEther, toHex,
	keccak256, encodeAbiParameters, pad, getAddress,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import {
	DELEGATION_PROXY, DELEGATION_VALIDATOR, NONCE_TRACKER, SMART_WALLET_IMPLEMENTATIONS, SET_IMPLEMENTATION_ABI,
	eip7702SetupHashes, initializeCallData,
} from './byok.mjs';

const RPC = process.env.RPC || 'http://127.0.0.1:25562';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const IMPLEMENTATION = SMART_WALLET_IMPLEMENTATIONS[0];
const ERC1967_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

const WALLET_ABI = parseAbi([
	'function executeBatch((address target, uint256 value, bytes data)[] calls) payable',
	'function isOwnerAddress(address account) view returns (bool)',
	'function ownerCount() view returns (uint256)',
]);
const ERC20_ABI = parseAbi(['function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const NONCE_ABI = parseAbi(['function nonces(address) view returns (uint256)']);

const pub = createPublicClient({ chain: base, transport: http(RPC) });
const rpc = (method, params) => pub.request({ method, params });
const client = await rpc('web3_clientVersion', []);
assert.match(client, /anvil/i, 'this proof runs on a local anvil fork only');
assert.equal(await pub.getChainId(), 8453, 'fork of Base mainnet expected');
const log = (k, v) => console.log(`${k.padEnd(26)} ${v}`);
log('fork', `${RPC} (${client}), Base block ${await pub.getBlockNumber()}`);

for (const [name, address] of Object.entries({ DELEGATION_PROXY, DELEGATION_VALIDATOR, NONCE_TRACKER, IMPLEMENTATION, USDC })) {
	const code = await pub.getCode({ address });
	assert.ok(code && code !== '0x', `${name} has no code on this fork`);
}
log('contracts', 'delegation proxy, validator, nonce tracker, wallet implementation and USDC have code');

// ---------- a fresh key, with gas and $5 USDC ----------
const key = generatePrivateKey();
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ chain: base, transport: http(RPC), account });
await rpc('anvil_setBalance', [account.address, toHex(parseEther('0.01'))]);
const usdcSlot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [account.address, 9n]));
await rpc('anvil_setStorageAt', [USDC, usdcSlot, pad(toHex(5_000_000n), { size: 32 })]);
log('agent key (fresh)', account.address);
log('code before', (await pub.getCode({ address: account.address })) || '0x (plain EOA)');

// ---------- the setup request, exactly as the server would hand it over ----------
const txNonce = await pub.getTransactionCount({ address: account.address });
const trackerNonce = await pub.readContract({ address: NONCE_TRACKER, abi: NONCE_ABI, functionName: 'nonces', args: [account.address] });
const currentImpl = getAddress(`0x${(await pub.getStorageAt({ address: account.address, slot: ERC1967_SLOT }) || '0x').slice(-40).padStart(40, '0')}`);
const expiry = Number((await pub.getBlock()).timestamp) + 600;
const payload = {
	chain: 'base',
	chainId: '8453',
	address: account.address,
	authorization: { chainId: '8453', address: DELEGATION_PROXY, nonce: String(txNonce + 1) },
	setImplementation: {
		proxy: DELEGATION_PROXY,
		nonce: trackerNonce.toString(),
		currentImplementation: currentImpl,
		newImplementation: IMPLEMENTATION,
		callData: initializeCallData(account.address),
		validator: DELEGATION_VALIDATOR,
		expiry: String(expiry),
	},
};
const hashes = eip7702SetupHashes(payload, account.address);
log('authorization hash', hashes.authorization);
log('setImplementation hash', hashes.set_implementation);

// ---------- sign both, send one EIP-7702 transaction ----------
const authorization = await account.signAuthorization({ chainId: 8453, contractAddress: DELEGATION_PROXY, nonce: txNonce + 1 });
const implSig = await account.sign({ hash: hashes.set_implementation });
const setupTx = await wallet.sendTransaction({
	type: 'eip7702',
	to: account.address,
	authorizationList: [authorization],
	data: encodeFunctionData({
		abi: SET_IMPLEMENTATION_ABI,
		functionName: 'setImplementation',
		args: [IMPLEMENTATION, payload.setImplementation.callData, DELEGATION_VALIDATOR, BigInt(expiry), implSig, false],
	}),
});
const setupReceipt = await pub.waitForTransactionReceipt({ hash: setupTx });
assert.equal(setupReceipt.status, 'success', 'setup transaction reverted');
log('setup tx (type 4)', `${setupTx} gas ${setupReceipt.gasUsed}`);

const code = await pub.getCode({ address: account.address });
assert.equal(code.toLowerCase(), `0xef0100${DELEGATION_PROXY.slice(2).toLowerCase()}`, 'account must delegate to the proxy');
const implNow = getAddress(`0x${(await pub.getStorageAt({ address: account.address, slot: ERC1967_SLOT })).slice(-40)}`);
assert.equal(implNow, getAddress(IMPLEMENTATION));
assert.equal(await pub.readContract({ address: account.address, abi: WALLET_ABI, functionName: 'isOwnerAddress', args: [account.address] }), true);
assert.equal(await pub.readContract({ address: account.address, abi: WALLET_ABI, functionName: 'ownerCount' }), 1n);
log('code after', `${code} (EIP-7702 delegation to the proxy)`);
log('implementation slot', `${implNow} (Coinbase Smart Wallet), sole owner = the key`);

// ---------- the key's address now runs a batch as a smart wallet ----------
const payeeA = privateKeyToAccount(generatePrivateKey()).address;
const payeeB = privateKeyToAccount(generatePrivateKey()).address;
const calls = [
	{ target: USDC, value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [payeeA, 1_250_000n] }) },
	{ target: USDC, value: 0n, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [payeeB, 750_000n] }) },
	{ target: payeeB, value: parseEther('0.001'), data: '0x' },
];
const batchTx = await wallet.writeContract({ address: account.address, abi: WALLET_ABI, functionName: 'executeBatch', args: [calls] });
const batchReceipt = await pub.waitForTransactionReceipt({ hash: batchTx });
assert.equal(batchReceipt.status, 'success', 'batch reverted');
const bal = (a) => pub.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [a] });
assert.equal(await bal(payeeA), 1_250_000n);
assert.equal(await bal(payeeB), 750_000n);
assert.equal(await bal(account.address), 3_000_000n);
assert.equal(await pub.getBalance({ address: payeeB }), parseEther('0.001'));
log('batched call tx', `${batchTx} gas ${batchReceipt.gasUsed}`);
log('batch result', `$1.25 USDC -> ${payeeA}, $0.75 USDC + 0.001 ETH -> ${payeeB}, $3.00 left in the wallet, one transaction`);

// ---------- a forged setup signature is refused on chain ----------
const other = privateKeyToAccount(generatePrivateKey());
await rpc('anvil_setBalance', [other.address, toHex(parseEther('0.01'))]);
const otherWallet = createWalletClient({ chain: base, transport: http(RPC), account: other });
const otherNonce = await pub.getTransactionCount({ address: other.address });
const otherAuth = await other.signAuthorization({ chainId: 8453, contractAddress: DELEGATION_PROXY, nonce: otherNonce + 1 });
const forged = await account.sign({
	hash: eip7702SetupHashes({ ...payload, address: other.address, setImplementation: { ...payload.setImplementation, callData: initializeCallData(other.address) } }, other.address).set_implementation,
});
const forgedTx = await otherWallet.sendTransaction({
	type: 'eip7702', to: other.address, authorizationList: [otherAuth], gas: 500_000n,
	data: encodeFunctionData({
		abi: SET_IMPLEMENTATION_ABI, functionName: 'setImplementation',
		args: [IMPLEMENTATION, initializeCallData(other.address), DELEGATION_VALIDATOR, BigInt(expiry), forged, false],
	}),
});
const forgedReceipt = await pub.waitForTransactionReceipt({ hash: forgedTx });
assert.equal(forgedReceipt.status, 'reverted', 'a setImplementation signed by another key must revert');
log('forged setup', `reverted (signed by a different key), tx ${forgedTx}`);
console.log('all checks passed');
