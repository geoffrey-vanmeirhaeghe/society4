// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Identity} from "./Identity.sol";
import {IHistory} from "./IHistory.sol";

/// @title Society4 circles
/// @notice Small groups that help each other: a daycare rotation, a tool share, a building crew.
///         A person can be in many circles.
///
///         - A circle has an agreement. Its text lives off-chain; only its fingerprint (hash) is here.
///         - Members invite people; the invited person accepts. How many members must say yes first
///           is the circle's joining rule: any one member, two thirds, or everyone.
///         - Changing the agreement is a poll. Its voters are the members when the poll opens;
///           it passes with two thirds of them. Newcomers don't vote on polls already open.
///           A voter who leaves: their vote counts until they leave. Once everyone still in the circle
///           has voted, their seat goes to the winning side; on a tie, to neither, and the poll restarts.
///         - Every poll closes after 14 days. Then only the votes cast count: two thirds of them pass it.
///         - A circle can remove a member by a removal poll (two thirds, same 14 days; the person
///           concerned doesn't vote). Voting no keeps them. Whether and when an app offers this is up
///           to the app: the backbone only provides the building block.
///         - A circle can add a guest: a Society4 member from outside who stands in for a while.
///           Guests can help, but don't vote, aren't members and build no shared history.
///         - Everyone who was ever in a circle together shares history (apps can use this).
///
///         The contribution log itself is not here: app servers batch entries and anchor one
///         fingerprint per time window (a later piece).
contract Circles is IHistory {
    uint32 public constant MAX_MEMBERS = 50;
    uint64 public constant POLL_DURATION = 14 days;
    uint64 public constant DEFAULT_GUEST_TIME = 90 days; // used when the app sets no length

    /// @notice How many members must say yes before an invited person can join.
    uint8 public constant JOIN_ANY_MEMBER = 0; // the one who invites is enough
    uint8 public constant JOIN_TWO_THIRDS = 1;
    uint8 public constant JOIN_EVERYONE = 2;

    struct Circle {
        bytes32 agreement; // fingerprint of the current agreement text
        uint32 memberCount;
        uint64 createdAt;
        uint256 creator;
    }

    /// @dev Voter status in a poll.
    uint8 private constant NOT_A_VOTER = 0;
    uint8 private constant NOT_VOTED = 1;
    uint8 private constant VOTED_YES = 2;
    uint8 private constant VOTED_NO = 3;

    struct Poll {
        bytes32 agreement; // the proposed agreement; zero when no poll is open
        uint32 voters; // members when the poll opened
        uint32 yes;
        uint32 no;
        uint32 departed; // voters who left; their seats go to the winning side
        uint64 closesAt; // after this, only the votes cast count
    }

    struct Removal {
        uint256 person; // who would be removed; zero when no removal poll is open
        bytes32 reason; // fingerprint of the reason, written down off-chain
        uint32 voters; // members when the poll opened, minus the person concerned
        uint32 yes;
        uint32 no;
        uint64 closesAt;
    }

    Identity public immutable identity;

    uint256 public circleCount;
    /// @notice Open only while the core team copies circles over from the test network.
    bool public importOpen = true;
    mapping(uint256 => Circle) private _circles;
    mapping(uint256 => mapping(uint256 => bool)) public isCircleMember; // circle => person
    mapping(uint256 => mapping(uint256 => bool)) public isInvited; // circle => person
    mapping(uint256 => mapping(uint256 => bool)) public wasMember; // circle => person => ever a member
    mapping(uint256 => uint256[]) private _members; // circle => current members
    mapping(uint256 => mapping(uint256 => uint256)) private _slot; // circle => person => index + 1

    mapping(uint256 => uint256) public pollCount; // circle => number of polls opened
    mapping(uint256 => mapping(uint256 => Poll)) private _polls; // circle => poll number
    mapping(uint256 => mapping(uint256 => mapping(uint256 => uint8))) private _voter; // circle => poll => person

    mapping(uint256 => mapping(uint256 => bool)) private _shared; // person => person => were in a circle together

    mapping(uint256 => uint8) public joinRule; // circle => JOIN_*
    mapping(uint256 => mapping(uint256 => uint256)) private _inviteRound; // circle => person => round
    mapping(uint256 => mapping(uint256 => uint32)) public inviteApprovals; // circle => person => yeses this round
    mapping(uint256 => mapping(uint256 => mapping(uint256 => mapping(uint256 => bool)))) private _approvedInvite; // circle => person => round => member

    mapping(uint256 => uint256) public removalCount; // circle => removal polls opened
    mapping(uint256 => mapping(uint256 => Removal)) private _removals; // circle => removal poll number
    mapping(uint256 => mapping(uint256 => mapping(uint256 => uint8))) private _removalVoter; // circle => poll => person

    mapping(uint256 => mapping(uint256 => uint64)) public guestUntil; // circle => person => end of their stay
    mapping(uint256 => mapping(uint256 => bool)) public wasGuest; // circle => person => ever a guest
    mapping(uint256 => uint64) private _guestTime; // circle => longest guest stay (0 = default)
    mapping(uint256 => uint64) private _guestCap; // circle => the longest stay its app allows (0 = default)

    /// @notice After a removal vote fails, no new one about the same person for this long.
    uint64 public constant REMOVAL_COOLDOWN = 90 days;
    mapping(uint256 => mapping(uint256 => uint64)) public removalBlockedUntil; // circle => person

    /// @notice A change to the joining rule or the guest time needs two thirds of the members.
    uint8 public constant SETTING_JOIN_RULE = 1;
    uint8 public constant SETTING_GUEST_TIME = 2;

    struct SettingVote {
        uint8 what; // SETTING_*; zero when none is open
        uint64 value;
        uint64 closesAt;
        uint32 yes;
        uint256 round;
    }

    mapping(uint256 => SettingVote) private _settingVotes; // circle => open setting vote
    mapping(uint256 => mapping(uint256 => mapping(uint256 => bool))) private _settingYes; // circle => round => member

    /// @notice Help from a guest counts if it was logged during their stay, or within this time after.
    uint64 public constant GUEST_GRACE = 1 days;

    struct GuestStay {
        uint64 from;
        uint64 until;
    }

    struct GuestOffer {
        uint64 until; // the proposed end of the stay; zero when nothing is proposed
        uint32 approvals;
        uint256 round;
    }

    mapping(uint256 => mapping(uint256 => GuestStay[])) private _stays; // circle => person => stays
    mapping(uint256 => mapping(uint256 => GuestOffer)) private _guestOffers; // circle => person
    mapping(uint256 => mapping(uint256 => mapping(uint256 => mapping(uint256 => bool)))) private _approvedGuest; // circle => person => round => member

    event ImportClosed();
    event CircleCreated(uint256 indexed circle, uint256 indexed creator, bytes32 agreement);
    event Invited(uint256 indexed circle, uint256 indexed person, uint256 indexed by);
    event Joined(uint256 indexed circle, uint256 indexed person);
    event Left(uint256 indexed circle, uint256 indexed person);
    event PollOpened(uint256 indexed circle, uint256 indexed poll, bytes32 agreement, uint32 voters);
    event Voted(uint256 indexed circle, uint256 indexed poll, uint256 indexed person, bool yes);
    event PollRejected(uint256 indexed circle, uint256 indexed poll);
    event PollTied(uint256 indexed circle, uint256 indexed poll);
    event AgreementChanged(uint256 indexed circle, bytes32 agreement);
    event JoinRuleChanged(uint256 indexed circle, uint8 rule);
    event InviteApproved(uint256 indexed circle, uint256 indexed person, uint256 indexed by, uint32 approvals);
    event RemovalOpened(uint256 indexed circle, uint256 indexed poll, uint256 indexed person, bytes32 reason);
    event RemovalVoted(uint256 indexed circle, uint256 indexed poll, uint256 indexed voter, bool remove);
    event Removed(uint256 indexed circle, uint256 indexed person, uint256 indexed poll);
    event RemovalRejected(uint256 indexed circle, uint256 indexed poll);
    event GuestAdded(uint256 indexed circle, uint256 indexed person, uint256 indexed by, uint64 until);
    event GuestEnded(uint256 indexed circle, uint256 indexed person);
    event GuestTimeChanged(uint256 indexed circle, uint64 maxStay);
    event SettingVoted(uint256 indexed circle, uint8 what, uint64 value, uint256 indexed by, uint32 yes);
    event GuestApproved(
        uint256 indexed circle, uint256 indexed person, uint256 indexed by, uint64 until, uint32 approvals
    );

    error NotMember();
    error NotAdmin();
    error ImportClosedAlready();
    error NotInCircle();
    error AlreadyInCircle();
    error NotInvited();
    error CircleFull();
    error UnknownCircle();
    error EmptyAgreement();
    error NoPoll();
    error PollAlreadyOpen();
    error NotAVoter();
    error AlreadyVoted();
    error BadRule();
    error NotEnoughApprovals();
    error PollStillOpen();
    error BadGuestTime();
    error TooSoon();

    constructor(Identity identity_) {
        identity = identity_;
    }

    // ---------------------------------------------------------------- forming

    /// @notice Start a circle with an agreement. You are its first member. By default everyone in
    ///         the circle must say yes to a newcomer; use createWithRule for another joining rule.
    function create(bytes32 agreement) external returns (uint256 circle) {
        return createWithRule(agreement, JOIN_EVERYONE);
    }

    /// @notice Start a circle with an agreement and a joining rule (JOIN_*). The app the circle is
    ///         made in decides which rule it offers.
    function createWithRule(bytes32 agreement, uint8 rule) public returns (uint256 circle) {
        return createWithRules(agreement, rule, 0);
    }

    /// @notice Start a circle with an agreement, a joining rule and the longest stay for guests
    ///         (seconds; 0 = the default of 90 days). The app the circle is made in decides both.
    function createWithRules(bytes32 agreement, uint8 rule, uint64 maxGuestStay) public returns (uint256 circle) {
        uint256 me = _member();
        if (agreement == 0) revert EmptyAgreement();
        if (rule > JOIN_EVERYONE) revert BadRule();
        circle = ++circleCount;
        joinRule[circle] = rule;
        _circles[circle] =
            Circle({agreement: agreement, memberCount: 0, createdAt: uint64(block.timestamp), creator: me});
        emit CircleCreated(circle, me, agreement);
        if (rule != JOIN_ANY_MEMBER) emit JoinRuleChanged(circle, rule);
        if (maxGuestStay != 0) {
            _guestTime[circle] = maxGuestStay;
            _guestCap[circle] = maxGuestStay;
            emit GuestTimeChanged(circle, maxGuestStay);
        }
        _join(circle, me);
    }

    /// @notice Invite a Society4 member into a circle you're in. Your invite counts as your yes.
    function invite(uint256 circle, uint256 person) external {
        uint256 me = _inCircle(circle);
        if (isCircleMember[circle][person]) revert AlreadyInCircle();
        if (!identity.person(person).member) revert NotMember();
        if (!isInvited[circle][person]) {
            isInvited[circle][person] = true;
            emit Invited(circle, person, me);
        }
        _approveInvite(circle, person, me);
    }

    /// @notice Say yes to someone another member invited (for circles that need more than one yes).
    function approveInvite(uint256 circle, uint256 person) external {
        uint256 me = _inCircle(circle);
        if (!isInvited[circle][person]) revert NotInvited();
        _approveInvite(circle, person, me);
    }

    /// @notice Accept an invite. Accepting means agreeing to the circle's current agreement.
    ///         Works once enough members said yes, as the circle's joining rule asks.
    function accept(uint256 circle) external {
        uint256 me = _member();
        if (!isInvited[circle][me]) revert NotInvited();
        if (inviteApprovals[circle][me] < approvalsNeeded(circle)) revert NotEnoughApprovals();
        isInvited[circle][me] = false;
        _inviteRound[circle][me] += 1;
        inviteApprovals[circle][me] = 0;
        _join(circle, me);
    }

    /// @notice Propose, or say yes to, a new joining rule (JOIN_*). It changes, either way, once two
    ///         thirds of the members said yes to the same rule within 14 days.
    function setJoinRule(uint256 circle, uint8 rule) external {
        uint256 me = _inCircle(circle);
        if (rule > JOIN_EVERYONE) revert BadRule();
        if (!_settingVote(circle, SETTING_JOIN_RULE, rule, me)) return;
        joinRule[circle] = rule;
        emit JoinRuleChanged(circle, rule);
    }

    // ---------------------------------------------------------------- guests

    /// @notice The longest a guest can stay in this circle at a time.
    function maxGuestTime(uint256 circle) public view returns (uint64) {
        uint64 t = _guestTime[circle];
        return t == 0 ? DEFAULT_GUEST_TIME : t;
    }

    /// @notice Propose, or say yes to, a new longest guest stay, up to what the circle's app allows.
    ///         It changes, either way, once two thirds of the members said yes within 14 days.
    function setGuestTime(uint256 circle, uint64 maxStay) external {
        uint256 me = _inCircle(circle);
        uint64 cap = _guestCap[circle] == 0 ? DEFAULT_GUEST_TIME : _guestCap[circle];
        if (maxStay == 0 || maxStay > cap) revert BadGuestTime();
        if (!_settingVote(circle, SETTING_GUEST_TIME, maxStay, me)) return;
        _guestTime[circle] = maxStay;
        emit GuestTimeChanged(circle, maxStay);
    }

    /// @notice The open vote on a setting, if any (what is zero when none is open).
    function openSettingVote(uint256 circle) external view returns (SettingVote memory) {
        return _settingVotes[circle];
    }

    /// @notice Propose, or say yes to, a Society4 member from outside the circle as a guest until a
    ///         given time, for example to stand in for someone. A guest can help, but can't vote, isn't
    ///         a member and builds no shared history. Adding or extending a guest needs the same yeses
    ///         as the circle's joining rule; members say yes by calling this with the same end time.
    ///         A stay lasts at most the circle's guest time (default 90 days) from now, and ends hard.
    function addGuest(uint256 circle, uint256 person, uint64 until) external {
        uint256 me = _inCircle(circle);
        if (isCircleMember[circle][person]) revert AlreadyInCircle();
        if (!identity.person(person).member || identity.frozen(person)) revert NotMember();
        if (until <= block.timestamp || uint256(until) > block.timestamp + maxGuestTime(circle)) revert BadGuestTime();
        GuestOffer storage o = _guestOffers[circle][person];
        if (o.until != until) {
            o.round += 1;
            o.until = until;
            o.approvals = 0;
        }
        if (_approvedGuest[circle][person][o.round][me]) revert AlreadyVoted();
        _approvedGuest[circle][person][o.round][me] = true;
        o.approvals += 1;
        emit GuestApproved(circle, person, me, until, o.approvals);
        if (o.approvals < approvalsNeeded(circle)) return;

        o.until = 0;
        o.round += 1;
        GuestStay[] storage stays = _stays[circle][person];
        if (block.timestamp < guestUntil[circle][person]) stays[stays.length - 1].until = until; // extend
        else stays.push(GuestStay(uint64(block.timestamp), until));
        guestUntil[circle][person] = until;
        wasGuest[circle][person] = true;
        emit GuestAdded(circle, person, me, until);
    }

    /// @notice End a guest's stay early (any member, or the guest themselves).
    function endGuest(uint256 circle, uint256 person) external {
        uint256 me = _member();
        if (me != person && !isCircleMember[circle][me]) revert NotInCircle();
        if (block.timestamp < guestUntil[circle][person]) {
            GuestStay[] storage stays = _stays[circle][person];
            stays[stays.length - 1].until = uint64(block.timestamp);
        }
        guestUntil[circle][person] = 0;
        emit GuestEnded(circle, person);
    }

    // ---------------------------------------------------------------- removal

    /// @notice Open a poll to remove a member, with the fingerprint of a written reason. Passes with
    ///         two thirds of the other members, or of the votes cast after 14 days. Your own vote
    ///         counts as yes. One removal poll at a time per circle.
    function proposeRemoval(uint256 circle, uint256 person, bytes32 reason) external {
        uint256 me = _inCircle(circle);
        if (!isCircleMember[circle][person] || person == me) revert NotInCircle();
        if (reason == 0) revert EmptyAgreement();
        if (block.timestamp < removalBlockedUntil[circle][person]) revert TooSoon();
        uint256 open = removalCount[circle];
        if (_removals[circle][open].person != 0) {
            if (block.timestamp < _removals[circle][open].closesAt) revert PollAlreadyOpen();
            _closeRemoval(circle, open);
        }
        uint256 n = ++removalCount[circle];
        uint256[] storage people = _members[circle];
        for (uint256 i = 0; i < people.length; i++) {
            if (people[i] != person) _removalVoter[circle][n][people[i]] = NOT_VOTED;
        }
        _removals[circle][n] = Removal({
            person: person,
            reason: reason,
            voters: uint32(people.length - 1),
            yes: 0,
            no: 0,
            closesAt: uint64(block.timestamp) + POLL_DURATION
        });
        emit RemovalOpened(circle, n, person, reason);
        _voteRemoval(circle, n, me, true);
    }

    /// @notice Vote on the open removal poll. No means: keep them.
    function voteRemoval(uint256 circle, bool remove) external {
        uint256 me = _inCircle(circle);
        uint256 n = removalCount[circle];
        Removal storage r = _removals[circle][n];
        if (r.person == 0 || block.timestamp >= r.closesAt) revert NoPoll();
        _voteRemoval(circle, n, me, remove);
    }

    /// @notice After 14 days anyone can close a removal poll: two thirds of the votes cast decide.
    function closeRemoval(uint256 circle) external {
        uint256 n = removalCount[circle];
        Removal storage r = _removals[circle][n];
        if (r.person == 0) revert NoPoll();
        if (block.timestamp < r.closesAt) revert PollStillOpen();
        _closeRemoval(circle, n);
    }

    /// @notice Leave a circle. Your shared history with its members stays.
    function leave(uint256 circle) external {
        uint256 me = _inCircle(circle);
        _remove(circle, me);
        _leftRemovalPoll(circle, me);
        _leftAgreementPoll(circle, me);
    }

    // ---------------------------------------------------------------- moving networks

    /// @notice Copy a circle from the old network, keeping its number. Circles must come in order.
    ///         Its people are then replayed with importJoin/importLeave in the order it happened,
    ///         so shared history comes out exactly the same. Open polls and invites are not copied.
    function importCircle(bytes32 agreement, uint64 createdAt, uint256 creator) external returns (uint256 circle) {
        _importer();
        circle = ++circleCount;
        _circles[circle] = Circle({agreement: agreement, memberCount: 0, createdAt: createdAt, creator: creator});
        emit CircleCreated(circle, creator, agreement);
    }

    function importJoin(uint256 circle, uint256 person) external {
        _importer();
        if (circle == 0 || circle > circleCount) revert UnknownCircle();
        if (isCircleMember[circle][person]) revert AlreadyInCircle();
        _join(circle, person);
    }

    function importJoinRule(uint256 circle, uint8 rule) external {
        _importer();
        if (rule > JOIN_EVERYONE) revert BadRule();
        joinRule[circle] = rule;
        emit JoinRuleChanged(circle, rule);
    }

    function importGuestTime(uint256 circle, uint64 maxStay) external {
        _importer();
        _guestTime[circle] = maxStay;
        if (maxStay > DEFAULT_GUEST_TIME) _guestCap[circle] = maxStay;
        emit GuestTimeChanged(circle, maxStay);
    }

    function importLeave(uint256 circle, uint256 person) external {
        _importer();
        if (!isCircleMember[circle][person]) revert NotInCircle();
        _remove(circle, person);
    }

    /// @notice Close importing for good.
    function closeImport() external {
        _importer();
        importOpen = false;
        emit ImportClosed();
    }

    // ---------------------------------------------------------------- agreement

    /// @notice Open a poll to change the agreement. Your own vote counts as yes.
    function proposeAgreement(uint256 circle, bytes32 agreement) external {
        uint256 me = _inCircle(circle);
        if (agreement == 0) revert EmptyAgreement();
        uint256 open = pollCount[circle];
        if (_polls[circle][open].agreement != 0) {
            if (block.timestamp < _polls[circle][open].closesAt) revert PollAlreadyOpen();
            _closePoll(circle, open);
        }
        uint256 n = _openPoll(circle, agreement);
        _vote(circle, n, me, true);
    }

    /// @notice Vote on the open poll. Only members who were in the circle when it opened can vote.
    function vote(uint256 circle, bool yes) external {
        uint256 me = _inCircle(circle);
        uint256 n = pollCount[circle];
        if (_polls[circle][n].agreement == 0 || block.timestamp >= _polls[circle][n].closesAt) revert NoPoll();
        _vote(circle, n, me, yes);
    }

    /// @notice After 14 days anyone can close the agreement poll. Only the votes cast count: it passes
    ///         with two thirds of them. People who didn't vote don't block anything.
    function closePoll(uint256 circle) external {
        uint256 n = pollCount[circle];
        Poll storage p = _polls[circle][n];
        if (p.agreement == 0) revert NoPoll();
        if (block.timestamp < p.closesAt) revert PollStillOpen();
        _closePoll(circle, n);
    }

    // ---------------------------------------------------------------- views

    function circleInfo(uint256 circle) external view returns (Circle memory) {
        return _circles[circle];
    }

    function membersOf(uint256 circle) external view returns (uint256[] memory) {
        return _members[circle];
    }

    /// @notice The open poll, if any (agreement is zero when none is open).
    function openPoll(uint256 circle) external view returns (Poll memory) {
        return _polls[circle][pollCount[circle]];
    }

    /// @notice Whether a person may still vote on the open poll.
    function canVote(uint256 circle, uint256 person) external view returns (bool) {
        uint256 n = pollCount[circle];
        return _polls[circle][n].agreement != 0 && _voter[circle][n][person] == NOT_VOTED;
    }

    /// @notice How many yeses a newcomer needs right now, under the circle's joining rule.
    function approvalsNeeded(uint256 circle) public view returns (uint32) {
        uint32 n = _circles[circle].memberCount;
        uint8 rule = joinRule[circle];
        if (rule == JOIN_EVERYONE) return n;
        if (rule == JOIN_TWO_THIRDS) return (n * 2 + 2) / 3;
        return 1;
    }

    /// @notice Whether a person is a guest of a circle right now.
    function isGuest(uint256 circle, uint256 person) external view returns (bool) {
        return block.timestamp < guestUntil[circle][person];
    }

    /// @notice Whether a person was a guest of a circle at a given time (with a day's grace after the
    ///         stay, for help logged at the very end of it).
    function wasGuestAt(uint256 circle, uint256 person, uint256 time) external view returns (bool) {
        GuestStay[] storage stays = _stays[circle][person];
        for (uint256 i = stays.length; i > 0; i--) {
            GuestStay storage st = stays[i - 1];
            if (st.from <= time && time <= uint256(st.until) + GUEST_GRACE) return true;
        }
        return false;
    }

    function guestStays(uint256 circle, uint256 person) external view returns (GuestStay[] memory) {
        return _stays[circle][person];
    }

    /// @notice The open removal poll, if any (person is zero when none is open).
    function openRemoval(uint256 circle) external view returns (Removal memory) {
        return _removals[circle][removalCount[circle]];
    }

    /// @notice People who were ever in the same circle share history.
    function hasHistory(uint256 a, uint256 b) external view returns (bool) {
        return _shared[a][b];
    }

    // ---------------------------------------------------------------- internal

    function _join(uint256 circle, uint256 person) private {
        Circle storage c = _circles[circle];
        if (c.memberCount >= MAX_MEMBERS) revert CircleFull();
        uint256[] storage people = _members[circle];
        for (uint256 i = 0; i < people.length; i++) {
            uint256 other = people[i];
            _shared[person][other] = true;
            _shared[other][person] = true;
        }
        people.push(person);
        _slot[circle][person] = people.length;
        isCircleMember[circle][person] = true;
        wasMember[circle][person] = true;
        c.memberCount += 1;
        emit Joined(circle, person);
    }

    function _remove(uint256 circle, uint256 me) private {
        isCircleMember[circle][me] = false;
        uint256[] storage people = _members[circle];
        uint256 i = _slot[circle][me] - 1;
        uint256 last = people[people.length - 1];
        people[i] = last;
        _slot[circle][last] = i + 1;
        people.pop();
        delete _slot[circle][me];
        _circles[circle].memberCount -= 1;
        emit Left(circle, me);
    }

    function _importer() private view {
        if (msg.sender != identity.admin()) revert NotAdmin();
        if (!importOpen) revert ImportClosedAlready();
    }

    function _openPoll(uint256 circle, bytes32 agreement) private returns (uint256 n) {
        n = ++pollCount[circle];
        uint256[] storage people = _members[circle];
        for (uint256 i = 0; i < people.length; i++) {
            _voter[circle][n][people[i]] = NOT_VOTED;
        }
        _polls[circle][n].agreement = agreement;
        _polls[circle][n].voters = uint32(people.length);
        _polls[circle][n].closesAt = uint64(block.timestamp) + POLL_DURATION;
        emit PollOpened(circle, n, agreement, uint32(people.length));
    }

    function _vote(uint256 circle, uint256 n, uint256 me, bool yes) private {
        uint8 status = _voter[circle][n][me];
        if (status == NOT_A_VOTER) revert NotAVoter();
        if (status != NOT_VOTED) revert AlreadyVoted();
        Poll storage p = _polls[circle][n];
        if (yes) {
            p.yes += 1;
            _voter[circle][n][me] = VOTED_YES;
        } else {
            p.no += 1;
            _voter[circle][n][me] = VOTED_NO;
        }
        emit Voted(circle, n, me, yes);
        _settle(circle, n);
    }

    /// @dev Decides the poll once the outcome is certain. Seats of voters who left are only given
    ///      out after everyone still in the circle has voted: they go to the winning side, and with
    ///      a tie they go to neither side and the poll restarts.
    function _settle(uint256 circle, uint256 n) private {
        Poll storage p = _polls[circle][n];
        uint256 yes = p.yes;
        uint256 no = p.no;
        uint256 voters = p.voters;
        bool allIn = yes + no + p.departed == voters;
        if (allIn && yes > no) yes += p.departed;

        if (yes * 3 >= voters * 2) {
            bytes32 agreement = p.agreement;
            p.agreement = 0;
            _circles[circle].agreement = agreement;
            emit AgreementChanged(circle, agreement);
        } else if (no * 3 > voters || (allIn && no > yes)) {
            // Two thirds can no longer be reached.
            p.agreement = 0;
            emit PollRejected(circle, n);
        } else if (allIn) {
            // Everyone still in the circle has voted and the sides are tied: start over.
            bytes32 agreement = p.agreement;
            p.agreement = 0;
            emit PollTied(circle, n);
            if (_circles[circle].memberCount > 0) _openPoll(circle, agreement);
        }
    }

    /// @dev The deadline passed: only the votes cast count, and two thirds of them pass it.
    function _closePoll(uint256 circle, uint256 n) private {
        Poll storage p = _polls[circle][n];
        bytes32 agreement = p.agreement;
        p.agreement = 0;
        uint256 cast = uint256(p.yes) + p.no;
        // At least half of the voters still in the circle must have voted; below that the old rules stay.
        uint256 seats = uint256(p.voters) - p.departed;
        if (cast > 0 && cast * 2 >= seats && uint256(p.yes) * 3 >= cast * 2) {
            _circles[circle].agreement = agreement;
            emit AgreementChanged(circle, agreement);
        } else {
            emit PollRejected(circle, n);
        }
    }

    function _approveInvite(uint256 circle, uint256 person, uint256 me) private {
        uint256 round = _inviteRound[circle][person];
        if (_approvedInvite[circle][person][round][me]) revert AlreadyVoted();
        _approvedInvite[circle][person][round][me] = true;
        inviteApprovals[circle][person] += 1;
        emit InviteApproved(circle, person, me, inviteApprovals[circle][person]);
    }

    function _voteRemoval(uint256 circle, uint256 n, uint256 me, bool remove) private {
        uint8 status = _removalVoter[circle][n][me];
        if (status == NOT_A_VOTER) revert NotAVoter();
        if (status != NOT_VOTED) revert AlreadyVoted();
        Removal storage r = _removals[circle][n];
        if (remove) {
            r.yes += 1;
            _removalVoter[circle][n][me] = VOTED_YES;
        } else {
            r.no += 1;
            _removalVoter[circle][n][me] = VOTED_NO;
        }
        emit RemovalVoted(circle, n, me, remove);
        if (uint256(r.yes) * 3 >= uint256(r.voters) * 2) _finishRemoval(circle, n, true);
        else if (uint256(r.no) * 3 > r.voters) _finishRemoval(circle, n, false);
    }

    function _closeRemoval(uint256 circle, uint256 n) private {
        Removal storage r = _removals[circle][n];
        uint256 cast = uint256(r.yes) + r.no;
        // At least half of the other members must have voted; below that the person stays.
        _finishRemoval(circle, n, cast > 0 && cast * 2 >= r.voters && uint256(r.yes) * 3 >= cast * 2);
    }

    function _finishRemoval(uint256 circle, uint256 n, bool remove) private {
        uint256 person = _removals[circle][n].person;
        _removals[circle][n].person = 0;
        if (remove && isCircleMember[circle][person]) {
            _remove(circle, person);
            emit Removed(circle, person, n);
            _leftAgreementPoll(circle, person);
        } else {
            if (isCircleMember[circle][person]) {
                removalBlockedUntil[circle][person] = uint64(block.timestamp) + REMOVAL_COOLDOWN;
            }
            emit RemovalRejected(circle, n);
        }
    }

    /// @dev Counts `me`'s yes for a setting change; true once two thirds of the members said yes.
    function _settingVote(uint256 circle, uint8 what, uint64 value, uint256 me) private returns (bool) {
        SettingVote storage v = _settingVotes[circle];
        if (v.what != what || v.value != value || block.timestamp >= v.closesAt) {
            if (v.what != 0 && block.timestamp < v.closesAt) revert PollAlreadyOpen();
            v.round += 1;
            v.what = what;
            v.value = value;
            v.closesAt = uint64(block.timestamp) + POLL_DURATION;
            v.yes = 0;
        }
        if (_settingYes[circle][v.round][me]) revert AlreadyVoted();
        _settingYes[circle][v.round][me] = true;
        v.yes += 1;
        emit SettingVoted(circle, what, value, me, v.yes);
        if (uint256(v.yes) * 3 < uint256(_circles[circle].memberCount) * 2) return false;
        v.what = 0;
        v.round += 1;
        return true;
    }

    /// @dev Someone left (or was removed) while an agreement poll is open: their seat goes to the
    ///      winning side once everyone else has voted.
    function _leftAgreementPoll(uint256 circle, uint256 me) private {
        uint256 n = pollCount[circle];
        Poll storage p = _polls[circle][n];
        uint8 status = _voter[circle][n][me];
        if (p.agreement != 0 && status != NOT_A_VOTER) {
            if (status == VOTED_YES) p.yes -= 1;
            else if (status == VOTED_NO) p.no -= 1;
            p.departed += 1;
            _voter[circle][n][me] = NOT_A_VOTER;
            _settle(circle, n);
        }
    }

    /// @dev Someone left (or was removed) while a removal poll is open: their vote no longer counts,
    ///      and if they were the person concerned, the poll ends.
    function _leftRemovalPoll(uint256 circle, uint256 me) private {
        uint256 n = removalCount[circle];
        Removal storage r = _removals[circle][n];
        if (r.person == 0) return;
        if (r.person == me) {
            r.person = 0;
            emit RemovalRejected(circle, n);
            return;
        }
        uint8 status = _removalVoter[circle][n][me];
        if (status == NOT_A_VOTER) return;
        if (status == VOTED_YES) r.yes -= 1;
        else if (status == VOTED_NO) r.no -= 1;
        r.voters -= 1;
        _removalVoter[circle][n][me] = NOT_A_VOTER;
    }

    function _member() private view returns (uint256 me) {
        me = identity.idOf(msg.sender);
        if (me == 0 || !identity.person(me).member || identity.frozen(me)) revert NotMember();
    }

    function _inCircle(uint256 circle) private view returns (uint256 me) {
        if (circle == 0 || circle > circleCount) revert UnknownCircle();
        me = _member();
        if (!isCircleMember[circle][me]) revert NotInCircle();
    }
}
