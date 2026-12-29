// Byte-exact agent metadata.
//
// The builders must reproduce these data URIs byte for byte from their decoded
// fields. If a refactor reorders a key or changes serialization, these tests
// fail. The agent is made up. Offline: no RPC, no fetch.
//
// Run: node --test packages/metaplex-agent-mcp/test/genesis-shape.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
	buildAssetMetadata,
	buildRegistrationDoc,
	threeWsRegistration,
	chainRegistration,
	jsonDataUri,
	decodeJsonUri,
	EIP_8004_REGISTRATION_TYPE,
} from '../src/lib/registration.js';
import { buildPlugins } from '../src/lib/mint.js';

// Asset metadata URI, as stored on the asset account.
const AGENT_METADATA_URI =
	'data:application/json;base64,eyJuYW1lIjoiRXhhbXBsZSBBZ2VudCIsImltYWdlIjoiaHR0cHM6Ly9leGFtcGxlLmNvbS9hZ2VudHMvdGh1bWIucG5nIiwiYW5pbWF0aW9uX3VybCI6Imh0dHBzOi8vZXhhbXBsZS5jb20vYWdlbnRzL21vZGVsLmdsYiJ9';

// Agent Identity registration URI, as stored in the AgentIdentity plugin.
const AGENT_REGISTRATION_URI =
	'data:application/json;base64,eyJ0eXBlIjoiaHR0cHM6Ly9laXBzLmV0aGVyZXVtLm9yZy9FSVBTL2VpcC04MDA0I3JlZ2lzdHJhdGlvbi12MSIsIm5hbWUiOiJFeGFtcGxlIEFnZW50IiwiZGVzY3JpcHRpb24iOiJBbiBleGFtcGxlIHRocmVlLndzIGFnZW50IiwiaW1hZ2UiOiJodHRwczovL2V4YW1wbGUuY29tL2FnZW50cy90aHVtYi5wbmciLCJtb2RlbCI6eyJ1cmkiOiJodHRwczovL2V4YW1wbGUuY29tL2FnZW50cy9tb2RlbC5nbGIifSwiYWN0aXZlIjp0cnVlLCJ4NDAyU3VwcG9ydCI6dHJ1ZSwicmVnaXN0cmF0aW9ucyI6W3siYWdlbnRJZCI6IjExMTExMTExLTExMTEtNDExMS04MTExLTExMTExMTExMTExMSIsImFnZW50UmVnaXN0cnkiOiJodHRwczovL3RocmVlLndzIn1dLCJzdXBwb3J0ZWRUcnVzdCI6WyJyZXB1dGF0aW9uIl19';

test('asset metadata rebuilds byte for byte', async () => {
	const decoded = await decodeJsonUri(AGENT_METADATA_URI);
	assert.ok(decoded, 'fixture must decode');
	const rebuilt = buildAssetMetadata({
		name: decoded.name,
		image: decoded.image,
		animationUrl: decoded.animation_url,
	});
	assert.equal(jsonDataUri(rebuilt), AGENT_METADATA_URI);
});

test('registration document rebuilds byte for byte', async () => {
	const decoded = await decodeJsonUri(AGENT_REGISTRATION_URI);
	assert.ok(decoded, 'fixture must decode');
	assert.equal(decoded.type, EIP_8004_REGISTRATION_TYPE);
	const rebuilt = buildRegistrationDoc({
		name: decoded.name,
		description: decoded.description,
		image: decoded.image,
		modelUrl: decoded.model.uri,
		active: decoded.active,
		x402Support: decoded.x402Support,
		registrations: [threeWsRegistration(decoded.registrations[0].agentId)],
		supportedTrust: decoded.supportedTrust,
	});
	assert.equal(jsonDataUri(rebuilt), AGENT_REGISTRATION_URI);
});

test('default registration entry points at the chain registry', () => {
	assert.deepEqual(chainRegistration('SoMeAsset', 'mainnet'), {
		agentId: 'SoMeAsset',
		agentRegistry: 'solana:101:metaplex',
	});
	assert.deepEqual(chainRegistration('SoMeAsset', 'devnet'), {
		agentId: 'SoMeAsset',
		agentRegistry: 'solana:103:metaplex',
	});
});

test('default plugins: royalties, verified creator, immutable metadata', () => {
	const creator = 'WWW3eeR7LjgCNSCnC4qmSfLfQZgxHF9ZvqhD8NbKrPV';
	const plugins = buildPlugins({ creator });
	assert.deepEqual(plugins.map((p) => p.type), ['Royalties', 'VerifiedCreators', 'ImmutableMetadata']);
	const royalties = plugins[0];
	assert.equal(royalties.basisPoints, 500);
	assert.equal(royalties.creators.length, 1);
	assert.equal(royalties.creators[0].address.toString(), creator);
	assert.equal(royalties.creators[0].percentage, 100);
	const verified = plugins[1];
	assert.equal(verified.signatures[0].address.toString(), creator);
	assert.equal(verified.signatures[0].verified, true);
});

test('plugin knobs work: zero royalty, attributes, permanent delegates, add blocker', () => {
	const creator = 'WWW3eeR7LjgCNSCnC4qmSfLfQZgxHF9ZvqhD8NbKrPV';
	const plugins = buildPlugins({
		creator,
		royaltyBasisPoints: 0,
		verifiedCreator: false,
		immutableMetadata: false,
		attributes: [{ key: 'platform', value: 'three.ws' }],
		permanentFreeze: true,
		permanentTransfer: true,
		permanentBurn: true,
		addBlocker: true,
	});
	assert.deepEqual(
		plugins.map((p) => p.type),
		['Attributes', 'PermanentFreezeDelegate', 'PermanentTransferDelegate', 'PermanentBurnDelegate', 'AddBlocker'],
	);
	assert.deepEqual(plugins[0].attributeList, [{ key: 'platform', value: 'three.ws' }]);
});

test('royalty splits must sum to 100', () => {
	const creator = 'WWW3eeR7LjgCNSCnC4qmSfLfQZgxHF9ZvqhD8NbKrPV';
	assert.throws(
		() => buildPlugins({ creator, royaltyCreators: [{ address: creator, percentage: 60 }] }),
		/sum to 100/,
	);
});

test('decodeJsonUri handles data: URIs offline and rejects junk', async () => {
	assert.deepEqual(await decodeJsonUri(jsonDataUri({ a: 1 })), { a: 1 });
	assert.equal(await decodeJsonUri('data:application/json;base64'), null);
	assert.equal(await decodeJsonUri('ipfs://nope'), null);
	assert.equal(await decodeJsonUri(''), null);
});
