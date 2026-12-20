// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Script, console} from "forge-std/Script.sol";
import {MLDSA44Authenticator} from "../../src/eip8130/MLDSA44Authenticator.sol";
import {MLDSA44Verifier} from "../../src/eip8130/vendor/mldsa44/MLDSA44Verifier.sol";

/// Deploys the ML-DSA-44 authenticator stack to Base Sepolia through the deterministic CREATE2 factory,
/// so every address is a function of the bytecode alone and a rerun is a no-op:
///   1. the Keccak-f[1600] helper (raw runtime from vendor/mldsa44/f1600_170.hex),
///   2. MLDSA44Verifier(helper),
///   3. MLDSA44Authenticator(verifier).
/// TESTNET ONLY: refuses any chain but Base Sepolia (84532).
///
///   cd contracts && FOUNDRY_PROFILE=eip8130 forge script script/eip8130/DeployMLDSA44Authenticator.s.sol \
///     --rpc-url https://sepolia.base.org --broadcast --private-key "$(cat ~/.config/three-ws/pq-eip8130/deployer.key)"
///
/// scripts/pq-eip8130-sepolia.mjs computes the same three addresses (same factory, salt and bytecode),
/// deploys whatever is missing, then deploys the prepared key and runs the Keystore proof.
contract DeployMLDSA44Authenticator is Script {
    address internal constant DEPLOY_FACTORY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 internal constant SALT = bytes32(0);

    function run() external returns (address helper, address verifier, address authenticator) {
        require(block.chainid == 84532, "testnet only: Base Sepolia (84532)");
        require(DEPLOY_FACTORY.code.length > 0, "CREATE2 factory missing");

        bytes memory helperCode = vm.parseBytes(vm.readFile("src/eip8130/vendor/mldsa44/f1600_170.hex"));
        vm.startBroadcast();
        helper = create2(abi.encodePacked(hex"61", uint16(helperCode.length), hex"80600a3d393df3", helperCode));
        verifier = create2(abi.encodePacked(type(MLDSA44Verifier).creationCode, abi.encode(helper)));
        authenticator = create2(abi.encodePacked(type(MLDSA44Authenticator).creationCode, abi.encode(verifier)));
        vm.stopBroadcast();

        console.log("F1600 helper:          ", helper);
        console.log("MLDSA44Verifier:       ", verifier);
        console.log("MLDSA44Authenticator:  ", authenticator);
    }

    function create2(bytes memory initCode) internal returns (address addr) {
        addr = address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), DEPLOY_FACTORY, SALT, keccak256(initCode)))))
        );
        if (addr.code.length > 0) return addr;
        (bool ok,) = DEPLOY_FACTORY.call(abi.encodePacked(SALT, initCode));
        require(ok && addr.code.length > 0, "CREATE2 deploy failed");
    }
}
