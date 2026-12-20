// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Test, console} from "forge-std/Test.sol";
import {MLDSA44Authenticator} from "../../src/eip8130/MLDSA44Authenticator.sol";
import {MLDSA44Verifier} from "../../src/eip8130/vendor/mldsa44/MLDSA44Verifier.sol";
import {IMLDSAVerifier} from "../../src/eip8130/vendor/mldsa44/IMLDSAVerifier.sol";
import {IKeystoreSepolia} from "../../script/eip8130/IKeystoreSepolia.sol";

/// The authenticator registered as an actor on the live Base Sepolia Keystore, run on a fork.
/// Skipped unless EIP8130_FORK_RPC is set, so the unit suite stays offline:
///
///   EIP8130_FORK_RPC=https://sepolia.base.org FOUNDRY_PROFILE=eip8130 forge test --match-path 'test/eip8130/*'
contract MLDSA44AuthenticatorKeystoreForkTest is Test {
    IKeystoreSepolia internal constant KEYSTORE = IKeystoreSepolia(0x8130b291585518d44a6250952b7385d00DB900ac);
    address internal constant DEFAULT_ACCOUNT_IMPL = 0x8130920597E715374C513C0b77D1E2bD0A7AAdef;

    MLDSA44Authenticator internal auth;
    bytes32 internal hash;
    bytes internal signature;
    bytes32 internal actorId;
    address internal pkBlob;
    address internal account;

    function setUp() public {
        string memory rpc = vm.envOr("EIP8130_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 84532, "fork must be Base Sepolia");
        assertGt(address(KEYSTORE).code.length, 0, "Keystore deployed");

        string memory json = vm.readFile("test/eip8130/fixtures/mldsa44.json");
        hash = vm.parseJsonBytes32(json, ".hash");
        signature = vm.parseJsonBytes(json, ".signature");
        actorId = vm.parseJsonBytes32(json, ".actorId");

        address helper = deployRaw(vm.parseBytes(vm.readFile("src/eip8130/vendor/mldsa44/f1600_170.hex")));
        auth = new MLDSA44Authenticator(IMLDSAVerifier(address(new MLDSA44Verifier(helper))));
        pkBlob = deployRaw(vm.parseJsonBytes(json, ".blob"));

        IKeystoreSepolia.InitialActor[] memory actors = new IKeystoreSepolia.InitialActor[](1);
        actors[0] = IKeystoreSepolia.InitialActor({actorId: actorId, authenticator: address(auth), scope: 0, policyData: ""});
        bytes memory clone =
            abi.encodePacked(hex"363d3d373d3d3d363d73", DEFAULT_ACCOUNT_IMPL, hex"5af43d82803e903d91602b57fd5bf3");
        bytes32 salt = keccak256(abi.encode("three.ws eip8130 mldsa44 fork test", block.number));
        address predicted = KEYSTORE.computeAddress(salt, clone, actors);
        account = KEYSTORE.createAccount(salt, clone, actors);
        assertEq(account, predicted, "counterfactual address");
    }

    function deployRaw(bytes memory code) internal returns (address deployed) {
        bytes memory initCode = abi.encodePacked(hex"61", uint16(code.length), hex"80600a3d393df3", code);
        assembly {
            deployed := create(0, add(initCode, 0x20), mload(initCode))
        }
        require(deployed != address(0) && deployed.code.length == code.length, "raw deploy failed");
    }

    function test_keystoreStoresTheMLDSAActor() public view {
        IKeystoreSepolia.ActorConfig memory config = KEYSTORE.getActorConfig(account, actorId);
        assertEq(config.authenticator, address(auth));
        assertEq(config.scope, 0);
        assertEq(config.expiry, 0);
    }

    function test_keystoreAuthenticatesTheMLDSASignature() public view {
        (bytes32 gotActor, uint16 scope) =
            KEYSTORE.authenticateActor(account, hash, abi.encodePacked(address(auth), pkBlob, signature));
        assertEq(gotActor, actorId);
        assertEq(scope, 0);
        uint256 before = gasleft();
        KEYSTORE.authenticateActor(account, hash, abi.encodePacked(address(auth), pkBlob, signature));
        console.log("Keystore.authenticateActor gas (warm):", before - gasleft());
    }

    function test_keystoreRejectsATamperedSignature() public {
        bytes memory bad = bytes.concat(signature);
        bad[0] = bytes1(uint8(bad[0]) ^ 1);
        vm.expectRevert(IKeystoreSepolia.AuthenticationFailed.selector);
        KEYSTORE.authenticateActor(account, hash, abi.encodePacked(address(auth), pkBlob, bad));
    }

    function test_keystoreRejectsTheKeyOnAnAccountThatNeverRegisteredIt() public {
        vm.expectRevert(IKeystoreSepolia.AuthenticatorMismatch.selector);
        KEYSTORE.authenticateActor(makeAddr("stranger"), hash, abi.encodePacked(address(auth), pkBlob, signature));
    }
}
