// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {IHistory} from "./IHistory.sol";

/// @title Society4 identity
/// @notice One record per person. A person is known by a stable id, not by a key,
///         so a lost key can be replaced without losing the person's history.
///
///         Joining: two members vouch, or an approved identity plugin (e.g. eID) admits you.
///
///         Getting back in after losing your key, in order of preference:
///         1. Your own backup key (a printed recovery card or a second device). Works at once.
///         2. An identity plugin (e.g. eID) confirms it's you. 14-day wait.
///         3. Last resort: 4 members who share real history with you confirm it's you. 14-day wait.
///         You always create the new key yourself; nobody else ever holds or picks it.
///         During the wait, your old key can cancel.
///
///         Approvals are recorded. If a recovery is later declared fraud, its approvers lose
///         their membership and the hijacked key is frozen until the real person recovers again.
///
///         No personal data is stored here: only ids, keys and timestamps.
contract Identity {
    // ---------------------------------------------------------------- rules (stage 1)

    uint8 public constant VOUCHES_TO_JOIN = 2;
    uint8 public constant RECOVERY_APPROVALS = 4;
    uint64 public constant RECOVERY_DELAY = 14 days;

    // ---------------------------------------------------------------- state

    struct Person {
        address key; // the hidden wallet key that acts for this person
        bool member; // true once vouched in, admitted by a plugin, or added as a founder
        uint64 joinedAt; // when they became a member
        uint8 vouches; // vouches received while still a candidate
    }

    /// @dev A request to move person `id` to the key that made the request.
    struct Request {
        bool requested;
        uint64 readyAt; // 0 until approved (4 members or a plugin)
        address plugin; // set when a plugin approved it
        uint256[] approvers;
    }

    /// @dev A completed recovery, kept so fraud can be traced to its approvers.
    struct Recovery {
        uint256 person;
        address oldKey;
        address newKey;
        address plugin; // set when a plugin approved it
        uint256[] approvers; // set when members approved it
        uint64 completedAt;
        bool fraud;
    }

    /// @notice The core team: manages plugins, the history source, and fraud rulings.
    address public admin;
    bool public foundingOpen = true;
    /// @notice Open only on a fresh deployment, while the core team copies people over from the
    ///         test network. Closed for good afterwards (see contracts/MIGRATION.md).
    bool public importOpen = true;

    /// @notice Approved identity plugins (e.g. eID). They can admit members and confirm recoveries.
    mapping(address => bool) public isPlugin;

    /// @notice Where shared history comes from (circles, later). Zero means "vouches only".
    IHistory public history;

    uint256 public personCount;
    mapping(uint256 => Person) private _persons;
    mapping(address => uint256) public idOf; // key => person id (0 = unknown)
    mapping(uint256 => mapping(uint256 => bool)) public hasVouched; // vouchee => voucher => vouched

    mapping(uint256 => address) public backupKeyOf; // person => their backup key
    mapping(address => uint256) public backupFor; // backup key => person
    mapping(uint256 => bool) public frozen; // person's current key is blocked after a fraud ruling
    mapping(uint256 => bool) public revoked; // lost membership through a fraud ruling

    /// @dev Bumped when a recovery completes or is cancelled. Older requests stop counting.
    mapping(uint256 => uint256) public recoveryRound;
    mapping(uint256 => mapping(uint256 => mapping(address => Request))) private _requests; // id => round => newKey
    mapping(uint256 => mapping(uint256 => mapping(address => mapping(uint256 => bool)))) private _approved;

    Recovery[] private _recoveries;

    // ---------------------------------------------------------------- events

    event JoinRequested(uint256 indexed id, address key);
    event Vouched(uint256 indexed vouchee, uint256 indexed voucher);
    event MemberJoined(uint256 indexed id, address plugin);
    event MembershipRevoked(uint256 indexed id, uint256 indexed recoveryId);
    event FoundingClosed();
    event PersonImported(uint256 indexed id, address key);
    event ImportClosed();
    event AdminChanged(address admin);
    event PluginSet(address indexed plugin, bool allowed);
    event HistorySet(address history);
    event KeyChanged(uint256 indexed id, address oldKey, address newKey);
    event BackupKeySet(uint256 indexed id, address backupKey);
    /// @notice Apps listen for these to alert the person's old devices and their circles.
    event RecoveryRequested(uint256 indexed id, address newKey);
    event RecoveryApproved(uint256 indexed id, address newKey, uint256 indexed approver, uint8 approvals);
    event RecoveryReady(uint256 indexed id, address newKey, uint64 readyAt, address plugin);
    event RecoveryCompleted(uint256 indexed id, uint256 indexed recoveryId, address newKey);
    event RecoveryCancelled(uint256 indexed id);
    event FraudDeclared(uint256 indexed recoveryId, uint256 indexed id);
    event MemberReinstated(uint256 indexed id);
    event AccountRestored(uint256 indexed id, address newKey);

    // ---------------------------------------------------------------- errors

    error NotAdmin();
    error NotPlugin();
    error FoundingClosedAlready();
    error ImportClosedAlready();
    error KeyInUse();
    error ZeroKey();
    error UnknownKey();
    error NotMember();
    error NotCandidate();
    error AlreadyVouched();
    error Frozen();
    error NoRequest();
    error CannotApproveSelf();
    error NoSharedHistory();
    error AlreadyApproved();
    error AlreadyReady();
    error RecoveryNotReady();
    error UnknownRecovery();
    error AlreadyFraud();
    error NotRevoked();
    error NotFrozen();

    constructor(address admin_) {
        admin = admin_;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyPlugin() {
        if (!isPlugin[msg.sender]) revert NotPlugin();
        _;
    }

    // ---------------------------------------------------------------- core team

    /// @notice Add a founding member without vouches. Only possible until founding closes.
    function addFounder(address key) external onlyAdmin returns (uint256 id) {
        if (!foundingOpen) revert FoundingClosedAlready();
        id = _create(key);
        _makeMember(id, address(0));
    }

    /// @notice Close founding for good. From now on, people join by vouching or a plugin.
    function closeFounding() external onlyAdmin {
        foundingOpen = false;
        emit FoundingClosed();
    }

    // ---------------------------------------------------------------- moving networks

    /// @notice Copy a person from the old network, keeping their number. People must come in order (1, 2, 3...).
    function importPerson(Person calldata p, address backupKey, bool isFrozen, bool isRevoked)
        external
        onlyAdmin
        returns (uint256 id)
    {
        if (!importOpen) revert ImportClosedAlready();
        id = _create(p.key);
        _persons[id] = p;
        if (backupKey != address(0)) {
            backupKeyOf[id] = backupKey;
            backupFor[backupKey] = id;
        }
        frozen[id] = isFrozen;
        revoked[id] = isRevoked;
        emit PersonImported(id, p.key);
    }

    /// @notice Copy a vouch from the old network (it counts as shared history for recovery).
    function importVouch(uint256 vouchee, uint256 voucher) external onlyAdmin {
        if (!importOpen) revert ImportClosedAlready();
        hasVouched[vouchee][voucher] = true;
        emit Vouched(vouchee, voucher);
    }

    /// @notice Close importing for good. Nobody, the core team included, can copy anything in afterwards.
    function closeImport() external onlyAdmin {
        importOpen = false;
        emit ImportClosed();
    }

    function setAdmin(address newAdmin) external onlyAdmin {
        admin = newAdmin;
        emit AdminChanged(newAdmin);
    }

    function setPlugin(address plugin, bool allowed) external onlyAdmin {
        isPlugin[plugin] = allowed;
        emit PluginSet(plugin, allowed);
    }

    function setHistory(IHistory source) external onlyAdmin {
        history = source;
        emit HistorySet(address(source));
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

        if (c.vouches >= VOUCHES_TO_JOIN) _makeMember(candidate, address(0));
    }

    /// @notice A plugin (e.g. eID) admits someone it has verified.
    function admitByPlugin(address key) external onlyPlugin returns (uint256 id) {
        id = idOf[key];
        if (id == 0) id = _create(key);
        else if (_persons[id].member) revert NotCandidate();
        _makeMember(id, msg.sender);
    }

    // ---------------------------------------------------------------- your own keys

    /// @notice Replace your own key, for example when moving to a new phone.
    function changeKey(address newKey) external {
        uint256 id = _activeIdOf(msg.sender);
        _setKey(id, newKey);
    }

    /// @notice Register a backup key (a printed recovery card or a second device). Zero removes it.
    function setBackupKey(address backupKey) external {
        uint256 id = _activeIdOf(msg.sender);
        address old = backupKeyOf[id];
        if (old != address(0)) delete backupFor[old];
        if (backupKey != address(0)) {
            if (idOf[backupKey] != 0 || backupFor[backupKey] != 0) revert KeyInUse();
            backupFor[backupKey] = id;
        }
        backupKeyOf[id] = backupKey;
        emit BackupKeySet(id, backupKey);
    }

    /// @notice Use your backup key to move to a new main key. Works at once.
    function recoverWithBackup(address newKey) external {
        uint256 id = backupFor[msg.sender];
        if (id == 0) revert UnknownKey();
        _newRound(id);
        frozen[id] = false;
        _setKey(id, newKey);
    }

    // ---------------------------------------------------------------- recovery

    /// @notice From your new device, ask to recover person `id` onto this device's key.
    function requestRecovery(uint256 id) external {
        if (_persons[id].key == address(0)) revert UnknownKey();
        _checkFreeKey(msg.sender);
        _requests[id][recoveryRound[id]][msg.sender].requested = true;
        emit RecoveryRequested(id, msg.sender);
    }

    /// @notice As a member with real history with `id`, confirm that the request from `newKey`
    ///         really comes from that person. You never hold or choose their key.
    function approveRecovery(uint256 id, address newKey) external {
        uint256 approver = _memberOf(msg.sender);
        if (approver == id) revert CannotApproveSelf();
        if (!sharesHistory(approver, id)) revert NoSharedHistory();

        uint256 round = recoveryRound[id];
        Request storage r = _requests[id][round][newKey];
        if (!r.requested) revert NoRequest();
        if (r.readyAt != 0) revert AlreadyReady();
        if (_approved[id][round][newKey][approver]) revert AlreadyApproved();

        _approved[id][round][newKey][approver] = true;
        r.approvers.push(approver);
        uint8 count = uint8(r.approvers.length);
        emit RecoveryApproved(id, newKey, approver, count);

        if (count == RECOVERY_APPROVALS) _markReady(id, newKey, r);
    }

    /// @notice A plugin (e.g. eID) confirms that the request from `newKey` comes from person `id`.
    function approveRecoveryByPlugin(uint256 id, address newKey) external onlyPlugin {
        Request storage r = _requests[id][recoveryRound[id]][newKey];
        if (!r.requested) revert NoRequest();
        if (r.readyAt != 0) revert AlreadyReady();
        r.plugin = msg.sender;
        _markReady(id, newKey, r);
    }

    /// @notice After the wait, anyone can complete the recovery.
    function completeRecovery(uint256 id, address newKey) external returns (uint256 recoveryId) {
        uint256 round = recoveryRound[id];
        Request storage r = _requests[id][round][newKey];
        if (r.readyAt == 0 || block.timestamp < r.readyAt) revert RecoveryNotReady();

        recoveryId = _recoveries.length;
        Recovery storage rec = _recoveries.push();
        rec.person = id;
        rec.oldKey = _persons[id].key;
        rec.newKey = newKey;
        rec.plugin = r.plugin;
        rec.approvers = r.approvers;
        rec.completedAt = uint64(block.timestamp);

        _newRound(id);
        frozen[id] = false;
        _setKey(id, newKey);
        emit RecoveryCompleted(id, recoveryId, newKey);
    }

    /// @notice If you still have your key, stop every recovery request for you.
    function cancelRecovery() external {
        uint256 id = _activeIdOf(msg.sender);
        _newRound(id);
        emit RecoveryCancelled(id);
    }

    // ---------------------------------------------------------------- fraud

    /// @notice Declare a completed recovery fraudulent (core team after a circle conversation,
    ///         or a plugin that proved the real person's identity). The member approvers lose
    ///         their membership, and the hijacked key is frozen until the real person recovers.
    function declareFraud(uint256 recoveryId) external {
        if (msg.sender != admin && !isPlugin[msg.sender]) revert NotAdmin();
        if (recoveryId >= _recoveries.length) revert UnknownRecovery();
        Recovery storage rec = _recoveries[recoveryId];
        if (rec.fraud) revert AlreadyFraud();
        rec.fraud = true;

        for (uint256 i = 0; i < rec.approvers.length; i++) {
            uint256 a = rec.approvers[i];
            if (_persons[a].member) {
                _persons[a].member = false;
                revoked[a] = true;
                emit MembershipRevoked(a, recoveryId);
            }
        }
        if (_persons[rec.person].key == rec.newKey) {
            frozen[rec.person] = true;
            _newRound(rec.person);
        }
        emit FraudDeclared(recoveryId, rec.person);
    }

    /// @notice Core team: give membership back to an approver who was fooled rather than complicit.
    function reinstateMember(uint256 id) external onlyAdmin {
        if (!revoked[id]) revert NotRevoked();
        revoked[id] = false;
        _persons[id].member = true;
        emit MemberReinstated(id);
    }

    /// @notice Core team: put a frozen account back in the real person's hands at once.
    ///         The person first asks for recovery from their new device (so they made the key);
    ///         the core team then completes it without the 14-day wait.
    function restoreAccount(uint256 id, address newKey) external onlyAdmin {
        if (!frozen[id]) revert NotFrozen();
        if (!_requests[id][recoveryRound[id]][newKey].requested) revert NoRequest();
        _newRound(id);
        frozen[id] = false;
        _setKey(id, newKey);
        emit AccountRestored(id, newKey);
    }

    // ---------------------------------------------------------------- views

    function person(uint256 id) external view returns (Person memory) {
        return _persons[id];
    }

    function isMember(address key) external view returns (bool) {
        return _persons[idOf[key]].member;
    }

    /// @notice Real history between two people: one vouched for the other, or the history
    ///         source (circles, later) says they share a circle or confirmed contributions.
    function sharesHistory(uint256 a, uint256 b) public view returns (bool) {
        if (hasVouched[a][b] || hasVouched[b][a]) return true;
        return address(history) != address(0) && history.hasHistory(a, b);
    }

    function recoveryRequest(uint256 id, address newKey)
        external
        view
        returns (bool requested, uint64 readyAt, uint256[] memory approvers)
    {
        Request storage r = _requests[id][recoveryRound[id]][newKey];
        return (r.requested, r.readyAt, r.approvers);
    }

    function recovery(uint256 recoveryId) external view returns (Recovery memory) {
        if (recoveryId >= _recoveries.length) revert UnknownRecovery();
        return _recoveries[recoveryId];
    }

    function recoveryCount() external view returns (uint256) {
        return _recoveries.length;
    }

    // ---------------------------------------------------------------- internal

    function _markReady(uint256 id, address newKey, Request storage r) private {
        r.readyAt = uint64(block.timestamp) + RECOVERY_DELAY;
        emit RecoveryReady(id, newKey, r.readyAt, r.plugin);
    }

    function _create(address key) private returns (uint256 id) {
        _checkFreeKey(key);
        id = ++personCount;
        _persons[id].key = key;
        idOf[key] = id;
    }

    function _makeMember(uint256 id, address plugin) private {
        Person storage p = _persons[id];
        p.member = true;
        p.joinedAt = uint64(block.timestamp);
        emit MemberJoined(id, plugin);
    }

    function _setKey(uint256 id, address newKey) private {
        _checkFreeKey(newKey);
        address oldKey = _persons[id].key;
        delete idOf[oldKey];
        idOf[newKey] = id;
        _persons[id].key = newKey;
        emit KeyChanged(id, oldKey, newKey);
    }

    function _checkFreeKey(address key) private view {
        if (key == address(0)) revert ZeroKey();
        if (idOf[key] != 0 || backupFor[key] != 0) revert KeyInUse();
    }

    function _newRound(uint256 id) private {
        recoveryRound[id] += 1;
    }

    function _activeIdOf(address key) private view returns (uint256 id) {
        id = idOf[key];
        if (id == 0) revert UnknownKey();
        if (frozen[id]) revert Frozen();
    }

    function _memberOf(address key) private view returns (uint256 id) {
        id = idOf[key];
        if (id == 0) revert UnknownKey();
        if (!_persons[id].member) revert NotMember();
        if (frozen[id]) revert Frozen();
    }
}
