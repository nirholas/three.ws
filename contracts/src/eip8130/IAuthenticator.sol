// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

// Vendored unchanged from base/eip-8130 (MIT), src/interfaces/IAuthenticator.sol.
// Pinned: base/eip-8130 812317be00d6829e217e0cc92f75be362fde0711 (HEAD on 2026-12-20).
// The file is identical at 97b5203f37743546d0d9a1f1418874fdad958628, the commit the
// Base Sepolia Keystore (0x8130b291585518d44a6250952b7385d00db900ac) was deployed from.

/// @notice Authenticator interface for EIP-8130 signature authentication. Implementations derive the actorId
///         from the provided signature data and return it, or bytes32(0) for an invalid signature.
/// @author Coinbase
interface IAuthenticator {
    /// @notice Authenticates a signature and returns the signer's actorId, or bytes32(0) if invalid.
    ///
    /// @param hash The hash to authenticate the signature for.
    /// @param data Authenticator-specific signature data (includes public key material).
    ///
    /// @return actorId The authenticated actor identifier, or bytes32(0) if invalid.
    function authenticate(bytes32 hash, bytes calldata data) external view returns (bytes32 actorId);
}
