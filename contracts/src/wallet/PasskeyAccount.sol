// SPDX-License-Identifier: AGPL-3.0-only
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

    event Executed(uint256 indexed nonce, address indexed target, address relayer);
    event PasskeyChanged(bytes32 qx, bytes32 qy);

    error Expired();
    error BadSignature();
    error OnlySelf();
    error ZeroPasskey();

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

    /// @notice Move to a new passkey, for example a new phone. Only through a signed action.
    function setPasskey(bytes32 qx_, bytes32 qy_) external {
        if (msg.sender != address(this)) revert OnlySelf();
        _setPasskey(qx_, qy_);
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
