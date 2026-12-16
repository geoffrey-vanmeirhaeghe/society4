// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {Identity} from "./Identity.sol";
import {IHistory} from "./IHistory.sol";

/// @title Society4 circles
/// @notice Small groups that help each other: a daycare rotation, a tool share, a building crew.
///         A person can be in many circles.
///
///         - A circle has an agreement. Its text lives off-chain; only its fingerprint (hash) is here.
///         - Members invite people; the invited person accepts.
///         - Changing the agreement needs two thirds of the members and only applies going forward.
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

    struct Proposal {
        bytes32 agreement;
        uint32 approvals;
    }

    Identity public immutable identity;

    uint256 public circleCount;
    mapping(uint256 => Circle) private _circles;
    mapping(uint256 => mapping(uint256 => bool)) public isCircleMember; // circle => person
    mapping(uint256 => mapping(uint256 => bool)) public isInvited; // circle => person
    mapping(uint256 => uint256[]) private _members; // circle => current members
    mapping(uint256 => mapping(uint256 => uint256)) private _slot; // circle => person => index + 1

    /// @dev Bumped whenever the agreement changes or someone joins or leaves, so old approvals stop counting.
    mapping(uint256 => uint256) public proposalRound;
    mapping(uint256 => mapping(uint256 => Proposal)) private _proposals; // circle => round
    mapping(uint256 => mapping(uint256 => mapping(uint256 => bool))) private _approvedProposal;

    mapping(uint256 => mapping(uint256 => bool)) private _shared; // person => person => were in a circle together

    event CircleCreated(uint256 indexed circle, uint256 indexed creator, bytes32 agreement);
    event Invited(uint256 indexed circle, uint256 indexed person, uint256 indexed by);
    event Joined(uint256 indexed circle, uint256 indexed person);
    event Left(uint256 indexed circle, uint256 indexed person);
    event AgreementProposed(uint256 indexed circle, uint256 indexed by, bytes32 agreement);
    event AgreementApproved(uint256 indexed circle, uint256 indexed by, uint32 approvals);
    event AgreementChanged(uint256 indexed circle, bytes32 agreement);

    error NotMember();
    error NotInCircle();
    error AlreadyInCircle();
    error NotInvited();
    error CircleFull();
    error UnknownCircle();
    error EmptyAgreement();
    error NoProposal();
    error AlreadyApproved();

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
        isCircleMember[circle][me] = false;
        uint256[] storage people = _members[circle];
        uint256 i = _slot[circle][me] - 1;
        uint256 last = people[people.length - 1];
        people[i] = last;
        _slot[circle][last] = i + 1;
        people.pop();
        delete _slot[circle][me];
        _circles[circle].memberCount -= 1;
        proposalRound[circle] += 1;
        emit Left(circle, me);
    }

    // ---------------------------------------------------------------- agreement

    /// @notice Propose a new agreement. It replaces any open proposal and counts as your approval.
    function proposeAgreement(uint256 circle, bytes32 agreement) external {
        uint256 me = _inCircle(circle);
        if (agreement == 0) revert EmptyAgreement();
        uint256 round = ++proposalRound[circle];
        _proposals[circle][round].agreement = agreement;
        emit AgreementProposed(circle, me, agreement);
        _approve(circle, round, me);
    }

    /// @notice Approve the open proposal. Two thirds of the members make it the new agreement.
    function approveAgreement(uint256 circle) external {
        uint256 me = _inCircle(circle);
        uint256 round = proposalRound[circle];
        if (_proposals[circle][round].agreement == 0) revert NoProposal();
        _approve(circle, round, me);
    }

    // ---------------------------------------------------------------- views

    function circleInfo(uint256 circle) external view returns (Circle memory) {
        return _circles[circle];
    }

    function membersOf(uint256 circle) external view returns (uint256[] memory) {
        return _members[circle];
    }

    function openProposal(uint256 circle) external view returns (Proposal memory) {
        return _proposals[circle][proposalRound[circle]];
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
        c.memberCount += 1;
        proposalRound[circle] += 1;
        emit Joined(circle, person);
    }

    function _approve(uint256 circle, uint256 round, uint256 me) private {
        if (_approvedProposal[circle][round][me]) revert AlreadyApproved();
        _approvedProposal[circle][round][me] = true;
        Proposal storage p = _proposals[circle][round];
        p.approvals += 1;
        emit AgreementApproved(circle, me, p.approvals);

        Circle storage c = _circles[circle];
        if (uint256(p.approvals) * 3 >= uint256(c.memberCount) * 2) {
            c.agreement = p.agreement;
            proposalRound[circle] += 1;
            emit AgreementChanged(circle, p.agreement);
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
