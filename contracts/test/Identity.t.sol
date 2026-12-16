// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";
import {IHistory} from "../src/IHistory.sol";

/// @dev Stand-in for circles: the test decides who shares history.
contract MockHistory is IHistory {
    mapping(uint256 => mapping(uint256 => bool)) public linked;

    function link(uint256 a, uint256 b) external {
        linked[a][b] = true;
        linked[b][a] = true;
    }

    function hasHistory(uint256 a, uint256 b) external view returns (bool) {
        return linked[a][b];
    }
}

contract IdentityTest is Test {
    Identity id;
    MockHistory hist;
    address admin = makeAddr("admin");
    address eid = makeAddr("eidPlugin");

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address dave = makeAddr("dave");
    address erin = makeAddr("erin");
    address frank = makeAddr("frank");
    address newcomer = makeAddr("newcomer");
    address newPhone = makeAddr("newPhone");

    uint256 a;
    uint256 b;
    uint256 c;
    uint256 d;
    uint256 e;
    uint256 f;

    function setUp() public {
        id = new Identity(admin);
        hist = new MockHistory();
        vm.startPrank(admin);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        e = id.addFounder(erin);
        f = id.addFounder(frank);
        id.closeFounding();
        id.setHistory(hist);
        id.setPlugin(eid, true);
        vm.stopPrank();

        // Alice shares circles with bob, carol, dave and erin, but not frank.
        hist.link(a, b);
        hist.link(a, c);
        hist.link(a, d);
        hist.link(a, e);
    }

    // ------------------------------------------------------------ founding and core team

    function test_foundersAreMembers() public view {
        assertTrue(id.isMember(alice));
        assertEq(id.personCount(), 6);
    }

    function test_onlyAdminCanAddFounders() public {
        Identity fresh = new Identity(admin);
        vm.expectRevert(Identity.NotAdmin.selector);
        fresh.addFounder(alice);
    }

    function test_noFoundersAfterClosing() public {
        vm.prank(admin);
        vm.expectRevert(Identity.FoundingClosedAlready.selector);
        id.addFounder(newcomer);
    }

    function test_onlyAdminApprovesPlugins() public {
        vm.prank(alice);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.setPlugin(alice, true);
    }

    // ------------------------------------------------------------ joining

    function test_twoVouchesMakeAMember() public {
        uint256 n = _candidate(newcomer);
        vm.prank(alice);
        id.vouch(n);
        assertFalse(id.isMember(newcomer));
        vm.prank(bob);
        id.vouch(n);
        assertTrue(id.isMember(newcomer));
    }

    function test_cannotVouchTwice() public {
        uint256 n = _candidate(newcomer);
        vm.startPrank(alice);
        id.vouch(n);
        vm.expectRevert(Identity.AlreadyVouched.selector);
        id.vouch(n);
    }

    function test_candidatesCannotVouch() public {
        uint256 n = _candidate(newcomer);
        address other = makeAddr("other");
        _candidate(other);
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

    function test_pluginAdmitsWithoutVouches() public {
        vm.prank(eid);
        id.admitByPlugin(newcomer);
        assertTrue(id.isMember(newcomer));
    }

    function test_onlyPluginsAdmit() public {
        vm.prank(alice);
        vm.expectRevert(Identity.NotPlugin.selector);
        id.admitByPlugin(newcomer);
    }

    // ------------------------------------------------------------ your own keys

    function test_changeKeyKeepsIdentity() public {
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

    function test_backupKeyRecoversAtOnce() public {
        address card = makeAddr("recoveryCard");
        vm.prank(alice);
        id.setBackupKey(card);

        vm.prank(card);
        id.recoverWithBackup(newPhone);
        assertEq(id.person(a).key, newPhone);
    }

    function test_strangerKeyIsNotABackup() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(Identity.UnknownKey.selector);
        id.recoverWithBackup(newPhone);
    }

    // ------------------------------------------------------------ social recovery

    function test_fourApproversWithHistoryRecoverAfter14Days() public {
        _request(a, newPhone);
        _approve4(a, newPhone);

        vm.warp(block.timestamp + 14 days - 1);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);

        vm.warp(block.timestamp + 1);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, newPhone);
        assertEq(id.idOf(alice), 0);
        assertEq(id.recovery(0).approvers.length, 4);
    }

    function test_threeApproversAreNotEnough() public {
        _request(a, newPhone);
        vm.prank(bob);
        id.approveRecovery(a, newPhone);
        vm.prank(carol);
        id.approveRecovery(a, newPhone);
        vm.prank(dave);
        id.approveRecovery(a, newPhone);

        vm.warp(block.timestamp + 60 days);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);
    }

    function test_approverNeedsSharedHistory() public {
        _request(a, newPhone);
        vm.prank(frank);
        vm.expectRevert(Identity.NoSharedHistory.selector);
        id.approveRecovery(a, newPhone);
    }

    function test_voucherCountsAsHistory() public {
        uint256 n = _candidate(newcomer);
        vm.prank(frank);
        id.vouch(n);
        assertTrue(id.sharesHistory(f, n));
    }

    function test_approversOnlyConfirmTheKeyThePersonMade() public {
        // Nobody can approve a key that wasn't requested from that key itself.
        vm.prank(bob);
        vm.expectRevert(Identity.NoRequest.selector);
        id.approveRecovery(a, makeAddr("bobsOtherKey"));
    }

    function test_cannotApproveTwice() public {
        _request(a, newPhone);
        vm.startPrank(bob);
        id.approveRecovery(a, newPhone);
        vm.expectRevert(Identity.AlreadyApproved.selector);
        id.approveRecovery(a, newPhone);
    }

    function test_ownerCanCancelDuringWait() public {
        _request(a, newPhone);
        _approve4(a, newPhone);

        vm.prank(alice);
        id.cancelRecovery();

        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, alice);
    }

    function test_requestRaisesAlertEvent() public {
        vm.expectEmit(true, false, false, true);
        emit Identity.RecoveryRequested(a, newPhone);
        _request(a, newPhone);
    }

    // ------------------------------------------------------------ plugin recovery

    function test_pluginRecoveryAlsoWaits14Days() public {
        _request(a, newPhone);
        vm.prank(eid);
        id.approveRecoveryByPlugin(a, newPhone);

        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);

        vm.warp(block.timestamp + 14 days);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, newPhone);
        assertEq(id.recovery(0).plugin, eid);
    }

    function test_onlyPluginsApproveAsPlugin() public {
        _request(a, newPhone);
        vm.prank(bob);
        vm.expectRevert(Identity.NotPlugin.selector);
        id.approveRecoveryByPlugin(a, newPhone);
    }

    // ------------------------------------------------------------ fraud

    function test_fraudRevokesApproversAndFreezesHijackedKey() public {
        address thief = makeAddr("thief");
        _request(a, thief);
        _approve4(a, thief);
        vm.warp(block.timestamp + 14 days);
        uint256 rid = id.completeRecovery(a, thief);

        vm.prank(admin);
        id.declareFraud(rid);

        assertFalse(id.person(b).member);
        assertFalse(id.person(c).member);
        assertFalse(id.person(d).member);
        assertFalse(id.person(e).member);
        assertTrue(id.frozen(a));

        // The thief can no longer act or block the real person's recovery.
        vm.prank(thief);
        vm.expectRevert(Identity.Frozen.selector);
        id.cancelRecovery();

        // The real Alice gets back in through a plugin.
        _request(a, newPhone);
        vm.prank(eid);
        id.approveRecoveryByPlugin(a, newPhone);
        vm.warp(block.timestamp + 14 days);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, newPhone);
        assertFalse(id.frozen(a));
    }

    function test_onlyAdminOrPluginDeclaresFraud() public {
        _request(a, newPhone);
        _approve4(a, newPhone);
        vm.warp(block.timestamp + 14 days);
        uint256 rid = id.completeRecovery(a, newPhone);

        vm.prank(frank);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.declareFraud(rid);
    }

    function test_coreTeamReinstatesFooledApprover() public {
        _fraudOnAlice();
        assertFalse(id.person(b).member);

        vm.prank(admin);
        id.reinstateMember(b);
        assertTrue(id.person(b).member);
        assertFalse(id.person(c).member);
    }

    function test_onlyRevokedPeopleCanBeReinstated() public {
        vm.prank(admin);
        vm.expectRevert(Identity.NotRevoked.selector);
        id.reinstateMember(f);
    }

    function test_coreTeamRestoresFrozenAccountAtOnce() public {
        _fraudOnAlice();
        _request(a, newPhone); // the real Alice, from her new phone

        vm.prank(admin);
        id.restoreAccount(a, newPhone);
        assertEq(id.person(a).key, newPhone);
        assertFalse(id.frozen(a));
    }

    function test_coreTeamOnlyRestoresToKeyThePersonMade() public {
        _fraudOnAlice();
        vm.prank(admin);
        vm.expectRevert(Identity.NoRequest.selector);
        id.restoreAccount(a, makeAddr("adminsChoice"));
    }

    function test_coreTeamOnlyRestoresFrozenAccounts() public {
        _request(a, newPhone);
        vm.prank(admin);
        vm.expectRevert(Identity.NotFrozen.selector);
        id.restoreAccount(a, newPhone);
    }

    function test_onlyCoreTeamUndoesFraudBlocks() public {
        _fraudOnAlice();
        _request(a, newPhone);
        vm.startPrank(frank);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.reinstateMember(b);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.restoreAccount(a, newPhone);
    }

    // ------------------------------------------------------------ helpers

    function _fraudOnAlice() internal returns (uint256 rid) {
        address thief = makeAddr("thief");
        _request(a, thief);
        _approve4(a, thief);
        vm.warp(block.timestamp + 14 days);
        rid = id.completeRecovery(a, thief);
        vm.prank(admin);
        id.declareFraud(rid);
    }

    function _candidate(address key) internal returns (uint256 n) {
        vm.prank(key);
        n = id.requestToJoin();
    }

    function _request(uint256 who, address key) internal {
        vm.prank(key);
        id.requestRecovery(who);
    }

    function _approve4(uint256 who, address key) internal {
        vm.prank(bob);
        id.approveRecovery(who, key);
        vm.prank(carol);
        id.approveRecovery(who, key);
        vm.prank(dave);
        id.approveRecovery(who, key);
        vm.prank(erin);
        id.approveRecovery(who, key);
    }
}
