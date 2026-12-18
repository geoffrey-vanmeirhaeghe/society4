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
contract ContributionLog {
    uint64 public constant OBJECTION_WINDOW = 7 days;
    uint32 public constant DEFAULT_CONVERSATION_THRESHOLD = 3;

    enum Status {
        Unknown, // not in this batch
        Waiting, // inside the 7-day window, no objection
        Confirmed, // window passed without an open objection
        OnHold, // someone objected
        NotInCircle, // helper or helped was never in this circle: never counts
        NoRequest // the person helped is not proven to have asked: never counts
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

    uint256 public batchCount;
    mapping(uint256 => Batch) private _batches;

    mapping(bytes32 => bytes32) public objectionReason; // entry key => reason fingerprint (0 = none)
    mapping(uint256 => mapping(uint256 => mapping(uint256 => uint32))) public objectionCount; // app => circle => helper

    event ImportClosed();
    event AppRegistered(uint256 indexed app, uint256 indexed owner, address server);
    event AppUpdated(uint256 indexed app, address server, uint32 conversationThreshold);
    event Anchored(
        uint256 indexed app, uint256 indexed batch, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries
    );
    event Objected(
        uint256 indexed batch, bytes32 indexed entry, uint256 indexed helper, uint256 circle, bytes32 reason
    );
    event ObjectionWithdrawn(uint256 indexed batch, bytes32 indexed entry);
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

    constructor(Identity identity_, Circles circles_, RequestLog requests_) {
        identity = identity_;
        circles = circles_;
        requests = requests_;
    }

    // ---------------------------------------------------------------- app teams

    /// @notice Register an app. You become its owner; `server` is the key your server anchors with.
    function registerApp(address server) external returns (uint256 app) {
        uint256 me = _member();
        app = ++appCount;
        _apps[app] =
            App({owner: me, server: server, conversationThreshold: DEFAULT_CONVERSATION_THRESHOLD, lastWindowEnd: 0});
        emit AppRegistered(app, me, server);
    }

    /// @notice Change the server key or how many objections start a circle conversation.
    function updateApp(uint256 app, address server, uint32 conversationThreshold) external {
        if (_member() != _apps[app].owner) revert NotAppOwner();
        if (conversationThreshold == 0) conversationThreshold = DEFAULT_CONVERSATION_THRESHOLD;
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
        emit ObjectionWithdrawn(batch, key);
    }

    // ---------------------------------------------------------------- moving networks

    /// @notice Copy an app from the old network, keeping its number. Apps must come in order.
    function importApp(App calldata a) external returns (uint256 app) {
        _importer();
        app = ++appCount;
        _apps[app] = a;
        emit AppRegistered(app, a.owner, a.server);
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

    /// @notice Close importing for good.
    function closeImport() external {
        _importer();
        importOpen = false;
        emit ImportClosed();
    }

    // ---------------------------------------------------------------- views

    /// @notice Where an entry stands.
    function status(uint256 batch, Entry calldata entry, bytes32[] calldata proof, RequestRef calldata request)
        external
        view
        returns (Status)
    {
        Batch storage b = _batches[batch];
        if (b.root == 0 || !MerkleProof.verifyCalldata(proof, b.root, leaf(entry))) return Status.Unknown;
        // The helper can be a guest from outside the circle (a stand-in); the person helped is a member.
        bool helperIn = circles.wasMember(entry.circle, entry.helper) || circles.wasGuest(entry.circle, entry.helper);
        if (!helperIn || !circles.wasMember(entry.circle, entry.helped)) {
            return Status.NotInCircle;
        }
        if (!_asked(b, entry, request)) return Status.NoRequest;
        if (objectionReason[entryKey(batch, entry)] != 0) return Status.OnHold;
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
