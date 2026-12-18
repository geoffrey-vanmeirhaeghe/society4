// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Identity} from "./Identity.sol";

/// @title Society4 request log
/// @notice Proof that help was asked for, before anyone can log that they gave it.
///
///         - Every contribution starts from a request: one person asks, several people ask together,
///           or a rotation the circle agreed on asks on their behalf.
///         - The shared request service (run by the core team) collects requests off-chain and puts
///           one fingerprint (a Merkle root) per time window on-chain, like the contribution log does.
///         - Each leaf says: "in `circle`, person `asker` asked for request `request`".
///           A group request has one leaf per person who asked.
///         - The contribution log only counts an entry when the person helped is proven to have asked.
contract RequestLog {
    struct Batch {
        bytes32 root;
        uint64 windowStart;
        uint64 windowEnd;
        uint64 anchoredAt;
        uint32 leaves;
    }

    Identity public immutable identity;
    /// @notice The key of the shared request service. Set by the Society4 admin (the core team).
    address public server;
    address public pendingServer;
    uint64 public pendingServerAt;
    uint64 public lastWindowEnd;
    /// @notice Open only while the core team copies history over from the test network.
    bool public importOpen = true;
    uint256 public batchCount;
    mapping(uint256 => Batch) private _batches;

    event ServerChanged(address server);
    event ServerProposed(address server, uint64 readyAt);
    event ImportClosed();
    event Anchored(uint256 indexed batch, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 leaves);

    error NotAdmin();
    error ImportClosedAlready();
    error NotServer();
    error BadWindow();
    error EmptyBatch();
    error NotWaiting();

    constructor(Identity identity_, address server_) {
        identity = identity_;
        server = server_;
        emit ServerChanged(server_);
    }

    /// @notice Propose moving the request service to a new key (for example a new server). It takes
    ///         over after Identity's 7-day public wait. Proposing the current key cancels.
    function setServer(address server_) external {
        if (msg.sender != identity.admin()) revert NotAdmin();
        pendingServer = server_;
        pendingServerAt = server_ == server ? 0 : uint64(block.timestamp) + identity.CHANGE_DELAY();
        emit ServerProposed(server_, pendingServerAt);
    }

    /// @notice After the wait, anyone can switch to the proposed key.
    function acceptServer() external {
        if (pendingServerAt == 0 || block.timestamp < pendingServerAt) revert NotWaiting();
        server = pendingServer;
        pendingServerAt = 0;
        emit ServerChanged(server);
    }

    /// @notice Put one fingerprint on-chain for all requests of a time window.
    ///         Windows follow each other and can't overlap, so no request can be slipped in afterwards.
    function anchor(bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 leaves)
        external
        returns (uint256 batch)
    {
        if (msg.sender != server || server == address(0)) revert NotServer();
        if (root == 0 || leaves == 0) revert EmptyBatch();
        if (windowStart < lastWindowEnd || windowEnd <= windowStart || windowEnd > block.timestamp) revert BadWindow();
        lastWindowEnd = windowEnd;
        batch = ++batchCount;
        _batches[batch] = Batch({
            root: root,
            windowStart: windowStart,
            windowEnd: windowEnd,
            anchoredAt: uint64(block.timestamp),
            leaves: leaves
        });
        emit Anchored(batch, root, windowStart, windowEnd, leaves);
    }

    /// @notice Copy a batch from the old network, with its original times. Batches must come in order.
    function importBatch(Batch calldata b) external returns (uint256 batch) {
        _importer();
        if (b.windowStart < lastWindowEnd || b.windowEnd <= b.windowStart) revert BadWindow();
        lastWindowEnd = b.windowEnd;
        batch = ++batchCount;
        _batches[batch] = b;
        emit Anchored(batch, b.root, b.windowStart, b.windowEnd, b.leaves);
    }

    /// @notice Close importing for good.
    function closeImport() external {
        _importer();
        importOpen = false;
        emit ImportClosed();
    }

    function _importer() private view {
        if (msg.sender != identity.admin()) revert NotAdmin();
        if (!importOpen) revert ImportClosedAlready();
    }

    /// @notice Did `asker` ask for `request` in `circle`, as recorded in `batch`?
    function contains(uint256 batch, uint256 circle, uint256 asker, bytes32 request, bytes32[] calldata proof)
        external
        view
        returns (bool)
    {
        bytes32 root = _batches[batch].root;
        return root != 0 && MerkleProof.verifyCalldata(proof, root, leaf(circle, asker, request));
    }

    /// @notice The leaf the request service puts in its tree (OpenZeppelin standard tree, double-hashed).
    function leaf(uint256 circle, uint256 asker, bytes32 request) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(circle, asker, request))));
    }

    function batchInfo(uint256 id) external view returns (Batch memory) {
        return _batches[id];
    }
}
