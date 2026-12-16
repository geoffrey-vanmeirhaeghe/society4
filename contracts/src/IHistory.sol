// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

/// @notice Tells whether two people share real history, for example a circle they were both in
///         or contributions one of them confirmed for the other. Circles will implement this.
interface IHistory {
    function hasHistory(uint256 a, uint256 b) external view returns (bool);
}
