// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";
import {Circles} from "../src/Circles.sol";
import {RequestLog} from "../src/RequestLog.sol";
import {ContributionLog} from "../src/ContributionLog.sol";

/// Moving from the test network to the real one: the core team copies everything over on a fresh
/// deployment, then closes importing for good.
contract MigrationTest is Test {
    Identity id;
    Circles circles;
    RequestLog rlog;
    ContributionLog clog;
    address admin = makeAddr("coreTeam");
    address server = makeAddr("daycareServer");
    address requestServer = makeAddr("requestService");
    address ann = makeAddr("ann");
    address bert = makeAddr("bert");
    address cas = makeAddr("cas");

    function setUp() public {
        vm.warp(100 days);
        id = new Identity(admin);
        circles = new Circles(id);
        rlog = new RequestLog(id, requestServer);
        clog = new ContributionLog(id, circles, rlog);
    }

    function _person(address key, uint64 joinedAt) internal pure returns (Identity.Person memory) {
        return Identity.Person({key: key, member: true, joinedAt: joinedAt, vouches: 0});
    }

    function _importPeople() internal {
        vm.startPrank(admin);
        id.importPerson(_person(ann, 10 days), makeAddr("annBackup"), false, false);
        id.importPerson(_person(bert, 11 days), address(0), false, false);
        id.importPerson(_person(cas, 12 days), address(0), true, true); // frozen after a fraud ruling
        id.importVouch(2, 1);
        vm.stopPrank();
    }

    function test_peopleKeepTheirNumberAndHistory() public {
        _importPeople();
        assertEq(id.idOf(bert), 2);
        assertEq(id.person(1).joinedAt, 10 days);
        assertEq(id.backupFor(makeAddr("annBackup")), 1);
        assertTrue(id.frozen(3) && id.revoked(3));
        assertTrue(id.hasVouched(2, 1));
    }

    function test_onlyTheCoreTeamImports() public {
        vm.prank(ann);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.importPerson(_person(ann, 1), address(0), false, false);
        vm.prank(ann);
        vm.expectRevert(Circles.NotAdmin.selector);
        circles.importCircle(keccak256("a"), 1, 1);
        vm.prank(ann);
        vm.expectRevert(RequestLog.NotAdmin.selector);
        rlog.importBatch(RequestLog.Batch(keccak256("r"), 1, 2, 3, 1));
    }

    function test_onceClosedNobodyCanImportAgain() public {
        vm.startPrank(admin);
        id.closeImport();
        circles.closeImport();
        rlog.closeImport();
        clog.closeImport();
        vm.expectRevert(Identity.ImportClosedAlready.selector);
        id.importPerson(_person(ann, 1), address(0), false, false);
        vm.expectRevert(Identity.ImportClosedAlready.selector);
        id.importVouch(2, 1);
        vm.expectRevert(Circles.ImportClosedAlready.selector);
        circles.importCircle(keccak256("a"), 1, 1);
        vm.expectRevert(RequestLog.ImportClosedAlready.selector);
        rlog.importBatch(RequestLog.Batch(keccak256("r"), 1, 2, 3, 1));
        vm.expectRevert(ContributionLog.ImportClosedAlready.selector);
        clog.importApp(ContributionLog.App(1, server, 3, 0));
        vm.stopPrank();
    }

    function test_circlesReplayJoinsAndLeavesSoSharedHistoryMatches() public {
        _importPeople();
        vm.startPrank(admin);
        uint256 c = circles.importCircle(keccak256("daycare agreement v2"), 20 days, 1);
        circles.importJoin(c, 1);
        circles.importJoin(c, 2);
        circles.importLeave(c, 2); // Bert left
        circles.importJoin(c, 3);
        vm.stopPrank();
        assertEq(circles.circleInfo(c).memberCount, 2);
        assertTrue(circles.hasHistory(1, 2)); // Ann and Bert were in it together
        assertTrue(circles.hasHistory(1, 3));
        assertFalse(circles.hasHistory(2, 3)); // Bert had left before Cas joined
        assertTrue(circles.wasMember(c, 2));
        assertFalse(circles.isCircleMember(c, 2));
    }

    function test_historyKeepsItsTimesAndObjections() public {
        _importPeople();
        vm.startPrank(admin);
        uint256 c = circles.importCircle(keccak256("daycare"), 20 days, 1);
        circles.importJoin(c, 1);
        circles.importJoin(c, 2);
        bytes32 request = keccak256("rotation");
        rlog.importBatch(RequestLog.Batch(rlog.leaf(c, 1, request), 30 days, 31 days, 31 days, 1));
        uint256 app = clog.importApp(ContributionLog.App(1, server, 3, 32 days));
        ContributionLog.Entry memory e = ContributionLog.Entry(c, 2, 1, request, keccak256("mon"));
        uint256 batch = clog.importBatch(ContributionLog.Batch(app, clog.leaf(e), 31 days, 32 days, 32 days, 1));
        vm.stopPrank();

        ContributionLog.RequestRef memory r = ContributionLog.RequestRef(1, new bytes32[](0));
        // Anchored on day 32 on the old network: the 7 days are long over, so it's confirmed.
        assertEq(uint8(clog.status(batch, e, new bytes32[](0), r)), uint8(ContributionLog.Status.Confirmed));

        // A standing objection comes along too.
        bytes32 key = clog.entryKey(batch, e);
        vm.prank(admin);
        clog.importObjection(batch, key, c, 2, keccak256("wasn't there"));
        assertEq(uint8(clog.status(batch, e, new bytes32[](0), r)), uint8(ContributionLog.Status.OnHold));
        assertEq(clog.objectionCount(app, c, 2), 1);
    }

    function test_appsCarryOnAfterTheMove() public {
        _importPeople();
        vm.startPrank(admin);
        uint256 app = clog.importApp(ContributionLog.App(1, server, 3, 32 days));
        rlog.importBatch(RequestLog.Batch(keccak256("r"), 30 days, 31 days, 31 days, 1));
        clog.closeImport();
        rlog.closeImport();
        vm.stopPrank();
        // New windows continue where the old network stopped; overlapping is still refused.
        vm.prank(server);
        vm.expectRevert(ContributionLog.BadWindow.selector);
        clog.anchor(app, keccak256("x"), 31 days, 40 days, 1);
        vm.prank(server);
        clog.anchor(app, keccak256("x"), 32 days, 40 days, 1);
        vm.prank(requestServer);
        rlog.anchor(keccak256("y"), 31 days, 40 days, 1);
    }
}
