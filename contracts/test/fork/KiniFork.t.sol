// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {KiniPool} from "../../src/KiniPool.sol";
import {KiniTypes} from "../../src/lib/KiniTypes.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8Kini is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice Full Kini flow against the REAL tUSD8 (EIP-3009) on a local fork of Aevum testnet.
///         Run with: pnpm contracts:test-fork
contract KiniForkTest is Test {
    ITUSD8Kini constant TUSD8 = ITUSD8Kini(0x456569838f1d43009A91ebA4263147Afd7233483);

    KiniPool internal pool;
    address internal lp;
    uint256 internal lpKey;
    address internal buyer;
    uint256 internal buyerKey;
    address internal underwriter;
    uint256 internal uwKey;
    address internal supplier = makeAddr("supplier");
    address internal relayer = makeAddr("relayer");

    function test_realTusd8_gaslessFinanceAndAutopay() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        _deploy();
        _gaslessDeposits();
        uint256 id = _financeInvoice();
        assertEq(TUSD8.balanceOf(supplier), 394e6);
        _autopay(id);

        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Repaid));
        assertEq(pool.cash(), 1_005.4e6);
        assertEq(TUSD8.balanceOf(address(pool)), pool.cash() + pool.totalCollateral() + pool.protocolFeesAccrued());
    }

    function _deploy() internal {
        (lp, lpKey) = makeAddrAndKey("lp");
        (buyer, buyerKey) = makeAddrAndKey("buyer");
        (underwriter, uwKey) = makeAddrAndKey("underwriter");
        pool = new KiniPool(
            TUSD8,
            address(this),
            60,
            120 days,
            120,
            KiniPool.Params({
                minDiscountBps: 10,
                maxDiscountBps: 1500,
                protocolFeeBps: 1000,
                lateFeeBpsPerDay: 10,
                maxBuyerExposureBps: 5000,
                verifiedRatioBps: 5000,
                trustedRatioBps: 3000,
                maxQuoteFee: 0.1e6,
                tierVolume: 50e6
            })
        );
        pool.setUnderwriter(underwriter, true);
        deal(address(TUSD8), lp, 1_000e6);
        deal(address(TUSD8), buyer, 1_000e6);
    }

    function _gaslessDeposits() internal {
        bytes32 salt = keccak256("fork-deposit");
        KiniPool.Authorization memory a = _auth(
            lpKey, lp, 1_000e6, pool.authorizationNonce(pool.ACTION_DEPOSIT(), salt), 0, block.timestamp + 1 hours
        );
        vm.prank(relayer);
        pool.depositWithAuthorization(lp, 1_000e6, salt, a);

        salt = keccak256("fork-collateral");
        a = _auth(
            buyerKey, buyer, 400e6, pool.authorizationNonce(pool.ACTION_COLLATERAL(), salt), 0, block.timestamp + 1 hours
        );
        vm.prank(relayer);
        pool.depositCollateralWithAuthorization(buyer, 400e6, salt, a);
    }

    function _financeInvoice() internal returns (uint256 id) {
        vm.prank(supplier);
        id = pool.createInvoice(buyer, 400e6, uint64(block.timestamp + 1 days), keccak256("doc"));
        vm.prank(buyer);
        pool.approveInvoice(id);
        KiniTypes.Quote memory q = KiniTypes.Quote({
            invoiceId: id,
            discountBps: 150,
            quoteFee: 0,
            feeRecipient: address(0),
            validUntil: uint64(block.timestamp + 300)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(uwKey, pool.hashQuote(q));
        vm.prank(supplier);
        pool.financeInvoice(id, q, abi.encodePacked(r, s, v));
    }

    function _autopay(uint256 id) internal {
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory a = _auth(
            buyerKey, buyer, 400e6, pool.authorizationNonce(pool.ACTION_REPAY(), bytes32(id)), due - 1 hours, due + 1
        );
        vm.warp(due);
        vm.prank(relayer);
        pool.repayWithAuthorization(id, buyer, 400e6, a);
    }

    function _auth(
        uint256 pk,
        address from,
        uint256 value,
        bytes32 nonce,
        uint256 validAfter,
        uint256 validBefore
    ) internal view returns (KiniPool.Authorization memory) {
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(
            vm,
            pk,
            TUSD8.DOMAIN_SEPARATOR(),
            Signing.Auth({from: from, to: address(pool), value: value, validAfter: validAfter, validBefore: validBefore, nonce: nonce})
        );
        return KiniPool.Authorization({validAfter: validAfter, validBefore: validBefore, v: v, r: r, s: s});
    }
}
