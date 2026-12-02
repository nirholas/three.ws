// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {ImmutableIdentityRegistry} from "../../src/erc8004/ImmutableIdentityRegistry.sol";
import {ImmutableReputationRegistry} from "../../src/erc8004/ImmutableReputationRegistry.sol";

/// @notice Deploys the immutable ERC-8004 Identity and Reputation registries
/// through the Arachnid CREATE2 factory, for chains that have no canonical
/// ERC-8004 deployment (Elysium, chain 99901, first).
///
/// The init code carries no owner and no deployer address, so the two addresses
/// are the same for any deployer key and on any chain that has the factory. They
/// are fixed by the salts below and the pinned `erc8004` profile in foundry.toml.
/// The script is idempotent: a registry already at its address is left alone.
///
/// Dry run (prints the addresses and simulates; sends nothing):
///   FOUNDRY_PROFILE=erc8004 forge script script/erc8004/DeployImmutableRegistries.s.sol \
///     --rpc-url https://rpc.elysium.kinetiq.xyz --sender <deployer>
///
/// Broadcast (spends the deployer's gas coin; owner approval required):
///   FOUNDRY_PROFILE=erc8004 forge script script/erc8004/DeployImmutableRegistries.s.sol \
///     --rpc-url https://rpc.elysium.kinetiq.xyz --private-key $DEPLOYER_PRIVATE_KEY --broadcast
contract DeployImmutableRegistries is Script {
    address constant ARACHNID_FACTORY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    // The canonical ERC-8004 Identity Registry. Where it has code, that chain
    // already has the real registry and must use it instead of this one.
    address constant CANONICAL_IDENTITY = 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432;

    bytes32 constant IDENTITY_SALT = keccak256("three.ws/erc8004/immutable-identity-registry/v1");
    bytes32 constant REPUTATION_SALT = keccak256("three.ws/erc8004/immutable-reputation-registry/v1");

    function identityInitCode() public pure returns (bytes memory) {
        return type(ImmutableIdentityRegistry).creationCode;
    }

    function reputationInitCode(address identity) public pure returns (bytes memory) {
        return abi.encodePacked(type(ImmutableReputationRegistry).creationCode, abi.encode(identity));
    }

    function predictIdentity() public pure returns (address) {
        return vm.computeCreate2Address(IDENTITY_SALT, keccak256(identityInitCode()), ARACHNID_FACTORY);
    }

    function predictReputation() public pure returns (address) {
        return vm.computeCreate2Address(REPUTATION_SALT, keccak256(reputationInitCode(predictIdentity())), ARACHNID_FACTORY);
    }

    function run() external returns (address identity, address reputation) {
        require(ARACHNID_FACTORY.code.length > 0, "CREATE2 factory missing on this chain");
        require(CANONICAL_IDENTITY.code.length == 0, "canonical ERC-8004 registry exists here; use it");

        identity = predictIdentity();
        reputation = predictReputation();
        console.log("chain id:            ", block.chainid);
        console.log("IdentityRegistry:    ", identity);
        console.log("ReputationRegistry:  ", reputation);

        vm.startBroadcast();
        if (identity.code.length == 0) {
            address got = address(new ImmutableIdentityRegistry{salt: IDENTITY_SALT}());
            require(got == identity, "identity address mismatch");
            console.log("deployed IdentityRegistry");
        } else {
            console.log("IdentityRegistry already deployed");
        }
        if (reputation.code.length == 0) {
            address got = address(new ImmutableReputationRegistry{salt: REPUTATION_SALT}(identity));
            require(got == reputation, "reputation address mismatch");
            console.log("deployed ReputationRegistry");
        } else {
            console.log("ReputationRegistry already deployed");
        }
        vm.stopBroadcast();

        require(ImmutableReputationRegistry(reputation).getIdentityRegistry() == identity, "registries not paired");
    }
}
