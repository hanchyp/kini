// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console, stdStorage, StdStorage} from "forge-std/Test.sol";

/// @notice Finds which storage slot holds tUSD8 balances, so the local fork can top up test
///         accounts with `anvil_setStorageAt` (used by web/src/app/api/dev/fund/route.ts).
///         Run with: pnpm contracts:test-fork
contract BalanceSlotTest is Test {
    using stdStorage for StdStorage;

    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    /// Mapping slot of balances in the deployed tUSD8 (found by this test).
    uint256 constant EXPECTED_SLOT = 11;

    function test_tusd8BalanceSlot() public {
        address who = address(0xBEEF);
        uint256 slot = stdstore.target(TUSD8).sig("balanceOf(address)").with_key(who).find();
        uint256 base = type(uint256).max;
        for (uint256 i = 0; i < 64; i++) {
            if (uint256(keccak256(abi.encode(who, i))) == slot) base = i;
        }
        console.log("tUSD8 balance mapping slot:", base);
        assertEq(base, EXPECTED_SLOT);
    }
}
