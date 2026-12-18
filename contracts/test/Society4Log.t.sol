// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Society4Log} from "../src/Society4Log.sol";

contract Society4LogTest is Test {
    Society4Log s4;
    address admin = address(0xA11CE);
    address writer = address(0xB0B);

    function setUp() public {
        vm.warp(1_800_000_000);
        s4 = new Society4Log(admin, writer);
        vm.startPrank(writer);
        s4.registerApp(1, keccak256("daycare"));
        s4.registerApp(2, keccak256("food"));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- helpers

    function _ids(uint64 a) private pure returns (uint64[] memory r) {
        r = new uint64[](1);
        r[0] = a;
    }

    function _ids(uint64 a, uint64 b) private pure returns (uint64[] memory r) {
        r = new uint64[](2);
        r[0] = a;
        r[1] = b;
    }

    function _shares(uint16 a) private pure returns (uint16[] memory r) {
        r = new uint16[](1);
        r[0] = a;
    }

    function _shares(uint16 a, uint16 b) private pure returns (uint16[] memory r) {
        r = new uint16[](2);
        r[0] = a;
        r[1] = b;
    }

    function _circle(uint64 app, uint64 circle) private pure returns (Society4Log.CircleUpdate[] memory c) {
        c = new Society4Log.CircleUpdate[](1);
        c[0] = Society4Log.CircleUpdate(app, circle, keccak256("agreement"), _ids(10, 11), _ids(20));
    }

    function _help(uint64 app, uint64 circle) private pure returns (Society4Log.Contribution[] memory k) {
        k = new Society4Log.Contribution[](1);
        k[0] = Society4Log.Contribution(app, circle, 1, keccak256("ref"), _ids(10), _ids(11, 20), _shares(5000, 5000));
    }

    function _none() private pure returns (Society4Log.Contribution[] memory) {
        return new Society4Log.Contribution[](0);
    }

    function _noCircles() private pure returns (Society4Log.CircleUpdate[] memory) {
        return new Society4Log.CircleUpdate[](0);
    }

    function _write(uint64 start, uint64 end, Society4Log.CircleUpdate[] memory c, Society4Log.Contribution[] memory k)
        private
        returns (uint64)
    {
        vm.prank(writer);
        return s4.writeBatch(start, end, c, k);
    }

    // ------------------------------------------------------------------ tests

    function test_writesCirclesAndHelp() public {
        uint64 t = uint64(block.timestamp);
        vm.expectEmit(true, true, true, true);
        emit Society4Log.Contributed(1, 1, 7, 1, keccak256("ref"), _ids(10), _ids(11, 20), _shares(5000, 5000));
        uint64 batch = _write(t - 3600, t, _circle(1, 7), _help(1, 7));
        assertEq(batch, 1);
        assertEq(s4.circleApp(7), 1);
        assertEq(s4.lastWindowEnd(), t);
    }

    function test_onlyWriterWrites() public {
        uint64 t = uint64(block.timestamp);
        vm.expectRevert(Society4Log.NotWriter.selector);
        s4.writeBatch(t - 1, t, _circle(1, 7), _none());
        vm.expectRevert(Society4Log.NotWriter.selector);
        s4.registerApp(3, 0);
    }

    function test_appCanOnlyUseItsOwnCircles() public {
        uint64 t = uint64(block.timestamp);
        _write(t - 100, t - 50, _circle(1, 7), _none());
        vm.expectRevert(abi.encodeWithSelector(Society4Log.NotYourCircle.selector, 7));
        _write(t - 50, t, _circle(2, 7), _none());
        vm.expectRevert(abi.encodeWithSelector(Society4Log.NotYourCircle.selector, 7));
        _write(t - 50, t, _noCircles(), _help(2, 7));
        vm.expectRevert(abi.encodeWithSelector(Society4Log.NotYourCircle.selector, 8));
        _write(t - 50, t, _noCircles(), _help(1, 8)); // help in a circle that was never made
    }

    function test_windowsFollowEachOther() public {
        uint64 t = uint64(block.timestamp);
        _write(t - 100, t - 50, _circle(1, 7), _none());
        vm.expectRevert(Society4Log.BadWindow.selector);
        _write(t - 60, t, _noCircles(), _none()); // overlaps
        vm.expectRevert(Society4Log.BadWindow.selector);
        _write(t - 40, t, _noCircles(), _none()); // leaves a gap
        vm.expectRevert(Society4Log.BadWindow.selector);
        _write(t - 50, t + 1, _noCircles(), _none()); // ends in the future
        vm.expectRevert(Society4Log.BadWindow.selector);
        _write(t - 50, t - 50, _noCircles(), _none()); // empty window
        assertEq(_write(t - 50, t, _noCircles(), _none()), 2);
    }

    function test_splitMustAddUp() public {
        uint64 t = uint64(block.timestamp);
        Society4Log.Contribution[] memory k = _help(1, 7);
        k[0].split = _shares(5000, 4000);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.BadContribution.selector, 0));
        _write(t - 1, t, _circle(1, 7), k);

        k[0].split = _shares(10_000);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.BadContribution.selector, 0));
        _write(t - 1, t, _circle(1, 7), k);

        k = _help(1, 7);
        k[0].requestors = new uint64[](0);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.BadContribution.selector, 0));
        _write(t - 1, t, _circle(1, 7), k);
    }

    function test_pausedAppCantWrite() public {
        uint64 t = uint64(block.timestamp);
        vm.prank(admin);
        s4.setPaused(1, true);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.AppIsPaused.selector, 1));
        _write(t - 1, t, _circle(1, 7), _none());

        vm.prank(writer); // the backbone's admin page resumes it
        s4.setPaused(1, false);
        _write(t - 1, t, _circle(1, 7), _none());
    }

    function test_onlyAdminOrWriterPause() public {
        vm.expectRevert(Society4Log.NotAdmin.selector);
        s4.setPaused(1, true);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.UnknownApp.selector, 9));
        s4.setPaused(9, true);
    }

    function test_unknownAppCantWrite() public {
        uint64 t = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.UnknownApp.selector, 9));
        _write(t - 1, t, _circle(9, 7), _none());
    }

    function test_appRegisteredOnce() public {
        vm.startPrank(writer);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.AlreadyRegistered.selector, 1));
        s4.registerApp(1, 0);
        vm.expectRevert(abi.encodeWithSelector(Society4Log.AlreadyRegistered.selector, 0));
        s4.registerApp(0, 0);
        vm.stopPrank();
    }

    function test_adminHandover() public {
        address next = address(0xC0FFEE);
        vm.prank(admin);
        s4.proposeAdmin(next);
        vm.expectRevert(Society4Log.NotAdmin.selector);
        s4.acceptAdmin();
        vm.prank(next);
        s4.acceptAdmin();
        assertEq(s4.admin(), next);

        vm.prank(admin);
        vm.expectRevert(Society4Log.NotAdmin.selector);
        s4.setWriter(address(1));
        vm.prank(next);
        s4.setWriter(address(1));
        assertEq(s4.writer(), address(1));
    }
}
