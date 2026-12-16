// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";
import {Circles} from "../src/Circles.sol";

contract CirclesTest is Test {
    Identity id;
    Circles circles;
    address admin = makeAddr("admin");

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address dave = makeAddr("dave");
    address erin = makeAddr("erin");
    address frank = makeAddr("frank");

    uint256 a;
    uint256 b;
    uint256 c;
    uint256 d;
    uint256 e;
    uint256 f;

    bytes32 constant DAYCARE_RULES = keccak256("Daycare: one afternoon per family per week. Bridge up to 3 months.");
    bytes32 constant NEW_RULES = keccak256("Daycare: one afternoon per family per week. Bridge up to 2 months.");

    function setUp() public {
        id = new Identity(admin);
        circles = new Circles(id);
        vm.startPrank(admin);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        e = id.addFounder(erin);
        f = id.addFounder(frank);
        id.closeFounding();
        id.setHistory(circles);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ forming

    function test_creatorStartsCircleWithAgreement() public {
        uint256 k = _daycare();
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);
        assertTrue(circles.isCircleMember(k, a));
        assertEq(circles.circleInfo(k).memberCount, 1);
    }

    function test_onlySociety4MembersCreateCircles() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(Circles.NotMember.selector);
        circles.create(DAYCARE_RULES);
    }

    function test_circleNeedsAnAgreement() public {
        vm.prank(alice);
        vm.expectRevert(Circles.EmptyAgreement.selector);
        circles.create(bytes32(0));
    }

    function test_invitedPersonAcceptsToJoin() public {
        uint256 k = _daycare();
        vm.prank(alice);
        circles.invite(k, b);
        assertFalse(circles.isCircleMember(k, b));

        vm.prank(bob);
        circles.accept(k);
        assertTrue(circles.isCircleMember(k, b));
    }

    function test_cannotJoinWithoutInvite() public {
        uint256 k = _daycare();
        vm.prank(bob);
        vm.expectRevert(Circles.NotInvited.selector);
        circles.accept(k);
    }

    function test_onlyCircleMembersInvite() public {
        uint256 k = _daycare();
        vm.prank(bob);
        vm.expectRevert(Circles.NotInCircle.selector);
        circles.invite(k, c);
    }

    function test_onePersonManyCircles() public {
        uint256 k1 = _daycare();
        vm.prank(alice);
        uint256 k2 = circles.create(keccak256("Tool share"));
        assertTrue(circles.isCircleMember(k1, a));
        assertTrue(circles.isCircleMember(k2, a));
    }

    function test_leaving() public {
        uint256 k = _daycare();
        _add(k, bob);
        vm.prank(bob);
        circles.leave(k);
        assertFalse(circles.isCircleMember(k, b));
        assertEq(circles.circleInfo(k).memberCount, 1);
        assertEq(circles.membersOf(k).length, 1);
    }

    // ------------------------------------------------------------ agreement

    function test_agreementChangeNeedsTwoThirds() public {
        uint256 k = _daycare();
        _add(k, bob);
        _add(k, carol);

        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES); // 1 of 3
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);

        vm.prank(bob);
        circles.approveAgreement(k); // 2 of 3
        assertEq(circles.circleInfo(k).agreement, NEW_RULES);
    }

    function test_cannotApproveTwice() public {
        uint256 k = _daycare();
        _add(k, bob);
        _add(k, carol);
        vm.startPrank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.expectRevert(Circles.AlreadyApproved.selector);
        circles.approveAgreement(k);
    }

    function test_membershipChangeRestartsVote() public {
        uint256 k = _daycare();
        _add(k, bob);
        _add(k, carol);
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);

        _add(k, dave); // the group changed, so the vote starts over

        vm.prank(bob);
        vm.expectRevert(Circles.NoProposal.selector);
        circles.approveAgreement(k);
    }

    // ------------------------------------------------------------ history for recovery

    function test_circleMatesShareHistory() public {
        uint256 k = _daycare();
        _add(k, bob);
        assertTrue(circles.hasHistory(a, b));
        assertTrue(id.sharesHistory(a, b));
        assertFalse(id.sharesHistory(a, c));
    }

    function test_historyStaysAfterLeaving() public {
        uint256 k = _daycare();
        _add(k, bob);
        vm.prank(bob);
        circles.leave(k);
        assertTrue(id.sharesHistory(a, b));
    }

    function test_noHistoryWithoutOverlap() public {
        uint256 k = _daycare();
        _add(k, bob);
        vm.prank(bob);
        circles.leave(k);
        _add(k, carol); // joined after bob left
        assertFalse(id.sharesHistory(b, c));
    }

    function test_circleMatesCanConfirmRecovery() public {
        uint256 k = _daycare();
        _add(k, bob);
        _add(k, carol);
        _add(k, dave);
        _add(k, erin);

        address newPhone = makeAddr("newPhone");
        vm.prank(newPhone);
        id.requestRecovery(a);
        vm.prank(bob);
        id.approveRecovery(a, newPhone);
        vm.prank(carol);
        id.approveRecovery(a, newPhone);
        vm.prank(dave);
        id.approveRecovery(a, newPhone);
        vm.prank(erin);
        id.approveRecovery(a, newPhone);

        vm.warp(block.timestamp + 14 days);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, newPhone);
    }

    function test_strangerCannotConfirmRecovery() public {
        _daycare();
        address newPhone = makeAddr("newPhone");
        vm.prank(newPhone);
        id.requestRecovery(a);
        vm.prank(frank);
        vm.expectRevert(Identity.NoSharedHistory.selector);
        id.approveRecovery(a, newPhone);
    }

    // ------------------------------------------------------------ helpers

    function _daycare() internal returns (uint256 k) {
        vm.prank(alice);
        k = circles.create(DAYCARE_RULES);
    }

    function _add(uint256 k, address who) internal {
        uint256 person = id.idOf(who);
        vm.prank(alice);
        circles.invite(k, person);
        vm.prank(who);
        circles.accept(k);
    }
}
