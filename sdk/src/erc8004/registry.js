/**
 * ERC-8004 registry: wallet connection, IPFS pinning, on-chain registration.
 *
 * ethers v6 is an OPTIONAL peer dependency and is loaded at call time, so
 * importing @three-ws/sdk for the panel, the avatar or the manifests works
 * without it installed. Only the functions below that actually touch a chain
 * pay for it.
 */

import { loadEthers } from '../peer.js';
import { IDENTITY_REGISTRY_ABI, agentRegistryId, getRegistry } from './abi.js';

// ---------------------------------------------------------------------------
// Wallet
// ---------------------------------------------------------------------------

let _provider = null;
let _signer = null;

/**
 * Connect to the user's injected wallet (MetaMask, Coinbase Wallet, etc.).
 * @returns {Promise<{provider, signer, address: string, chainId: number}>}
 */
export async function connectWallet() {
	if (!window.ethereum) {
		throw new Error('No wallet detected. Install MetaMask or a compatible wallet.');
	}

	const { BrowserProvider } = await loadEthers('connectWallet()');
	_provider = new BrowserProvider(window.ethereum);
	_signer = await _provider.getSigner();
	const address = await _signer.getAddress();
	const { chainId } = await _provider.getNetwork();

	return { provider: _provider, signer: _signer, address, chainId: Number(chainId) };
}

/** @returns {import('ethers').Signer | null} */
export function getSigner() {
	return _signer;
}

// ---------------------------------------------------------------------------
// IPFS
// ---------------------------------------------------------------------------

/**
 * Pin a Blob/File to IPFS via Pinata.
 * Pass your Pinata API token (JWT) or set window.__PINATA_JWT beforehand.
 *
 * @param {Blob|File} blob
 * @param {string} [apiToken]
 * @returns {Promise<string>} IPFS CID
 */
export async function pinToIPFS(blob, apiToken) {
	const token = apiToken || window.__PINATA_JWT;
	if (!token) {
		throw new Error('IPFS upload requires an API token. Pass a Pinata JWT or set window.__PINATA_JWT.');
	}

	const form = new FormData();
	form.append('file', blob, blob.name || 'upload');
	const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}` },
		body: form,
	});

	if (!res.ok) {
		throw new Error(`IPFS upload failed (${res.status}): ${await res.text()}`);
	}

	const cid = (await res.json())?.IpfsHash;
	if (!cid || typeof cid !== 'string') {
		throw new Error('IPFS upload failed: the pinning service did not return a CID.');
	}
	return cid;
}

// ---------------------------------------------------------------------------
// Registration JSON
// ---------------------------------------------------------------------------

/**
 * Build an ERC-8004 agent registration document.
 *
 * @param {object} opts
 * @param {string}   opts.name           Agent display name
 * @param {string}   opts.description    Agent description
 * @param {string}   opts.imageCID       IPFS CID of the agent's image/avatar
 * @param {number}   opts.agentId        Token ID returned by the registry
 * @param {number}   opts.chainId        Chain ID where the agent is registered
 * @param {string}   opts.registryAddr   Identity Registry contract address
 * @param {Array}    [opts.services]     Additional service entries
 * @returns {object}
 */
export function buildRegistrationJSON({
	name,
	description,
	imageCID,
	agentId,
	chainId,
	registryAddr,
	services = [],
}) {
	return {
		type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
		name,
		description,
		image: imageCID ? `ipfs://${imageCID}` : undefined,
		active: true,
		services,
		registrations: [
			{
				agentId,
				agentRegistry: agentRegistryId(chainId, registryAddr),
			},
		],
		supportedTrust: ['reputation'],
	};
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

/**
 * Get the Identity Registry contract for the connected chain.
 *
 * Async because ethers is an optional peer loaded on demand. Address
 * resolution goes through `getRegistry`, so a `THREE_WS_REGISTRY_IDENTITY_
 * <chainId>` env override wins over the built-in deployment table and an
 * unconfigured chain throws instead of returning the zero address.
 *
 * @param {number} chainId
 * @param {import('ethers').Signer} signer
 * @returns {Promise<import('ethers').Contract>}
 */
export async function getIdentityRegistry(chainId, signer) {
	const address = getRegistry(chainId, 'identityRegistry');
	const { Contract } = await loadEthers('getIdentityRegistry()');
	return new Contract(address, IDENTITY_REGISTRY_ABI, signer);
}

// ---------------------------------------------------------------------------
// Full registration flow
// ---------------------------------------------------------------------------

/**
 * Register an agent on-chain end-to-end.
 *
 * Steps:
 *  1. Connect wallet
 *  2. Pin image to IPFS (optional — skip if no file provided)
 *  3. Pin the registration JSON, still without an agentId
 *  4. Call register() on-chain with that JSON, capture agentId from event
 *  5. Pin the registration JSON again, now with the agentId
 *  6. Call setAgentURI() with the final registration CID
 *
 * Nothing is sent on-chain until the metadata is pinned, so a missing token or a
 * failed upload costs no gas. If step 5 or 6 fails, the agent already exists and
 * keeps the metadata from step 3; the error then carries its `agentId` and `txHash`.
 *
 * @param {object}   opts
 * @param {string}   opts.name           Agent name
 * @param {string}   opts.description    Agent description
 * @param {string}   opts.endpoint       Your agent's web endpoint (https://...)
 * @param {File}     [opts.imageFile]    Optional image/avatar to pin to IPFS
 * @param {Array}    [opts.services]     Additional A2A / MCP service entries
 * @param {string}   [opts.apiToken]     Pinata API token (JWT) for IPFS pinning
 * @param {Function} [opts.onStatus]     Progress callback (message: string) => void
 * @returns {Promise<{agentId: number, registrationCID: string, txHash: string}>}
 */
export async function registerAgent({
	name,
	description,
	endpoint,
	imageFile,
	services = [],
	apiToken,
	onStatus,
}) {
	const log = onStatus || (() => {});

	log('Connecting wallet...');
	const { signer, chainId } = await connectWallet();

	let imageCID = null;
	if (imageFile) {
		log('Uploading image to IPFS...');
		imageCID = await pinToIPFS(imageFile, apiToken);
		log(`Image pinned: ipfs://${imageCID}`);
	}

	const registry = await getIdentityRegistry(chainId, signer);

	const pinRegistration = (registrationJSON) =>
		pinToIPFS(
			new Blob([JSON.stringify(registrationJSON, null, 2)], { type: 'application/json' }),
			apiToken,
		);
	const metadata = {
		name,
		description,
		imageCID,
		chainId,
		registryAddr: getRegistry(chainId, 'identityRegistry'),
		services: [{ name: 'web', endpoint }, ...services],
	};

	log('Pinning registration metadata to IPFS...');
	const initialCID = await pinRegistration({
		...buildRegistrationJSON(metadata),
		registrations: [],
	});

	log('Registering agent on-chain...');
	const tx = await registry['register(string)'](`ipfs://${initialCID}`);
	log(`Transaction submitted: ${tx.hash}`);
	const receipt = await tx.wait();

	const registeredEvent = receipt.logs
		.map((l) => {
			try {
				return registry.interface.parseLog(l);
			} catch {
				return null;
			}
		})
		.find((e) => e?.name === 'Registered');

	if (!registeredEvent) {
		throw new Error('Registration succeeded but Registered event not found in receipt.');
	}

	const agentId = Number(registeredEvent.args.agentId);
	log(`Agent minted — agentId: ${agentId}`);

	try {
		log('Pinning final registration metadata to IPFS...');
		const registrationCID = await pinRegistration(buildRegistrationJSON({ ...metadata, agentId }));
		log(`Registration JSON pinned: ipfs://${registrationCID}`);

		log('Updating agentURI on-chain...');
		await (await registry.setAgentURI(agentId, `ipfs://${registrationCID}`)).wait();
		log('Done. Agent is live on-chain.');

		return { agentId, registrationCID, txHash: tx.hash };
	} catch (err) {
		throw Object.assign(
			new Error(
				`Agent ${agentId} is registered, but its final metadata was not saved: ${err.message}`,
				{ cause: err },
			),
			{ agentId, txHash: tx.hash },
		);
	}
}
