// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Test, console} from "forge-std/Test.sol";
import {MLDSA44Authenticator} from "../../src/eip8130/MLDSA44Authenticator.sol";
import {MLDSA44Verifier} from "../../src/eip8130/vendor/mldsa44/MLDSA44Verifier.sol";
import {IMLDSAVerifier} from "../../src/eip8130/vendor/mldsa44/IMLDSAVerifier.sol";

/// Unit tests for the EIP-8130 ML-DSA-44 authenticator against the real vendored verifier.
/// Fixtures: a fresh test-only key written by scripts/pq-eip8130-fixtures.mjs with the noble post-quantum library.
///
///   FOUNDRY_PROFILE=eip8130 forge test --match-path 'test/eip8130/*' -vv
contract MLDSA44AuthenticatorTest is Test {
    MLDSA44Authenticator internal auth;
    MLDSA44Verifier internal verifier;

    bytes32 internal hash;
    bytes internal signature;
    bytes internal blob;
    bytes32 internal actorId;
    address internal pkBlob;

    function setUp() public {
        string memory json = vm.readFile("test/eip8130/fixtures/mldsa44.json");
        hash = vm.parseJsonBytes32(json, ".hash");
        signature = vm.parseJsonBytes(json, ".signature");
        blob = vm.parseJsonBytes(json, ".blob");
        actorId = vm.parseJsonBytes32(json, ".actorId");

        address helper = deployRaw(vm.parseBytes(vm.readFile("src/eip8130/vendor/mldsa44/f1600_170.hex")));
        verifier = new MLDSA44Verifier(helper);
        auth = new MLDSA44Authenticator(IMLDSAVerifier(address(verifier)));
        pkBlob = deployRaw(blob);
    }

    // ------------------------------------------------------------------ helpers

    /// Deploys `code` verbatim as a contract's runtime code (PUSH2 len, DUP1, PUSH1 10, RETURNDATASIZE,
    /// CODECOPY, RETURNDATASIZE, RETURN). The same init-code prefix scripts/pq-eip8130-sepolia.mjs uses.
    function deployRaw(bytes memory code) internal returns (address deployed) {
        bytes memory initCode = abi.encodePacked(hex"61", uint16(code.length), hex"80600a3d393df3", code);
        assembly {
            deployed := create(0, add(initCode, 0x20), mload(initCode))
        }
        require(deployed != address(0) && deployed.code.length == code.length, "raw deploy failed");
    }

    function data(address blobAddr, bytes memory sig) internal pure returns (bytes memory) {
        return abi.encodePacked(blobAddr, sig);
    }

    function flipBit(bytes memory src, uint256 byteIndex, uint8 mask) internal pure returns (bytes memory out) {
        out = bytes.concat(src);
        out[byteIndex] = bytes1(uint8(out[byteIndex]) ^ mask);
    }

    // ------------------------------------------------------------------ accept

    function test_validSignatureReturnsActorId() public view {
        bytes32 got = auth.authenticate(hash, data(pkBlob, signature));
        assertEq(got, actorId, "actorId");
        assertEq(got, keccak256(blob), "actorId is keccak256 of the prepared key");
        assertEq(got, pkBlob.codehash, "actorId is the blob's codehash");
        assertEq(auth.actorIdOf(pkBlob), actorId, "actorIdOf");
    }

    function test_fixtureMatchesTheVerifierDirectly() public view {
        assertTrue(verifier.verify(pkBlob, abi.encodePacked(hash), signature));
    }

    // ------------------------------------------------------------------ reject: hash

    function test_flippedHashBitReturnsZero() public view {
        assertEq(auth.authenticate(hash ^ bytes32(uint256(1)), data(pkBlob, signature)), bytes32(0), "low bit");
        assertEq(auth.authenticate(hash ^ bytes32(uint256(1) << 255), data(pkBlob, signature)), bytes32(0), "high bit");
    }

    // ------------------------------------------------------------------ reject: signature

    function test_flippedChallengeBitReturnsZero() public view {
        // byte 0: the challenge hash c~
        assertEq(auth.authenticate(hash, data(pkBlob, flipBit(signature, 0, 0x01))), bytes32(0));
    }

    function test_flippedResponseBitReturnsZero() public view {
        // bytes 32..2335: the response vector z
        assertEq(auth.authenticate(hash, data(pkBlob, flipBit(signature, 1000, 0x10))), bytes32(0));
    }

    function test_flippedHintBitReturnsZero() public view {
        // bytes 2336..2419: the hint h (last byte holds a hint count)
        assertEq(auth.authenticate(hash, data(pkBlob, flipBit(signature, 2419, 0x01))), bytes32(0));
    }

    // ------------------------------------------------------------------ reject: key

    function test_signatureUnderAKeyWithOneFlippedBitReturnsZero() public {
        string memory json = vm.readFile("test/eip8130/fixtures/mldsa44.json");
        address other = deployRaw(vm.parseJsonBytes(json, ".flippedKeyBlob"));
        assertEq(other.codehash, vm.parseJsonBytes32(json, ".flippedKeyActorId"));
        assertEq(auth.authenticate(hash, data(other, signature)), bytes32(0));
    }

    function test_flippedBitInPreparedKeyReturnsZero() public {
        // tr (offset 1), t1hat (offset 65 + 100) and Ahat (offset 4161 + 100) regions of the blob
        assertEq(auth.authenticate(hash, data(deployRaw(flipBit(blob, 1, 0x80)), signature)), bytes32(0), "tr");
        assertEq(auth.authenticate(hash, data(deployRaw(flipBit(blob, 165, 0x01)), signature)), bytes32(0), "t1");
        assertEq(auth.authenticate(hash, data(deployRaw(flipBit(blob, 4261, 0x01)), signature)), bytes32(0), "A");
    }

    // ------------------------------------------------------------------ reject: shape, never revert

    function test_wrongDataLengthsReturnZero() public view {
        bytes memory good = data(pkBlob, signature);
        assertEq(auth.authenticate(hash, ""), bytes32(0), "empty");
        assertEq(auth.authenticate(hash, abi.encodePacked(pkBlob)), bytes32(0), "address only");
        assertEq(auth.authenticate(hash, abi.encodePacked(pkBlob, bytes(new bytes(2419)))), bytes32(0), "short");
        assertEq(auth.authenticate(hash, abi.encodePacked(good, bytes1(0))), bytes32(0), "one byte long");
        assertEq(auth.authenticate(hash, abi.encodePacked(signature, pkBlob)), bytes32(0), "fields swapped");
    }

    function test_blobAddressWithoutCodeReturnsZero() public {
        assertEq(auth.authenticate(hash, data(makeAddr("empty"), signature)), bytes32(0));
        assertEq(auth.actorIdOf(makeAddr("empty")), bytes32(0));
    }

    function test_blobOfTheWrongSizeReturnsZero() public {
        bytes memory truncated = new bytes(blob.length - 1);
        for (uint256 i = 0; i < truncated.length; i++) {
            truncated[i] = blob[i];
        }
        address shortBlob = deployRaw(truncated);
        assertEq(auth.authenticate(hash, data(shortBlob, signature)), bytes32(0));
        assertEq(auth.actorIdOf(shortBlob), bytes32(0));
    }

    function testFuzz_garbageDataNeverRevertsAndNeverAuthenticates(bytes calldata junk, bytes32 anyHash) public view {
        assertEq(auth.authenticate(anyHash, junk), bytes32(0));
    }

    function testFuzz_randomSignatureOfTheRightShapeReturnsZero(bytes32 seed) public view {
        bytes memory sig = new bytes(2420);
        for (uint256 i = 0; i < 2420; i += 32) {
            bytes32 word = keccak256(abi.encode(seed, i));
            for (uint256 j = 0; j < 32 && i + j < 2420; j++) {
                sig[i + j] = word[j];
            }
        }
        assertEq(auth.authenticate(hash, data(pkBlob, sig)), bytes32(0));
    }

    // ------------------------------------------------------------------ gas

    /// Gas of one authenticate call as the Keystore makes it (an external call), cold and warm.
    function test_gasReport() public {
        bytes memory d = data(pkBlob, signature);
        vm.cool(address(auth));
        vm.cool(address(verifier));
        vm.cool(pkBlob);
        uint256 before = gasleft();
        bytes32 got = auth.authenticate(hash, d);
        uint256 cold = before - gasleft();
        before = gasleft();
        auth.authenticate(hash, d);
        uint256 warm = before - gasleft();
        assertEq(got, actorId);
        console.log("authenticate gas, cold accounts:", cold);
        console.log("authenticate gas, warm accounts:", warm);
        console.log("calldata bytes:", d.length);
        // One authentication must fit far inside a Base Sepolia block (120M gas measured 2026-12-20)
        // and inside the 16,777,216 per-transaction cap of EIP-7825.
        assertLt(cold, 16_777_216);
    }
}
