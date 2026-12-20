// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {IAuthenticator} from "./IAuthenticator.sol";
import {IMLDSAVerifier} from "./vendor/mldsa44/IMLDSAVerifier.sol";

/// @title MLDSA44Authenticator
/// @notice A post-quantum signer for EIP-8130 accounts: an `IAuthenticator` that accepts ML-DSA-44
///         (FIPS 204) signatures, so a Keystore actor can be a lattice key instead of a curve key.
///
///         TESTNET ONLY. EIP-8130 is unaudited and live only on Base Sepolia, and the vendored
///         verifier is unaudited research code. Never register this authenticator on a mainnet account.
///
///         Pinned upstreams:
///           - IAuthenticator: base/eip-8130 812317be00d6829e217e0cc92f75be362fde0711 (identical at
///             97b5203f37743546d0d9a1f1418874fdad958628, the commit behind the Base Sepolia Keystore).
///           - ML-DSA-44 verifier: nirholas/pq-agent-wallets 37fb3ae68d9cbd5a44d0bc29a554eee70ed2d864,
///             vendored byte-for-byte under ./vendor/mldsa44 (see SOURCE.md there).
///
///         Data layout (exactly 2,440 bytes):
///             pkBlob (20) || signature (2420)
///         `pkBlob` is a data contract whose code is the 20,545-byte prepared public key
///         (0x00 || tr || NTT(2^d t1) || ExpandA(rho)), built off-chain from the 1,312-byte public key by
///         scripts/lib/mldsa44-blob.mjs. `signature` is the standard ML-DSA-44 encoding over the 32-byte
///         `hash`, pure mode with an empty context.
///
///         actorId = `pkBlob.codehash` = keccak256(prepared key). It is a pure function of the public key,
///         so a client derives it off-chain before registering the actor. It is deliberately NOT
///         keccak256(publicKey): the verifier reads the prepared key, and nothing on-chain can cheaply prove
///         that a prepared key matches a given raw key. Binding the actorId to the prepared key's own content
///         means a blob forged for someone else's raw key always yields a different actorId, which no
///         account has registered. The account admin who registers the actor derives the blob from a genuine
///         key (the Node runner refuses degenerate keys before it registers one).
///
///         Every malformed input returns bytes32(0) rather than reverting: a wrong data length, a pkBlob
///         address without exactly 20,545 bytes of code, a verifier revert, or a rejected signature.
contract MLDSA44Authenticator is IAuthenticator {
    /// @notice ML-DSA-44 signature length (FIPS 204 sigEncode).
    uint256 public constant SIGNATURE_LENGTH = 2420;

    /// @notice Exact length of `data`: pkBlob address (20) followed by the signature.
    uint256 public constant DATA_LENGTH = 20 + SIGNATURE_LENGTH;

    /// @notice Code size of a prepared-key data contract (leading 0x00 plus the 20,544-byte payload).
    uint256 public constant BLOB_CODE_LENGTH = 20545;

    /// @notice The ML-DSA-44 verifier this authenticator delegates to.
    IMLDSAVerifier public immutable VERIFIER;

    constructor(IMLDSAVerifier verifier) {
        VERIFIER = verifier;
    }

    /// @inheritdoc IAuthenticator
    function authenticate(bytes32 hash, bytes calldata data) external view returns (bytes32 actorId) {
        if (data.length != DATA_LENGTH) return bytes32(0);
        address pkBlob = address(bytes20(data[:20]));
        if (pkBlob.code.length != BLOB_CODE_LENGTH) return bytes32(0);
        try VERIFIER.verify(pkBlob, abi.encodePacked(hash), data[20:]) returns (bool accepted) {
            if (!accepted) return bytes32(0);
        } catch {
            return bytes32(0);
        }
        actorId = pkBlob.codehash;
    }

    /// @notice The actorId a prepared-key contract authenticates as, or bytes32(0) if `pkBlob` is not one.
    function actorIdOf(address pkBlob) external view returns (bytes32) {
        if (pkBlob.code.length != BLOB_CODE_LENGTH) return bytes32(0);
        return pkBlob.codehash;
    }
}
