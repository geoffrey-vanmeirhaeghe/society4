// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";

contract IdentityTest is Test {
    Identity id;
    address founder = makeAddr("founder");

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address dave = makeAddr("dave");
    address erin = makeAddr("erin");
    address frank = makeAddr("frank");
    address newcomer = makeAddr("newcomer");

    uint256 a;
    uint256 b;
    uint256 c;
    uint256 d;
    uint256 e;
    uint256 f;

    function setUp() public {
        id = new Identity(founder);
        vm.startPrank(founder);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        e = id.addFounder(erin);
        f = id.addFounder(frank);
        id.closeFounding();
        vm.stopPrank();
    }

    // ------------------------------------------------------------ founding

    function test_foundersAreMembers() public view {
        assertTrue(id.isMember(alice));
        assertEq(id.personCount(), 6);
    }

    function test_onlyFounderCanAddFounders() public {
        Identity fresh = new Identity(founder);
        vm.expectRevert(Identity.NotFounder.selector);
        fresh.addFounder(alice);
    }

    function test_noFoundersAfterClosing() public {
        vm.prank(founder);
        vm.expectRevert(Identity.NotFounder.selector);
        id.addFounder(newcomer);
    }

    // ------------------------------------------------------------ joining

    function test_twoVouchesMakeAMember() public {
        vm.prank(newcomer);
        uint256 n = id.requestToJoin();
        assertFalse(id.isMember(newcomer));

        vm.prank(alice);
        id.vouch(n);
        assertFalse(id.isMember(newcomer));

        vm.prank(bob);
        id.vouch(n);
        assertTrue(id.isMember(newcomer));
    }

    function test_cannotVouchTwice() public {
        vm.prank(newcomer);
        uint256 n = id.requestToJoin();
        vm.startPrank(alice);
        id.vouch(n);
        vm.expectRevert(Identity.AlreadyVouched.selector);
        id.vouch(n);
    }

    function test_candidatesCannotVouch() public {
        vm.prank(newcomer);
        uint256 n = id.requestToJoin();
        address other = makeAddr("other");
        vm.prank(other);
        id.requestToJoin();

        vm.prank(other);
        vm.expectRevert(Identity.NotMember.selector);
        id.vouch(n);
    }

    function test_cannotVouchForMember() public {
        vm.prank(alice);
        vm.expectRevert(Identity.NotCandidate.selector);
        id.vouch(b);
    }

    function test_cannotJoinTwiceWithSameKey() public {
        vm.prank(alice);
        vm.expectRevert(Identity.KeyInUse.selector);
        id.requestToJoin();
    }

    // ------------------------------------------------------------ guardians

    function test_needsFourOrFiveGuardians() public {
        vm.startPrank(alice);
        vm.expectRevert(Identity.BadGuardianCount.selector);
        id.setGuardians(_ids(b, c, d));

        id.setGuardians(_ids(b, c, d, e));
        id.setGuardians(_ids5(b, c, d, e, f));
        assertEq(id.guardiansOf(a).length, 5);
    }

    function test_cannotBeOwnGuardian() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Identity.BadGuardian.selector, a));
        id.setGuardians(_ids(a, b, c, d));
    }

    function test_noDuplicateGuardians() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Identity.BadGuardian.selector, b));
        id.setGuardians(_ids(b, b, c, d));
    }

    function test_replacingGuardiansRemovesOldOnes() public {
        vm.startPrank(alice);
        id.setGuardians(_ids(b, c, d, e));
        id.setGuardians(_ids(c, d, e, f));
        assertFalse(id.isGuardian(a, b));
        assertTrue(id.isGuardian(a, f));
    }

    // ------------------------------------------------------------ recovery

    function test_fourGuardiansRecoverAfterDelay() public {
        _guardAlice();
        address lostPhone = alice;
        address newPhone = makeAddr("newPhone");

        _approve(newPhone, bob, carol, dave, erin);

        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a);

        vm.warp(block.timestamp + id.RECOVERY_DELAY());
        id.completeRecovery(a);

        assertEq(id.person(a).key, newPhone);
        assertEq(id.idOf(newPhone), a);
        assertEq(id.idOf(lostPhone), 0);
        assertTrue(id.person(a).member);
    }

    function test_threeGuardiansAreNotEnough() public {
        _guardAlice();
        address newPhone = makeAddr("newPhone");
        vm.prank(bob);
        id.approveRecovery(a, newPhone);
        vm.prank(carol);
        id.approveRecovery(a, newPhone);
        vm.prank(dave);
        id.approveRecovery(a, newPhone);

        vm.warp(block.timestamp + 30 days);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a);
    }

    function test_guardiansMustAgreeOnKey() public {
        _guardAlice();
        vm.prank(bob);
        id.approveRecovery(a, makeAddr("one"));
        vm.prank(carol);
        vm.expectRevert(Identity.DifferentRecoveryInProgress.selector);
        id.approveRecovery(a, makeAddr("two"));
    }

    function test_nonGuardianCannotApprove() public {
        _guardAlice();
        vm.prank(frank);
        vm.expectRevert(Identity.NotGuardian.selector);
        id.approveRecovery(a, makeAddr("newPhone"));
    }

    function test_guardianCannotApproveTwice() public {
        _guardAlice();
        vm.startPrank(bob);
        id.approveRecovery(a, makeAddr("newPhone"));
        vm.expectRevert(Identity.AlreadyApproved.selector);
        id.approveRecovery(a, makeAddr("newPhone"));
    }

    function test_ownerCanCancelUnwantedRecovery() public {
        _guardAlice();
        _approve(makeAddr("thief"), bob, carol, dave, erin);

        vm.prank(alice);
        id.cancelRecovery();

        vm.warp(block.timestamp + id.RECOVERY_DELAY());
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a);
        assertEq(id.person(a).key, alice);
    }

    function test_newGuardiansResetRecovery() public {
        _guardAlice();
        vm.prank(bob);
        id.approveRecovery(a, makeAddr("newPhone"));

        vm.prank(alice);
        id.setGuardians(_ids(b, c, d, f));
        assertEq(id.pendingRecovery(a).approvals, 0);
    }

    // ------------------------------------------------------------ keys

    function test_changeKeyKeepsIdentity() public {
        address newPhone = makeAddr("newPhone");
        vm.prank(alice);
        id.changeKey(newPhone);
        assertEq(id.idOf(newPhone), a);
        assertTrue(id.isMember(newPhone));
        assertFalse(id.isMember(alice));
    }

    function test_cannotTakeSomeoneElsesKey() public {
        vm.prank(alice);
        vm.expectRevert(Identity.KeyInUse.selector);
        id.changeKey(bob);
    }

    // ------------------------------------------------------------ helpers

    function _guardAlice() internal {
        vm.prank(alice);
        id.setGuardians(_ids(b, c, d, e));
    }

    function _approve(address newKey, address g1, address g2, address g3, address g4) internal {
        vm.prank(g1);
        id.approveRecovery(a, newKey);
        vm.prank(g2);
        id.approveRecovery(a, newKey);
        vm.prank(g3);
        id.approveRecovery(a, newKey);
        vm.prank(g4);
        id.approveRecovery(a, newKey);
    }

    function _ids(uint256 x, uint256 y, uint256 z) internal pure returns (uint256[] memory r) {
        r = new uint256[](3);
        (r[0], r[1], r[2]) = (x, y, z);
    }

    function _ids(uint256 w, uint256 x, uint256 y, uint256 z) internal pure returns (uint256[] memory r) {
        r = new uint256[](4);
        (r[0], r[1], r[2], r[3]) = (w, x, y, z);
    }

    function _ids5(uint256 v, uint256 w, uint256 x, uint256 y, uint256 z) internal pure returns (uint256[] memory r) {
        r = new uint256[](5);
        (r[0], r[1], r[2], r[3], r[4]) = (v, w, x, y, z);
    }
}
