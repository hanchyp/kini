// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {KiniPool} from "../src/KiniPool.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys KiniPool.
///   - Aevum testnet (44005) and the local fork (440050): uses the real tUSD8.
///   - anvil (31337) only: deploys MockUSD8 first and mints 1,000 to the deployer.
///   - Anywhere else it stops, rather than deploy a token anyone can mint.
///
///   Env (all optional):
///     DEMO=true          short times so due dates and defaults can be shown live (default true)
///     UNDERWRITER=0x..   address allowed to sign quotes (default: anvil #9 on local chains, else deployer)
///     ATTESTER=0x..      address allowed to verify buyers (default: deployer)
///
///   Times (SPEC §8.1): demo = minTenor 60 s, grace 120 s; production = minTenor 1 day, grace 7 days.
///
///   forge script script/DeployKini.s.sol --rpc-url aevum --broadcast --legacy --account <keystore>
contract DeployKini is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;
    uint256 constant FORK_CHAIN = 440050;
    /// anvil account #9: the web app's underwriter on local chains (public key, never used on Aevum).
    address constant DEV_UNDERWRITER = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720;

    function run() external returns (KiniPool pool, address token) {
        bool demo = vm.envOr("DEMO", true);

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        bool localChain = block.chainid == ANVIL_CHAIN || block.chainid == FORK_CHAIN;
        address underwriter = vm.envOr("UNDERWRITER", localChain ? DEV_UNDERWRITER : deployer);
        address attester = vm.envOr("ATTESTER", deployer);

        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == ANVIL_CHAIN, "tUSD8 not found on this chain. Check the RPC (Aevum testnet is 44005).");
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 1_000e6);
            token = address(mock);
        }

        KiniPool.Params memory p = KiniPool.Params({
            minDiscountBps: 10,
            maxDiscountBps: 1500,
            protocolFeeBps: 1000,
            lateFeeBpsPerDay: 10,
            maxBuyerExposureBps: demo ? 5000 : 2000,
            verifiedRatioBps: 5000,
            trustedRatioBps: 3000,
            maxQuoteFee: 0.1e6,
            tierVolume: demo ? 50e6 : 10_000e6
        });
        pool = new KiniPool(
            IERC20(token), deployer, demo ? 60 : 1 days, 120 days, demo ? 120 : 7 days, p
        );
        pool.setUnderwriter(underwriter, true);
        pool.setAttester(attester, true);
        vm.stopBroadcast();

        console.log("chainId     ", block.chainid);
        console.log("block       ", block.number);
        console.log("token       ", token);
        console.log("KiniPool    ", address(pool));
        console.log("underwriter ", underwriter);
        console.log("attester    ", attester);
        console.log("demo params ", demo);
    }
}
