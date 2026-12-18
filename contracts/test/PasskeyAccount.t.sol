// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Identity} from "../src/Identity.sol";
import {PasskeyAccount} from "../src/wallet/PasskeyAccount.sol";
import {PasskeyAccountFactory} from "../src/wallet/PasskeyAccountFactory.sol";

contract PasskeyAccountTest is Test {
    uint256 constant N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;

    PasskeyAccountFactory factory;
    Identity id;
    address appServer = makeAddr("appServer"); // pays the fees

    uint256 phoneKey = 0xA11CE; // the passkey's secret, which never leaves the phone
    bytes32 qx;
    bytes32 qy;
    PasskeyAccount account;

    function setUp() public {
        factory = new PasskeyAccountFactory();
        id = new Identity(address(this));
        (uint256 x, uint256 y) = vm.publicKeyP256(phoneKey);
        (qx, qy) = (bytes32(x), bytes32(y));
        vm.prank(appServer);
        account = factory.create(qx, qy);
    }

    // ------------------------------------------------------------ creating the wallet

    function test_addressIsKnownInAdvance() public {
        (uint256 x, uint256 y) = vm.publicKeyP256(0xB0B);
        address predicted = factory.addressOf(bytes32(x), bytes32(y));
        assertEq(predicted.code.length, 0);
        assertEq(address(factory.create(bytes32(x), bytes32(y))), predicted);
    }

    function test_oneWalletPerPasskey() public {
        assertEq(address(factory.create(qx, qy)), address(account));
    }

    // ------------------------------------------------------------ using it

    function test_appServerSubmitsAndPaysForPersonsAction() public {
        bytes memory call = abi.encodeCall(Identity.requestToJoin, ());
        uint256 deadline = block.timestamp + 1 hours;

        vm.prank(appServer);
        account.execute(address(id), call, deadline, _sign(phoneKey, address(id), call, 0, deadline));

        assertEq(id.idOf(address(account)), 1, "the wallet is the person's key in Identity");
    }

    function test_wrongPasskeyIsRejected() public {
        bytes memory call = abi.encodeCall(Identity.requestToJoin, ());
        uint256 deadline = block.timestamp + 1 hours;
        WebAuthn.WebAuthnAuth memory auth = _sign(0xBAD, address(id), call, 0, deadline);

        vm.expectRevert(PasskeyAccount.BadSignature.selector);
        account.execute(address(id), call, deadline, auth);
    }

    function test_signedActionWorksOnlyOnce() public {
        bytes memory call = abi.encodeCall(Identity.requestToJoin, ());
        uint256 deadline = block.timestamp + 1 hours;
        WebAuthn.WebAuthnAuth memory auth = _sign(phoneKey, address(id), call, 0, deadline);

        account.execute(address(id), call, deadline, auth);
        vm.expectRevert(PasskeyAccount.BadSignature.selector);
        account.execute(address(id), call, deadline, auth);
    }

    function test_appServerCannotChangeTheAction() public {
        bytes memory signed = abi.encodeCall(Identity.requestToJoin, ());
        bytes memory swapped = abi.encodeCall(Identity.vouch, (1));
        uint256 deadline = block.timestamp + 1 hours;
        WebAuthn.WebAuthnAuth memory auth = _sign(phoneKey, address(id), signed, 0, deadline);

        vm.expectRevert(PasskeyAccount.BadSignature.selector);
        account.execute(address(id), swapped, deadline, auth);
    }

    function test_oldSignaturesExpire() public {
        bytes memory call = abi.encodeCall(Identity.requestToJoin, ());
        uint256 deadline = block.timestamp + 1 hours;
        WebAuthn.WebAuthnAuth memory auth = _sign(phoneKey, address(id), call, 0, deadline);

        vm.warp(deadline + 1);
        vm.expectRevert(PasskeyAccount.Expired.selector);
        account.execute(address(id), call, deadline, auth);
    }

    function test_failedActionIsPassedBack() public {
        // Vouching needs membership, so the Identity contract refuses it.
        bytes memory call = abi.encodeCall(Identity.vouch, (1));
        uint256 deadline = block.timestamp + 1 hours;
        WebAuthn.WebAuthnAuth memory auth = _sign(phoneKey, address(id), call, 0, deadline);

        vm.expectRevert(Identity.UnknownKey.selector);
        account.execute(address(id), call, deadline, auth);
    }

    // ------------------------------------------------------------ new phone

    function test_moveToNewPasskey() public {
        uint256 newPhone = 0xC0FFEE;
        (uint256 x, uint256 y) = vm.publicKeyP256(newPhone);
        bytes memory call = abi.encodeCall(PasskeyAccount.setPasskey, (bytes32(x), bytes32(y)));
        uint256 deadline = block.timestamp + 1 hours;
        account.execute(address(account), call, deadline, _sign(phoneKey, address(account), call, 0, deadline));

        // Nothing changes for 48 hours.
        vm.expectRevert(PasskeyAccount.StillWaiting.selector);
        account.completePasskeyChange();
        vm.warp(block.timestamp + 48 hours);
        account.completePasskeyChange();
        deadline = block.timestamp + 1 hours;

        // The old phone no longer works, the new one does.
        bytes memory join = abi.encodeCall(Identity.requestToJoin, ());
        WebAuthn.WebAuthnAuth memory oldAuth = _sign(phoneKey, address(id), join, 1, deadline);
        vm.expectRevert(PasskeyAccount.BadSignature.selector);
        account.execute(address(id), join, deadline, oldAuth);

        account.execute(address(id), join, deadline, _sign(newPhone, address(id), join, 1, deadline));
        assertEq(id.idOf(address(account)), 1);
    }

    function test_oldPasskeyCancelsAMove() public {
        (uint256 x, uint256 y) = vm.publicKeyP256(0xBAD);
        bytes memory call = abi.encodeCall(PasskeyAccount.setPasskey, (bytes32(x), bytes32(y)));
        uint256 deadline = block.timestamp + 1 hours;
        account.execute(address(account), call, deadline, _sign(phoneKey, address(account), call, 0, deadline));

        bytes memory stop = abi.encodeCall(PasskeyAccount.cancelPasskeyChange, ());
        account.execute(address(account), stop, deadline, _sign(phoneKey, address(account), stop, 1, deadline));
        vm.warp(block.timestamp + 48 hours);
        vm.expectRevert(PasskeyAccount.NotWaiting.selector);
        account.completePasskeyChange();
    }

    function test_onlyTheWalletItselfChangesPasskey() public {
        vm.prank(appServer);
        vm.expectRevert(PasskeyAccount.OnlySelf.selector);
        account.setPasskey(bytes32(uint256(1)), bytes32(uint256(2)));
    }

    // ------------------------------------------------------------ helpers

    /// @dev Builds what a phone's passkey produces when asked to sign an action.
    function _sign(uint256 key, address target, bytes memory data, uint256 n, uint256 deadline)
        internal
        view
        returns (WebAuthn.WebAuthnAuth memory auth)
    {
        bytes32 hash = keccak256(abi.encode(block.chainid, address(account), target, keccak256(data), n, deadline));
        string memory clientDataJSON = string.concat(
            '{"type":"webauthn.get","challenge":"',
            Base64.encodeURL(abi.encodePacked(hash)),
            '","origin":"https://app.society4.example"}'
        );
        // rpIdHash, flags (user present + user verified), signature counter
        bytes memory authenticatorData = abi.encodePacked(sha256("app.society4.example"), bytes1(0x05), uint32(1));
        bytes32 digest = sha256(abi.encodePacked(authenticatorData, sha256(bytes(clientDataJSON))));
        (bytes32 r, bytes32 s) = vm.signP256(key, digest);
        if (uint256(s) > N / 2) s = bytes32(N - uint256(s));

        auth = WebAuthn.WebAuthnAuth({
            r: r,
            s: s,
            challengeIndex: 23,
            typeIndex: 1,
            authenticatorData: authenticatorData,
            clientDataJSON: clientDataJSON
        });
    }
}
