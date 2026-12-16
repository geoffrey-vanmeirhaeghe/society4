// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

/// @title Society4 identity
/// @notice One record per person. A person is known by a stable id, not by a key,
///         so a lost key can be replaced without losing the person's history.
///         - Joining: anyone can ask to join; two members must vouch for them.
///         - Recovery: a member names 4 or 5 guardians. If 4 of them approve a new key,
///           the key is replaced after a waiting period, during which the person can cancel.
///         No personal data is stored here: only ids, keys and timestamps.
contract Identity {
    // ---------------------------------------------------------------- rules (stage 1)

    uint8 public constant VOUCHES_TO_JOIN = 2;
    uint8 public constant MIN_GUARDIANS = 4;
    uint8 public constant MAX_GUARDIANS = 5;
    uint8 public constant RECOVERY_APPROVALS = 4;
    uint64 public constant RECOVERY_DELAY = 3 days;

    // ---------------------------------------------------------------- state

    struct Person {
        address key; // the hidden wallet key that acts for this person
        bool member; // true once vouched in (or added as a founder)
        uint64 joinedAt; // when they became a member
        uint8 vouches; // vouches received while still a candidate
    }

    struct Recovery {
        address newKey;
        uint8 approvals;
        uint64 readyAt; // 0 until enough guardians approved
    }

    /// @notice Who may add founding members. Set to zero when founding closes.
    address public founder;

    uint256 public personCount;
    mapping(uint256 => Person) private _persons;
    mapping(address => uint256) public idOf; // key => person id (0 = unknown)
    mapping(uint256 => mapping(uint256 => bool)) public hasVouched; // candidate => voucher => vouched

    mapping(uint256 => uint256[]) private _guardians;
    mapping(uint256 => mapping(uint256 => bool)) public isGuardian; // person => guardian => bool

    /// @dev Bumped whenever a recovery is cancelled, completed or the guardians change.
    ///      Approvals from older rounds no longer count.
    mapping(uint256 => uint256) public recoveryRound;
    mapping(uint256 => mapping(uint256 => Recovery)) private _recoveries; // person => round => recovery
    mapping(uint256 => mapping(uint256 => mapping(uint256 => bool))) private _approved; // person => round => guardian

    // ---------------------------------------------------------------- events

    event JoinRequested(uint256 indexed id, address key);
    event Vouched(uint256 indexed candidate, uint256 indexed voucher);
    event MemberJoined(uint256 indexed id);
    event FoundingClosed();
    event GuardiansSet(uint256 indexed id, uint256[] guardians);
    event KeyChanged(uint256 indexed id, address oldKey, address newKey);
    event RecoveryApproved(uint256 indexed id, uint256 indexed guardian, address newKey, uint8 approvals);
    event RecoveryReady(uint256 indexed id, address newKey, uint64 readyAt);
    event RecoveryCancelled(uint256 indexed id);

    // ---------------------------------------------------------------- errors

    error NotFounder();
    error KeyInUse();
    error ZeroKey();
    error UnknownKey();
    error NotMember();
    error NotCandidate();
    error AlreadyVouched();
    error BadGuardianCount();
    error BadGuardian(uint256 guardian);
    error NotGuardian();
    error AlreadyApproved();
    error DifferentRecoveryInProgress();
    error RecoveryNotReady();

    constructor(address founder_) {
        founder = founder_;
    }

    // ---------------------------------------------------------------- founding

    /// @notice Add a founding member without vouches. Only possible until founding closes.
    function addFounder(address key) external returns (uint256 id) {
        if (msg.sender != founder) revert NotFounder();
        id = _create(key);
        _makeMember(id);
    }

    /// @notice Close founding for good. From now on, everyone joins by vouching.
    function closeFounding() external {
        if (msg.sender != founder) revert NotFounder();
        founder = address(0);
        emit FoundingClosed();
    }

    // ---------------------------------------------------------------- joining

    /// @notice Ask to join with the caller's key.
    function requestToJoin() external returns (uint256 id) {
        id = _create(msg.sender);
        emit JoinRequested(id, msg.sender);
    }

    /// @notice Vouch for a candidate. The second vouch makes them a member.
    function vouch(uint256 candidate) external {
        uint256 voucher = _memberOf(msg.sender);
        Person storage c = _persons[candidate];
        if (c.key == address(0) || c.member) revert NotCandidate();
        if (hasVouched[candidate][voucher]) revert AlreadyVouched();

        hasVouched[candidate][voucher] = true;
        c.vouches += 1;
        emit Vouched(candidate, voucher);

        if (c.vouches >= VOUCHES_TO_JOIN) _makeMember(candidate);
    }

    // ---------------------------------------------------------------- keys and guardians

    /// @notice Replace your own key, for example when moving to a new phone.
    function changeKey(address newKey) external {
        uint256 id = _idOf(msg.sender);
        _setKey(id, newKey);
    }

    /// @notice Name 4 or 5 guardians. They must be members and cannot include yourself.
    ///         Any recovery in progress is cancelled.
    function setGuardians(uint256[] calldata guardians) external {
        uint256 id = _memberOf(msg.sender);
        if (guardians.length < MIN_GUARDIANS || guardians.length > MAX_GUARDIANS) revert BadGuardianCount();

        uint256[] storage old = _guardians[id];
        for (uint256 i = 0; i < old.length; i++) {
            isGuardian[id][old[i]] = false;
        }
        delete _guardians[id];

        for (uint256 i = 0; i < guardians.length; i++) {
            uint256 g = guardians[i];
            if (g == id || !_persons[g].member || isGuardian[id][g]) revert BadGuardian(g);
            isGuardian[id][g] = true;
            _guardians[id].push(g);
        }

        _newRecoveryRound(id);
        emit GuardiansSet(id, guardians);
    }

    // ---------------------------------------------------------------- recovery

    /// @notice As a guardian, approve giving `id` a new key. All guardians must approve the same key.
    function approveRecovery(uint256 id, address newKey) external {
        uint256 guardian = _memberOf(msg.sender);
        if (!isGuardian[id][guardian]) revert NotGuardian();
        if (newKey == address(0)) revert ZeroKey();
        if (idOf[newKey] != 0) revert KeyInUse();

        uint256 round = recoveryRound[id];
        Recovery storage r = _recoveries[id][round];
        if (r.approvals == 0) r.newKey = newKey;
        else if (r.newKey != newKey) revert DifferentRecoveryInProgress();
        if (_approved[id][round][guardian]) revert AlreadyApproved();

        _approved[id][round][guardian] = true;
        r.approvals += 1;
        emit RecoveryApproved(id, guardian, newKey, r.approvals);

        if (r.approvals == RECOVERY_APPROVALS) {
            r.readyAt = uint64(block.timestamp) + RECOVERY_DELAY;
            emit RecoveryReady(id, newKey, r.readyAt);
        }
    }

    /// @notice After the waiting period, anyone can complete the recovery.
    function completeRecovery(uint256 id) external {
        Recovery storage r = _recoveries[id][recoveryRound[id]];
        if (r.readyAt == 0 || block.timestamp < r.readyAt) revert RecoveryNotReady();
        address newKey = r.newKey;
        _newRecoveryRound(id);
        _setKey(id, newKey);
    }

    /// @notice If you still have your key, stop a recovery you did not ask for.
    function cancelRecovery() external {
        uint256 id = _idOf(msg.sender);
        _newRecoveryRound(id);
        emit RecoveryCancelled(id);
    }

    // ---------------------------------------------------------------- views

    function person(uint256 id) external view returns (Person memory) {
        return _persons[id];
    }

    function guardiansOf(uint256 id) external view returns (uint256[] memory) {
        return _guardians[id];
    }

    function pendingRecovery(uint256 id) external view returns (Recovery memory) {
        return _recoveries[id][recoveryRound[id]];
    }

    function isMember(address key) external view returns (bool) {
        return _persons[idOf[key]].member;
    }

    // ---------------------------------------------------------------- internal

    function _create(address key) private returns (uint256 id) {
        if (key == address(0)) revert ZeroKey();
        if (idOf[key] != 0) revert KeyInUse();
        id = ++personCount;
        _persons[id].key = key;
        idOf[key] = id;
    }

    function _makeMember(uint256 id) private {
        Person storage p = _persons[id];
        p.member = true;
        p.joinedAt = uint64(block.timestamp);
        emit MemberJoined(id);
    }

    function _setKey(uint256 id, address newKey) private {
        if (newKey == address(0)) revert ZeroKey();
        if (idOf[newKey] != 0) revert KeyInUse();
        address oldKey = _persons[id].key;
        delete idOf[oldKey];
        idOf[newKey] = id;
        _persons[id].key = newKey;
        emit KeyChanged(id, oldKey, newKey);
    }

    function _newRecoveryRound(uint256 id) private {
        recoveryRound[id] += 1;
    }

    function _idOf(address key) private view returns (uint256 id) {
        id = idOf[key];
        if (id == 0) revert UnknownKey();
    }

    function _memberOf(address key) private view returns (uint256 id) {
        id = _idOf(key);
        if (!_persons[id].member) revert NotMember();
    }
}
