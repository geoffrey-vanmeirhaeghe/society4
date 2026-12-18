// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

/// @title Society4 log
/// @notice The public record of phase 1: which apps exist, who is in which circle, and who helped whom.
///
///         - People appear only as Society4 numbers. Names, email and the details of the help stay
///           off-chain, in the apps and the backbone.
///         - Only the backbone writes here (the writer). Apps send their circle updates and
///           contribution objects to the backbone, which checks them and writes one batch per window.
///         - Each circle belongs to the app that made it. Only that app can update it or log help in it.
///         - A paused app can't write. Its earlier objects stop counting while it is paused.
///         - The admin (the core team) chooses the writer and can pause apps. Changes take effect at once.
///         - Everything is in events: cheap to write, and readable by anyone forever.
contract Society4Log {
    /// @notice A split is given in parts of 10,000 (so 2,500 is a quarter).
    uint16 public constant WHOLE = 10_000;

    struct CircleUpdate {
        uint64 app;
        uint64 circle;
        bytes32 agreement; // fingerprint of the agreement text
        uint64[] members;
        uint64[] guests; // stand-ins from outside the circle
    }

    struct Contribution {
        uint64 app;
        uint64 circle;
        uint64 at; // when the help happened (unix seconds)
        bytes32 ref; // the app's fingerprint of the details, so the app can prove them later
        uint64[] requestors;
        uint64[] contributors;
        uint16[] split; // one share per contributor, adding up to WHOLE
    }

    address public admin;
    address public pendingAdmin;
    address public writer;

    mapping(uint64 app => bool) public registered;
    mapping(uint64 app => bool) public paused;
    mapping(uint64 circle => uint64 app) public circleApp;

    uint64 public batchCount;
    uint64 public lastWindowEnd;

    event AdminProposed(address admin);
    event AdminChanged(address admin);
    event WriterChanged(address writer);
    event AppRegistered(uint64 indexed app, bytes32 info);
    event AppPaused(uint64 indexed app, bool paused);
    event CircleUpdated(
        uint64 indexed batch,
        uint64 indexed app,
        uint64 indexed circle,
        bytes32 agreement,
        uint64[] members,
        uint64[] guests
    );
    event Contributed(
        uint64 indexed batch,
        uint64 indexed app,
        uint64 indexed circle,
        uint64 at,
        bytes32 ref,
        uint64[] requestors,
        uint64[] contributors,
        uint16[] split
    );
    event BatchWritten(
        uint64 indexed batch, uint64 windowStart, uint64 windowEnd, uint32 circles, uint32 contributions
    );

    error NotAdmin();
    error NotWriter();
    error BadWindow();
    error AlreadyRegistered(uint64 app);
    error UnknownApp(uint64 app);
    error AppIsPaused(uint64 app);
    error NotYourCircle(uint64 circle);
    error BadContribution(uint256 index);

    constructor(address admin_, address writer_) {
        admin = admin_;
        writer = writer_;
        emit AdminChanged(admin_);
        emit WriterChanged(writer_);
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyWriter() {
        if (msg.sender != writer) revert NotWriter();
        _;
    }

    // ------------------------------------------------------------------------------------ admin

    /// @notice A new admin must accept, so a typo can't lock the core team out.
    function proposeAdmin(address next) external onlyAdmin {
        pendingAdmin = next;
        emit AdminProposed(next);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert NotAdmin();
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminChanged(msg.sender);
    }

    function setWriter(address next) external onlyAdmin {
        writer = next;
        emit WriterChanged(next);
    }

    /// @notice Pause or resume an app. The admin can do this directly; the writer does it for the
    ///         backbone's admin page.
    function setPaused(uint64 app, bool value) external {
        if (msg.sender != admin && msg.sender != writer) revert NotAdmin();
        if (!registered[app]) revert UnknownApp(app);
        paused[app] = value;
        emit AppPaused(app, value);
    }

    // ----------------------------------------------------------------------------------- writer

    /// @notice Records a new app. `info` is the fingerprint of its name, team and code link.
    function registerApp(uint64 app, bytes32 info) external onlyWriter {
        if (app == 0 || registered[app]) revert AlreadyRegistered(app);
        registered[app] = true;
        emit AppRegistered(app, info);
    }

    /// @notice Writes one batch. Windows follow each other without gaps or overlap, and never end in
    ///         the future, so nothing can be slipped in afterwards.
    function writeBatch(
        uint64 windowStart,
        uint64 windowEnd,
        CircleUpdate[] calldata circles,
        Contribution[] calldata contributions
    ) external onlyWriter returns (uint64 batch) {
        if (windowEnd <= windowStart || windowEnd > block.timestamp) {
            revert BadWindow();
        }
        if (lastWindowEnd != 0 && windowStart != lastWindowEnd) revert BadWindow();
        lastWindowEnd = windowEnd;
        batch = ++batchCount;

        for (uint256 i; i < circles.length; i++) {
            CircleUpdate calldata c = circles[i];
            _active(c.app);
            uint64 owner = circleApp[c.circle];
            if (owner == 0) circleApp[c.circle] = c.app;
            else if (owner != c.app) revert NotYourCircle(c.circle);
            emit CircleUpdated(batch, c.app, c.circle, c.agreement, c.members, c.guests);
        }

        for (uint256 i; i < contributions.length; i++) {
            Contribution calldata k = contributions[i];
            _active(k.app);
            if (circleApp[k.circle] != k.app) revert NotYourCircle(k.circle);
            if (k.requestors.length == 0 || k.contributors.length == 0) revert BadContribution(i);
            if (k.split.length != k.contributors.length) revert BadContribution(i);
            uint256 sum;
            for (uint256 j; j < k.split.length; j++) {
                sum += k.split[j];
            }
            if (sum != WHOLE) revert BadContribution(i);
            emit Contributed(batch, k.app, k.circle, k.at, k.ref, k.requestors, k.contributors, k.split);
        }

        emit BatchWritten(batch, windowStart, windowEnd, uint32(circles.length), uint32(contributions.length));
    }

    function _active(uint64 app) private view {
        if (!registered[app]) revert UnknownApp(app);
        if (paused[app]) revert AppIsPaused(app);
    }
}
