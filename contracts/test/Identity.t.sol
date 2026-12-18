// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Identity} from "../src/Identity.sol";

contract IdentityTest is Test {
    Identity id;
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
        vm.startPrank(admin);
        a = id.addFounder(alice);
        b = id.addFounder(bob);
        c = id.addFounder(carol);
        d = id.addFounder(dave);
        e = id.addFounder(erin);
        f = id.addFounder(frank);
        id.closeFounding();
        id.setPlugin(eid, true);
        vm.stopPrank();
        vm.warp(block.timestamp + 7 days);
        id.activatePlugin(eid);

        // Alice names bob, carol, dave and erin as her approvers, not frank.
        uint256[] memory list = new uint256[](4);
        (list[0], list[1], list[2], list[3]) = (b, c, d, e);
        vm.prank(alice);
        id.setApprovers(list);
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

    function test_newPluginWaits7DaysInPublic() public {
        address plugin = makeAddr("itsme");
        vm.prank(admin);
        id.setPlugin(plugin, true);
        vm.expectRevert(Identity.NotWaiting.selector);
        id.activatePlugin(plugin);
        assertFalse(id.isPlugin(plugin));
        vm.warp(block.timestamp + 7 days);
        id.activatePlugin(plugin);
        assertTrue(id.isPlugin(plugin));

        vm.prank(admin);
        id.setPlugin(plugin, false); // switching off is immediate
        assertFalse(id.isPlugin(plugin));
    }

    function test_newAdminWaits7Days() public {
        address safe = makeAddr("safe");
        vm.prank(admin);
        id.setAdmin(safe);
        vm.expectRevert(Identity.NotWaiting.selector);
        id.acceptAdmin();
        vm.warp(block.timestamp + 7 days);
        id.acceptAdmin();
        assertEq(id.admin(), safe);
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

    function test_keyChangeWaits14DaysAndCanBeCancelled() public {
        vm.prank(alice);
        id.requestKeyChange(newPhone);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeKeyChange(a);

        vm.prank(alice);
        id.cancelRecovery();
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(Identity.NotWaiting.selector);
        id.completeKeyChange(a);
        assertEq(id.person(a).key, alice);
    }

    function test_keyChangeKeepsIdentity() public {
        vm.prank(alice);
        id.requestKeyChange(newPhone);
        vm.warp(block.timestamp + 14 days);
        id.completeKeyChange(a);
        assertEq(id.idOf(newPhone), a);
        assertTrue(id.isMember(newPhone));
        assertFalse(id.isMember(alice));
    }

    function test_cannotTakeSomeoneElsesKey() public {
        vm.prank(alice);
        vm.expectRevert(Identity.KeyInUse.selector);
        id.requestKeyChange(bob);
    }

    function test_backupKeyRecoversAfter48Hours() public {
        address card = _backup(alice);
        vm.prank(card);
        id.startBackupRecovery(newPhone);

        vm.warp(block.timestamp + 48 hours - 1);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeBackupRecovery(a);
        vm.warp(block.timestamp + 1);
        id.completeBackupRecovery(a);
        assertEq(id.person(a).key, newPhone);
    }

    function test_ownerCancelsAStolenCard() public {
        address card = _backup(alice);
        vm.prank(card);
        id.startBackupRecovery(makeAddr("ex"));
        vm.prank(alice);
        id.cancelRecovery();
        vm.warp(block.timestamp + 48 hours);
        vm.expectRevert(Identity.NotWaiting.selector);
        id.completeBackupRecovery(a);
    }

    function test_strangerKeyIsNotABackup() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(Identity.UnknownKey.selector);
        id.startBackupRecovery(newPhone);
    }

    // ------------------------------------------------------------ named approvers

    function test_approversMustBeFourOrFiveOtherMembers() public {
        uint256[] memory three = new uint256[](3);
        (three[0], three[1], three[2]) = (b, c, d);
        vm.prank(bob);
        vm.expectRevert(Identity.BadApprovers.selector);
        id.setApprovers(three);

        uint256[] memory withSelf = new uint256[](4);
        (withSelf[0], withSelf[1], withSelf[2], withSelf[3]) = (b, c, d, a);
        vm.prank(alice);
        vm.expectRevert(Identity.BadApprovers.selector);
        id.setApprovers(withSelf);

        uint256[] memory twice = new uint256[](4);
        (twice[0], twice[1], twice[2], twice[3]) = (b, c, c, d);
        vm.prank(frank);
        vm.expectRevert(Identity.BadApprovers.selector);
        id.setApprovers(twice);
    }

    function test_changingApproversWaits14Days() public {
        uint256[] memory list = new uint256[](4);
        (list[0], list[1], list[2], list[3]) = (b, c, d, f);
        vm.prank(alice);
        id.setApprovers(list);
        assertEq(id.approversOf(a)[3], e); // the old list still counts

        _request(a, newPhone);
        vm.prank(frank);
        vm.expectRevert(Identity.NotNamedApprover.selector);
        id.approveRecovery(a, newPhone);

        vm.warp(block.timestamp + 14 days);
        assertEq(id.approversOf(a)[3], f);
        vm.prank(frank);
        id.approveRecovery(a, newPhone);
    }

    function test_ownerCancelsAnApproverChange() public {
        uint256[] memory list = new uint256[](4);
        (list[0], list[1], list[2], list[3]) = (b, c, d, f);
        vm.startPrank(alice);
        id.setApprovers(list);
        id.cancelRecovery();
        vm.stopPrank();
        vm.warp(block.timestamp + 14 days);
        assertEq(id.approversOf(a)[3], e);
    }

    // ------------------------------------------------------------ social recovery

    function test_fourNamedApproversRecoverAfter14Days() public {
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

    function test_onlyNamedApproversCanApprove() public {
        _request(a, newPhone);
        vm.prank(frank);
        vm.expectRevert(Identity.NotNamedApprover.selector);
        id.approveRecovery(a, newPhone);
    }

    function test_recoveryWipesTheOldBackupAndLocksIt() public {
        _backup(alice);
        _request(a, newPhone);
        _approve4(a, newPhone);
        vm.warp(block.timestamp + 14 days);
        id.completeRecovery(a, newPhone);
        assertEq(id.backupKeyOf(a), address(0));

        vm.prank(newPhone);
        vm.expectRevert(Identity.BackupLocked.selector);
        id.setBackupKey(makeAddr("newCard"));
        vm.warp(block.timestamp + 14 days);
        vm.prank(newPhone);
        id.setBackupKey(makeAddr("newCard"));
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

    function test_coreTeamIsTheLastResortAndAlsoWaits() public {
        _request(a, newPhone);
        vm.prank(bob);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.approveRecoveryByCore(a, newPhone);

        vm.prank(admin);
        id.approveRecoveryByCore(a, newPhone);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);
        vm.warp(block.timestamp + 14 days);
        id.completeRecovery(a, newPhone);
        assertEq(id.person(a).key, newPhone);
    }

    function test_ownerCancelsACoreRecovery() public {
        _request(a, newPhone);
        vm.prank(admin);
        id.approveRecoveryByCore(a, newPhone);
        vm.prank(alice);
        id.cancelRecovery();
        vm.warp(block.timestamp + 14 days);
        vm.expectRevert(Identity.RecoveryNotReady.selector);
        id.completeRecovery(a, newPhone);
    }

    function test_onlyPluginsApproveAsPlugin() public {
        _request(a, newPhone);
        vm.prank(bob);
        vm.expectRevert(Identity.NotPlugin.selector);
        id.approveRecoveryByPlugin(a, newPhone);
    }

    // ------------------------------------------------------------ fraud

    function test_fraudFreezesAndApproversAreJudgedOneByOne() public {
        address thief = makeAddr("thief");
        _request(a, thief);
        _approve4(a, thief);
        vm.warp(block.timestamp + 14 days);
        uint256 rid = id.completeRecovery(a, thief);

        vm.prank(admin);
        id.declareFraud(rid);
        assertTrue(id.frozen(a));
        assertTrue(id.person(b).member); // nobody loses membership before being heard

        vm.prank(admin);
        id.revokeApprover(rid, c);
        assertFalse(id.person(c).member);
        vm.prank(admin);
        vm.expectRevert(Identity.NotMember.selector);
        id.revokeApprover(rid, f); // frank wasn't an approver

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

    function test_hijackerCannotUndoFraudWithOwnBackup() public {
        address thief = makeAddr("thief");
        _request(a, thief);
        _approve4(a, thief);
        vm.warp(block.timestamp + 14 days);
        uint256 rid = id.completeRecovery(a, thief);
        vm.warp(block.timestamp + 14 days);
        address thiefCard = _backup(thief);

        vm.prank(admin);
        id.declareFraud(rid);
        vm.prank(thiefCard);
        vm.expectRevert(Identity.UnknownKey.selector); // the fraud ruling wiped it
        id.startBackupRecovery(makeAddr("thief2"));
        assertTrue(id.frozen(a));
    }

    function test_pluginOnlyRulesOnItsOwnRecoveries() public {
        _request(a, newPhone);
        _approve4(a, newPhone);
        vm.warp(block.timestamp + 14 days);
        uint256 rid = id.completeRecovery(a, newPhone);
        vm.prank(eid);
        vm.expectRevert(Identity.NotAdmin.selector);
        id.declareFraud(rid);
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
        uint256 rid = _fraudOnAlice();
        vm.startPrank(admin);
        id.revokeApprover(rid, b);
        id.revokeApprover(rid, c);
        vm.stopPrank();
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

    function _backup(address owner) internal returns (address card) {
        card = makeAddr(string.concat("card", vm.toString(owner)));
        vm.prank(owner);
        id.setBackupKey(card);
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
