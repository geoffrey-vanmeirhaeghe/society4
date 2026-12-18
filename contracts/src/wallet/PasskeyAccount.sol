// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

/// @title Society4 hidden wallet
/// @notice A tiny on-chain account controlled by a passkey (fingerprint or face on your phone).
///         There is no seed phrase and the account holds no money.
///
///         The person's phone signs "do this action" with its passkey. Any app server can then
///         submit that signed action and pay the network fee, so people never see crypto.
///         The account checks the passkey signature and performs the action, for example a
///         call to the Identity contract. To other contracts, this account's address is the
///         person's key.
contract PasskeyAccount {
    /// @notice The passkey's public key (P-256).
    bytes32 public qx;
    bytes32 public qy;

    /// @notice Counts actions, so a signed action can only be used once.
    uint256 public nonce;

    /// @notice A move to a new passkey only takes effect after this wait, so a tricked signature
    ///         can't take the account at once. The current passkey can cancel it in the meantime.
    uint64 public constant PASSKEY_DELAY = 48 hours;

    struct PendingPasskey {
        bytes32 qx;
        bytes32 qy;
        uint64 readyAt; // zero when nothing is waiting
    }

    PendingPasskey public pendingPasskey;

    event Executed(uint256 indexed nonce, address indexed target, address relayer);
    event PasskeyChanged(bytes32 qx, bytes32 qy);
    event PasskeyChangeRequested(bytes32 qx, bytes32 qy, uint64 readyAt);
    event PasskeyChangeCancelled();

    error Expired();
    error BadSignature();
    error OnlySelf();
    error ZeroPasskey();
    error NotWaiting();
    error StillWaiting();

    constructor(bytes32 qx_, bytes32 qy_) {
        _setPasskey(qx_, qy_);
    }

    /// @notice Perform an action the passkey signed. Anyone may submit it and pay the fee.
    /// @param target the contract to call
    /// @param data the call to make
    /// @param deadline the signature stops working after this time
    /// @param auth the passkey's WebAuthn signature over {actionHash}
    function execute(address target, bytes calldata data, uint256 deadline, WebAuthn.WebAuthnAuth calldata auth)
        external
        returns (bytes memory result)
    {
        if (block.timestamp > deadline) revert Expired();
        uint256 n = nonce;
        bytes32 hash = actionHash(target, data, n, deadline);
        if (!WebAuthn.verify(abi.encodePacked(hash), auth, qx, qy)) revert BadSignature();
        nonce = n + 1;

        bool ok;
        (ok, result) = target.call(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(result, 0x20), mload(result))
            }
        }
        emit Executed(n, target, msg.sender);
    }

    /// @notice Ask to move to a new passkey, for example a new phone. Only through a signed action.
    ///         It takes effect after 48 hours (completePasskeyChange); a new request replaces an old one.
    function setPasskey(bytes32 qx_, bytes32 qy_) external {
        if (msg.sender != address(this)) revert OnlySelf();
        if (qx_ == 0 && qy_ == 0) revert ZeroPasskey();
        uint64 readyAt = uint64(block.timestamp) + PASSKEY_DELAY;
        pendingPasskey = PendingPasskey(qx_, qy_, readyAt);
        emit PasskeyChangeRequested(qx_, qy_, readyAt);
    }

    /// @notice Finish a passkey move once the wait is over. Anyone may submit it.
    function completePasskeyChange() external {
        PendingPasskey memory p = pendingPasskey;
        if (p.readyAt == 0) revert NotWaiting();
        if (block.timestamp < p.readyAt) revert StillWaiting();
        delete pendingPasskey;
        _setPasskey(p.qx, p.qy);
    }

    /// @notice Stop a passkey move that is still waiting. Only through a signed action.
    function cancelPasskeyChange() external {
        if (msg.sender != address(this)) revert OnlySelf();
        if (pendingPasskey.readyAt == 0) revert NotWaiting();
        delete pendingPasskey;
        emit PasskeyChangeCancelled();
    }

    /// @notice What the passkey signs. Tied to this chain, this account and this nonce.
    function actionHash(address target, bytes calldata data, uint256 n, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), target, keccak256(data), n, deadline));
    }

    function _setPasskey(bytes32 qx_, bytes32 qy_) private {
        if (qx_ == 0 && qy_ == 0) revert ZeroPasskey();
        qx = qx_;
        qy = qy_;
        emit PasskeyChanged(qx_, qy_);
    }
}
