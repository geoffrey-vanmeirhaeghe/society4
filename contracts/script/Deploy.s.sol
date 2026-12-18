// SPDX-License-Identifier: EUPL-1.2
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {Identity} from "../src/Identity.sol";
import {Circles} from "../src/Circles.sol";
import {RequestLog} from "../src/RequestLog.sol";
import {ContributionLog} from "../src/ContributionLog.sol";
import {ReviewerPool} from "../src/ReviewerPool.sol";
import {PasskeyAccountFactory} from "../src/wallet/PasskeyAccountFactory.sol";

/// @title Deploy the Society4 backbone
/// @notice Every contract is created through the standard CREATE2 deployer, with a fixed salt.
///         With the same deploy key, the contracts land on the same addresses on Chiado (test)
///         and on Gnosis (real), and so does every person's hidden wallet. That makes the move
///         from the test network to the real one much simpler.
///
///         Running it again is safe: contracts that already exist are left alone.
///
///         Usage (see contracts/README.md):
///           REQUEST_SERVER=0x... forge script script/Deploy.s.sol --rpc-url chiado --broadcast --private-key $DEPLOY_KEY
contract Deploy is Script {
    /// @dev The well-known CREATE2 deployer (present on Gnosis, Chiado and anvil).
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 constant SALT = keccak256("society4.backbone.v1");

    struct Deployment {
        address identity;
        address circles;
        address requestLog;
        address contributionLog;
        address passkeyFactory;
        address reviewerPool;
    }

    function run() external returns (Deployment memory d) {
        require(CREATE2_DEPLOYER.code.length > 0, "no CREATE2 deployer on this chain");
        address requestServer = vm.envAddress("REQUEST_SERVER");

        vm.startBroadcast();
        (, address admin,) = vm.readCallers();

        d.identity = _deploy(abi.encodePacked(type(Identity).creationCode, abi.encode(admin)));
        d.circles = _deploy(abi.encodePacked(type(Circles).creationCode, abi.encode(d.identity)));
        d.requestLog = _deploy(abi.encodePacked(type(RequestLog).creationCode, abi.encode(d.identity, requestServer)));
        d.contributionLog = _deploy(
            abi.encodePacked(type(ContributionLog).creationCode, abi.encode(d.identity, d.circles, d.requestLog))
        );
        d.passkeyFactory = _deploy(type(PasskeyAccountFactory).creationCode);
        // The reviewer pool is deployed but not switched on: until it has reviewers, the core team
        // approves apps. Switch it on with ContributionLog.setReviewerPool once 2 reviewers are added.
        d.reviewerPool =
            _deploy(abi.encodePacked(type(ReviewerPool).creationCode, abi.encode(d.identity, d.contributionLog)));

        Identity identity = Identity(d.identity);
        // The request service key can move later (RequestLog.setServer); keep what's live.
        if (RequestLog(d.requestLog).server() != requestServer) RequestLog(d.requestLog).setServer(requestServer);
        // Importing is only for moving history over from the test network (see MIGRATION.md).
        // A normal deployment closes it at once, so nothing can ever be copied in.
        if (!vm.envOr("KEEP_IMPORT_OPEN", false)) {
            if (identity.importOpen()) identity.closeImport();
            if (Circles(d.circles).importOpen()) Circles(d.circles).closeImport();
            if (RequestLog(d.requestLog).importOpen()) RequestLog(d.requestLog).closeImport();
            if (ContributionLog(d.contributionLog).importOpen()) ContributionLog(d.contributionLog).closeImport();
        }
        vm.stopBroadcast();

        _save(d);
    }

    /// @dev CREATE2 through the standard deployer; skipped when the contract is already there.
    function _deploy(bytes memory initCode) private returns (address addr) {
        addr = vm.computeCreate2Address(SALT, keccak256(initCode), CREATE2_DEPLOYER);
        if (addr.code.length > 0) return addr;
        (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(SALT, initCode));
        require(ok && addr.code.length > 0, "deploy failed");
    }

    /// @dev Writes deployments/<chain id>.json, and prints the settings for the backbone server.
    function _save(Deployment memory d) private {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "identity", d.identity);
        vm.serializeAddress(k, "circles", d.circles);
        vm.serializeAddress(k, "requestLog", d.requestLog);
        vm.serializeAddress(k, "contributionLog", d.contributionLog);
        vm.serializeAddress(k, "passkeyFactory", d.passkeyFactory);
        string memory json = vm.serializeAddress(k, "reviewerPool", d.reviewerPool);
        if (block.chainid != 31337) {
            vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/", vm.toString(block.chainid), ".json"));
        }
        console.log("S4_IDENTITY=%s", d.identity);
        console.log("S4_CIRCLES=%s", d.circles);
        console.log("S4_REQUEST_LOG=%s", d.requestLog);
        console.log("S4_CONTRIBUTION_LOG=%s", d.contributionLog);
        console.log("S4_PASSKEY_FACTORY=%s", d.passkeyFactory);
        console.log("S4_REVIEWER_POOL=%s", d.reviewerPool);
    }
}
