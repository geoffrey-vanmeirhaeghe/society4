// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";
import {ContributionLog} from "../src/ContributionLog.sol";

contract ContributionLogTest is Test {
    Identity id;
    ContributionLog clog;
    address admin = makeAddr("admin");
    address server = makeAddr("daycareServer");

    address alice = makeAddr("alice"); // app team lead
    address bob = makeAddr("bob"); // helper
    address carol = makeAddr("carol"); // helped
    address dave = makeAddr("dave");

    uint256 a;
    uint256 b;
    uint256 c;
    uint256 d;
    uint256 app;
    uint256 constant CIRCLE = 1;

    ContributionLog.Entry[4] entries;
    bytes32[4] leaves;

    function setUp() public {
        vm.warp(30 days);
        id = new Identity(admin);
        clog = new ContributionLog(id);
        vm.startPrank(admin);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        vm.stopPrank();

        vm.prank(alice);
        app = clog.registerApp(server);

        // Four afternoons of daycare: Bob looked after Carol's kids twice, and Dave's twice.
        entries[0] = ContributionLog.Entry(CIRCLE, b, c, keccak256("mon 14-18"));
        entries[1] = ContributionLog.Entry(CIRCLE, b, c, keccak256("wed 14-18"));
        entries[2] = ContributionLog.Entry(CIRCLE, b, d, keccak256("thu 14-18"));
        entries[3] = ContributionLog.Entry(CIRCLE, b, d, keccak256("fri 14-18"));
        for (uint256 i = 0; i < 4; i++) {
            leaves[i] = clog.leaf(entries[i]);
        }
    }

    // ------------------------------------------------------------ anchoring

    function test_oneFingerprintCoversManyEntries() public {
        uint256 batch = _anchor();
        for (uint256 i = 0; i < 4; i++) {
            assertEq(uint8(clog.status(batch, entries[i], _proof(i))), uint8(ContributionLog.Status.Waiting));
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

    function test_madeUpEntryIsNotInBatch() public {
        uint256 batch = _anchor();
        ContributionLog.Entry memory fake = ContributionLog.Entry(CIRCLE, b, c, keccak256("sat 14-18"));
        assertEq(uint8(clog.status(batch, fake, _proof(0))), uint8(ContributionLog.Status.Unknown));
    }

    // ------------------------------------------------------------ silence is yes

    function test_silenceConfirmsAfter7Days() public {
        uint256 batch = _anchor();
        vm.warp(block.timestamp + 7 days);
        assertEq(uint8(clog.status(batch, entries[0], _proof(0))), uint8(ContributionLog.Status.Confirmed));
    }

    // ------------------------------------------------------------ objections

    function test_objectionPutsEntryOnHold() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("Bob wasn't there on Monday"));

        vm.warp(block.timestamp + 30 days);
        assertEq(uint8(clog.status(batch, entries[0], _proof(0))), uint8(ContributionLog.Status.OnHold));
        assertEq(uint8(clog.status(batch, entries[1], _proof(1))), uint8(ContributionLog.Status.Confirmed));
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

    function test_appTeamSetsTheThreshold() public {
        vm.prank(alice);
        clog.updateApp(app, server, 1);
        uint256 batch = _anchor();

        vm.expectEmit(true, true, true, true);
        emit ContributionLog.ConversationNeeded(app, CIRCLE, b, 1);
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("r1"));
    }

    function test_onlyAppOwnerChangesSettings() public {
        vm.prank(bob);
        vm.expectRevert(ContributionLog.NotAppOwner.selector);
        clog.updateApp(app, bob, 1);
    }

    function test_withdrawnObjectionConfirms() public {
        uint256 batch = _anchor();
        vm.prank(carol);
        clog.object(batch, entries[0], _proof(0), keccak256("not sure"));
        vm.prank(carol);
        clog.withdrawObjection(batch, entries[0], _proof(0));

        vm.warp(block.timestamp + 7 days);
        assertEq(uint8(clog.status(batch, entries[0], _proof(0))), uint8(ContributionLog.Status.Confirmed));
        assertEq(clog.objectionCount(app, CIRCLE, b), 0);
    }

    // ------------------------------------------------------------ helpers

    function _anchor() internal returns (uint256 batch) {
        vm.prank(server);
        batch = clog.anchor(app, _root(), 1 days, 2 days, 4);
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
