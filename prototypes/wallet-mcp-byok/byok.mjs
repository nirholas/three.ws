// Coinbase Wallet MCP "your own key" sign-in, reimplemented from the public
// client so three.ws can turn a fresh agent key into a Coinbase Smart Wallet.
//
// PROTOTYPE, NOT SHIPPED. The server API this talks to is undocumented and
// marked Experimental upstream; whether third parties may call it is an open
// question for Coinbase. Nothing in the product imports this folder, and the
// live transport only runs when a caller passes it explicitly (cli.mjs --live).
//
// Upstream: coinbase/agents skills/wallet-mcp/scripts/agent-wallet.mjs at
// commit ad70768f66758ec48854c90ad69b6d75b95c6a45 (login(), eip7702Hashes(),
// mcpRequest(), signRequests()). Protocol notes:
// docs/partners/coinbase-wallet-mcp-byok-notes.md.

import {
	concat,
	encodeAbiParameters,
	encodeFunctionData,
	hexToBytes,
	isAddressEqual,
	keccak256,
	parseAbi,
	parseAbiParameters,
	toBytes,
} from 'viem';
import { hashAuthorization } from 'viem/utils';

export const DEFAULT_BASE = 'https://wallet-mcp.coinbase.com';
export const ALLOWED_HOSTS = Object.freeze(['wallet-mcp.coinbase.com']);
export const LOGIN_DOMAIN_TAG = 'cdp-siwe-login-v1';
export const SIGNING_SCHEME = 'domain_separated_v1';

// Pinned by the upstream client (it refuses any other) and by base/eip-7702-proxy's README.
export const DELEGATION_PROXY = '0x7702cb554e6bFb442cb743A7dF23154544a7176C';
export const DELEGATION_VALIDATOR = '0x79A33f950b90C7d07E66950daedf868BD0cDcF96';
export const NONCE_TRACKER = '0xD0Ff13c28679FDd75Bc09c0a430a0089bf8b95a8';
export const SMART_WALLET_IMPLEMENTATIONS = Object.freeze([
	'0x000100abaad02f1cfC8Bbe32bD5a564817339E72',
	'0x00000110dcdedc9581cb5ecb8467282f2926534d',
]);

export const INITIALIZE_ABI = parseAbi(['function initialize(bytes[] owners)']);
export const SET_IMPLEMENTATION_ABI = parseAbi([
	'function setImplementation(address newImplementation, bytes callData, address validator, uint256 expiry, bytes signature, bool allowCrossChainReplay)',
]);
export const SET_IMPLEMENTATION_TYPEHASH = keccak256(
	toBytes(
		'EIP7702ProxyImplementationSet(uint256 chainId,address proxy,uint256 nonce,address currentImplementation,address newImplementation,bytes callData,address validator,uint256 expiry)',
	),
);

export const LIVE_REFUSAL =
	"Live sign-in calls Coinbase's undocumented server API. Ask Coinbase first (see coinbase-2026-12.md asks).";

export class ByokError extends Error {
	constructor(message, details = {}) {
		super(message);
		this.name = 'ByokError';
		this.details = details;
	}
}

/** Only https://wallet-mcp.coinbase.com, the one host the upstream client allows. */
export function checkedBase(url) {
	const { protocol, hostname, origin } = new URL(url);
	if (protocol !== 'https:' || !ALLOWED_HOSTS.includes(hostname)) {
		throw new ByokError(`Refusing ${origin}: only ${ALLOWED_HOSTS.map((h) => `https://${h}`).join(', ')} is allowed.`);
	}
	return origin;
}

/**
 * The 32-byte hash the key signs to log in:
 *   keccak256("cdp-siwe-login-v1" ‖ projectId as 16 raw bytes ‖ keccak256(message))
 * projectId is the UUID the challenge carries, dashes removed, read as hex.
 */
export function loginHash({ projectId, message }) {
	if (!/^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/.test(String(projectId))) {
		throw new ByokError('projectId must be a UUID');
	}
	return keccak256(
		concat([toBytes(LOGIN_DOMAIN_TAG), hexToBytes(`0x${projectId.replaceAll('-', '')}`), keccak256(toBytes(message), 'bytes')]),
	);
}

/**
 * The same checks the upstream client makes before it signs: the message is
 * for this server and this address, the scheme is the known one, and (our
 * addition) the project is the one we expect when the caller pins it.
 */
export function checkChallenge(challenge, { baseUrl, address, projectId }) {
	if (!challenge || typeof challenge.message !== 'string' || !challenge.challengeId) {
		throw new ByokError('The challenge has no message or challengeId; refusing to sign.');
	}
	const [domainLine = '', addressLine = ''] = challenge.message.split('\n');
	let sameAddress = false;
	try {
		sameAddress = isAddressEqual(addressLine.trim(), address);
	} catch {
		sameAddress = false;
	}
	if (!domainLine.startsWith(`${new URL(baseUrl).host} `) || !sameAddress) {
		throw new ByokError('The login message is not for this server or this address; refusing to sign.');
	}
	if (challenge.signingScheme !== SIGNING_SCHEME) throw new ByokError(`Unknown signing scheme ${challenge.signingScheme}.`);
	if (projectId && challenge.projectId.toLowerCase() !== projectId.toLowerCase()) {
		throw new ByokError(`The challenge is for project ${challenge.projectId}, not ${projectId}; refusing to sign.`);
	}
}

/** abi.encode(bytes[] [abi.encode(address)]): the owner list a new wallet is initialized with. */
export function ownerInfoEncoding(address) {
	return encodeAbiParameters([{ type: 'bytes[]' }], [[encodeAbiParameters([{ type: 'address' }], [address])]]);
}

/** initialize([abi.encode(address)]): makes the key the wallet's only owner. */
export function initializeCallData(address) {
	return encodeFunctionData({ abi: INITIALIZE_ABI, args: [[encodeAbiParameters([{ type: 'address' }], [address])]] });
}

/**
 * The /byok/verify body. `ownerInfoSignature` is an EIP-191 signature over the
 * raw owner encoding, sent only when the challenge carries ownerInfo naming
 * exactly this key.
 */
export async function buildVerifyBody({ account, challenge, walletLabel }) {
	const body = { challengeId: challenge.challengeId, signature: await account.sign({ hash: loginHash(challenge) }) };
	if (walletLabel !== undefined) body.walletLabel = walletLabel;
	if (challenge.ownerInfo) {
		const owners = challenge.ownerInfo.ownerAddresses;
		if (!Array.isArray(owners) || owners.length !== 1 || !isAddressEqual(owners[0], account.address)) {
			throw new ByokError('The owner info names another signer; refusing to sign.');
		}
		const expected = ownerInfoEncoding(account.address);
		if (typeof challenge.ownerInfo.encoded !== 'string' || challenge.ownerInfo.encoded.toLowerCase() !== expected.toLowerCase()) {
			throw new ByokError('The owner info encoding does not match this address; refusing to sign.');
		}
		body.ownerInfoSignature = await account.signMessage({ message: { raw: expected } });
	}
	return body;
}

/** keccak256(abi.encode(TYPEHASH, chainId, proxy, nonce, current, new, keccak(callData), validator, expiry)), as EIP7702Proxy.setImplementation recovers it. */
export function setImplementationHash({ chainId, proxy, nonce, currentImplementation, newImplementation, callData, validator, expiry }) {
	return keccak256(
		encodeAbiParameters(parseAbiParameters('bytes32, uint256, address, uint256, address, address, bytes32, address, uint256'), [
			SET_IMPLEMENTATION_TYPEHASH,
			BigInt(chainId),
			proxy,
			BigInt(nonce),
			currentImplementation,
			newImplementation,
			keccak256(callData),
			validator,
			BigInt(expiry),
		]),
	);
}

/**
 * Check a smart-wallet setup the server asks the key to sign, then return the
 * two hashes to sign: the EIP-7702 authorization and the proxy's
 * setImplementation. Refuses anything but the pinned proxy, validator and
 * implementations with this key as the only owner (the upstream client's rules).
 */
export function eip7702SetupHashes(payload, address) {
	const chainId = BigInt(payload.chainId);
	const { authorization, setImplementation: si } = payload;
	if (!isAddressEqual(payload.address, address)) throw new ByokError('Smart-wallet setup is for another address; refusing to sign.');
	if (BigInt(authorization.chainId) !== chainId) throw new ByokError('Smart-wallet setup authorization is for another chain; refusing to sign.');
	if (chainId <= 0n) throw new ByokError(`Smart-wallet setup has invalid chainId ${chainId}; refusing to sign.`);
	if (!SMART_WALLET_IMPLEMENTATIONS.some((impl) => isAddressEqual(impl, si.newImplementation))) {
		throw new ByokError('Smart-wallet setup points to an unknown implementation; refusing to sign.');
	}
	if (!isAddressEqual(authorization.address, DELEGATION_PROXY) || !isAddressEqual(si.proxy, DELEGATION_PROXY)) {
		throw new ByokError('Smart-wallet setup delegates to an unknown contract; refusing to sign.');
	}
	if (!isAddressEqual(si.validator, DELEGATION_VALIDATOR)) throw new ByokError('Smart-wallet setup uses an unknown validator; refusing to sign.');
	if (si.callData.toLowerCase() !== initializeCallData(address).toLowerCase()) {
		throw new ByokError("Smart-wallet setup doesn't make this address its only owner; refusing to sign.");
	}
	return {
		authorization: hashAuthorization({ chainId: Number(chainId), contractAddress: authorization.address, nonce: Number(BigInt(authorization.nonce)) }),
		set_implementation: setImplementationHash({ chainId, ...si }),
	};
}

/** Every hash the server lists must be one we recomputed, with nothing extra (upstream verifyListedHashes). */
export function verifyListedHashes(listed, hashes) {
	if (!Array.isArray(listed) || listed.length !== Object.keys(hashes).length) {
		throw new ByokError('The server listed an unexpected set of hashes; refusing to sign.');
	}
	const seen = new Set();
	for (const entry of listed) {
		if (!entry || seen.has(entry.purpose) || !Object.hasOwn(hashes, entry.purpose)) {
			throw new ByokError(`Unexpected hash entry (${entry?.purpose ?? 'unknown'}); refusing to sign.`);
		}
		seen.add(entry.purpose);
		if (hashes[entry.purpose].toLowerCase() !== String(entry.hash).toLowerCase()) {
			throw new ByokError(`Recomputed ${entry.purpose} hash does not match the server's; refusing to sign.`);
		}
	}
}

/** JSON-RPC body for the MCP endpoint. */
export function mcpBody(method, params, id = 1) {
	return { jsonrpc: '2.0', id, method, params };
}

/** Parse an MCP reply: plain JSON or the last `data:` line of an event stream. */
export function parseMcpReply(text, contentType = '') {
	let raw = text;
	if (contentType.includes('text/event-stream')) {
		const line = text.split('\n').findLast((l) => l.startsWith('data:'));
		if (!line) throw new ByokError('The MCP reply ended before its result.');
		raw = line.slice(5);
	}
	const rpc = JSON.parse(raw);
	if (rpc?.error) throw new ByokError(`MCP error: ${rpc.error.message}`);
	if (!rpc?.result || typeof rpc.result !== 'object') throw new ByokError('The MCP reply had no result.');
	return rpc.result;
}

/** Tool result content as JSON (the server puts JSON text in content[].text). */
export function toolResult(result) {
	const text = result.content?.map((c) => c.text ?? '').join('') ?? '';
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = { text };
	}
	return result.isError ? { error: true, ...parsed } : parsed;
}

/**
 * The transport that really sends. POST JSON, never follow a redirect, treat
 * 404 as "mode disabled" the way the upstream client does. Only cli.mjs --live
 * constructs it.
 */
export function liveTransport({ fetchImpl = fetch } = {}) {
	return {
		async request({ url, headers, body }) {
			const res = await fetchImpl(url, { method: 'POST', redirect: 'error', headers, body: JSON.stringify(body) });
			const text = await res.text();
			if (res.status === 404) throw new ByokError(`Local Agent Wallet mode is currently disabled on ${new URL(url).origin}.`);
			if (!res.ok) throw new ByokError(`HTTP ${res.status}: ${text.slice(0, 200)}`, { status: res.status });
			return { text, contentType: res.headers.get('content-type') || '' };
		},
	};
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * Sign in with a raw key. Returns the session (bearer token, expiry) and the
 * smart-wallet setup request the server sends with the tokens when this key
 * has no wallet yet on Base.
 *
 * @param {object} p
 * @param {import('viem').LocalAccount} p.account   the agent key
 * @param {string} [p.projectId]                    pin the expected CDP project (refuse any other)
 * @param {string} [p.baseUrl]
 * @param {{request:Function}} p.transport          liveTransport() or a test/dry-run transport
 * @param {string} [p.walletLabel]
 */
export async function signIn({ account, projectId, baseUrl = DEFAULT_BASE, transport, walletLabel }) {
	const base = checkedBase(baseUrl);
	const post = async (path, body) => JSON.parse((await transport.request({ url: `${base}${path}`, headers: JSON_HEADERS, body })).text);
	const challenge = await post('/byok/challenge', { address: account.address });
	checkChallenge(challenge, { baseUrl: base, address: account.address, projectId });
	const tokens = await post('/byok/verify', await buildVerifyBody({ account, challenge, walletLabel }));
	if (typeof tokens.access_token !== 'string' || !tokens.access_token) throw new ByokError('Login returned no access token.');
	return {
		base,
		address: account.address,
		projectId: challenge.projectId,
		access: tokens.access_token,
		accessExpiresAt: Number.isFinite(tokens.expires_in) && tokens.expires_in > 0 ? Date.now() + tokens.expires_in * 1000 : null,
		delegation: tokens.delegation ?? null,
		walletLabel: typeof tokens.walletLabel === 'string' ? tokens.walletLabel : undefined,
	};
}

/**
 * MCP calls under a session. `completeSetup` signs the gas-sponsored
 * smart-wallet setup the server returned at sign-in (after checking it) and
 * submits the signatures with submit_signature.
 */
export function withSession(session, { account, transport }) {
	let id = 0;
	async function rpc(method, params) {
		const reply = await transport.request({
			url: `${session.base}/mcp`,
			headers: { ...JSON_HEADERS, Accept: 'application/json, text/event-stream', Authorization: `Bearer ${session.access}` },
			body: mcpBody(method, params, ++id),
		});
		return parseMcpReply(reply.text, reply.contentType);
	}
	const callTool = async (name, args = {}) => toolResult(await rpc('tools/call', { name, arguments: args }));
	return {
		listTools: async () => (await rpc('tools/list', {})).tools ?? [],
		callTool,
		async completeSetup(request = session.delegation) {
			if (!request) return { setup: 'live' };
			if (request.kind !== 'eip7702_delegation') {
				throw new ByokError(`Sign-in setup may only be a sponsored EIP-7702 delegation, got ${request.kind}; refusing to sign.`);
			}
			const hashes = eip7702SetupHashes(request.payload, session.address);
			verifyListedHashes(request.hashes, hashes);
			const signatures = [];
			for (const [purpose, hash] of Object.entries(hashes)) signatures.push({ purpose, signature: await account.sign({ hash }) });
			return callTool('submit_signature', { requestId: request.requestId, signatures, wait: true });
		},
	};
}
