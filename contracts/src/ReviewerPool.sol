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
///         - any 1 reviewer can pause an app at once, but the pause lapses after 72 hours unless
///           a second reviewer confirms it;
///         - closing an app for good takes 2 reviewers.
///
///         The core team chooses the reviewers for now. Each decision carries the fingerprint of a
///         written note (the review, or the reason to pause).
contract ReviewerPool {
    uint8 public constant APPROVALS_NEEDED = 2;
    uint64 public constant PAUSE_LAPSES_AFTER = 72 hours;

    Identity public immutable identity;
    ContributionLog public immutable log;

    mapping(address => bool) public isReviewer;
    uint256 public reviewerCount;

    /// @dev app => wanted status => round => reviewer => said yes
    mapping(uint256 => mapping(uint8 => mapping(uint256 => mapping(address => bool)))) private _said;
    mapping(uint256 => mapping(uint8 => uint8)) public votes; // app => wanted status => yeses this round
    mapping(uint256 => uint256) public round; // bumped on every decision about an app

    struct Pause {
        address by; // the reviewer who paused; zero when the pool hasn't paused the app
        uint64 at;
        bool confirmed; // a second reviewer agreed
    }

    mapping(uint256 => Pause) public pauses; // app => its pause by this pool

    event ReviewerSet(address indexed reviewer, bool allowed);
    event PauseConfirmed(uint256 indexed app, address indexed reviewer);
    event PauseLapsed(uint256 indexed app);
    event Reviewed(uint256 indexed app, ContributionLog.AppStatus status, address indexed reviewer, bytes32 note);

    error NotAdmin();
    error NotReviewer();
    error AlreadySaid();
    error NeedsNote();
    error NotLapsed();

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
        if (status == ContributionLog.AppStatus.Paused) {
            Pause storage p = pauses[app];
            if (p.by != address(0) && log.appStatus(app) == ContributionLog.AppStatus.Paused) {
                // Already paused by this pool: a second reviewer confirms it, so it no longer lapses.
                if (p.by == msg.sender || p.confirmed) revert AlreadySaid();
                p.confirmed = true;
                emit Reviewed(app, status, msg.sender, note);
                emit PauseConfirmed(app, msg.sender);
                return;
            }
            if (log.appStatus(app) != ContributionLog.AppStatus.Active) return; // nothing to pause
            pauses[app] = Pause(msg.sender, uint64(block.timestamp), false);
        }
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
            if (status != ContributionLog.AppStatus.Paused) delete pauses[app];
            log.setAppStatus(app, status);
        }
    }

    /// @notice Anyone can end a pause that no second reviewer confirmed within 72 hours.
    function lapsePause(uint256 app) external {
        Pause memory p = pauses[app];
        if (
            p.by == address(0) || p.confirmed || block.timestamp < p.at + PAUSE_LAPSES_AFTER
                || log.appStatus(app) != ContributionLog.AppStatus.Paused
        ) revert NotLapsed();
        delete pauses[app];
        round[app] += 1;
        emit PauseLapsed(app);
        log.setAppStatus(app, ContributionLog.AppStatus.Active);
    }
}
