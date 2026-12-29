/**
 * @three-ws/sdk — Permissions module
 *
 * ERC-7710 scoped delegation client for three.ws.
 *
 * Quick start:
 *   import { PermissionsClient } from '@three-ws/sdk/permissions';
 *   const client = new PermissionsClient({ baseUrl: 'https://three.ws/' });
 *   const { delegations } = await client.getMetadata(agentId);
 */

const DEFAULT_BASE = 'https://three.ws/';

/**
 * Typed error class for permission operations.
 * The `code` property maps to canonical error codes from PERMISSIONS_SPEC.md §8.
 *
 * Codes: delegation_expired | delegation_revoked | scope_exceeded | target_not_allowed
 *        | delegation_not_found | signature_invalid | chain_not_supported | rate_limited
 */
export class PermissionError extends Error {
	/**
	 * @param {string} code    Canonical error code from the spec
	 * @param {string} message Human-readable description
	 */
	constructor(code, message) {
		super(message);
		this.code = code;
		this.name = 'PermissionError';
	}
}

/**
 * HTTP client for the three.ws permissions API.
 *
 * Methods `grant` and `revoke` require a browser-connected ethers v6 Signer and will
 * throw `PermissionError('browser_only', ...)` when called in a Node.js environment.
 */
export class PermissionsClient {
	/**
	 * @param {object} [opts]
	 * @param {string} [opts.baseUrl]  API base URL (default: https://three.ws/)
	 * @param {string} [opts.bearer]  Bearer token for authenticated endpoints (redeem, private list)
	 */
	constructor({ baseUrl = DEFAULT_BASE, bearer } = {}) {
		this._base = baseUrl.replace(/\/$/, '');
		this._bearer = bearer ?? null;
	}

	/** @returns {Record<string, string>} */
	_headers() {
		const h = { 'Content-Type': 'application/json' };
		if (this._bearer) h['Authorization'] = `Bearer ${this._bearer}`;
		return h;
	}

	/**
	 * @param {string} url
	 * @param {RequestInit} [opts]
	 * @returns {Promise<any>}
	 */
	async _request(url, opts = {}) {
		const res = await fetch(url, { ...opts, headers: this._headers() });
		const body = await res.json();
		if (!body.ok) {
			throw new PermissionError(
				body.error ?? 'unknown_error',
				body.message ?? body.error ?? 'Request failed',
			);
		}
		return body;
	}

	/**
	 * List delegations for an agent or delegator.
	 *
	 * Public path (agentId only) returns active delegations without auth.
	 * Private path (delegator) requires a bearer token or session.
	 *
	 * @param {{ agentId?: string; delegator?: string; status?: string }} [params]
	 * @returns {Promise<DelegationPublic[]>}
	 */
	async listDelegations({ agentId, delegator, status } = {}) {
		const url = new URL(`${this._base}/api/permissions/list`);
		if (agentId) url.searchParams.set('agentId', agentId);
		if (delegator) url.searchParams.set('delegator', delegator);
		if (status) url.searchParams.set('status', status);
		const data = await this._request(url.toString());
		return data.delegations ?? [];
	}

	/**
	 * Fetch public permissions metadata for an agent.
	 * Returns the spec version and the agent's active delegations.
	 *
	 * @param {string} agentId
	 * @returns {Promise<{ spec: string; delegations: DelegationPublic[] }>}
	 */
	async getMetadata(agentId) {
		const url = `${this._base}/api/permissions/metadata?agentId=${encodeURIComponent(agentId)}`;
		const data = await this._request(url);
		return { spec: data.spec, delegations: data.delegations ?? [] };
	}

	/**
	 * Grant a scoped ERC-7710 delegation to an agent. **Browser only.**
	 *
	 * Flow: build unsigned delegation → EIP-712 sign via signer → POST /api/permissions/grant.
	 *
	 * The `delegate` param is the agent's smart account address (obtained from the agent manifest
	 * or from `getMetadata`). The signer must be the human owner (delegator) wallet.
	 *
	 * The preset's token, amount, period, targets and expiry are all part of what the
	 * wallet signs. For an ERC-20 token, `targets` must include the token contract.
	 *
	 * Keep the returned `delegation`: revoke() needs it. When the request to the server
	 * fails after the wallet has signed, the thrown error carries it as `err.delegation`,
	 * because the server may have stored the grant even though its answer was lost.
	 *
	 * @param {{
	 *   agentId: string;
	 *   chainId: number;
	 *   preset: ScopePreset;
	 *   delegate: string;
	 *   signer: import('ethers').Signer;
	 * }} params
	 * @returns {Promise<{ id: string; delegationHash: string; delegation: object }>}
	 * @throws {PermissionError} 'browser_only' when called in Node.js
	 * @throws {PermissionError} 'validation_error' if the preset is not usable
	 * @throws {PermissionError} 'chain_not_supported' if the contracts are not configured for the chain
	 */
	async grant({ agentId, chainId, preset, delegate, signer }) {
		if (typeof window === 'undefined') {
			throw new PermissionError(
				'browser_only',
				'grant() requires a browser environment with a wallet — not available in Node.js',
			);
		}
		// Dynamic import keeps ethers + toolkit out of the Node.js bundle.
		const { buildScopeCaveats, encodeScopedDelegation, signDelegation } = await import(
			'./permissions/toolkit.js'
		);

		const delegator = await signer.getAddress();
		const startDate = Math.floor(Date.now() / 1000);
		const expiry = startDate + Math.round(preset.expiryDays * 86400);
		const unsigned = encodeScopedDelegation({
			delegator,
			delegate,
			caveats: buildScopeCaveats({ preset, chainId, startDate, expiry }),
			expiry,
			chainId,
		});
		const signed = await signDelegation(unsigned, signer);
		// JSON has no BigInt, so the envelope carries its salt as a bytes32 string.
		const delegation = { ...signed, salt: `0x${signed.salt.toString(16).padStart(64, '0')}` };

		let data;
		try {
			data = await this._request(`${this._base}/api/permissions/grant`, {
				method: 'POST',
				body: JSON.stringify({
					agentId,
					chainId,
					delegation,
					scope: {
						token: preset.token,
						maxAmount: preset.maxAmount,
						period: preset.period,
						targets: preset.targets,
						expiry,
					},
				}),
			});
		} catch (err) {
			throw Object.assign(err, { delegation });
		}
		return { id: data.id, delegationHash: data.delegationHash, delegation };
	}

	/**
	 * Redeem a delegation to execute on-chain calls. Requires a bearer token.
	 *
	 * The redemption is executed server-side via a relayer. The bearer token must
	 * carry a scope that includes permission to redeem on behalf of the agent.
	 *
	 * @param {{ id: string; calls: Array<{ to: string; value?: string; data: string }> }} params
	 * @returns {Promise<{ txHash: string }>}
	 */
	async redeem({ id, calls }) {
		const data = await this._request(`${this._base}/api/permissions/redeem`, {
			method: 'POST',
			body: JSON.stringify({ id, calls }),
		});
		return { txHash: data.txHash };
	}

	/**
	 * Revoke a delegation on-chain and mirror the revocation to the server. **Browser only.**
	 *
	 * Flow: send `DelegationManager.disableDelegation(delegation)` tx via signer
	 *       → POST /api/permissions/revoke with the resulting tx hash.
	 *
	 * The contract takes the whole signed delegation, not its hash: pass the
	 * `delegation` returned by grant(). The signer must be the wallet that granted it.
	 *
	 * Leave `id` out when grant() failed before returning one and listDelegations() does
	 * not show the grant: the delegation is then only disabled on-chain.
	 *
	 * @param {{ id?: string; delegation: object; signer: import('ethers').Signer }} params
	 * @returns {Promise<{ status: 'revoked'; txHash: string }>}
	 * @throws {PermissionError} 'browser_only' when called in Node.js
	 * @throws {PermissionError} 'validation_error' without the signed delegation
	 * @throws {PermissionError} 'chain_not_supported' if no DelegationManager for the signer's
	 *   chain, or the delegation belongs to another chain
	 */
	async revoke({ id, delegation, signer }) {
		if (typeof window === 'undefined') {
			throw new PermissionError(
				'browser_only',
				'revoke() requires a browser environment with a wallet — not available in Node.js',
			);
		}
		if (!delegation) {
			throw new PermissionError(
				'validation_error',
				'revoke() needs the signed delegation returned by grant(), not only its hash',
			);
		}
		const { loadEthers } = await import('./peer.js');
		const { DELEGATION_MANAGER_ABI } = await import('./erc7710/abi.js');
		const { requireDelegationManager } = await import('./permissions/toolkit.js');

		const chainId = Number((await signer.provider.getNetwork()).chainId);
		if (delegation.chainId !== undefined && Number(delegation.chainId) !== chainId) {
			throw new PermissionError(
				'chain_not_supported',
				`the delegation is on chain ${delegation.chainId}, the wallet is on chain ${chainId}`,
			);
		}
		const managerAddr = requireDelegationManager(chainId);
		const { Contract } = await loadEthers('revoke()');
		const dm = new Contract(managerAddr, DELEGATION_MANAGER_ABI, signer);
		const tx = await dm.disableDelegation(delegation);
		await tx.wait();
		if (id) {
			await this._request(`${this._base}/api/permissions/revoke`, {
				method: 'POST',
				body: JSON.stringify({ id, txHash: tx.hash }),
			});
		}
		return { status: 'revoked', txHash: tx.hash };
	}

	/**
	 * Verify that a delegation hash is valid on-chain.
	 * Makes a real-time read from the DelegationManager contract.
	 *
	 * @param {string} hash     Delegation hash (keccak256, hex-encoded)
	 * @param {number} chainId  Chain ID where the delegation was created
	 * @returns {Promise<{ valid: boolean; reason?: string }>}
	 */
	async verify(hash, chainId) {
		const url = `${this._base}/api/permissions/verify?hash=${encodeURIComponent(hash)}&chainId=${chainId}`;
		const data = await this._request(url);
		return data.reason !== undefined
			? { valid: data.valid, reason: data.reason }
			: { valid: data.valid };
	}
}
