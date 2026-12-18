// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";
import {ContributionLog} from "../src/ContributionLog.sol";
import {ReviewerPool} from "../src/ReviewerPool.sol";
import {Circles} from "../src/Circles.sol";
import {RequestLog} from "../src/RequestLog.sol";

contract ContributionLogTest is Test {
    Identity id;
    ContributionLog clog;
    Circles circles;
    RequestLog rlog;
    address requestServer = makeAddr("requestService");
    uint256 requestBatch;
    address admin = makeAddr("admin");
    address server = makeAddr("daycareServer");

    address alice = makeAddr("alice"); // app team lead
    address bob = makeAddr("bob"); // helper
    address carol = makeAddr("carol"); // helped
    address dave = makeAddr("dave");
    address erin = makeAddr("erin"); // in Society4, but not in the daycare circle

    uint256 a;
    uint256 b;
    uint256 c;
    uint256 d;
    uint256 e;
    uint256 app;
    uint256 constant CIRCLE = 1;
    bytes32 constant ROTATION = keccak256("daycare rotation, week 51");

    ContributionLog.Entry[4] entries;
    bytes32[4] leaves;

    function setUp() public {
        vm.warp(30 days);
        id = new Identity(admin);
        circles = new Circles(id);
        rlog = new RequestLog(id, requestServer);
        clog = new ContributionLog(id, circles, rlog);
        vm.startPrank(admin);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        e = id.addFounder(erin);
        vm.stopPrank();

        // Bob, Carol and Dave form the daycare circle.
        vm.prank(bob);
        circles.createWithRule(keccak256("daycare agreement"), 0);
        vm.prank(bob);
        circles.invite(CIRCLE, c);
        vm.prank(bob);
        circles.invite(CIRCLE, d);
        vm.prank(carol);
        circles.accept(CIRCLE);
        vm.prank(dave);
        circles.accept(CIRCLE);

        vm.prank(alice);
        app = clog.registerApp(server);
        vm.prank(admin); // no reviewer pool yet: the core team approves
        clog.setAppStatus(app, ContributionLog.AppStatus.Active);

        // The rotation asked for help on behalf of Carol and Dave (one leaf each), before any help was logged.
        bytes32 asked = _hash(rlog.leaf(CIRCLE, c, ROTATION), rlog.leaf(CIRCLE, d, ROTATION));
        vm.prank(requestServer);
        requestBatch = rlog.anchor(asked, 12 hours, 1 days, 2);

        // Four afternoons of daycare: Bob looked after Carol's kids twice, and Dave's twice.
        entries[0] = ContributionLog.Entry(CIRCLE, b, c, ROTATION, keccak256("mon 14-18"));
        entries[1] = ContributionLog.Entry(CIRCLE, b, c, ROTATION, keccak256("wed 14-18"));
        entries[2] = ContributionLog.Entry(CIRCLE, b, d, ROTATION, keccak256("thu 14-18"));
        entries[3] = ContributionLog.Entry(CIRCLE, b, d, ROTATION, keccak256("fri 14-18"));
        for (uint256 i = 0; i < 4; i++) {
            leaves[i] = clog.leaf(entries[i]);
        }
    }

    // ------------------------------------------------------------ anchoring

    function test_oneFingerprintCoversManyEntries() public {
        uint256 batch = _anchor();
        for (uint256 i = 0; i < 4; i++) {
            assertEq(
                uint8(clog.status(batch, entries[i], _proof(i), _req(entries[i]))),
                uint8(ContributionLog.Status.Waiting)
            );
        }
    }

    function test_onlyTheAppServerAnchors() public {
        vm.prank(bob);
        vm.expectRevert(ContributionLog.NotAppServer.selector);
        clog.anchor(app, _root(), 1 days, 2 days, 4);
    }

    function test_windowsCannotOverlap() public {
        _anchor(); // covers day 1 to day 2
        vm.prank(server);
        vm.expectRevert(ContributionLog.BadWindow.selector);
        clog.anchor(app, _root(), 1 days + 1 hours, 3 days, 4);
    }

    function test_cannotAnchorTheFuture() public {
        vm.prank(server);
        vm.expectRevert(ContributionLog.BadWindow.selector);
        clog.anchor(app, _root(), 1 days, uint64(block.timestamp + 1), 4);
    }

    function test_helpForSomeoneOutsideTheCircleNeverCounts() public {
        // A dishonest server slips in an entry for Erin, who isn't in the circle.
        entries[3] = ContributionLog.Entry(CIRCLE, b, e, keccak256("no such request"), keccak256("sat 14-18"));
        leaves[3] = clog.leaf(entries[3]);
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[3], _proof(3), _req(entries[3]))),
            uint8(ContributionLog.Status.NotInCircle)
        );
    }

    function test_aGuestStandInCanHelp() public {
        // Erin isn't in the circle, but the circle adds her as a guest to stand in for Bob.
        vm.prank(bob);
        circles.addGuest(CIRCLE, e, uint64(block.timestamp + 7 days));
        entries[3] = ContributionLog.Entry(CIRCLE, e, d, ROTATION, keccak256("fri 14-18"));
        leaves[3] = clog.leaf(entries[3]);
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[3], _proof(3), _req(entries[3]))), uint8(ContributionLog.Status.Confirmed)
        );
    }

    function test_guestHelpAfterTheStayDoesntCount() public {
        vm.prank(bob);
        circles.addGuest(CIRCLE, e, uint64(block.timestamp + 7 days));
        vm.warp(block.timestamp + 10 days); // the stay ended 3 days ago
        entries[3] = ContributionLog.Entry(CIRCLE, e, d, ROTATION, keccak256("fri 14-18"));
        leaves[3] = clog.leaf(entries[3]);
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[3], _proof(3), _req(entries[3]))),
            uint8(ContributionLog.Status.NotInCircle)
        );
    }

    // ------------------------------------------------------------ app review

    function test_newAppCannotLogUntilApproved() public {
        vm.prank(erin);
        uint256 other = clog.registerApp(makeAddr("otherServer"));
        vm.prank(makeAddr("otherServer"));
        vm.expectRevert(ContributionLog.AppNotActive.selector);
        clog.anchor(other, _root(), 1 days, 2 days, 4);
    }

    function test_twoReviewersApproveOnePauses() public {
        ReviewerPool pool = new ReviewerPool(id, clog);
        address r1 = makeAddr("reviewer1");
        address r2 = makeAddr("reviewer2");
        vm.startPrank(admin);
        clog.setReviewerPool(address(pool));
        pool.setReviewer(r1, true);
        pool.setReviewer(r2, true);
        vm.stopPrank();

        vm.prank(erin);
        uint256 other = clog.registerApp(makeAddr("otherServer"));
        vm.prank(admin);
        vm.expectRevert(ContributionLog.NotReviewer.selector); // the pool decides now
        clog.setAppStatus(other, ContributionLog.AppStatus.Active);

        vm.prank(r1);
        pool.review(other, ContributionLog.AppStatus.Active, keccak256("code checked"));
        assertEq(uint8(clog.appStatus(other)), uint8(ContributionLog.AppStatus.Pending));
        vm.prank(r2);
        pool.review(other, ContributionLog.AppStatus.Active, keccak256("looks fine"));
        assertEq(uint8(clog.appStatus(other)), uint8(ContributionLog.AppStatus.Active));

        vm.prank(r2);
        pool.review(other, ContributionLog.AppStatus.Paused, keccak256("copies data"));
        assertEq(uint8(clog.appStatus(other)), uint8(ContributionLog.AppStatus.Paused));
        // the core team can always pause too
        vm.prank(admin);
        clog.setAppStatus(app, ContributionLog.AppStatus.Paused);
        bytes32 root = _root();
        vm.prank(server);
        vm.expectRevert(ContributionLog.AppNotActive.selector);
        clog.anchor(app, root, 1 days, 2 days, 4);
    }

    function test_aPauseByOneReviewerLapsesUnlessConfirmed() public {
        ReviewerPool pool = new ReviewerPool(id, clog);
        address r1 = makeAddr("reviewer1");
        address r2 = makeAddr("reviewer2");
        vm.startPrank(admin);
        clog.setReviewerPool(address(pool));
        pool.setReviewer(r1, true);
        pool.setReviewer(r2, true);
        vm.stopPrank();

        vm.prank(r1);
        pool.review(app, ContributionLog.AppStatus.Paused, keccak256("odd batches"));
        assertEq(uint8(clog.appStatus(app)), uint8(ContributionLog.AppStatus.Paused));
        vm.expectRevert(ReviewerPool.NotLapsed.selector);
        pool.lapsePause(app);
        vm.warp(block.timestamp + 72 hours);
        pool.lapsePause(app); // nobody confirmed: the app is back
        assertEq(uint8(clog.appStatus(app)), uint8(ContributionLog.AppStatus.Active));

        vm.prank(r1);
        pool.review(app, ContributionLog.AppStatus.Paused, keccak256("odd batches again"));
        vm.prank(r2);
        pool.review(app, ContributionLog.AppStatus.Paused, keccak256("confirmed"));
        vm.warp(block.timestamp + 72 hours);
        vm.expectRevert(ReviewerPool.NotLapsed.selector);
        pool.lapsePause(app); // confirmed: it stays paused
    }

    function test_closingAnAppKeepsHonestHistory() public {
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 1 days);
        vm.prank(admin);
        clog.setAppStatus(app, ContributionLog.AppStatus.Closed);
        vm.warp(block.timestamp + 30 days);
        // Help logged before the app was closed still counts; the app can't log anything new.
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.Confirmed)
        );
        vm.prank(server);
        vm.expectRevert(ContributionLog.AppNotActive.selector);
        clog.anchor(app, _root(), 1 days, 2 days, 4);
    }

    function test_appCanBeHandedOver() public {
        vm.prank(alice);
        clog.transferApp(app, e);
        assertEq(clog.appInfo(app).owner, e);
        vm.prank(alice);
        vm.expectRevert(ContributionLog.NotAppOwner.selector);
        clog.updateApp(app, server, 3);
    }

    // ------------------------------------------------------------ requests

    function test_helpNobodyAskedForNeverCounts() public {
        // Bob logs help for Carol that she never asked for. The circle is right, but there is no request.
        entries[1] = ContributionLog.Entry(CIRCLE, b, c, keccak256("nobody asked"), keccak256("wed 14-18"));
        leaves[1] = clog.leaf(entries[1]);
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[1], _proof(1), _req(entries[1]))), uint8(ContributionLog.Status.NoRequest)
        );
        // The entries that do answer a request still count.
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.Confirmed)
        );
    }

    function test_theRequestMustBeFromThePersonHelped() public {
        uint256 batch = _anchor();
        // Show Dave's request as if it were Carol's: refused.
        ContributionLog.RequestRef memory wrong = _req(entries[2]);
        assertEq(uint8(clog.status(batch, entries[0], _proof(0), wrong)), uint8(ContributionLog.Status.NoRequest));
    }

    function test_aRequestMadeAfterTheHelpDoesNotCount() public {
        bytes32 late = keccak256("asked afterwards");
        entries[1] = ContributionLog.Entry(CIRCLE, b, c, late, keccak256("wed 14-18"));
        leaves[1] = clog.leaf(entries[1]);
        uint256 batch = _anchor(); // help logged between day 1 and day 2
        vm.warp(block.timestamp + 1 days);
        bytes32 lateLeaf = rlog.leaf(CIRCLE, c, late);
        vm.prank(requestServer);
        uint256 lateBatch = rlog.anchor(lateLeaf, 2 days, 3 days, 1); // asked on day 2
        ContributionLog.RequestRef memory r = ContributionLog.RequestRef(lateBatch, new bytes32[](0));
        assertEq(uint8(clog.status(batch, entries[1], _proof(1), r)), uint8(ContributionLog.Status.NoRequest));
    }

    function test_onlyTheRequestServiceAnchorsRequests() public {
        vm.prank(bob);
        vm.expectRevert(RequestLog.NotServer.selector);
        rlog.anchor(keccak256("x"), 1 days, 2 days, 1);
    }

    function test_requestWindowsCannotOverlap() public {
        vm.prank(requestServer);
        vm.expectRevert(RequestLog.BadWindow.selector);
        rlog.anchor(keccak256("x"), 18 hours, 2 days, 1);
    }

    function test_onlyTheCoreTeamMovesTheRequestService() public {
        address next = makeAddr("newRequestService");
        vm.prank(bob);
        vm.expectRevert(RequestLog.NotAdmin.selector);
        rlog.setServer(next);
        vm.prank(admin);
        rlog.setServer(next);
        assertEq(rlog.server(), requestServer); // not yet: a 7-day public wait
        vm.expectRevert(RequestLog.NotWaiting.selector);
        rlog.acceptServer();
        vm.warp(block.timestamp + 7 days);
        rlog.acceptServer();
        assertEq(rlog.server(), next);
    }

    function test_entryIsTiedToItsRequest() public {
        uint256 batch = _anchor();
        ContributionLog.Entry memory other = entries[0];
        other.request = keccak256("a different request");
        assertEq(uint8(clog.status(batch, other, _proof(0), _req(other))), uint8(ContributionLog.Status.Unknown));
    }

    function test_madeUpEntryIsNotInBatch() public {
        uint256 batch = _anchor();
        ContributionLog.Entry memory fake = ContributionLog.Entry(CIRCLE, b, c, ROTATION, keccak256("sat 14-18"));
        assertEq(uint8(clog.status(batch, fake, _proof(0), _req(fake))), uint8(ContributionLog.Status.Unknown));
    }

    // ------------------------------------------------------------ silence is yes

    function test_silenceConfirmsAfter7Days() public {
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 7 days);
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.Confirmed)
        );
    }

    // ------------------------------------------------------------ objections

    function test_objectionPutsEntryOnHold() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("Bob wasn't there on Monday"));

        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.OnHold)
        );
        assertEq(
            uint8(clog.status(batch, entries[1], _proof(1), _req(entries[1]))), uint8(ContributionLog.Status.Confirmed)
        );
    }

    function test_objectionNeedsReason() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        vm.expectRevert(ContributionLog.NeedsReason.selector);
        clog.object(batch, entries[0], _proof(0), bytes32(0));
    }

    function test_onlyThePersonHelpedObjects() public {
        uint256 batch = _anchor();
        vm.prank(dave);
        vm.expectRevert(ContributionLog.NotHelped.selector);
        clog.object(batch, entries[0], _proof(0), keccak256("reason"));
    }

    function test_noObjectionsAfter7Days() public {
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 7 days);
        vm.prank(carol);
        vm.expectRevert(ContributionLog.WindowClosed.selector);
        clog.object(batch, entries[0], _proof(0), keccak256("too late"));
    }

    function test_patternOfObjectionsAsksForConversation() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("r1"));
        vm.prank(carol);
        clog.object(batch, entries[1], _proof(1), keccak256("r2"));

        // The third objection about Bob in this circle reaches the default threshold of 3.
        vm.expectEmit(true, true, true, true);
        emit ContributionLog.ConversationNeeded(app, CIRCLE, b, 3);
        vm.prank(dave);
        clog.object(batch, entries[2], _proof(2), keccak256("r3"));
    }

    function test_appTeamSetsTheThresholdWithinTheRange() public {
        vm.startPrank(alice);
        vm.expectRevert(ContributionLog.BadThreshold.selector);
        clog.updateApp(app, server, 1000);
        vm.expectRevert(ContributionLog.BadThreshold.selector);
        clog.updateApp(app, server, 1);
        clog.updateApp(app, server, 2);
        vm.stopPrank();
        uint256 batch = _anchor();

        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("r1"));
        vm.expectEmit(true, true, true, true);
        emit ContributionLog.ConversationNeeded(app, CIRCLE, b, 2);
        vm.prank(carol);
        clog.object(batch, entries[1], _proof(1), keccak256("r2"));
        assertEq(clog.objectionsMade(app, CIRCLE, c), 2);
    }

    function test_conversationOutcomeEndsTheHold() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("not 4 hours"));
        vm.prank(carol);
        clog.object(batch, entries[1], _proof(1), keccak256("wasn't there"));

        vm.prank(bob);
        vm.expectRevert(ContributionLog.NotAppServer.selector);
        clog.settleObjection(batch, entries[0], _proof(0), keccak256("outcome"), true);

        vm.startPrank(server);
        clog.settleObjection(batch, entries[0], _proof(0), keccak256("talked: it was 4 hours"), true);
        clog.settleObjection(batch, entries[1], _proof(1), keccak256("talked: Bob wasn't there"), false);
        vm.stopPrank();
        vm.warp(block.timestamp + 7 days);
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.Confirmed)
        );
        assertEq(
            uint8(clog.status(batch, entries[1], _proof(1), _req(entries[1]))), uint8(ContributionLog.Status.Rejected)
        );
        assertEq(clog.objectionCount(app, CIRCLE, b), 2); // the pattern stays visible
    }

    function test_helpingYourselfNeverCounts() public {
        // Carol asked; a dishonest app logs Carol helping Carol.
        entries[3] = ContributionLog.Entry(CIRCLE, c, c, ROTATION, keccak256("sat 14-18"));
        leaves[3] = clog.leaf(entries[3]);
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 30 days);
        assertEq(
            uint8(clog.status(batch, entries[3], _proof(3), _req(entries[3]))), uint8(ContributionLog.Status.SelfHelp)
        );
    }

    function test_sameHelpLoggedTwiceCountsOnce() public view {
        // Two entries for the same helper, person and request differ only in details.
        assertTrue(clog.leaf(entries[0]) != clog.leaf(entries[1]));
        assertEq(clog.countKey(entries[0]), clog.countKey(entries[1]));
        assertTrue(clog.countKey(entries[0]) != clog.countKey(entries[2]));
    }

    function test_onlyAppOwnerChangesSettings() public {
        vm.prank(bob);
        vm.expectRevert(ContributionLog.NotAppOwner.selector);
        clog.updateApp(app, bob, 3);
    }

    function test_withdrawnObjectionConfirms() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("not sure"));
        vm.prank(carol);
        clog.withdrawObjection(batch, entries[0], _proof(0));

        vm.warp(block.timestamp + 7 days);
        assertEq(
            uint8(clog.status(batch, entries[0], _proof(0), _req(entries[0]))), uint8(ContributionLog.Status.Confirmed)
        );
        assertEq(clog.objectionCount(app, CIRCLE, b), 0);
    }

    // ------------------------------------------------------------ helpers

    function _anchor() internal returns (uint256 batch) {
        vm.prank(server);
        batch = clog.anchor(app, _root(), 1 days, 2 days, 4);
    }

    /// @dev Where the request of an entry is: Carol's or Dave's leaf in the request batch.
    function _req(ContributionLog.Entry memory entry) internal view returns (ContributionLog.RequestRef memory r) {
        r.batch = requestBatch;
        r.proof = new bytes32[](1);
        r.proof[0] = entry.helped == c ? rlog.leaf(CIRCLE, d, ROTATION) : rlog.leaf(CIRCLE, c, ROTATION);
    }

    function _root() internal view returns (bytes32) {
        return _hash(_hash(leaves[0], leaves[1]), _hash(leaves[2], leaves[3]));
    }

    function _proof(uint256 i) internal view returns (bytes32[] memory p) {
        p = new bytes32[](2);
        p[0] = leaves[i ^ 1];
        p[1] = i < 2 ? _hash(leaves[2], leaves[3]) : _hash(leaves[0], leaves[1]);
    }

    /// @dev OpenZeppelin's commutative pair hash.
    function _hash(bytes32 x, bytes32 y) internal pure returns (bytes32) {
        return x < y ? keccak256(abi.encode(x, y)) : keccak256(abi.encode(y, x));
    }
}
