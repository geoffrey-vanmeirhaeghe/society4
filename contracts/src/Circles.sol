// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Identity} from "./Identity.sol";
import {IHistory} from "./IHistory.sol";

/// @title Society4 circles
/// @notice Small groups that help each other: a daycare rotation, a tool share, a building crew.
///         A person can be in many circles.
///
///         - A circle has an agreement. Its text lives off-chain; only its fingerprint (hash) is here.
///         - Members invite people; the invited person accepts.
///         - Changing the agreement is a poll. Its voters are the members when the poll opens;
///           it passes with two thirds of them. Newcomers don't vote on polls already open.
///           A voter who leaves: their vote counts until they leave. Once everyone still in the circle
///           has voted, their seat goes to the winning side; on a tie, to neither, and the poll restarts.
///         - Everyone who was ever in a circle together shares history. Identity uses that to decide
///           who may confirm a recovery.
///
///         The contribution log itself is not here: app servers batch entries and anchor one
///         fingerprint per time window (a later piece).
contract Circles is IHistory {
    uint32 public constant MAX_MEMBERS = 50;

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

    constructor(Identity identity_) {
        identity = identity_;
    }

    // ---------------------------------------------------------------- forming

    /// @notice Start a circle with an agreement. You are its first member.
    function create(bytes32 agreement) external returns (uint256 circle) {
        uint256 me = _member();
        if (agreement == 0) revert EmptyAgreement();
        circle = ++circleCount;
        _circles[circle] =
            Circle({agreement: agreement, memberCount: 0, createdAt: uint64(block.timestamp), creator: me});
        emit CircleCreated(circle, me, agreement);
        _join(circle, me);
    }

    /// @notice Invite a Society4 member into a circle you're in.
    function invite(uint256 circle, uint256 person) external {
        uint256 me = _inCircle(circle);
        if (isCircleMember[circle][person]) revert AlreadyInCircle();
        if (!identity.person(person).member) revert NotMember();
        isInvited[circle][person] = true;
        emit Invited(circle, person, me);
    }

    /// @notice Accept an invite. Accepting means agreeing to the circle's current agreement.
    function accept(uint256 circle) external {
        uint256 me = _member();
        if (!isInvited[circle][me]) revert NotInvited();
        isInvited[circle][me] = false;
        _join(circle, me);
    }

    /// @notice Leave a circle. Your shared history with its members stays.
    function leave(uint256 circle) external {
        uint256 me = _inCircle(circle);
        _remove(circle, me);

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
        if (_polls[circle][pollCount[circle]].agreement != 0) revert PollAlreadyOpen();
        uint256 n = _openPoll(circle, agreement);
        _vote(circle, n, me, true);
    }

    /// @notice Vote on the open poll. Only members who were in the circle when it opened can vote.
    function vote(uint256 circle, bool yes) external {
        uint256 me = _inCircle(circle);
        uint256 n = pollCount[circle];
        if (_polls[circle][n].agreement == 0) revert NoPoll();
        _vote(circle, n, me, yes);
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

    /// @notice People who were ever in the same circle share history (used for recovery).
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
