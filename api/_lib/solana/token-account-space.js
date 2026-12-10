// Data length of the associated token account the ATA program opens for a
// mint, which is what its rent is charged on. A classic SPL account is 165
// bytes. A Token-2022 one always carries ImmutableOwner (170 bytes) plus
// whatever account-side extension the mint's own extensions require: a
// transfer-fee mint makes it 182. Pair with liveRentLamports (./rent.js).

import {
	getExtensionTypes, getAccountTypeOfMintType, getAccountLen, ExtensionType, ACCOUNT_SIZE,
	TOKEN_2022_PROGRAM_ID,
} from '@solana/spl-token';

/**
 * @param {import('@solana/web3.js').PublicKey} programId the mint's owning token program
 * @param {Buffer} [mintTlvData] the mint's extension data (Mint.tlvData from getMint)
 * @returns {number}
 */
export function associatedTokenAccountSpace(programId, mintTlvData) {
	if (!programId.equals(TOKEN_2022_PROGRAM_ID)) return ACCOUNT_SIZE;
	// Mint extensions with no account-side counterpart map to Uninitialized.
	const accountExtensions = getExtensionTypes(mintTlvData ?? Buffer.alloc(0))
		.map(getAccountTypeOfMintType)
		.filter((t) => t !== ExtensionType.Uninitialized);
	return getAccountLen([...new Set([...accountExtensions, ExtensionType.ImmutableOwner])]);
}
