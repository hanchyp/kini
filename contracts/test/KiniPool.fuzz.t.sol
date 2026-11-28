// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {KiniPool} from "../src/KiniPool.sol";
import {KiniBase} from "./KiniBase.sol";

contract KiniPoolFuzzTest is KiniBase {
    /// Every cent of the face amount is accounted for: supplier, underwriter, LPs, protocol.
    function testFuzz_pricing_splitsFaceExactly(uint128 face, uint16 bps, uint128 fee) public {
        face = uint128(bound(face, 1e6, 1_000_000e6));
        bps = uint16(bound(bps, 10, 1500));
        fee = uint128(bound(fee, 0, 0.1e6));
        _lpDeposit(lp, uint256(face) * 3);
        _collateral(buyer, face);
        uint256 id = _createApproved(buyer, face, TENOR);
        _finance(id, bps, fee);

        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        assertEq(uint256(inv.advance) + inv.quoteFee + inv.lpIncome + inv.protocolFee, face);
        assertEq(token.balanceOf(supplier), inv.advance);
    }

    /// Depositing and withdrawing at once never makes money.
    function testFuzz_depositWithdraw_noProfit(uint256 seed, uint256 amount) public {
        seed = bound(seed, 1, 1_000_000e6);
        amount = bound(amount, 1, 1_000_000e6);
        _lpDeposit(lp, seed);
        address other = makeAddr("other");
        uint256 shares = _lpDeposit(other, amount);
        vm.prank(other);
        uint256 out = pool.withdraw(shares, other);
        assertLe(out, amount);
    }

    /// The late fee never exceeds 10% of the face amount.
    function testFuzz_lateFee_capped(uint256 lateBy) public {
        lateBy = bound(lateBy, 0, 3_650 days);
        uint256 id = _standardFinanced();
        vm.warp(pool.invoiceOf(id).dueDate + lateBy);
        assertLe(pool.amountOwed(id), uint256(FACE) * 110 / 100);
    }

    /// Repaying at any time returns at least the principal plus LP income to the pool.
    function testFuzz_repay_returnsPrincipalAndIncome(uint16 bps, uint64 tenor, uint64 when) public {
        bps = uint16(bound(bps, 10, 1500));
        tenor = uint64(bound(tenor, MIN_TENOR, MAX_TENOR));
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, FACE);
        uint256 id = _createApproved(buyer, FACE, tenor);
        _finance(id, bps, 0);
        vm.warp(block.timestamp + bound(when, 0, uint256(tenor) + 30 days));
        _repay(buyer, id);

        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        assertGe(pool.cash(), 1_000e6 + inv.lpIncome);
        assertEq(pool.outstandingPrincipal(), 0);
        assertEq(token.balanceOf(address(pool)), pool.cash() + pool.totalCollateral() + pool.protocolFeesAccrued());
    }
}
