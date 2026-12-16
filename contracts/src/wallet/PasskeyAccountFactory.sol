// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.24;

import {PasskeyAccount} from "./PasskeyAccount.sol";

/// @title Creates hidden wallets
/// @notice Each passkey gets one account at an address known in advance, so an app can show
///         and use the address before anything is on-chain. Any app server can create it.
contract PasskeyAccountFactory {
    event AccountCreated(address indexed account, bytes32 qx, bytes32 qy);

    /// @notice Create the account for this passkey, or return it if it already exists.
    function create(bytes32 qx, bytes32 qy) external returns (PasskeyAccount account) {
        address predicted = addressOf(qx, qy);
        if (predicted.code.length > 0) return PasskeyAccount(predicted);
        account = new PasskeyAccount{salt: _salt(qx, qy)}(qx, qy);
        emit AccountCreated(address(account), qx, qy);
    }

    /// @notice The address the account for this passkey has (or will have).
    function addressOf(bytes32 qx, bytes32 qy) public view returns (address) {
        bytes32 codeHash = keccak256(abi.encodePacked(type(PasskeyAccount).creationCode, abi.encode(qx, qy)));
        return
            address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(qx, qy), codeHash)))));
    }

    function _salt(bytes32 qx, bytes32 qy) private pure returns (bytes32) {
        return keccak256(abi.encode(qx, qy));
    }
}
