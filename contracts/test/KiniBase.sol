// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {KiniPool} from "../src/KiniPool.sol";
import {KiniTypes} from "../src/lib/KiniTypes.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @dev Shared setup and helpers for KiniPool tests. Times use the demo parameters from SPEC §8.1.
abstract contract KiniBase is Test {
    MockUSD8 internal token;
    KiniPool internal pool;

    address internal supplier;
    uint256 internal supplierKey;
    address internal buyer;
    uint256 internal buyerKey;
    address internal lp;
    uint256 internal lpKey;
    address internal underwriter;
    uint256 internal underwriterKey;
    address internal feeRecipient = makeAddr("feeRecipient");
    address internal relayer = makeAddr("relayer");

    uint64 internal constant MIN_TENOR = 60;
    uint64 internal constant MAX_TENOR = 120 days;
    uint64 internal constant GRACE = 120;
    uint128 internal constant FACE = 400e6;
    uint64 internal constant TENOR = 60 days;
    uint16 internal constant BPS_150 = 150;
    uint128 internal constant QFEE = 0.02e6;

    function defaultParams() internal pure returns (KiniPool.Params memory) {
        return KiniPool.Params({
            minDiscountBps: 10,
            maxDiscountBps: 1500,
            protocolFeeBps: 1000,
            lateFeeBpsPerDay: 10,
            maxBuyerExposureBps: 5000,
            verifiedRatioBps: 5000,
            trustedRatioBps: 3000,
            maxQuoteFee: 0.1e6,
            tierVolume: 50e6
        });
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        (supplier, supplierKey) = makeAddrAndKey("supplier");
        (buyer, buyerKey) = makeAddrAndKey("buyer");
        (lp, lpKey) = makeAddrAndKey("lp");
        (underwriter, underwriterKey) = makeAddrAndKey("underwriter");

        token = new MockUSD8();
        pool = new KiniPool(IERC20(address(token)), address(this), MIN_TENOR, MAX_TENOR, GRACE, defaultParams());
        pool.setUnderwriter(underwriter, true);
        pool.setAttester(address(this), true);

        token.mint(lp, 10_000e6);
        token.mint(buyer, 10_000e6);
    }

    // ------------------------------------------------------------------ actions

    function _lpDeposit(address who, uint256 amount) internal returns (uint256 shares) {
        token.mint(who, amount);
        vm.startPrank(who);
        token.approve(address(pool), amount);
        shares = pool.deposit(amount);
        vm.stopPrank();
    }

    function _collateral(address who, uint256 amount) internal {
        token.mint(who, amount);
        vm.startPrank(who);
        token.approve(address(pool), amount);
        pool.depositCollateral(amount);
        vm.stopPrank();
    }

    function _create(address s, address b, uint128 face, uint64 tenor) internal returns (uint256 id) {
        vm.prank(s);
        id = pool.createInvoice(b, face, uint64(block.timestamp) + tenor, keccak256("invoice-doc"));
    }

    function _createApproved(address b, uint128 face, uint64 tenor) internal returns (uint256 id) {
        id = _create(supplier, b, face, tenor);
        vm.prank(b);
        pool.approveInvoice(id);
    }

    function _quote(uint256 id, uint16 bps, uint128 fee)
        internal
        view
        returns (KiniTypes.Quote memory q, bytes memory sig)
    {
        q = KiniTypes.Quote({
            invoiceId: id,
            discountBps: bps,
            quoteFee: fee,
            feeRecipient: feeRecipient,
            validUntil: uint64(block.timestamp + 300)
        });
        sig = _sign(underwriterKey, pool.hashQuote(q));
    }

    function _finance(uint256 id, uint16 bps, uint128 fee) internal returns (uint256 advance) {
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, bps, fee);
        vm.prank(supplier);
        advance = pool.financeInvoice(id, q, sig);
    }

    function _repay(address payer, uint256 id) internal {
        uint256 owed = pool.amountOwed(id);
        token.mint(payer, owed);
        vm.startPrank(payer);
        token.approve(address(pool), owed);
        pool.repay(id);
        vm.stopPrank();
    }

    /// Standard scenario: LP deposits 1,000, buyer posts 400 collateral, a 400 invoice is financed
    /// at 1.5% with a 0.02 quote fee. Supplier receives 393.98.
    function _standardFinanced() internal returns (uint256 id) {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        id = _createApproved(buyer, FACE, TENOR);
        _finance(id, BPS_150, QFEE);
    }

    // ------------------------------------------------------------------ signing

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _digest(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", pool.domainSeparator(), structHash));
    }
}
