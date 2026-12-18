// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {Society4Log} from "../src/Society4Log.sol";

/// @title Deploy the Society4 log
/// @notice Creates the log through the standard CREATE2 deployer, with a fixed salt, so the same
///         deploy key gives the same address on Chiado (test) and on Gnosis (real).
///         Running it again is safe: an existing log is left alone.
///
///         The deploy key becomes the admin (the core team). WRITER is the backbone server's key.
///
///         Usage (see contracts/README.md):
///           WRITER=0x... forge script script/Deploy.s.sol --rpc-url chiado --broadcast --private-key $DEPLOY_KEY
contract Deploy is Script {
    /// @dev The well-known CREATE2 deployer (present on Gnosis, Chiado and anvil).
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 constant SALT = keccak256("society4.log.v1");

    function run() external returns (address log) {
        require(CREATE2_DEPLOYER.code.length > 0, "no CREATE2 deployer on this chain");
        address writer = vm.envAddress("WRITER");

        vm.startBroadcast();
        (, address admin,) = vm.readCallers();
        log = _deploy(abi.encodePacked(type(Society4Log).creationCode, abi.encode(admin, writer)));
        // The backbone key can move later; keep the one asked for.
        if (Society4Log(log).writer() != writer) Society4Log(log).setWriter(writer);
        vm.stopBroadcast();

        if (block.chainid != 31337) {
            string memory json = vm.serializeAddress("deployment", "log", log);
            vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json"));
        }
        console.log("S4_LOG=%s", log);
    }

    /// @dev CREATE2 through the standard deployer; skipped when the contract is already there.
    function _deploy(bytes memory initCode) private returns (address addr) {
        addr = vm.computeCreate2Address(SALT, keccak256(initCode), CREATE2_DEPLOYER);
        if (addr.code.length > 0) return addr;
        (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(SALT, initCode));
        require(ok && addr.code.length > 0, "deploy failed");
    }
}
