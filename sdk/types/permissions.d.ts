export declare class PermissionError extends Error {
	code: string;
	name: 'PermissionError';
	/** Set by `grant()` when it failed after the wallet had signed. */
	delegation?: SignedDelegation;
	constructor(code: string, message: string);
}

export interface DelegationPublic {
	id: string;
	delegationHash: string;
	agentId: string;
	delegator: string;
	delegate: string;
	status: string;
	chainId: number;
	[key: string]: unknown;
}

export interface ScopePreset {
	token: string;
	maxAmount: string;
	period: string;
	targets: string[];
	expiryDays: number;
}

/** The signed ERC-7710 delegation. Plain JSON, so it can be stored and passed to `revoke()` later. */
export interface SignedDelegation {
	delegate: string;
	delegator: string;
	authority: string;
	caveats: Array<{ enforcer: string; terms: string; args: string }>;
	/** bytes32 hex */
	salt: string;
	chainId: number;
	signature: string;
}

export interface PermissionsClientOptions {
	baseUrl?: string;
	bearer?: string;
}

export declare class PermissionsClient {
	constructor(opts?: PermissionsClientOptions);
	listDelegations(params?: {
		agentId?: string;
		delegator?: string;
		status?: string;
	}): Promise<DelegationPublic[]>;
	getMetadata(agentId: string): Promise<{ spec: string; delegations: DelegationPublic[] }>;
	grant(params: {
		agentId: string;
		chainId: number;
		preset: ScopePreset;
		delegate: string;
		signer: unknown;
	}): Promise<{ id: string; delegationHash: string; delegation: SignedDelegation }>;
	redeem(params: {
		id: string;
		calls: Array<{ to: string; value?: string; data: string }>;
	}): Promise<{ txHash: string }>;
	revoke(params: {
		/** Leave out when `grant()` failed before returning one. */
		id?: string;
		/** The `delegation` returned by `grant()`. */
		delegation: SignedDelegation;
		signer: unknown;
	}): Promise<{ status: 'revoked'; txHash: string }>;
	verify(hash: string, chainId: number): Promise<{ valid: boolean; reason?: string }>;
}
