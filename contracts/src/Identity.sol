// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

/// @title Society4 identity
/// @notice One record per person. A person is known by a stable id, not by a key,
///         so a lost key can be replaced without losing the person's history.
///
///         Joining: two members vouch, or an approved identity plugin (e.g. eID) admits you.
///
///         Getting back in after losing your key, in order of preference:
///         1. Your own backup key (a printed recovery card or a second device). 48-hour wait.
///         2. An identity plugin (e.g. eID) confirms it's you. 14-day wait.
///         3. Last resort: 4 of the 4 or 5 approvers you named yourself confirm it's you. 14-day wait.
///         You always create the new key yourself; nobody else ever holds or picks it.
///         During every wait, your current key can cancel, and apps alert you.
///
///         Anything that changes who controls an account waits and can be cancelled: a recovery,
///         a key change, and a change to your list of approvers. After a recovery, the old backup
///         key is wiped and no new one can be set for 14 days.
///
///         Approvals are recorded. If a recovery is later declared fraud, the account is frozen at
///         once and its backup wiped. The core team then rules on each approver separately.
///
///         No personal data is stored here: only ids, keys and timestamps.
contract Identity {
    // ---------------------------------------------------------------- rules (stage 1)

    uint8 public constant VOUCHES_TO_JOIN = 2;
    uint8 public constant RECOVERY_APPROVALS = 4;
    uint8 public constant MAX_APPROVERS = 5;
    uint64 public constant RECOVERY_DELAY = 14 days;
    uint64 public constant BACKUP_DELAY = 48 hours;
    /// @notice After a recovery, no new backup key can be set for this long.
    uint64 public constant BACKUP_LOCK = 14 days;
    /// @notice A new identity plugin or a new admin only counts after this public wait, so a stolen
    ///         admin key can't quietly take accounts: everyone can see the change coming.
    uint64 public constant CHANGE_DELAY = 7 days;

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

    /// @notice The core team: manages plugins and fraud rulings.
    address public admin;
    bool public foundingOpen = true;
    /// @notice Open only on a fresh deployment, while the core team copies people over from the
    ///         test network. Closed for good afterwards (see contracts/MIGRATION.md).
    bool public importOpen = true;

    /// @notice Approved identity plugins (e.g. eID). They can admit members and confirm recoveries.
    mapping(address => bool) public isPlugin;
    mapping(address => uint64) public pluginReadyAt; // a plugin waiting to be switched on (0 = none)
    address public pendingAdmin;
    uint64 public pendingAdminAt;

    uint256 public personCount;
    mapping(uint256 => Person) private _persons;
    mapping(address => uint256) public idOf; // key => person id (0 = unknown)
    mapping(uint256 => mapping(uint256 => bool)) public hasVouched; // vouchee => voucher => vouched

    mapping(uint256 => address) public backupKeyOf; // person => their backup key
    mapping(address => uint256) public backupFor; // backup key => person
    mapping(uint256 => bool) public frozen; // person's current key is blocked after a fraud ruling
    mapping(uint256 => bool) public revoked; // lost membership through a fraud ruling
    mapping(uint256 => uint64) public backupLockedUntil; // no new backup key before this time

    /// @dev The approvers a person named for social recovery, and a change waiting to take effect.
    mapping(uint256 => uint256[]) private _approvers;
    mapping(uint256 => uint256[]) private _nextApprovers;
    mapping(uint256 => uint64) public approversReadyAt; // 0 = no change waiting

    /// @dev A move to a new key that waits: started with the backup key, or a key change.
    struct PendingKey {
        address newKey;
        uint64 readyAt;
        uint256 round; // only valid while recoveryRound is still this
    }

    mapping(uint256 => PendingKey) public backupRecovery;
    mapping(uint256 => PendingKey) public keyChange;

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
    event PluginProposed(address indexed plugin, uint64 readyAt);
    event AdminProposed(address admin, uint64 readyAt);
    event KeyChanged(uint256 indexed id, address oldKey, address newKey);
    /// @notice Apps alert the person on each of these: something about their keys is changing.
    event BackupKeySet(uint256 indexed id, address backupKey);
    event KeyChangeRequested(uint256 indexed id, address newKey, uint64 readyAt);
    event BackupRecoveryStarted(uint256 indexed id, address newKey, uint64 readyAt);
    event ApproversChangeRequested(uint256 indexed id, uint64 readyAt);
    event ApproversSet(uint256 indexed id, uint256[] approvers);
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
    error NotNamedApprover();
    error BadApprovers();
    error BackupLocked();
    error NotWaiting();
    error AlreadyApproved();
    error AlreadyReady();
    error RecoveryNotReady();
    error UnknownRecovery();
    error AlreadyFraud();
    error NotRevoked();
    error NotFrozen();
    error NotFraud();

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

    /// @notice Copy a vouch from the old network.
    function importVouch(uint256 vouchee, uint256 voucher) external onlyAdmin {
        if (!importOpen) revert ImportClosedAlready();
        hasVouched[vouchee][voucher] = true;
        emit Vouched(vouchee, voucher);
    }

    /// @notice Copy a person's named approvers from the old network.
    function importApprovers(uint256 id, uint256[] calldata ids) external onlyAdmin {
        if (!importOpen) revert ImportClosedAlready();
        _approvers[id] = ids;
        emit ApproversSet(id, ids);
    }

    /// @notice Close importing for good. Nobody, the core team included, can copy anything in afterwards.
    function closeImport() external onlyAdmin {
        importOpen = false;
        emit ImportClosed();
    }

    /// @notice Propose a new admin (for example a 2-of-3 safe). It takes over after 7 days.
    ///         Proposing address zero cancels a proposal.
    function setAdmin(address newAdmin) external onlyAdmin {
        pendingAdmin = newAdmin;
        pendingAdminAt = newAdmin == address(0) ? 0 : uint64(block.timestamp) + CHANGE_DELAY;
        emit AdminProposed(newAdmin, pendingAdminAt);
    }

    /// @notice After the 7-day wait, anyone can hand over to the proposed admin.
    function acceptAdmin() external {
        if (pendingAdmin == address(0) || block.timestamp < pendingAdminAt) revert NotWaiting();
        admin = pendingAdmin;
        pendingAdmin = address(0);
        pendingAdminAt = 0;
        emit AdminChanged(admin);
    }

    /// @notice Switch a plugin off at once, or propose switching one on: that takes 7 days, so
    ///         everyone can see a new plugin coming. Proposing again restarts the wait.
    function setPlugin(address plugin, bool allowed) external onlyAdmin {
        if (!allowed) {
            pluginReadyAt[plugin] = 0;
            isPlugin[plugin] = false;
            emit PluginSet(plugin, false);
        } else {
            pluginReadyAt[plugin] = uint64(block.timestamp) + CHANGE_DELAY;
            emit PluginProposed(plugin, pluginReadyAt[plugin]);
        }
    }

    /// @notice After the 7-day wait, anyone can switch the proposed plugin on.
    function activatePlugin(address plugin) external {
        uint64 readyAt = pluginReadyAt[plugin];
        if (readyAt == 0 || block.timestamp < readyAt) revert NotWaiting();
        pluginReadyAt[plugin] = 0;
        isPlugin[plugin] = true;
        emit PluginSet(plugin, true);
    }

    /// @notice Copy an approved plugin from the old network (no wait: it was approved there).
    function importPlugin(address plugin) external onlyAdmin {
        if (!importOpen) revert ImportClosedAlready();
        isPlugin[plugin] = true;
        emit PluginSet(plugin, true);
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

    /// @notice Ask to replace your own key. Takes effect after 14 days, so a page that tricks you
    ///         into signing this can't take your account: you get an alert and can cancel.
    ///         (Moving to a new phone normally happens inside your wallet, without this.)
    function requestKeyChange(address newKey) external {
        uint256 id = _activeIdOf(msg.sender);
        _checkFreeKey(newKey);
        uint64 readyAt = uint64(block.timestamp) + RECOVERY_DELAY;
        keyChange[id] = PendingKey(newKey, readyAt, recoveryRound[id]);
        emit KeyChangeRequested(id, newKey, readyAt);
    }

    /// @notice After the wait, anyone can complete a key change.
    function completeKeyChange(uint256 id) external {
        PendingKey memory k = _ready(keyChange[id], id);
        delete keyChange[id];
        _newRound(id);
        _setKey(id, k.newKey);
    }

    /// @notice Register a backup key (a printed recovery card or a second device). Zero removes it.
    ///         Not possible for 14 days after a recovery.
    function setBackupKey(address backupKey) external {
        uint256 id = _activeIdOf(msg.sender);
        if (block.timestamp < backupLockedUntil[id]) revert BackupLocked();
        _clearBackup(id);
        if (backupKey != address(0)) {
            if (idOf[backupKey] != 0 || backupFor[backupKey] != 0) revert KeyInUse();
            backupFor[backupKey] = id;
            backupKeyOf[id] = backupKey;
        }
        emit BackupKeySet(id, backupKey);
    }

    /// @notice With your backup key, start moving to a new main key. Takes effect after 48 hours;
    ///         meanwhile your current key can cancel. Never works on an account frozen after fraud.
    function startBackupRecovery(address newKey) external {
        uint256 id = backupFor[msg.sender];
        if (id == 0) revert UnknownKey();
        if (frozen[id]) revert Frozen();
        _checkFreeKey(newKey);
        uint64 readyAt = uint64(block.timestamp) + BACKUP_DELAY;
        backupRecovery[id] = PendingKey(newKey, readyAt, recoveryRound[id]);
        emit BackupRecoveryStarted(id, newKey, readyAt);
    }

    /// @notice After the wait, anyone can complete a backup recovery.
    function completeBackupRecovery(uint256 id) external {
        PendingKey memory k = _ready(backupRecovery[id], id);
        if (frozen[id]) revert Frozen();
        delete backupRecovery[id];
        _newRound(id);
        _setKey(id, k.newKey);
    }

    /// @notice Name the 4 or 5 people who may confirm a recovery for you (or none, to rely on your
    ///         backup and identity plugins). Your first list counts at once; a change waits 14 days.
    function setApprovers(uint256[] calldata ids) external {
        uint256 id = _activeIdOf(msg.sender);
        if (ids.length != 0 && (ids.length < RECOVERY_APPROVALS || ids.length > MAX_APPROVERS)) revert BadApprovers();
        for (uint256 i = 0; i < ids.length; i++) {
            if (ids[i] == id || !_persons[ids[i]].member) revert BadApprovers();
            for (uint256 j = 0; j < i; j++) {
                if (ids[i] == ids[j]) revert BadApprovers();
            }
        }
        _settleApprovers(id);
        if (_approvers[id].length == 0) {
            _approvers[id] = ids;
            delete _nextApprovers[id];
            approversReadyAt[id] = 0;
            emit ApproversSet(id, ids);
        } else {
            _nextApprovers[id] = ids;
            approversReadyAt[id] = uint64(block.timestamp) + RECOVERY_DELAY;
            emit ApproversChangeRequested(id, approversReadyAt[id]);
        }
    }

    // ---------------------------------------------------------------- recovery

    /// @notice From your new device, ask to recover person `id` onto this device's key.
    function requestRecovery(uint256 id) external {
        if (_persons[id].key == address(0)) revert UnknownKey();
        _checkFreeKey(msg.sender);
        _requests[id][recoveryRound[id]][msg.sender].requested = true;
        emit RecoveryRequested(id, msg.sender);
    }

    /// @notice As one of the approvers `id` named, confirm that the request from `newKey`
    ///         really comes from that person. You never hold or choose their key.
    function approveRecovery(uint256 id, address newKey) external {
        uint256 approver = _memberOf(msg.sender);
        if (approver == id) revert CannotApproveSelf();
        if (!_isApprover(id, approver)) revert NotNamedApprover();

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

    /// @notice Last resort, when someone has no backup, no plugin and no named approvers left: the
    ///         core team confirms the request after checking who it is (for example in person).
    ///         It waits 14 days like every recovery, alerts the owner, and the old key can cancel it.
    ///         The recovery records the core team's address as its plugin.
    function approveRecoveryByCore(uint256 id, address newKey) external onlyAdmin {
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
        // A backup set by whoever held the account before can't be trusted, and a hijacker
        // must not be able to plant one of their own right away.
        _clearBackup(id);
        backupLockedUntil[id] = uint64(block.timestamp) + BACKUP_LOCK;
        emit RecoveryCompleted(id, recoveryId, newKey);
    }

    /// @notice If you still have your key, stop everything that is waiting to change your account:
    ///         recovery requests, a backup recovery, a key change and a change of approvers.
    function cancelRecovery() external {
        uint256 id = _activeIdOf(msg.sender);
        _newRound(id);
        _settleApprovers(id);
        delete _nextApprovers[id];
        approversReadyAt[id] = 0;
        emit RecoveryCancelled(id);
    }

    // ---------------------------------------------------------------- fraud

    /// @notice Declare a completed recovery fraudulent (core team after a circle conversation, or
    ///         the plugin that approved it). The account is frozen at once and its backup wiped, so
    ///         the hijacker can't act or undo this. Approvers keep their membership until the core
    ///         team has heard them and rules on each one (revokeApprover).
    function declareFraud(uint256 recoveryId) external {
        if (recoveryId >= _recoveries.length) revert UnknownRecovery();
        Recovery storage rec = _recoveries[recoveryId];
        if (msg.sender != admin && (rec.plugin == address(0) || msg.sender != rec.plugin)) revert NotAdmin();
        if (rec.fraud) revert AlreadyFraud();
        rec.fraud = true;

        if (_persons[rec.person].key == rec.newKey) {
            frozen[rec.person] = true;
            _newRound(rec.person);
            _clearBackup(rec.person);
            delete _nextApprovers[rec.person];
            approversReadyAt[rec.person] = 0;
        }
        emit FraudDeclared(recoveryId, rec.person);
    }

    /// @notice Core team: after hearing an approver of a fraudulent recovery, take away their
    ///         membership if they were complicit. Fooled approvers keep it.
    function revokeApprover(uint256 recoveryId, uint256 approver) external onlyAdmin {
        if (recoveryId >= _recoveries.length) revert UnknownRecovery();
        Recovery storage rec = _recoveries[recoveryId];
        if (!rec.fraud) revert NotFraud();
        bool found;
        for (uint256 i = 0; i < rec.approvers.length; i++) {
            if (rec.approvers[i] == approver) found = true;
        }
        if (!found || !_persons[approver].member) revert NotMember();
        _persons[approver].member = false;
        revoked[approver] = true;
        emit MembershipRevoked(approver, recoveryId);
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
        _clearBackup(id);
        emit AccountRestored(id, newKey);
    }

    // ---------------------------------------------------------------- views

    function person(uint256 id) external view returns (Person memory) {
        return _persons[id];
    }

    function isMember(address key) external view returns (bool) {
        return _persons[idOf[key]].member;
    }

    /// @notice The approvers that count for `id` right now (a waiting change counts once its wait is over).
    function approversOf(uint256 id) public view returns (uint256[] memory) {
        if (approversReadyAt[id] != 0 && block.timestamp >= approversReadyAt[id]) return _nextApprovers[id];
        return _approvers[id];
    }

    /// @notice A change of approvers that is still waiting, and when it counts.
    function pendingApprovers(uint256 id) external view returns (uint256[] memory ids, uint64 readyAt) {
        return (_nextApprovers[id], approversReadyAt[id]);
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

    function _isApprover(uint256 id, uint256 who) private view returns (bool) {
        uint256[] memory list = approversOf(id);
        for (uint256 i = 0; i < list.length; i++) {
            if (list[i] == who) return true;
        }
        return false;
    }

    /// @dev Makes a change of approvers whose wait is over the current list.
    function _settleApprovers(uint256 id) private {
        if (approversReadyAt[id] != 0 && block.timestamp >= approversReadyAt[id]) {
            _approvers[id] = _nextApprovers[id];
            delete _nextApprovers[id];
            approversReadyAt[id] = 0;
            emit ApproversSet(id, _approvers[id]);
        }
    }

    function _ready(PendingKey storage k, uint256 id) private view returns (PendingKey memory) {
        if (k.readyAt == 0 || k.round != recoveryRound[id]) revert NotWaiting();
        if (block.timestamp < k.readyAt) revert RecoveryNotReady();
        return k;
    }

    function _clearBackup(uint256 id) private {
        address old = backupKeyOf[id];
        if (old != address(0)) {
            delete backupFor[old];
            delete backupKeyOf[id];
        }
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
