// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

/// @notice The slice of the EIP-8130 Keystore ABI the ML-DSA-44 authenticator proof uses, as deployed on
///         Base Sepolia at 0x8130b291585518d44a6250952b7385d00db900ac from base/eip-8130 commit
///         97b5203f37743546d0d9a1f1418874fdad958628 (confirmed live 2026-12-20: `getActor` answers,
///         `getActorWithPolicy` from later commits reverts). PR #114 ("Minimal Keystore") renames scopes and
///         will change this ABI; only this file and scripts/pq-eip8130-sepolia.mjs need updating then. The
///         authenticator itself depends on nothing here.
interface IKeystoreSepolia {
    struct ActorConfig {
        address authenticator;
        uint48 expiry;
        uint16 scope;
    }

    struct InitialActor {
        bytes32 actorId;
        address authenticator;
        uint16 scope;
        bytes policyData;
    }

    error AuthenticationFailed();
    error AuthenticatorMismatch();

    function createAccount(bytes32 userSalt, bytes calldata bytecode, InitialActor[] calldata initialActors)
        external
        returns (address account);

    function computeAddress(bytes32 userSalt, bytes calldata bytecode, InitialActor[] calldata initialActors)
        external
        view
        returns (address);

    function authenticateActor(address account, bytes32 hash, bytes calldata auth)
        external
        view
        returns (bytes32 actorId, uint16 scope);

    function getActorConfig(address account, bytes32 actorId) external view returns (ActorConfig memory);
}
