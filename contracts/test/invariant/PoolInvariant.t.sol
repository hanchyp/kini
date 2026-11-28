// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {KiniPool} from "../../src/KiniPool.sol";
import {KiniTypes} from "../../src/lib/KiniTypes.sol";
import {MockUSD8} from "../../src/mocks/MockUSD8.sol";

/// @dev Drives KiniPool with random actions from a few fixed actors. Calls that the pool rejects
///      are swallowed; the invariants check that whatever succeeded kept the books straight.
contract PoolHandler is Test {
    MockUSD8 public token;
    KiniPool public pool;
    uint256 internal underwriterKey;

    address[] public lps;
    address[] public buyers;
    address[] public suppliers;
    uint256[] public ids;

    /// Ghost: how many times each invoice was financed successfully.
    mapping(uint256 id => uint256) public financedCount;
    /// Ghost: highest status ever observed per invoice (status must never go back).
    mapping(uint256 id => uint8) public maxStatus;
    bool public statusWentBack;

    constructor(MockUSD8 token_, KiniPool pool_, uint256 underwriterKey_) {
        token = token_;
        pool = pool_;
        underwriterKey = underwriterKey_;
        for (uint256 i = 0; i < 3; i++) {
            lps.push(makeAddr(string.concat("lp", vm.toString(i))));
            buyers.push(makeAddr(string.concat("buyer", vm.toString(i))));
            suppliers.push(makeAddr(string.concat("supplier", vm.toString(i))));
        }
    }

    function idCount() external view returns (uint256) {
        return ids.length;
    }

    function buyerCount() external view returns (uint256) {
        return buyers.length;
    }

    // ------------------------------------------------------------------ actions

    function lpDeposit(uint256 who, uint256 amount) external {
        address a = lps[who % lps.length];
        amount = bound(amount, 1e6, 5_000e6);
        token.mint(a, amount);
        vm.startPrank(a);
        token.approve(address(pool), amount);
        try pool.deposit(amount) {} catch {}
        vm.stopPrank();
    }

    function lpWithdraw(uint256 who, uint256 fraction) external {
        address a = lps[who % lps.length];
        uint256 shares = pool.sharesOf(a) * bound(fraction, 1, 100) / 100;
        if (shares == 0) return;
        vm.prank(a);
        try pool.withdraw(shares, a) {} catch {}
    }

    function addCollateral(uint256 who, uint256 amount) external {
        address b = buyers[who % buyers.length];
        amount = bound(amount, 1e6, 2_000e6);
        token.mint(b, amount);
        vm.startPrank(b);
        token.approve(address(pool), amount);
        pool.depositCollateral(amount);
        vm.stopPrank();
    }

    function withdrawCollateral(uint256 who, uint256 amount) external {
        address b = buyers[who % buyers.length];
        amount = bound(amount, 1, 2_000e6);
        vm.prank(b);
        try pool.withdrawCollateral(amount, b) {} catch {}
    }

    function verify(uint256 who, bool v) external {
        pool.setVerified(buyers[who % buyers.length], v);
    }

    function createAndApprove(uint256 s, uint256 b, uint256 face, uint256 tenor, bool approve) external {
        address sup = suppliers[s % suppliers.length];
        address buy = buyers[b % buyers.length];
        face = bound(face, 1e6, 1_000e6);
        tenor = bound(tenor, 1, 30 days);
        vm.prank(sup);
        uint256 id = pool.createInvoice(buy, uint128(face), uint64(block.timestamp + tenor), bytes32(face));
        ids.push(id);
        _observe(id);
        if (approve) {
            vm.prank(buy);
            try pool.approveInvoice(id) {} catch {}
            _observe(id);
        }
    }

    function finance(uint256 idSeed, uint256 bps, uint256 fee) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        KiniTypes.Quote memory q = KiniTypes.Quote({
            invoiceId: id,
            discountBps: uint16(bound(bps, 0, 2_000)), // sometimes outside the allowed range on purpose
            quoteFee: uint128(bound(fee, 0, 0.2e6)),
            feeRecipient: address(0xFEE),
            validUntil: uint64(block.timestamp + 300)
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(underwriterKey, pool.hashQuote(q));
        vm.prank(inv.supplier);
        try pool.financeInvoice(id, q, abi.encodePacked(r, s, v)) {
            financedCount[id] += 1;
        } catch {}
        _observe(id);
    }

    function repay(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        uint256 owed = pool.amountOwed(id);
        if (owed == 0) return;
        address payer = pool.invoiceOf(id).buyer;
        token.mint(payer, owed);
        vm.startPrank(payer);
        token.approve(address(pool), owed);
        try pool.repay(id) {} catch {}
        vm.stopPrank();
        _observe(id);
    }

    function poke(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        try pool.poke(id) {} catch {}
    }

    function markDefault(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        try pool.markDefault(id) {} catch {}
        _observe(id);
    }

    function cancel(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        vm.prank(pool.invoiceOf(id).supplier);
        try pool.cancelInvoice(id) {} catch {}
        _observe(id);
    }

    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 10 days));
    }

    // ------------------------------------------------------------------ ghosts

    /// Allowed moves: Created→Approved|Cancelled, Approved→Financed|Repaid|Cancelled,
    /// Financed→Repaid|Defaulted. Repaid, Defaulted and Cancelled are terminal.
    function _observe(uint256 id) internal {
        uint8 s = uint8(pool.invoiceOf(id).status);
        uint8 prev = maxStatus[id];
        if (s == prev) return;
        if (!_allowed(prev, s)) statusWentBack = true;
        maxStatus[id] = s;
    }

    function _allowed(uint8 prev, uint8 s) internal pure returns (bool) {
        uint8 created = uint8(KiniPool.Status.Created);
        uint8 approved = uint8(KiniPool.Status.Approved);
        uint8 financed = uint8(KiniPool.Status.Financed);
        uint8 repaid = uint8(KiniPool.Status.Repaid);
        uint8 defaulted = uint8(KiniPool.Status.Defaulted);
        uint8 cancelled = uint8(KiniPool.Status.Cancelled);
        if (prev == 0) return s == created;
        if (prev == created) return s == approved || s == cancelled;
        if (prev == approved) return s == financed || s == repaid || s == cancelled;
        if (prev == financed) return s == repaid || s == defaulted;
        return false;
    }
}

contract PoolInvariantTest is Test {
    MockUSD8 internal token;
    KiniPool internal pool;
    PoolHandler internal handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        (address underwriter, uint256 key) = makeAddrAndKey("underwriter");
        token = new MockUSD8();
        pool = new KiniPool(
            IERC20(address(token)),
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
        handler = new PoolHandler(token, pool, key);
        pool.setUnderwriter(underwriter, true);
        pool.setAttester(address(handler), true);
        targetContract(address(handler));
    }

    /// Sanity check that the handler's happy path really finances and repays, so the invariants
    /// are not only exercising rejected calls.
    function test_handlerReachesFinancedAndRepaid() public {
        handler.lpDeposit(0, 5_000e6);
        handler.addCollateral(0, 1_000e6);
        handler.createAndApprove(0, 0, 400e6, 10 days, true);
        uint256 id = handler.ids(0);
        handler.finance(0, 150, 0.02e6);
        assertEq(handler.financedCount(id), 1);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Financed));
        handler.repay(0);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Repaid));
        assertFalse(handler.statusWentBack());
    }

    /// SPEC §5.1: the token balance is exactly LP cash + collateral + protocol fees.
    function invariant_balanceMatchesBooks() public view {
        assertEq(token.balanceOf(address(pool)), pool.cash() + pool.totalCollateral() + pool.protocolFeesAccrued());
    }

    /// SPEC §5.2: an invoice is financed at most once and its status never moves back.
    function invariant_financedAtMostOnce() public view {
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            assertLe(handler.financedCount(handler.ids(i)), 1);
        }
        assertFalse(handler.statusWentBack());
    }

    /// Exposure and outstanding principal equal the sums over Financed invoices.
    function invariant_exposureAndPrincipalMatchInvoices() public view {
        uint256 n = handler.idCount();
        uint256 principal;
        uint256[] memory exposure = new uint256[](3);
        for (uint256 i = 0; i < n; i++) {
            KiniPool.Invoice memory inv = pool.invoiceOf(handler.ids(i));
            if (inv.status != KiniPool.Status.Financed) continue;
            principal += uint256(inv.advance) + inv.quoteFee;
            for (uint256 j = 0; j < 3; j++) {
                if (handler.buyers(j) == inv.buyer) exposure[j] += inv.faceAmount;
            }
        }
        assertEq(pool.outstandingPrincipal(), principal);
        for (uint256 j = 0; j < 3; j++) {
            assertEq(pool.buyerOf(handler.buyers(j)).exposure, exposure[j]);
        }
    }

    /// SPEC §5.5: every financed invoice was priced inside the allowed range.
    function invariant_pricesWithinBounds() public view {
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            KiniPool.Invoice memory inv = pool.invoiceOf(handler.ids(i));
            if (inv.financedAt == 0) continue;
            assertGe(inv.discountBps, 10);
            assertLe(inv.discountBps, 1500);
            assertLe(inv.quoteFee, 0.1e6);
        }
    }

    /// SPEC §5.6: LPs can never be owed more idle cash than the pool holds.
    function invariant_cashCoveredByBalance() public view {
        assertLe(pool.cash(), token.balanceOf(address(pool)));
        assertGe(pool.totalAssets(), pool.cash());
    }
}
