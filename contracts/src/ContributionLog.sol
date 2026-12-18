// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Identity} from "./Identity.sol";
import {Circles} from "./Circles.sol";
import {RequestLog} from "./RequestLog.sol";

/// @title Society4 contribution log
/// @notice A record of who helped whom, built to scale to millions of people.
///
///         - Every entry belongs to a request: the person helped asked for it (alone or as a group),
///           or a rotation the circle agreed on asked for it. The request's fingerprint is part of
///           the entry, and the request log must prove that the person helped asked for it
///           (in a window that started before this entry's window ended). Help is only logged
///           between people of the same circle; anything else never counts.
///         - App servers collect entries off-chain and put one fingerprint (a Merkle root) per
///           time window on-chain. Each entry can later be proven against that fingerprint.
///         - The person who was helped has 7 days to object. Silence counts as yes.
///         - An objection needs a reason (its text stays off-chain; only its fingerprint is here).
///           One objection only puts the entry on hold. When a helper collects as many objections
///           in a circle as the app team's threshold, apps are told to start a circle conversation.
///           There is no automatic punishment.
///         - The objector can withdraw their objection, for example after talking it through.
///         - Or the circle talks it through, and the app writes down the outcome (its fingerprint):
///           the entry then counts, or it never counts. Either way the hold ends.
///         - Apps must be approved before they can log: by the reviewer pool (a system app where any
///           2 trusted reviewers approve and any 1 can pause), or by the core team while the pool has
///           no reviewers yet. A paused app can't log; entries of a closed app never count.
///         - Help you "gave" yourself never counts. Counting tools count one entry per helper,
///           person helped and request (countKey), however often it was logged.
contract ContributionLog {
    uint64 public constant OBJECTION_WINDOW = 7 days;
    uint32 public constant DEFAULT_CONVERSATION_THRESHOLD = 3;
    /// @notice The range an app team may choose for its threshold, so no app can switch the alarm off.
    uint32 public constant MIN_CONVERSATION_THRESHOLD = 2;
    uint32 public constant MAX_CONVERSATION_THRESHOLD = 5;

    enum AppStatus {
        Pending, // registered, waiting for review: can't log yet
        Active,
        Paused, // can't log until reviewers resume it; its earlier entries still count
        Closed // for good: none of its entries count
    }

    enum Status {
        Unknown, // not in this batch
        Waiting, // inside the 7-day window, no objection
        Confirmed, // window passed without an open objection
        OnHold, // someone objected
        NotInCircle, // helper or helped was never in this circle: never counts
        NoRequest, // the person helped is not proven to have asked: never counts
        Rejected, // the circle talked it through and decided it doesn't count
        SelfHelp, // helper and helped are the same person: never counts
        AppClosed // the app that logged it was closed for breaking the rules: never counts
    }

    /// @notice Where to find the request an entry answers: a request-log batch and the proof.
    struct RequestRef {
        uint256 batch;
        bytes32[] proof;
    }

    struct App {
        uint256 owner; // person id of the app team's lead
        address server; // the key the app server anchors with
        uint32 conversationThreshold;
        uint64 lastWindowEnd;
    }

    struct Batch {
        uint256 app;
        bytes32 root;
        uint64 windowStart;
        uint64 windowEnd;
        uint64 anchoredAt;
        uint32 entries;
    }

    /// @notice One entry: in `circle`, person `helper` helped person `helped`, answering `request`.
    ///         `request` and `details` are fingerprints of off-chain records.
    struct Entry {
        uint256 circle;
        uint256 helper;
        uint256 helped;
        bytes32 request;
        bytes32 details;
    }

    Identity public immutable identity;
    Circles public immutable circles;
    RequestLog public immutable requests;

    /// @notice Open only while the core team copies history over from the test network.
    bool public importOpen = true;
    uint256 public appCount;
    mapping(uint256 => App) private _apps;
    mapping(uint256 => AppStatus) public appStatus;
    /// @notice When an app was closed. Its entries from before still count; later ones never do.
    mapping(uint256 => uint64) public appClosedAt;
    /// @notice The reviewer pool: a system app that approves, pauses and closes apps.
    address public reviewerPool;

    uint256 public batchCount;
    mapping(uint256 => Batch) private _batches;

    mapping(bytes32 => bytes32) public objectionReason; // entry key => reason fingerprint (0 = none)
    mapping(uint256 => mapping(uint256 => mapping(uint256 => uint32))) public objectionCount; // app => circle => helper
    /// @notice Objections made per person, so a circle conversation can look at the objector's pattern too.
    mapping(uint256 => mapping(uint256 => mapping(uint256 => uint32))) public objectionsMade; // app => circle => objector
    mapping(bytes32 => bytes32) public rejectedBy; // entry key => outcome fingerprint of the conversation

    event ImportClosed();
    event AppRegistered(uint256 indexed app, uint256 indexed owner, address server);
    event AppUpdated(uint256 indexed app, address server, uint32 conversationThreshold);
    event AppStatusChanged(uint256 indexed app, AppStatus status);
    event AppTransferred(uint256 indexed app, uint256 indexed owner);
    event ReviewerPoolSet(address pool);
    event Anchored(
        uint256 indexed app, uint256 indexed batch, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries
    );
    event Objected(
        uint256 indexed batch, bytes32 indexed entry, uint256 indexed helper, uint256 circle, bytes32 reason
    );
    event ObjectionWithdrawn(uint256 indexed batch, bytes32 indexed entry);
    event ObjectionSettled(uint256 indexed batch, bytes32 indexed entry, bytes32 outcome, bool counts);
    event ConversationNeeded(uint256 indexed app, uint256 indexed circle, uint256 indexed helper, uint32 objections);

    error NotMember();
    error NotAdmin();
    error ImportClosedAlready();
    error NotAppOwner();
    error NotAppServer();
    error BadWindow();
    error EmptyBatch();
    error NotInBatch();
    error NotHelped();
    error WindowClosed();
    error NeedsReason();
    error AlreadyObjected();
    error NoObjection();
    error BadThreshold();
    error NotReviewer();
    error AppNotActive();
    error BadStatus();

    constructor(Identity identity_, Circles circles_, RequestLog requests_) {
        identity = identity_;
        circles = circles_;
        requests = requests_;
    }

    // ---------------------------------------------------------------- app teams

    /// @notice Register an app. You become its owner; `server` is the key your server anchors with.
    ///         It can log once the reviewers (or, until there are any, the core team) approved it.
    function registerApp(address server) external returns (uint256 app) {
        uint256 me = _member();
        app = ++appCount;
        _apps[app] =
            App({owner: me, server: server, conversationThreshold: DEFAULT_CONVERSATION_THRESHOLD, lastWindowEnd: 0});
        emit AppRegistered(app, me, server);
    }

    /// @notice Hand the app over to another member of its team.
    function transferApp(uint256 app, uint256 newOwner) external {
        if (_member() != _apps[app].owner) revert NotAppOwner();
        if (!identity.person(newOwner).member) revert NotMember();
        _apps[app].owner = newOwner;
        emit AppTransferred(app, newOwner);
    }

    /// @notice Core team: set the reviewer pool (a system app). Zero means the core team reviews.
    function setReviewerPool(address pool) external {
        if (msg.sender != identity.admin()) revert NotAdmin();
        reviewerPool = pool;
        emit ReviewerPoolSet(pool);
    }

    /// @notice Reviewer pool (or the core team): approve, pause, resume or close an app.
    ///         The core team can always pause, so a breach can be stopped at once.
    function setAppStatus(uint256 app, AppStatus status) external {
        bool core = msg.sender == identity.admin();
        if (msg.sender != reviewerPool && !(core && (reviewerPool == address(0) || status == AppStatus.Paused))) {
            revert NotReviewer();
        }
        if (app == 0 || app > appCount || status == AppStatus.Pending) revert BadStatus();
        if (appStatus[app] == AppStatus.Closed) revert BadStatus();
        appStatus[app] = status;
        if (status == AppStatus.Closed) appClosedAt[app] = uint64(block.timestamp);
        emit AppStatusChanged(app, status);
    }

    /// @notice Change the server key or how many objections start a circle conversation.
    function updateApp(uint256 app, address server, uint32 conversationThreshold) external {
        if (_member() != _apps[app].owner) revert NotAppOwner();
        if (conversationThreshold == 0) conversationThreshold = DEFAULT_CONVERSATION_THRESHOLD;
        if (conversationThreshold < MIN_CONVERSATION_THRESHOLD || conversationThreshold > MAX_CONVERSATION_THRESHOLD) {
            revert BadThreshold();
        }
        _apps[app].server = server;
        _apps[app].conversationThreshold = conversationThreshold;
        emit AppUpdated(app, server, conversationThreshold);
    }

    // ---------------------------------------------------------------- anchoring

    /// @notice Put one fingerprint on-chain for all entries an app collected in a time window.
    ///         Windows follow each other and can't overlap, so history can't be rewritten.
    function anchor(uint256 app, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries)
        external
        returns (uint256 batch)
    {
        App storage a = _apps[app];
        if (msg.sender != a.server || a.server == address(0)) revert NotAppServer();
        if (appStatus[app] != AppStatus.Active) revert AppNotActive();
        if (root == 0 || entries == 0) revert EmptyBatch();
        if (windowStart < a.lastWindowEnd || windowEnd <= windowStart || windowEnd > block.timestamp) {
            revert BadWindow();
        }
        a.lastWindowEnd = windowEnd;
        batch = ++batchCount;
        _batches[batch] = Batch({
            app: app,
            root: root,
            windowStart: windowStart,
            windowEnd: windowEnd,
            anchoredAt: uint64(block.timestamp),
            entries: entries
        });
        emit Anchored(app, batch, root, windowStart, windowEnd, entries);
    }

    // ---------------------------------------------------------------- objections

    /// @notice As the person who was helped, object to an entry within 7 days, with a reason.
    function object(uint256 batch, Entry calldata entry, bytes32[] calldata proof, bytes32 reason) external {
        if (reason == 0) revert NeedsReason();
        bytes32 key = _prove(batch, entry, proof);
        if (_member() != entry.helped) revert NotHelped();
        Batch storage b = _batches[batch];
        if (block.timestamp >= b.anchoredAt + OBJECTION_WINDOW) revert WindowClosed();
        if (objectionReason[key] != 0) revert AlreadyObjected();

        objectionReason[key] = reason;
        objectionsMade[b.app][entry.circle][entry.helped] += 1;
        uint32 count = ++objectionCount[b.app][entry.circle][entry.helper];
        emit Objected(batch, key, entry.helper, entry.circle, reason);

        uint32 threshold = _apps[b.app].conversationThreshold;
        if (count % threshold == 0) emit ConversationNeeded(b.app, entry.circle, entry.helper, count);
    }

    /// @notice Withdraw your objection, for example after talking it through.
    function withdrawObjection(uint256 batch, Entry calldata entry, bytes32[] calldata proof) external {
        bytes32 key = _prove(batch, entry, proof);
        if (_member() != entry.helped) revert NotHelped();
        if (objectionReason[key] == 0) revert NoObjection();
        delete objectionReason[key];
        objectionCount[_batches[batch].app][entry.circle][entry.helper] -= 1;
        objectionsMade[_batches[batch].app][entry.circle][entry.helped] -= 1;
        emit ObjectionWithdrawn(batch, key);
    }

    /// @notice After the circle talked it through, the app server writes down the outcome
    ///         (a fingerprint of the written outcome). The hold ends: the entry counts, or it never does.
    ///         The objection stays in the counts, so patterns remain visible.
    function settleObjection(
        uint256 batch,
        Entry calldata entry,
        bytes32[] calldata proof,
        bytes32 outcome,
        bool counts
    ) external {
        bytes32 key = _prove(batch, entry, proof);
        if (msg.sender != _apps[_batches[batch].app].server) revert NotAppServer();
        if (outcome == 0) revert NeedsReason();
        if (objectionReason[key] == 0) revert NoObjection();
        delete objectionReason[key];
        if (!counts) rejectedBy[key] = outcome;
        emit ObjectionSettled(batch, key, outcome, counts);
    }

    // ---------------------------------------------------------------- moving networks

    /// @notice Copy an app from the old network, keeping its number. Apps must come in order.
    function importApp(App calldata a) external returns (uint256 app) {
        _importer();
        app = ++appCount;
        _apps[app] = a;
        appStatus[app] = AppStatus.Active; // apps on the old network were already live
        emit AppRegistered(app, a.owner, a.server);
    }

    /// @notice Copy an app's status when it wasn't active (pending, paused or closed).
    function importAppStatus(uint256 app, AppStatus status) external {
        _importer();
        appStatus[app] = status;
        if (status == AppStatus.Closed) appClosedAt[app] = uint64(block.timestamp); // its old batches came before
        emit AppStatusChanged(app, status);
    }

    /// @notice Copy a batch fingerprint, with its original times, so the 7-day windows keep their meaning.
    function importBatch(Batch calldata b) external returns (uint256 batch) {
        _importer();
        if (b.app == 0 || b.app > appCount) revert NotAppServer();
        batch = ++batchCount;
        _batches[batch] = b;
        emit Anchored(b.app, batch, b.root, b.windowStart, b.windowEnd, b.entries);
    }

    /// @notice Copy an objection that was still standing.
    function importObjection(uint256 batch, bytes32 entry, uint256 circle, uint256 helper, bytes32 reason) external {
        _importer();
        if (reason == 0) revert NeedsReason();
        if (objectionReason[entry] != 0) revert AlreadyObjected();
        objectionReason[entry] = reason;
        objectionCount[_batches[batch].app][circle][helper] += 1;
        emit Objected(batch, entry, helper, circle, reason);
    }

    /// @notice Copy an entry that a circle conversation decided doesn't count.
    function importRejection(bytes32 entry, bytes32 outcome) external {
        _importer();
        if (outcome == 0) revert NeedsReason();
        rejectedBy[entry] = outcome;
    }

    /// @notice Close importing for good.
    function closeImport() external {
        _importer();
        importOpen = false;
        emit ImportClosed();
    }

    // ---------------------------------------------------------------- views

    /// @notice Where an entry stands. The same help logged twice (same countKey) shows Confirmed
    ///         twice here: anything that counts help must count each countKey once.
    function status(uint256 batch, Entry calldata entry, bytes32[] calldata proof, RequestRef calldata request)
        external
        view
        returns (Status)
    {
        Batch storage b = _batches[batch];
        if (b.root == 0 || !MerkleProof.verifyCalldata(proof, b.root, leaf(entry))) return Status.Unknown;
        // The helper can be a guest from outside the circle (a stand-in), but only for help logged
        // during their stay; the person helped is a member.
        bool helperIn = circles.wasMember(entry.circle, entry.helper)
            || circles.wasGuestAt(entry.circle, entry.helper, b.anchoredAt);
        if (!helperIn || !circles.wasMember(entry.circle, entry.helped)) {
            return Status.NotInCircle;
        }
        if (appStatus[b.app] == AppStatus.Closed && b.anchoredAt >= appClosedAt[b.app]) return Status.AppClosed;
        if (entry.helper == entry.helped) return Status.SelfHelp;
        if (!_asked(b, entry, request)) return Status.NoRequest;
        bytes32 key = entryKey(batch, entry);
        if (rejectedBy[key] != 0) return Status.Rejected;
        if (objectionReason[key] != 0) return Status.OnHold;
        if (block.timestamp < b.anchoredAt + OBJECTION_WINDOW) return Status.Waiting;
        return Status.Confirmed;
    }

    /// @notice The leaf an app server puts in its Merkle tree for an entry
    ///         (OpenZeppelin standard tree: double-hashed, so leaves can't pose as inner nodes).
    function leaf(Entry calldata entry) public pure returns (bytes32) {
        return keccak256(
            bytes.concat(keccak256(abi.encode(entry.circle, entry.helper, entry.helped, entry.request, entry.details)))
        );
    }

    /// @notice What counting tools count once: the same helper, person helped and request, whatever
    ///         the details or how many times an app logged it.
    function countKey(Entry calldata entry) public pure returns (bytes32) {
        return keccak256(abi.encode(entry.circle, entry.helper, entry.helped, entry.request));
    }

    function entryKey(uint256 batch, Entry calldata entry) public pure returns (bytes32) {
        return keccak256(abi.encode(batch, leaf(entry)));
    }

    function appInfo(uint256 id) external view returns (App memory) {
        return _apps[id];
    }

    function batchInfo(uint256 id) external view returns (Batch memory) {
        return _batches[id];
    }

    // ---------------------------------------------------------------- internal

    function _prove(uint256 batch, Entry calldata entry, bytes32[] calldata proof) private view returns (bytes32) {
        bytes32 root = _batches[batch].root;
        if (root == 0 || !MerkleProof.verifyCalldata(proof, root, leaf(entry))) revert NotInBatch();
        return entryKey(batch, entry);
    }

    function _asked(Batch storage b, Entry calldata entry, RequestRef calldata request) private view returns (bool) {
        if (!requests.contains(request.batch, entry.circle, entry.helped, entry.request, request.proof)) return false;
        // The request must have existed before the help was logged.
        return requests.batchInfo(request.batch).windowStart < b.windowEnd;
    }

    function _importer() private view {
        if (msg.sender != identity.admin()) revert NotAdmin();
        if (!importOpen) revert ImportClosedAlready();
    }

    function _member() private view returns (uint256 me) {
        me = identity.idOf(msg.sender);
        if (me == 0 || !identity.person(me).member || identity.frozen(me)) revert NotMember();
    }
}
