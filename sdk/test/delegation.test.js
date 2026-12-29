/**
 * PermissionsClient grant() and revoke(): what the wallet signs and sends.
 *
 * The expected contract addresses, struct types and caveat terms are those of
 * MetaMask's delegation framework 1.3.0. The wallet and the API are fakes.
 */

import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { Interface, TypedDataEncoder, dataSlice, id, verifyTypedData } from 'ethers';
import { PermissionsClient } from '../src/permissions.js';
import { fakeWallet } from './fake-wallet.js';

const MANAGER = '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3';
const TOKEN = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const TARGET = '0x1111111111111111111111111111111111111111';
const DELEGATE = '0x2222222222222222222222222222222222222222';

const TYPES = {
	Caveat: [
		{ name: 'enforcer', type: 'address' },
		{ name: 'terms', type: 'bytes' },
	],
	Delegation: [
		{ name: 'delegate', type: 'address' },
		{ name: 'delegator', type: 'address' },
		{ name: 'authority', type: 'bytes32' },
		{ name: 'caveats', type: 'Caveat[]' },
		{ name: 'salt', type: 'uint256' },
	],
};
const MANAGER_INTERFACE = new Interface([
	'function disableDelegation((address delegate, address delegator, bytes32 authority, (address enforcer, bytes terms, bytes args)[] caveats, uint256 salt, bytes signature) _delegation)',
]);

const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const lower = (address) => address.slice(2).toLowerCase();

const client = new PermissionsClient({ baseUrl: 'https://example.com' });
const originalFetch = globalThis.fetch;
let posted;

before(() => {
	globalThis.window = {};
	globalThis.fetch = async (url, opts) => {
		posted.push({ path: new URL(url).pathname, body: JSON.parse(opts.body) });
		return { json: async () => ({ ok: true, id: 'del-1', delegationHash: id('x') }) };
	};
});
beforeEach(() => {
	posted = [];
});
after(() => {
	delete globalThis.window;
	globalThis.fetch = originalFetch;
});

async function grant(preset, wallet = fakeWallet()) {
	return client.grant({
		agentId: 'ag',
		chainId: 84532,
		delegate: DELEGATE,
		signer: await wallet.getSigner(),
		preset: { maxAmount: '10000000', period: 'daily', expiryDays: 30, ...preset },
	});
}

test('the expected types hash to the type hashes of the deployed contract', () => {
	assert.equal(
		id(TypedDataEncoder.from(TYPES).encodeType('Delegation')),
		'0x88c1d2ecf185adf710588203a5f263f0ff61be0d33da39792cde19ba9aa4331e',
	);
	assert.equal(
		id('Caveat(address enforcer,bytes terms)'),
		'0x80ad7e1b04ee6d994a125f4714ca0720908bd80ed16063ec8aee4b88e9253e2d',
	);
});

test('grant — posts a delegation whose signature the DelegationManager accepts', async () => {
	const wallet = fakeWallet();
	const { id: grantId, delegation } = await grant({ token: 'native', targets: [TARGET] }, wallet);

	assert.equal(grantId, 'del-1');
	assert.equal(posted[0].path, '/api/permissions/grant');
	assert.deepEqual(posted[0].body.delegation, delegation);
	assert.equal(delegation.authority, `0x${'f'.repeat(64)}`, 'a root delegation');
	assert.match(delegation.salt, /^0x[0-9a-f]{64}$/);
	const signer = verifyTypedData(
		{ name: 'DelegationManager', version: '1', chainId: 84532, verifyingContract: MANAGER },
		TYPES,
		delegation,
		delegation.signature,
	);
	assert.equal(signer, wallet.address);
});

test('grant — an ERC-20 limit per period is signed with its token, amount and period', async () => {
	const { delegation } = await grant({ token: TOKEN, targets: [TARGET, TOKEN] });
	const { scope } = posted[0].body;
	const [targets, spend, time] = delegation.caveats;

	assert.deepEqual(targets, {
		enforcer: '0x7F20f61b1f09b08D970938F6fa563634d65c4EeB',
		terms: `0x${lower(TARGET)}${lower(TOKEN)}`,
		args: '0x',
	});
	assert.equal(spend.enforcer, '0x474e3Ae7E169e940607cC624Da8A15Eb120139aB');
	const start = scope.expiry - 30 * 86400;
	assert.equal(spend.terms, `0x${lower(TOKEN)}${word(10000000)}${word(86400)}${word(start)}`);
	assert.equal(time.enforcer, '0x1046bb45C8d673d4ea75321280DB34899413c069');
	assert.equal(time.terms, `0x${word(scope.expiry)}`, 'no start limit, then the expiry');
	assert.ok(scope.expiry > Date.now() / 1000);
});

test('grant — the spend caveat follows the token and the period', async () => {
	const spendCaveat = async (preset) => (await grant(preset)).delegation.caveats[1];

	const erc20Once = await spendCaveat({ token: TOKEN, targets: [TOKEN], period: 'once' });
	assert.equal(erc20Once.enforcer, '0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc');
	assert.equal(erc20Once.terms, `0x${lower(TOKEN)}${word(10000000)}`);

	const nativeOnce = await spendCaveat({ token: 'native', targets: [TARGET], period: 'once' });
	assert.equal(nativeOnce.enforcer, '0xF71af580b9c3078fbc2BBF16FbB8EEd82b330320');
	assert.equal(nativeOnce.terms, `0x${word(10000000)}`);

	const nativeWeekly = await spendCaveat({ token: 'native', targets: [TARGET], period: 'weekly' });
	assert.equal(nativeWeekly.enforcer, '0x9BC0FAf4Aca5AE429F4c06aEEaC517520CB16BD9');
	assert.equal(dataSlice(nativeWeekly.terms, 0, 64), `0x${word(10000000)}${word(604800)}`);
});

test('grant — refuses a preset it cannot express, before asking for a signature', async () => {
	const good = { token: 'native', targets: [TARGET] };
	for (const bad of [
		{ targets: [] },
		{ targets: ['0xTarget'] },
		{ token: 'USDC' },
		{ token: TOKEN }, // the token contract is not one of the targets
		{ maxAmount: '0' },
		{ maxAmount: '1.5' },
		{ period: 'monthly' },
		{ expiryDays: 0 },
		{ expiryDays: undefined },
	]) {
		await assert.rejects(grant({ ...good, ...bad }), { code: 'validation_error' });
	}
	assert.equal(posted.length, 0);
});

test('grant — a chain without contracts needs the env addresses', async () => {
	const args = {
		agentId: 'ag',
		chainId: 8453,
		delegate: DELEGATE,
		signer: await fakeWallet({ chainId: 8453 }).getSigner(),
		preset: { token: 'native', maxAmount: '1', period: 'once', targets: [TARGET], expiryDays: 1 },
	};
	await assert.rejects(client.grant(args), { code: 'chain_not_supported' });

	const env = {
		THREE_WS_DELEGATION_MANAGER_8453: MANAGER,
		THREE_WS_ENFORCER_ALLOWED_TARGETS_8453: TARGET,
		THREE_WS_ENFORCER_NATIVE_LIMIT_8453: TOKEN,
		THREE_WS_ENFORCER_TIMESTAMP_8453: DELEGATE,
	};
	Object.assign(process.env, env);
	try {
		const { delegation } = await client.grant(args);
		assert.deepEqual(
			delegation.caveats.map((c) => c.enforcer),
			[TARGET, TOKEN, DELEGATE],
		);
	} finally {
		for (const key of Object.keys(env)) delete process.env[key];
	}
});

test('revoke — disables the delegation on-chain, then tells the server', async () => {
	const wallet = fakeWallet();
	const { id: grantId, delegation } = await grant({ token: 'native', targets: [TARGET] }, wallet);
	const result = await client.revoke({
		id: grantId,
		delegation,
		signer: await wallet.getSigner(),
	});

	assert.equal(wallet.sent.length, 1);
	assert.equal(wallet.sent[0].to.toLowerCase(), MANAGER.toLowerCase());
	const [sent] = MANAGER_INTERFACE.decodeFunctionData('disableDelegation', wallet.sent[0].data);
	assert.equal(sent.delegator, wallet.address);
	assert.equal(sent.delegate, DELEGATE);
	assert.equal(sent.salt, BigInt(delegation.salt));
	assert.equal(sent.signature, delegation.signature);
	assert.equal(sent.caveats.length, 3);

	assert.equal(result.status, 'revoked');
	assert.deepEqual(posted.at(-1), {
		path: '/api/permissions/revoke',
		body: { id: 'del-1', txHash: result.txHash },
	});
});

test('revoke — sends nothing without the delegation or on another chain', async () => {
	const wallet = fakeWallet();
	const signer = await wallet.getSigner();
	const { delegation } = await grant({ token: 'native', targets: [TARGET] }, wallet);
	posted.length = 0;

	await assert.rejects(client.revoke({ id: 'del-1', delegationHash: id('x'), signer }), {
		code: 'validation_error',
	});
	const elsewhere = fakeWallet({ chainId: 11155111 });
	await assert.rejects(
		client.revoke({ id: 'del-1', delegation, signer: await elsewhere.getSigner() }),
		{ code: 'chain_not_supported' },
	);
	assert.equal(wallet.sent.length + elsewhere.sent.length, 0);
	assert.equal(posted.length, 0);
});

test('grant — a failure after signing hands over the delegation, which can be revoked', async () => {
	const wallet = fakeWallet();
	const answer = globalThis.fetch;
	const failures = [
		[async () => { throw new TypeError('network'); }, { name: 'TypeError', message: 'network' }],
		[async () => new Response('<html>Bad gateway</html>', { status: 502 }), { name: 'SyntaxError' }],
		[async () => Response.json({ ok: false, error: 'rate_limited' }), { code: 'rate_limited' }],
	];
	let delegation;
	try {
		for (const [fetch, expected] of failures) {
			globalThis.fetch = fetch;
			await assert.rejects(grant({ token: 'native', targets: [TARGET] }, wallet), (err) => {
				for (const [key, value] of Object.entries(expected)) assert.equal(err[key], value);
				assert.equal(err.delegation.delegator, wallet.address);
				assert.match(err.delegation.signature, /^0x[0-9a-f]{130}$/);
				({ delegation } = err);
				return true;
			});
		}
	} finally {
		globalThis.fetch = answer;
	}

	// The id was lost with the answer: the delegation is disabled on-chain only.
	const result = await client.revoke({ delegation, signer: await wallet.getSigner() });
	const [sent] = MANAGER_INTERFACE.decodeFunctionData('disableDelegation', wallet.sent[0].data);
	assert.equal(sent.signature, delegation.signature);
	assert.equal(result.status, 'revoked');
	assert.equal(posted.length, 0);
});
