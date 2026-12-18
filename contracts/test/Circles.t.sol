// SPDX-License-Identifier: EUPL-1.2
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
    bytes32 constant OTHER_RULES = keccak256("Daycare: two afternoons per family per month.");
    bytes32 constant REASON = keccak256("Missed 3 agreed turns after the circle conversation.");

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

    // ------------------------------------------------------------ agreement polls

    function test_agreementChangeNeedsTwoThirds() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES); // 1 of 3 yes
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);

        vm.prank(bob);
        circles.vote(k, true); // 2 of 3 yes
        assertEq(circles.circleInfo(k).agreement, NEW_RULES);
    }

    function test_pollFailsWhenTwoThirdsIsOutOfReach() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        circles.vote(k, false);
        vm.prank(carol);
        circles.vote(k, false);
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);
        assertEq(circles.openPoll(k).agreement, bytes32(0));
    }

    function test_cannotVoteTwice() public {
        uint256 k = _circleOf3();
        vm.startPrank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.expectRevert(Circles.AlreadyVoted.selector);
        circles.vote(k, true);
    }

    function test_onePollAtATime() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        vm.expectRevert(Circles.PollAlreadyOpen.selector);
        circles.proposeAgreement(k, keccak256("other"));
    }

    function test_newcomersDontVoteOnOpenPoll() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);

        _add(k, dave); // joins while the poll is open
        vm.prank(dave);
        vm.expectRevert(Circles.NotAVoter.selector);
        circles.vote(k, true);

        // The threshold is still two thirds of the original three.
        vm.prank(bob);
        circles.vote(k, true);
        assertEq(circles.circleInfo(k).agreement, NEW_RULES);
    }

    function test_leaverSeatGoesToWinningSideAfterAllVotes() public {
        // 4 voters. Alice yes, Bob yes, Carol leaves, Dave no: yes wins 2-1, Carol's seat goes to yes: 3 of 4.
        uint256 k = _circleOf3();
        _add(k, dave);
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        circles.vote(k, true);

        vm.prank(carol);
        circles.leave(k);
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES, "not decided until all votes are in");

        vm.prank(dave);
        circles.vote(k, false);
        assertEq(circles.circleInfo(k).agreement, NEW_RULES);
    }

    function test_leaverVoteCountsOnlyUntilTheyLeave() public {
        // 3 voters. Bob votes no, then leaves, so his no stops counting.
        // Remaining: Alice yes, Carol no: a tie, so Bob's seat counts for neither and the poll restarts.
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        circles.vote(k, false);
        vm.prank(bob);
        circles.leave(k);
        vm.prank(carol);
        circles.vote(k, false);
        assertEq(circles.pollCount(k), 2);
        assertEq(circles.openPoll(k).agreement, NEW_RULES);
        assertEq(circles.openPoll(k).voters, 2);
        assertTrue(circles.canVote(k, a));
        assertFalse(circles.canVote(k, b));
    }

    function test_pollEndsAsSoonAsTwoThirdsIsOutOfReach() public {
        // 5 voters, one leaves. Two no votes already make two thirds impossible, whoever wins the seat.
        uint256 k = _circleOf3();
        _add(k, dave);
        _add(k, erin);
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(erin);
        circles.leave(k);
        vm.prank(carol);
        circles.vote(k, false);
        vm.prank(dave);
        circles.vote(k, false);
        assertEq(circles.openPoll(k).agreement, bytes32(0));
        assertEq(circles.pollCount(k), 1);
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);
    }

    // ------------------------------------------------------------ history for recovery

    function test_circleMatesShareHistory() public {
        uint256 k = _daycare();
        _add(k, bob);
        assertTrue(circles.hasHistory(a, b));
        assertTrue(circles.hasHistory(a, b));
        assertFalse(circles.hasHistory(a, c));
    }

    function test_historyStaysAfterLeaving() public {
        uint256 k = _daycare();
        _add(k, bob);
        vm.prank(bob);
        circles.leave(k);
        assertTrue(circles.hasHistory(a, b));
    }

    function test_noHistoryWithoutOverlap() public {
        uint256 k = _daycare();
        _add(k, bob);
        vm.prank(bob);
        circles.leave(k);
        _add(k, carol); // joined after bob left
        assertFalse(circles.hasHistory(b, c));
    }

    // ------------------------------------------------------------ poll deadline

    function test_silentMemberCannotBlockForever() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        _add(k, erin);
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        circles.vote(k, true);
        vm.prank(carol);
        circles.vote(k, true);
        vm.prank(dave);
        circles.vote(k, false);
        // erin never votes: 3 of 5 isn't two thirds yet

        vm.expectRevert(Circles.PollStillOpen.selector);
        circles.closePoll(k);
        vm.warp(block.timestamp + 14 days);
        vm.prank(erin);
        vm.expectRevert(Circles.NoPoll.selector);
        circles.vote(k, false);
        circles.closePoll(k); // 3 of the 4 votes cast
        assertEq(circles.circleInfo(k).agreement, NEW_RULES);
    }

    function test_expiredPollMakesRoomForANewOne() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(bob);
        vm.expectRevert(Circles.PollAlreadyOpen.selector);
        circles.proposeAgreement(k, OTHER_RULES);
        vm.warp(block.timestamp + 14 days);
        vm.prank(bob);
        circles.proposeAgreement(k, OTHER_RULES); // closes the old one first (1 of 3 voted: too few, rejected)
        assertEq(circles.openPoll(k).agreement, OTHER_RULES);
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES);
    }

    function test_oneVoteCannotRewriteTheRules() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES); // alice's yes: 1 of 4
        vm.warp(block.timestamp + 14 days);
        circles.closePoll(k);
        assertEq(circles.circleInfo(k).agreement, DAYCARE_RULES); // turnout below half: old rules stay
    }

    // ------------------------------------------------------------ joining rules

    function test_everyoneMustSayYesWhenTheRuleSaysSo() public {
        uint8 everyone = circles.JOIN_EVERYONE();
        vm.prank(alice);
        uint256 k = circles.createWithRule(DAYCARE_RULES, everyone);
        _invite(k, alice, b);
        vm.prank(bob);
        circles.accept(k); // a circle of 1: alice's yes is everyone
        _invite(k, alice, c);
        vm.prank(carol);
        vm.expectRevert(Circles.NotEnoughApprovals.selector);
        circles.accept(k);
        vm.prank(bob);
        circles.approveInvite(k, c);
        vm.prank(carol);
        circles.accept(k);
        assertTrue(circles.isCircleMember(k, c));
    }

    function test_newCirclesAskEveryoneByDefault() public {
        vm.prank(alice);
        uint256 k = circles.create(DAYCARE_RULES);
        assertEq(circles.joinRule(k), circles.JOIN_EVERYONE());
    }

    function test_changingTheJoinRuleNeedsTwoThirds() public {
        uint256 k = _circleOf3();
        uint8 everyone = circles.JOIN_EVERYONE();
        vm.prank(alice);
        circles.setJoinRule(k, everyone); // 1 of 3: not yet
        assertEq(circles.joinRule(k), circles.JOIN_ANY_MEMBER());
        uint8 twoThirds = circles.JOIN_TWO_THIRDS();
        vm.prank(bob);
        vm.expectRevert(Circles.PollAlreadyOpen.selector);
        circles.setJoinRule(k, twoThirds); // another value can't jump in
        vm.prank(bob);
        circles.setJoinRule(k, everyone); // 2 of 3
        assertEq(circles.joinRule(k), everyone);

        // And back again, the same way.
        uint8 any = circles.JOIN_ANY_MEMBER();
        vm.prank(alice);
        circles.setJoinRule(k, any);
        vm.prank(carol);
        circles.setJoinRule(k, any);
        assertEq(circles.joinRule(k), any);
    }

    // ------------------------------------------------------------ removal

    function test_twoThirdsRemoveAMember() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        vm.prank(alice);
        circles.proposeRemoval(k, d, REASON);
        vm.prank(dave);
        vm.expectRevert(Circles.NotAVoter.selector); // the person concerned doesn't vote
        circles.voteRemoval(k, false);
        vm.prank(bob);
        circles.voteRemoval(k, true); // 2 of 3 others
        assertFalse(circles.isCircleMember(k, d));
        assertTrue(circles.wasMember(k, d));
    }

    function test_circleCanVoteToKeepSomeone() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        vm.prank(alice);
        circles.proposeRemoval(k, d, REASON);
        vm.prank(bob);
        circles.voteRemoval(k, false);
        vm.prank(carol);
        circles.voteRemoval(k, false);
        assertTrue(circles.isCircleMember(k, d));
        assertEq(circles.openRemoval(k).person, 0);
    }

    function test_removalClosesAfter14DaysOnVotesCast() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        _add(k, erin);
        vm.prank(alice);
        circles.proposeRemoval(k, e, REASON); // 1 of 4: not yet
        vm.prank(bob);
        circles.voteRemoval(k, true);
        vm.warp(block.timestamp + 14 days);
        circles.closeRemoval(k); // 2 of 4 voted (half), both yes
        assertFalse(circles.isCircleMember(k, e));
    }

    function test_noRepeatRemovalPollForAWhile() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.proposeRemoval(k, c, REASON);
        vm.prank(bob);
        circles.voteRemoval(k, false); // 1 of 2 against: carol stays
        assertTrue(circles.isCircleMember(k, c));
        vm.prank(alice);
        vm.expectRevert(Circles.TooSoon.selector);
        circles.proposeRemoval(k, c, REASON);
        vm.warp(block.timestamp + 90 days);
        vm.prank(alice);
        circles.proposeRemoval(k, c, REASON);
    }

    function test_oneVoteCannotRemoveSomeone() public {
        uint256 k = _circleOf3();
        _add(k, dave);
        _add(k, erin);
        vm.prank(alice);
        circles.proposeRemoval(k, e, REASON); // only alice votes
        vm.warp(block.timestamp + 14 days);
        circles.closeRemoval(k);
        assertTrue(circles.isCircleMember(k, e)); // 1 of 4 voted: too few
    }

    // ------------------------------------------------------------ guests

    function test_guestCanStandInButNotVote() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        circles.addGuest(k, f, uint64(block.timestamp + 7 days));
        assertTrue(circles.isGuest(k, f));
        assertTrue(circles.wasGuest(k, f));
        assertFalse(circles.isCircleMember(k, f));
        assertFalse(circles.hasHistory(a, f));

        vm.prank(alice);
        circles.proposeAgreement(k, NEW_RULES);
        vm.prank(frank);
        vm.expectRevert(Circles.NotInCircle.selector);
        circles.vote(k, true);

        vm.warp(block.timestamp + 7 days);
        assertFalse(circles.isGuest(k, f));
    }

    function test_guestsFollowTheJoiningRule() public {
        uint8 everyone = circles.JOIN_EVERYONE();
        vm.prank(alice);
        uint256 k = circles.createWithRule(DAYCARE_RULES, everyone);
        _invite(k, alice, b);
        vm.prank(bob);
        circles.accept(k);
        uint64 until = uint64(block.timestamp + 7 days);
        vm.prank(alice);
        circles.addGuest(k, f, until); // alice's yes: not enough
        assertFalse(circles.isGuest(k, f));
        vm.prank(bob);
        circles.addGuest(k, f, until); // bob says yes to the same stay
        assertTrue(circles.isGuest(k, f));

        // Extending needs everyone again.
        uint64 later = uint64(block.timestamp + 30 days);
        vm.prank(alice);
        circles.addGuest(k, f, later);
        vm.warp(until);
        assertFalse(circles.isGuest(k, f)); // the stay ended hard
        assertTrue(circles.wasGuestAt(k, f, until - 1));
        assertFalse(circles.wasGuestAt(k, f, until + 2 days));
    }

    function test_guestStayIsLimited() public {
        uint256 k = _circleOf3();
        vm.prank(alice);
        vm.expectRevert(Circles.BadGuestTime.selector);
        circles.addGuest(k, f, uint64(block.timestamp + 91 days));
    }

    function test_appSetsItsOwnGuestTime() public {
        vm.prank(alice);
        uint256 k = circles.createWithRules(DAYCARE_RULES, 0, 365 days);
        assertEq(circles.maxGuestTime(k), 365 days);
        vm.prank(alice);
        circles.addGuest(k, f, uint64(block.timestamp + 200 days));
        assertTrue(circles.isGuest(k, f));

        vm.prank(alice);
        circles.setGuestTime(k, 30 days); // a circle of 1: alice is two thirds
        vm.prank(alice);
        vm.expectRevert(Circles.BadGuestTime.selector);
        circles.setGuestTime(k, 400 days); // more than the app allows: refused
        vm.prank(alice);
        vm.expectRevert(Circles.BadGuestTime.selector);
        circles.addGuest(k, f, uint64(block.timestamp + 31 days));
        vm.prank(alice);
        circles.setGuestTime(k, 365 days); // back up to the app's limit
        assertEq(circles.maxGuestTime(k), 365 days);
    }

    function _invite(uint256 k, address by, uint256 person) internal {
        vm.prank(by);
        circles.invite(k, person);
    }

    // ------------------------------------------------------------ helpers

    function _circleOf3() internal returns (uint256 k) {
        k = _daycare();
        _add(k, bob);
        _add(k, carol);
    }

    function _daycare() internal returns (uint256 k) {
        uint8 any = circles.JOIN_ANY_MEMBER();
        vm.prank(alice);
        k = circles.createWithRule(DAYCARE_RULES, any);
    }

    function _add(uint256 k, address who) internal {
        uint256 person = id.idOf(who);
        vm.prank(alice);
        circles.invite(k, person);
        vm.prank(who);
        circles.accept(k);
    }
}
