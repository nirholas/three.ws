// node --test prototypes/wallet-mcp-byok/test/*.test.mjs
//
// No network. The fixed vector below came from running the upstream client's
// own code once: login()'s hash expression and eip7702Hashes() from
// coinbase/agents skills/wallet-mcp/scripts/agent-wallet.mjs at commit
// ad70768f66758ec48854c90ad69b6d75b95c6a45, on the fixed key and inputs here.
// Our implementation must produce the same bytes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, toBytes, recoverAddress, recoverMessageAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
	ByokError,
	DELEGATION_PROXY,
	LIVE_REFUSAL,
	buildVerifyBody,
	checkChallenge,
	checkedBase,
	eip7702SetupHashes,
	initializeCallData,
	loginHash,
	ownerInfoEncoding,
	parseMcpReply,
	signIn,
	verifyListedHashes,
	withSession,
} from '../byok.mjs';

// A synthetic key that never holds funds: keccak256("three.ws wallet-mcp byok test vector").
const KEY = keccak256(toBytes('three.ws wallet-mcp byok test vector'));
const account = privateKeyToAccount(KEY);
const CHALLENGE = {
	challengeId: 'chl_threews_vector_1',
	projectId: '8f2a1c3e-5b7d-4e9f-a1b2-c3d4e5f60718',
	signingScheme: 'domain_separated_v1',
	message:
		'wallet-mcp.coinbase.com wants you to sign in with your Ethereum account:\n0xa1Dc7ea745056783b8E3E05512917654F730D2B8\n\nSign in to Coinbase Wallet MCP\n\nURI: https://wallet-mcp.coinbase.com\nVersion: 1\nChain ID: 8453\nNonce: 3f9a2b7c1d\nIssued At: 2026-12-20T00:00:00.000Z',
};
const UPSTREAM = {
	address: '0xa1Dc7ea745056783b8E3E05512917654F730D2B8',
	loginHash: '0x4f6b8a3f952a5c9f4f98b338ddff461cacd9e990bf49fed0fbdeba48c73c89e1',
	signature:
		'0xab73045c7001eb05e1fb1a52910599b1a2b766487ef82adcad0008620e23268642f939abd6831a5a69a5687535d4b25af776e92d2fbd28c2d71558ce8ce6f7641b',
	ownerInfoEncoded:
		'0x0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000020000000000000000000000000a1dc7ea745056783b8e3e05512917654f730d2b8',
	ownerInfoSignature:
		'0xa0c964f9da2ae05ba4a200632b0e3c79e737cbfe2594f4725e263cda21e0db2e18ad9398bc7c280c6cc6c160bc51b59f0389b0c3d62e67eccff9e625472960af1b',
	setup: {
		authorization: '0x9d7099a7ca1838dac03d81dd5b278523ddee8e4dd764157a49807a49c49d1b5c',
		set_implementation: '0x043fe214ba3d31a5293c39aa6c537798d5376f6a01427a812224439951ef01e1',
	},
};
const SETUP_PAYLOAD = {
	chain: 'base',
	chainId: '8453',
	address: UPSTREAM.address,
	authorization: { chainId: '8453', address: DELEGATION_PROXY, nonce: '1' },
	setImplementation: {
		proxy: DELEGATION_PROXY,
		nonce: '0',
		currentImplementation: '0x0000000000000000000000000000000000000000',
		newImplementation: '0x000100abaad02f1cfC8Bbe32bD5a564817339E72',
		callData: initializeCallData(UPSTREAM.address),
		validator: '0x79A33f950b90C7d07E66950daedf868BD0cDcF96',
		expiry: '1798761600',
	},
};

test('fixed key resolves to the vector address', () => {
	assert.equal(account.address, UPSTREAM.address);
});

test('login hash and signature are byte-for-byte the upstream client', async () => {
	assert.equal(loginHash(CHALLENGE), UPSTREAM.loginHash);
	const body = await buildVerifyBody({ account, challenge: CHALLENGE });
	assert.deepEqual(body, { challengeId: CHALLENGE.challengeId, signature: UPSTREAM.signature });
	assert.equal(await recoverAddress({ hash: UPSTREAM.loginHash, signature: UPSTREAM.signature }), UPSTREAM.address);
});

test('owner-info encoding and signature match upstream when the challenge carries ownerInfo', async () => {
	assert.equal(ownerInfoEncoding(account.address), UPSTREAM.ownerInfoEncoded);
	const body = await buildVerifyBody({
		account,
		challenge: { ...CHALLENGE, ownerInfo: { ownerAddresses: [account.address], encoded: UPSTREAM.ownerInfoEncoded } },
		walletLabel: 'three.ws agent',
	});
	assert.equal(body.ownerInfoSignature, UPSTREAM.ownerInfoSignature);
	assert.equal(body.walletLabel, 'three.ws agent');
	assert.equal(await recoverMessageAddress({ message: { raw: UPSTREAM.ownerInfoEncoded }, signature: body.ownerInfoSignature }), UPSTREAM.address);
	await assert.rejects(
		buildVerifyBody({ account, challenge: { ...CHALLENGE, ownerInfo: { ownerAddresses: [DELEGATION_PROXY], encoded: UPSTREAM.ownerInfoEncoded } } }),
		/another signer/,
	);
});

test('EIP-7702 setup hashes match upstream eip7702Hashes', () => {
	assert.deepEqual(eip7702SetupHashes(SETUP_PAYLOAD, account.address), UPSTREAM.setup);
});

test('setup refuses another implementation, proxy, validator or owner', () => {
	const bad = (patch) => ({ ...SETUP_PAYLOAD, setImplementation: { ...SETUP_PAYLOAD.setImplementation, ...patch } });
	assert.throws(() => eip7702SetupHashes(bad({ newImplementation: DELEGATION_PROXY }), account.address), /unknown implementation/);
	assert.throws(() => eip7702SetupHashes(bad({ validator: DELEGATION_PROXY }), account.address), /unknown validator/);
	assert.throws(() => eip7702SetupHashes(bad({ callData: initializeCallData(DELEGATION_PROXY) }), account.address), /only owner/);
	assert.throws(
		() => eip7702SetupHashes({ ...SETUP_PAYLOAD, authorization: { ...SETUP_PAYLOAD.authorization, address: SETUP_PAYLOAD.setImplementation.newImplementation } }, account.address),
		/unknown contract/,
	);
	assert.throws(() => eip7702SetupHashes(SETUP_PAYLOAD, DELEGATION_PROXY), /another address/);
});

test('challenge checks: server, address, scheme and pinned project', () => {
	const opts = { baseUrl: 'https://wallet-mcp.coinbase.com', address: account.address };
	checkChallenge(CHALLENGE, opts);
	assert.throws(() => checkChallenge({ ...CHALLENGE, message: CHALLENGE.message.replace('wallet-mcp.coinbase.com wants', 'evil.example wants') }, opts), /not for this server/);
	assert.throws(() => checkChallenge(CHALLENGE, { ...opts, address: DELEGATION_PROXY }), /this address/);
	assert.throws(() => checkChallenge({ ...CHALLENGE, signingScheme: 'v0' }, opts), /Unknown signing scheme/);
	assert.throws(() => checkChallenge(CHALLENGE, { ...opts, projectId: '00000000-0000-4000-8000-000000000000' }), /not 00000000/);
	assert.throws(() => checkedBase('https://wallet-mcp.example.com'), ByokError);
});

test('listed hashes must be exactly the recomputed set', () => {
	const hashes = UPSTREAM.setup;
	const listed = Object.entries(hashes).map(([purpose, hash]) => ({ purpose, hash }));
	verifyListedHashes(listed, hashes);
	assert.throws(() => verifyListedHashes(listed.slice(0, 1), hashes), /unexpected set/);
	assert.throws(() => verifyListedHashes([listed[0], { purpose: 'set_implementation', hash: listed[0].hash }], hashes), /does not match/);
});

test('MCP replies parse from JSON and from an event stream', () => {
	const result = { content: [{ type: 'text', text: '{"ok":true}' }] };
	assert.deepEqual(parseMcpReply(JSON.stringify({ jsonrpc: '2.0', id: 1, result })), result);
	assert.deepEqual(parseMcpReply(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`, 'text/event-stream'), result);
	assert.throws(() => parseMcpReply(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'nope' } })), /nope/);
});

test('signIn, then setup over withSession, run end to end against a recorded exchange', async () => {
	const sent = [];
	const replies = [
		CHALLENGE,
		{ access_token: 'tok_vector', expires_in: 3600, delegation: { signature_required: true, kind: 'eip7702_delegation', requestId: 'req_1', payload: SETUP_PAYLOAD, hashes: Object.entries(UPSTREAM.setup).map(([purpose, hash]) => ({ purpose, hash })) } },
		{ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"status":"accepted","setup":"live"}' }] } },
	];
	const transport = {
		async request(req) {
			sent.push(req);
			return { text: JSON.stringify(replies.shift()), contentType: 'application/json' };
		},
	};
	const session = await signIn({ account, projectId: CHALLENGE.projectId, transport });
	assert.equal(session.access, 'tok_vector');
	const result = await withSession(session, { account, transport }).completeSetup();
	assert.deepEqual(result, { status: 'accepted', setup: 'live' });

	assert.deepEqual(sent.map((r) => r.url), [
		'https://wallet-mcp.coinbase.com/byok/challenge',
		'https://wallet-mcp.coinbase.com/byok/verify',
		'https://wallet-mcp.coinbase.com/mcp',
	]);
	assert.deepEqual(sent[0].body, { address: UPSTREAM.address });
	assert.equal(sent[1].body.signature, UPSTREAM.signature);
	assert.equal(sent[2].headers.Authorization, 'Bearer tok_vector');
	assert.equal(sent[2].body.params.name, 'submit_signature');
	const sigs = sent[2].body.params.arguments.signatures;
	assert.deepEqual(sigs.map((s) => s.purpose), ['authorization', 'set_implementation']);
	assert.equal(await recoverAddress({ hash: UPSTREAM.setup.set_implementation, signature: sigs[1].signature }), UPSTREAM.address);
});

test('the refusal text names the ask', () => {
	assert.match(LIVE_REFUSAL, /undocumented server API\. Ask Coinbase first/);
});
