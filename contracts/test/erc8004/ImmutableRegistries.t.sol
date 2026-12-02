// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ImmutableIdentityRegistry} from "../../src/erc8004/ImmutableIdentityRegistry.sol";
import {ImmutableReputationRegistry} from "../../src/erc8004/ImmutableReputationRegistry.sol";
import {DeployImmutableRegistries} from "../../script/erc8004/DeployImmutableRegistries.s.sol";

// Pins the immutable ERC-8004 registries the Elysium deploy uses: the canonical
// register/URI/metadata/agentWallet/feedback behaviour, that neither contract
// can ever take funds, and that the deploy script lands both at the addresses
// it predicts, the same for any deployer.
contract ImmutableRegistriesTest is Test {
    ImmutableIdentityRegistry identity;
    ImmutableReputationRegistry reputation;

    address alice;
    uint256 aliceKey;
    address bob = makeAddr("bob");
    address client = makeAddr("client");

    function setUp() public {
        (alice, aliceKey) = makeAddrAndKey("alice");
        identity = new ImmutableIdentityRegistry();
        reputation = new ImmutableReputationRegistry(address(identity));
    }

    function test_registerMintsSequentialIdsWithUriAndWallet() public {
        vm.prank(alice);
        uint256 first = identity.register("ipfs://agent-0");
        vm.prank(bob);
        uint256 second = identity.register();

        assertEq(first, 0);
        assertEq(second, 1);
        assertEq(identity.ownerOf(0), alice);
        assertEq(identity.tokenURI(0), "ipfs://agent-0");
        assertEq(identity.getAgentWallet(0), alice);
        assertEq(identity.getAgentWallet(1), bob);
        assertEq(identity.name(), "AgentIdentity");
        assertEq(identity.symbol(), "AGENT");
        assertEq(identity.getVersion(), "2.0.0");
    }

    function test_registerWithMetadataRefusesTheReservedWalletKey() public {
        ImmutableIdentityRegistry.MetadataEntry[] memory entries = new ImmutableIdentityRegistry.MetadataEntry[](1);
        entries[0] = ImmutableIdentityRegistry.MetadataEntry("model", bytes("gpt"));
        vm.prank(alice);
        uint256 id = identity.register("ipfs://a", entries);
        assertEq(identity.getMetadata(id, "model"), bytes("gpt"));

        entries[0] = ImmutableIdentityRegistry.MetadataEntry("agentWallet", abi.encodePacked(bob));
        vm.prank(alice);
        vm.expectRevert(bytes("reserved key"));
        identity.register("ipfs://b", entries);
    }

    function test_onlyOwnerOrApprovedChangesUriAndMetadata() public {
        vm.prank(alice);
        uint256 id = identity.register("ipfs://a");

        vm.prank(bob);
        vm.expectRevert(bytes("Not authorized"));
        identity.setAgentURI(id, "ipfs://evil");

        vm.prank(bob);
        vm.expectRevert(bytes("Not authorized"));
        identity.setMetadata(id, "k", bytes("v"));

        vm.prank(alice);
        identity.approve(bob, id);
        vm.prank(bob);
        identity.setAgentURI(id, "ipfs://b");
        assertEq(identity.tokenURI(id), "ipfs://b");
    }

    function test_setAgentWalletNeedsTheNewWalletsSignature() public {
        vm.prank(alice);
        uint256 id = identity.register("ipfs://a");
        (address wallet, uint256 walletKey) = makeAddrAndKey("wallet");
        uint256 deadline = block.timestamp + 60;

        bytes32 digest = _walletDigest(id, wallet, alice, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(walletKey, digest);
        vm.prank(alice);
        identity.setAgentWallet(id, wallet, deadline, abi.encodePacked(r, s, v));
        assertEq(identity.getAgentWallet(id), wallet);

        // Signed by someone other than the wallet being set: refused.
        (v, r, s) = vm.sign(aliceKey, _walletDigest(id, bob, alice, deadline));
        vm.prank(alice);
        vm.expectRevert();
        identity.setAgentWallet(id, bob, deadline, abi.encodePacked(r, s, v));
    }

    function test_transferClearsTheAgentWallet() public {
        vm.prank(alice);
        uint256 id = identity.register("ipfs://a");
        vm.prank(alice);
        identity.transferFrom(alice, bob, id);
        assertEq(identity.ownerOf(id), bob);
        assertEq(identity.getAgentWallet(id), address(0));
    }

    function test_feedbackFlowAndSelfFeedbackBlocked() public {
        vm.prank(alice);
        uint256 id = identity.register("ipfs://a");

        vm.prank(alice);
        vm.expectRevert(bytes("Self-feedback not allowed"));
        reputation.giveFeedback(id, 90, 0, "quality", "", "", "", bytes32(0));

        vm.prank(client);
        reputation.giveFeedback(id, 90, 0, "quality", "", "https://agent", "ipfs://fb", bytes32(0));
        vm.prank(client);
        reputation.giveFeedback(id, 70, 0, "quality", "", "", "", bytes32(0));

        address[] memory clients = new address[](1);
        clients[0] = client;
        (uint64 count, int128 value, uint8 decimals) = reputation.getSummary(id, clients, "quality", "");
        assertEq(count, 2);
        assertEq(value, 80);
        assertEq(decimals, 0);

        vm.prank(client);
        reputation.revokeFeedback(id, 2);
        (count, value,) = reputation.getSummary(id, clients, "", "");
        assertEq(count, 1);
        assertEq(value, 90);
        assertEq(reputation.getClients(id).length, 1);
        assertEq(reputation.getIdentityRegistry(), address(identity));
    }

    function test_neitherRegistryCanHoldFunds() public {
        vm.deal(alice, 1 ether);
        vm.startPrank(alice);
        (bool okIdentity,) = address(identity).call{value: 1 wei}("");
        (bool okReputation,) = address(reputation).call{value: 1 wei}("");
        (bool okRegister,) =
            address(identity).call{value: 1 wei}(abi.encodeWithSignature("register(string)", "ipfs://a"));
        vm.stopPrank();
        assertFalse(okIdentity);
        assertFalse(okReputation);
        assertFalse(okRegister);
        assertEq(address(identity).balance, 0);
        assertEq(address(reputation).balance, 0);
    }

    function test_deployScriptLandsAtPredictedAddressesForAnyDeployer() public {
        vm.etch(0x4e59b44847b379578588920cA78FbF26c0B4956C, ARACHNID_RUNTIME);
        DeployImmutableRegistries script = new DeployImmutableRegistries();
        address predictedIdentity = script.predictIdentity();
        address predictedReputation = script.predictReputation();
        // The app ships these addresses (src/erc8004/abi.js, api/_lib/erc8004-chains.js,
        // sdk/src/erc8004/abi.js). Any change to the contracts or to [profile.erc8004]
        // moves them, and must fail here before it reaches a chain.
        assertEq(predictedIdentity, 0x0e500E8185b590aAF27883ED02a1B72Dd6128A77);
        assertEq(predictedReputation, 0x4E6b3A3e4832fb2678F6A1d23E9a80Af8C6C958A);

        (address gotIdentity, address gotReputation) = script.run();
        assertEq(gotIdentity, predictedIdentity);
        assertEq(gotReputation, predictedReputation);
        assertGt(gotIdentity.code.length, 0);
        assertEq(ImmutableReputationRegistry(gotReputation).getIdentityRegistry(), gotIdentity);

        // Running it again is a no-op, not a revert.
        (address again,) = script.run();
        assertEq(again, gotIdentity);
    }

    // Runtime code of the Arachnid deterministic deployment proxy
    // (0x4e59b44847b379578588920cA78FbF26c0B4956C), identical on every chain.
    bytes constant ARACHNID_RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";

    function _walletDigest(uint256 id, address wallet, address owner, uint256 deadline) internal view returns (bytes32) {
        bytes32 typeHash = keccak256("AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)");
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ERC8004IdentityRegistry"),
                keccak256("1"),
                block.chainid,
                address(identity)
            )
        );
        return keccak256(
            abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(typeHash, id, wallet, owner, deadline)))
        );
    }
}
