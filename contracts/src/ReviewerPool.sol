// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Identity} from "./Identity.sol";
import {ContributionLog} from "./ContributionLog.sol";

/// @title Society4 reviewer pool (a system app)
/// @notice Decides which apps may log help, so no malicious app gets in without the core team
///         becoming a bottleneck. Automatic checks come first, off-chain (open source and public code,
///         a build that matches it, limited permissions); then people review:
///
///         - any 2 trusted reviewers approve an app, or resume a paused one;
///         - any 1 reviewer can pause an app at once;
///         - closing an app for good takes 2 reviewers.
///
///         The core team chooses the reviewers for now. Each decision carries the fingerprint of a
///         written note (the review, or the reason to pause).
contract ReviewerPool {
    uint8 public constant APPROVALS_NEEDED = 2;

    Identity public immutable identity;
    ContributionLog public immutable log;

    mapping(address => bool) public isReviewer;
    uint256 public reviewerCount;

    /// @dev app => wanted status => round => reviewer => said yes
    mapping(uint256 => mapping(uint8 => mapping(uint256 => mapping(address => bool)))) private _said;
    mapping(uint256 => mapping(uint8 => uint8)) public votes; // app => wanted status => yeses this round
    mapping(uint256 => uint256) public round; // bumped on every decision about an app

    event ReviewerSet(address indexed reviewer, bool allowed);
    event Reviewed(uint256 indexed app, ContributionLog.AppStatus status, address indexed reviewer, bytes32 note);

    error NotAdmin();
    error NotReviewer();
    error AlreadySaid();
    error NeedsNote();

    constructor(Identity identity_, ContributionLog log_) {
        identity = identity_;
        log = log_;
    }

    function setReviewer(address reviewer, bool allowed) external {
        if (msg.sender != identity.admin()) revert NotAdmin();
        if (isReviewer[reviewer] == allowed) return;
        isReviewer[reviewer] = allowed;
        if (allowed) reviewerCount += 1;
        else reviewerCount -= 1;
        emit ReviewerSet(reviewer, allowed);
    }

    /// @notice Say what should happen to an app (Active, Paused or Closed), with a note's fingerprint.
    ///         Pausing takes effect at once; the rest once 2 reviewers said the same.
    function review(uint256 app, ContributionLog.AppStatus status, bytes32 note) external {
        if (!isReviewer[msg.sender]) revert NotReviewer();
        if (note == 0) revert NeedsNote();
        uint8 s = uint8(status);
        uint256 r = round[app];
        if (_said[app][s][r][msg.sender]) revert AlreadySaid();
        _said[app][s][r][msg.sender] = true;
        emit Reviewed(app, status, msg.sender, note);

        uint8 n = ++votes[app][s];
        if (status == ContributionLog.AppStatus.Paused || n >= APPROVALS_NEEDED) {
            round[app] = r + 1;
            delete votes[app][uint8(ContributionLog.AppStatus.Active)];
            delete votes[app][uint8(ContributionLog.AppStatus.Paused)];
            delete votes[app][uint8(ContributionLog.AppStatus.Closed)];
            log.setAppStatus(app, status);
        }
    }
}
