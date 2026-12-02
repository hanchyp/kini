// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {KiniPool} from "../src/KiniPool.sol";
import {KiniTypes} from "../src/lib/KiniTypes.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";
import {KiniBase} from "./KiniBase.sol";

contract KiniPoolTest is KiniBase {
    // ================================================================== LP

    function test_deposit_creditsSharesAndCash() public {
        uint256 shares = _lpDeposit(lp, 1_000e6);
        assertEq(pool.sharesOf(lp), shares);
        assertEq(pool.cash(), 1_000e6);
        assertEq(pool.totalAssets(), 1_000e6);
        assertApproxEqAbs(pool.convertToAssets(shares), 1_000e6, 1);
    }

    function test_withdraw_returnsValue() public {
        uint256 shares = _lpDeposit(lp, 1_000e6);
        uint256 before = token.balanceOf(lp);
        vm.prank(lp);
        uint256 amount = pool.withdraw(shares, lp);
        assertApproxEqAbs(amount, 1_000e6, 1);
        assertEq(token.balanceOf(lp), before + amount);
        assertEq(pool.totalShares(), 0);
    }

    function test_withdraw_onlyFromIdleCash() public {
        _standardFinanced();
        uint256 shares = pool.sharesOf(lp);
        vm.prank(lp);
        vm.expectRevert(KiniPool.InsufficientLiquidity.selector);
        pool.withdraw(shares, lp);
        assertEq(pool.maxWithdraw(lp), pool.cash());
    }

    function test_withdraw_revertsAboveShares() public {
        uint256 shares = _lpDeposit(lp, 100e6);
        vm.prank(lp);
        vm.expectRevert(KiniPool.InsufficientShares.selector);
        pool.withdraw(shares + 1, lp);
    }

    function test_inflationAttack_donationDoesNotMovePrice() public {
        address attacker = makeAddr("attacker");
        address victim = makeAddr("victim");
        _lpDeposit(attacker, 1);
        token.mint(attacker, 1_000e6);
        vm.prank(attacker);
        token.transfer(address(pool), 1_000e6); // donation is not counted as pool assets
        uint256 shares = _lpDeposit(victim, 100e6);
        assertApproxEqAbs(pool.convertToAssets(shares), 100e6, 1);
    }

    function test_depositWithAuthorization_gasless() public {
        bytes32 salt = keccak256("salt-1");
        KiniPool.Authorization memory a = _auth(lpKey, lp, 500e6, pool.authorizationNonce(pool.ACTION_DEPOSIT(), salt));
        vm.prank(relayer);
        uint256 shares = pool.depositWithAuthorization(lp, 500e6, salt, a);
        assertEq(pool.sharesOf(lp), shares);
        assertEq(pool.cash(), 500e6);
    }

    function test_authorization_isBoundToAction() public {
        bytes32 salt = keccak256("salt-1");
        // signed as an LP deposit...
        KiniPool.Authorization memory a = _auth(lpKey, lp, 500e6, pool.authorizationNonce(pool.ACTION_DEPOSIT(), salt));
        // ...cannot be replayed as collateral by a relayer
        vm.prank(relayer);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        pool.depositCollateralWithAuthorization(lp, 500e6, salt, a);
    }

    function test_withdrawWithSig() public {
        uint256 shares = _lpDeposit(lp, 100e6);
        KiniTypes.WithdrawShares memory p =
            KiniTypes.WithdrawShares({lp: lp, shares: shares, to: lp, nonce: 0, deadline: block.timestamp + 60});
        bytes memory sig = _sign(lpKey, _digest(KiniTypes.hash(p)));
        vm.prank(relayer);
        pool.withdrawWithSig(p, sig);
        assertEq(pool.sharesOf(lp), 0);
        vm.prank(relayer);
        vm.expectRevert(); // nonce already used
        pool.withdrawWithSig(p, sig);
    }

    // ================================================================== collateral

    function test_collateral_depositAndWithdraw() public {
        _collateral(buyer, 300e6);
        assertEq(pool.buyerOf(buyer).collateral, 300e6);
        assertEq(pool.totalCollateral(), 300e6);
        assertEq(pool.creditLimit(buyer), 300e6); // unverified: 100% collateral
        vm.prank(buyer);
        pool.withdrawCollateral(300e6, buyer);
        assertEq(pool.totalCollateral(), 0);
    }

    function test_collateral_lockedByExposure() public {
        uint256 id = _standardFinanced();
        vm.prank(buyer);
        vm.expectRevert(KiniPool.InsufficientCollateral.selector);
        pool.withdrawCollateral(1, buyer);

        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id);
        vm.prank(buyer);
        pool.withdrawCollateral(400e6, buyer);
        assertEq(pool.buyerOf(buyer).collateral, 0);
    }

    function test_withdrawCollateralWithSig() public {
        _collateral(buyer, 100e6);
        KiniTypes.WithdrawCollateral memory p = KiniTypes.WithdrawCollateral({
            buyer: buyer,
            amount: 100e6,
            to: buyer,
            nonce: 0,
            deadline: block.timestamp + 60
        });
        bytes memory sig = _sign(buyerKey, _digest(KiniTypes.hash(p)));
        vm.prank(relayer);
        pool.withdrawCollateralWithSig(p, sig);
        assertEq(pool.buyerOf(buyer).collateral, 0);
    }

    function test_collateralRatio_tiers() public {
        assertEq(pool.collateralRatioBps(buyer), 10_000);
        pool.setVerified(buyer, true);
        assertEq(pool.collateralRatioBps(buyer), 5_000);

        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 50e6);
        uint256 id = _createApproved(buyer, 50e6, TENOR);
        _finance(id, BPS_150, 0);
        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id); // on time: onTimeVolume reaches tierVolume (50)
        assertEq(pool.collateralRatioBps(buyer), 3_000);
    }

    function test_setVerified_onlyAttester() public {
        vm.prank(buyer);
        vm.expectRevert(KiniPool.NotAttester.selector);
        pool.setVerified(buyer, true);
    }

    // ================================================================== invoices

    function test_createAndApprove() public {
        uint256 id = _create(supplier, buyer, FACE, TENOR);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Created));
        vm.prank(buyer);
        pool.approveInvoice(id);
        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        assertEq(uint8(inv.status), uint8(KiniPool.Status.Approved));
        assertEq(inv.faceAmount, FACE);
        assertEq(inv.supplier, supplier);
        assertEq(inv.buyer, buyer);
    }

    function test_create_rejectsBadInput() public {
        vm.startPrank(supplier);
        vm.expectRevert(KiniPool.SelfInvoice.selector);
        pool.createInvoice(supplier, FACE, uint64(block.timestamp + TENOR), bytes32(0));
        vm.expectRevert(KiniPool.ZeroAmount.selector);
        pool.createInvoice(buyer, 0, uint64(block.timestamp + TENOR), bytes32(0));
        vm.expectRevert(KiniPool.BadTenor.selector);
        pool.createInvoice(buyer, FACE, uint64(block.timestamp), bytes32(0));
        vm.expectRevert(KiniPool.BadTenor.selector);
        pool.createInvoice(buyer, FACE, uint64(block.timestamp + MAX_TENOR + 1), bytes32(0));
        vm.stopPrank();
    }

    function test_approve_onlyBuyerAndOnce() public {
        uint256 id = _create(supplier, buyer, FACE, TENOR);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.NotBuyer.selector);
        pool.approveInvoice(id);
        vm.prank(buyer);
        pool.approveInvoice(id);
        vm.prank(buyer);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.approveInvoice(id);
    }

    function test_createAndApproveWithSig() public {
        KiniTypes.CreateInvoice memory c = KiniTypes.CreateInvoice({
            supplier: supplier,
            buyer: buyer,
            faceAmount: FACE,
            dueDate: uint64(block.timestamp + TENOR),
            refHash: keccak256("doc"),
            nonce: 0,
            deadline: block.timestamp + 60
        });
        vm.prank(relayer);
        uint256 id = pool.createInvoiceWithSig(c, _sign(supplierKey, _digest(KiniTypes.hash(c))));
        assertEq(pool.invoiceOf(id).supplier, supplier);

        KiniTypes.ApproveInvoice memory a =
            KiniTypes.ApproveInvoice({buyer: buyer, invoiceId: id, nonce: 0, deadline: block.timestamp + 60});
        bytes memory wrongSig = _sign(supplierKey, _digest(KiniTypes.hash(a)));
        vm.prank(relayer);
        vm.expectRevert(KiniPool.BadSignature.selector);
        pool.approveInvoiceWithSig(a, wrongSig);

        vm.prank(relayer);
        pool.approveInvoiceWithSig(a, _sign(buyerKey, _digest(KiniTypes.hash(a))));
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Approved));
    }

    function test_sig_expired() public {
        KiniTypes.ApproveInvoice memory a =
            KiniTypes.ApproveInvoice({buyer: buyer, invoiceId: 1, nonce: 0, deadline: block.timestamp - 1});
        bytes memory sig = _sign(buyerKey, _digest(KiniTypes.hash(a)));
        vm.expectRevert(KiniPool.SigExpired.selector);
        pool.approveInvoiceWithSig(a, sig);
    }

    function test_cancel() public {
        uint256 id = _createApproved(buyer, FACE, TENOR);
        vm.prank(buyer);
        vm.expectRevert(KiniPool.NotSupplier.selector);
        pool.cancelInvoice(id);
        vm.prank(supplier);
        pool.cancelInvoice(id);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Cancelled));
    }

    function test_cancel_notAfterFinancing() public {
        uint256 id = _standardFinanced();
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.cancelInvoice(id);
    }

    // ================================================================== financing

    function test_finance_paysSupplierInstantly() public {
        uint256 id = _standardFinanced();
        // discount 6.00, quote fee 0.02 → supplier gets 393.98
        assertEq(token.balanceOf(supplier), 393.98e6);
        assertEq(token.balanceOf(feeRecipient), QFEE);
        assertEq(pool.cash(), 606e6);
        assertEq(pool.outstandingPrincipal(), 394e6);
        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        assertEq(uint8(inv.status), uint8(KiniPool.Status.Financed));
        assertEq(inv.lpIncome, 5.4e6);
        assertEq(inv.protocolFee, 0.6e6);
        assertEq(pool.buyerOf(buyer).exposure, FACE);
        assertEq(pool.totalAssets(), 1_000e6); // nothing accrued yet
    }

    function test_finance_onlyOnce() public {
        uint256 id = _standardFinanced();
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_onlySupplier() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(buyer);
        vm.expectRevert(KiniPool.NotSupplier.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_requiresApproval() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        uint256 id = _create(supplier, buyer, FACE, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_quoteRules() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        KiniTypes.Quote memory q;
        bytes memory sig;

        // expired
        (q, sig) = _quote(id, BPS_150, QFEE);
        vm.warp(block.timestamp + 301);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.QuoteExpired.selector);
        pool.financeInvoice(id, q, sig);

        // for another invoice
        (q, sig) = _quote(id + 1, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadQuote.selector);
        pool.financeInvoice(id, q, sig);

        // discount above the hard cap
        (q, sig) = _quote(id, 1501, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadQuote.selector);
        pool.financeInvoice(id, q, sig);

        // discount below the floor
        (q, sig) = _quote(id, 9, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadQuote.selector);
        pool.financeInvoice(id, q, sig);

        // quote fee above the cap
        (q, sig) = _quote(id, BPS_150, 0.1e6 + 1);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadQuote.selector);
        pool.financeInvoice(id, q, sig);

        // signed by someone who is not an underwriter
        (q,) = _quote(id, BPS_150, QFEE);
        sig = _sign(buyerKey, pool.hashQuote(q));
        vm.prank(supplier);
        vm.expectRevert(KiniPool.UnknownUnderwriter.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_needsFullCollateralWhenUnverified() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 399e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.InsufficientCollateral.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_verifiedBuyerNeedsHalf() public {
        _lpDeposit(lp, 1_000e6);
        pool.setVerified(buyer, true);
        _collateral(buyer, 200e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        _finance(id, BPS_150, QFEE);
        assertEq(pool.availableCredit(buyer), 0);
    }

    function test_finance_concentrationLimit() public {
        _lpDeposit(lp, 500e6); // max exposure per buyer = 50% of 500 = 250
        _collateral(buyer, 400e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.ConcentrationLimit.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_finance_insufficientLiquidity() public {
        _lpDeposit(lp, 1_000e6);
        uint256[3] memory ids;
        for (uint256 i = 0; i < 3; i++) {
            address b = makeAddr(string(abi.encodePacked("buyer", i)));
            _collateral(b, 450e6);
            ids[i] = _createApproved(b, 450e6, TENOR);
        }
        _finance(ids[0], BPS_150, 0);
        _finance(ids[1], BPS_150, 0);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(ids[2], BPS_150, 0);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.InsufficientLiquidity.selector);
        pool.financeInvoice(ids[2], q, sig);
    }

    function test_finance_tenorTooShort() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        uint256 id = _createApproved(buyer, FACE, MIN_TENOR - 1);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id, BPS_150, QFEE);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BadTenor.selector);
        pool.financeInvoice(id, q, sig);
    }

    function test_financeWithSig_relayerCannotChangePrice() public {
        _lpDeposit(lp, 1_000e6);
        _collateral(buyer, 400e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        (KiniTypes.Quote memory q, bytes memory qsig) = _quote(id, BPS_150, QFEE);

        // supplier agreed to 1.00%, relayer tries to use a 1.50% quote
        KiniTypes.FinanceInvoice memory p = KiniTypes.FinanceInvoice({
            supplier: supplier,
            invoiceId: id,
            discountBps: 100,
            quoteFee: QFEE,
            nonce: 0,
            deadline: block.timestamp + 60
        });
        bytes memory psig = _sign(supplierKey, pool.hashFinance(p));
        vm.prank(relayer);
        vm.expectRevert(KiniPool.PriceMismatch.selector);
        pool.financeInvoiceWithSig(p, psig, q, qsig);

        // matching price works, and the money still goes to the supplier
        p.discountBps = BPS_150;
        psig = _sign(supplierKey, pool.hashFinance(p));
        vm.prank(relayer);
        pool.financeInvoiceWithSig(p, psig, q, qsig);
        assertEq(token.balanceOf(supplier), 393.98e6);
        assertEq(token.balanceOf(relayer), 0);
    }

    function test_pause_stopsNewRiskOnly() public {
        uint256 id = _standardFinanced();
        uint256 id2 = _createApproved(buyer, 10e6, TENOR);
        pool.pauseFinancing(true);

        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id2, BPS_150, 0);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.Paused.selector);
        pool.financeInvoice(id2, q, sig);

        token.mint(lp, 1e6);
        vm.startPrank(lp);
        token.approve(address(pool), 1e6);
        vm.expectRevert(KiniPool.Paused.selector);
        pool.deposit(1e6);
        vm.stopPrank();

        // repayment and LP exit keep working
        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id);
        uint256 shares = pool.sharesOf(lp);
        vm.prank(lp);
        pool.withdraw(shares / 2, lp);
    }

    // ================================================================== repayment

    function test_repay_onTime_paysLps() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Repaid));
        assertEq(pool.cash(), 1_005.4e6);
        assertEq(pool.protocolFeesAccrued(), 0.6e6);
        assertEq(pool.outstandingPrincipal(), 0);
        assertEq(pool.totalAssets(), 1_005.4e6);
        KiniPool.Buyer memory b = pool.buyerOf(buyer);
        assertEq(b.exposure, 0);
        assertEq(b.onTimeVolume, FACE);
        assertEq(b.lateCount, 0);
    }

    function test_repay_late_chargesFee() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR + 1);
        assertEq(pool.amountOwed(id), FACE + 0.4e6); // 0.1% for one (started) day
        _repay(buyer, id);
        assertEq(pool.cash(), 1_005.8e6);
        assertEq(pool.buyerOf(buyer).lateCount, 1);
        assertEq(pool.buyerOf(buyer).onTimeVolume, 0);
    }

    function test_repay_lateFeeCapped() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR + 1_000 days);
        assertEq(pool.amountOwed(id), FACE + 40e6); // capped at 10%
    }

    function test_repay_unfinancedGoesToSupplier() public {
        uint256 id = _createApproved(buyer, FACE, TENOR);
        _repay(buyer, id);
        assertEq(token.balanceOf(supplier), FACE);
        assertEq(pool.cash(), 0);
        assertEq(pool.buyerOf(buyer).onTimeVolume, 0); // unfinanced invoices build no credit
    }

    function test_repay_notTwice() public {
        uint256 id = _standardFinanced();
        _repay(buyer, id);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.repay(id);
    }

    function test_autopay_withAuthorization() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory a = _authWindow(
            buyerKey, buyer, FACE, pool.authorizationNonce(pool.ACTION_REPAY(), bytes32(id)), due - 1 days, due + 1
        );

        vm.warp(due);
        vm.prank(relayer);
        vm.expectRevert(KiniPool.AmountMismatch.selector);
        pool.repayWithAuthorization(id, buyer, FACE - 1, a);

        vm.prank(relayer);
        pool.repayWithAuthorization(id, buyer, FACE, a);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Repaid));

        vm.prank(relayer);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.repayWithAuthorization(id, buyer, FACE, a);
    }

    // ================================================================== autopay mandate

    function _repayAuth(uint256 pk, address from, uint256 id, uint256 value, uint256 after_, uint256 before_)
        internal
        view
        returns (KiniPool.Authorization memory)
    {
        return _authWindow(pk, from, value, pool.authorizationNonce(pool.ACTION_REPAY(), bytes32(id)), after_, before_);
    }

    function test_setAutopay_storedAndKeeperPaysOnTime() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory a = _repayAuth(buyerKey, buyer, id, FACE, due - 1 days, due + 1);

        vm.expectEmit(true, true, false, true);
        emit KiniPool.AutopaySet(id, buyer, due - 1 days, due + 1);
        vm.prank(relayer); // anyone may submit it
        pool.setAutopay(id, a);

        KiniPool.Authorization memory stored = pool.autopayOf(id);
        assertEq(stored.validBefore, due + 1);
        assertEq(stored.r, a.r);

        // the keeper (any address) executes the stored mandate at the due date
        vm.warp(due);
        vm.prank(makeAddr("keeper"));
        pool.repayWithAuthorization(id, buyer, FACE, stored);
        assertEq(uint8(pool.invoiceOf(id).status), uint8(KiniPool.Status.Repaid));
        assertEq(pool.buyerOf(buyer).onTimeVolume, FACE);
    }

    function test_setAutopay_onApprovedInvoice_paysSupplier() public {
        uint256 id = _createApproved(buyer, FACE, TENOR);
        uint64 due = pool.invoiceOf(id).dueDate;
        pool.setAutopay(id, _repayAuth(buyerKey, buyer, id, FACE, 0, due + 1));
        uint256 before = token.balanceOf(supplier);
        vm.warp(due);
        pool.repayWithAuthorization(id, buyer, FACE, pool.autopayOf(id));
        assertEq(token.balanceOf(supplier) - before, FACE);
    }

    function test_setAutopay_rejectsWrongSigner() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        // signed by the supplier for the buyer's address
        KiniPool.Authorization memory a = _repayAuth(supplierKey, buyer, id, FACE, 0, due + 1);
        vm.expectRevert(KiniPool.BadSignature.selector);
        pool.setAutopay(id, a);
    }

    function test_setAutopay_rejectsWrongAmountOrNonce() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory wrongAmount = _repayAuth(buyerKey, buyer, id, FACE - 1, 0, due + 1);
        KiniPool.Authorization memory otherInvoice = _repayAuth(buyerKey, buyer, id + 1, FACE, 0, due + 1);
        vm.expectRevert(KiniPool.BadSignature.selector);
        pool.setAutopay(id, wrongAmount);
        vm.expectRevert(KiniPool.BadSignature.selector);
        pool.setAutopay(id, otherInvoice);
    }

    function test_setAutopay_rejectsBadWindow() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory pastDue = _repayAuth(buyerKey, buyer, id, FACE, 0, due + 2);
        KiniPool.Authorization memory expired = _repayAuth(buyerKey, buyer, id, FACE, 0, due - 1);
        KiniPool.Authorization memory empty = _repayAuth(buyerKey, buyer, id, FACE, due + 1, due + 1);
        // valid after the due date: autopay is on-time only
        vm.expectRevert(KiniPool.BadAutopay.selector);
        pool.setAutopay(id, pastDue);
        // already expired
        vm.warp(due);
        vm.expectRevert(KiniPool.BadAutopay.selector);
        pool.setAutopay(id, expired);
        // empty window
        vm.expectRevert(KiniPool.BadAutopay.selector);
        pool.setAutopay(id, empty);
    }

    function test_setAutopay_rejectsClosedInvoice() public {
        uint256 id = _standardFinanced();
        uint64 due = pool.invoiceOf(id).dueDate;
        KiniPool.Authorization memory a = _repayAuth(buyerKey, buyer, id, FACE, 0, due + 1);
        _repay(buyer, id);
        vm.expectRevert(KiniPool.BadStatus.selector);
        pool.setAutopay(id, a);
    }

    // ================================================================== accrual

    function test_accrual_linear() public {
        _standardFinanced();
        vm.warp(block.timestamp + TENOR / 2);
        assertApproxEqAbs(pool.totalAssets(), 1_002.7e6, 2);
    }

    function test_accrual_lateDepositorCannotSnipeYield() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR - 1);
        address sniper = makeAddr("sniper");
        uint256 shares = _lpDeposit(sniper, 1_000e6);
        vm.warp(block.timestamp + 1);
        _repay(buyer, id);
        assertApproxEqAbs(pool.convertToAssets(shares), 1_000e6, 10);
        // the original LP keeps the income
        assertApproxEqAbs(pool.convertToAssets(pool.sharesOf(lp)), 1_005.4e6, 10);
    }

    function test_poke_marksOverdueAndBlocksNewFinancing() public {
        uint256 id = _standardFinanced();
        vm.expectRevert(KiniPool.NotYetDue.selector);
        pool.poke(id);

        vm.warp(block.timestamp + TENOR + 1);
        pool.poke(id);
        assertEq(pool.buyerOf(buyer).overdueCount, 1);
        assertEq(pool.maturedIncome(), 5.4e6);
        assertApproxEqAbs(pool.totalAssets(), 1_005.4e6, 1);

        _collateral(buyer, 50e6);
        uint256 id2 = _createApproved(buyer, 50e6, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id2, BPS_150, 0);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BuyerOverdue.selector);
        pool.financeInvoice(id2, q, sig);

        _repay(buyer, id);
        assertEq(pool.buyerOf(buyer).overdueCount, 0);
        assertEq(pool.maturedIncome(), 0);
    }

    // ================================================================== default

    function test_default_onlyAfterGrace() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR + GRACE);
        vm.expectRevert(KiniPool.GraceNotOver.selector);
        pool.markDefault(id);
    }

    function test_default_fullCollateralCoversLps() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR + GRACE + 1);
        pool.markDefault(id);

        KiniPool.Invoice memory inv = pool.invoiceOf(id);
        assertEq(uint8(inv.status), uint8(KiniPool.Status.Defaulted));
        assertEq(inv.recoverable, 0.4e6); // owed 400.40, seized 400
        KiniPool.Buyer memory b = pool.buyerOf(buyer);
        assertTrue(b.defaulted);
        assertEq(b.collateral, 0);
        assertEq(b.exposure, 0);
        assertEq(pool.cash(), 1_006e6);
        assertEq(pool.totalAssets(), 1_006e6);
        // the supplier keeps the advance
        assertEq(token.balanceOf(supplier), 393.98e6);
    }

    function test_default_partialCollateral_lossThenRecovery() public {
        _lpDeposit(lp, 1_000e6);
        pool.setVerified(buyer, true);
        _collateral(buyer, 200e6);
        uint256 id = _createApproved(buyer, FACE, TENOR);
        _finance(id, BPS_150, QFEE);

        vm.warp(block.timestamp + TENOR + GRACE + 1);
        pool.markDefault(id);
        assertEq(pool.cash(), 806e6);
        assertEq(pool.totalAssets(), 806e6); // LPs lost 194 principal (and the income)
        assertEq(pool.amountOwed(id), 200.4e6);

        _repay(buyer, id); // late recovery
        assertEq(pool.cash(), 1_006.4e6);
        assertEq(pool.amountOwed(id), 0);
        assertTrue(pool.buyerOf(buyer).defaulted); // the record stays
    }

    function test_default_buyerBlockedForever() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR + GRACE + 1);
        pool.markDefault(id);

        _collateral(buyer, 100e6);
        uint256 id2 = _createApproved(buyer, 50e6, TENOR);
        (KiniTypes.Quote memory q, bytes memory sig) = _quote(id2, BPS_150, 0);
        vm.prank(supplier);
        vm.expectRevert(KiniPool.BuyerDefaulted.selector);
        pool.financeInvoice(id2, q, sig);

        // with no exposure left, the remaining collateral can leave
        vm.prank(buyer);
        pool.withdrawCollateral(100e6, buyer);
    }

    // ================================================================== owner

    function test_owner_canOnlyClaimProtocolFees() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id);
        address treasury = makeAddr("treasury");
        pool.claimProtocolFees(treasury);
        assertEq(token.balanceOf(treasury), 0.6e6);
        assertEq(pool.cash(), 1_005.4e6);
        assertEq(pool.protocolFeesAccrued(), 0);
    }

    function test_params_bounded() public {
        KiniPool.Params memory p = defaultParams();
        p.maxDiscountBps = 2_501;
        vm.expectRevert(KiniPool.ParamOutOfRange.selector);
        pool.setParams(p);

        p = defaultParams();
        p.trustedRatioBps = 1_999;
        vm.expectRevert(KiniPool.ParamOutOfRange.selector);
        pool.setParams(p);

        p = defaultParams();
        p.maxQuoteFee = 1e6 + 1;
        vm.expectRevert(KiniPool.ParamOutOfRange.selector);
        pool.setParams(p);

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, buyer));
        pool.setParams(defaultParams());
    }

    function test_balanceMatchesAccounting() public {
        uint256 id = _standardFinanced();
        vm.warp(block.timestamp + TENOR);
        _repay(buyer, id);
        assertEq(
            token.balanceOf(address(pool)), pool.cash() + pool.totalCollateral() + pool.protocolFeesAccrued()
        );
    }

    // ================================================================== helpers

    function _auth(uint256 pk, address from, uint256 value, bytes32 nonce)
        internal
        view
        returns (KiniPool.Authorization memory)
    {
        return _authWindow(pk, from, value, nonce, 0, block.timestamp + 1 hours);
    }

    function _authWindow(uint256 pk, address from, uint256 value, bytes32 nonce, uint256 after_, uint256 before_)
        internal
        view
        returns (KiniPool.Authorization memory a)
    {
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(
            vm,
            pk,
            token.DOMAIN_SEPARATOR(),
            Signing.Auth({
                from: from,
                to: address(pool),
                value: value,
                validAfter: after_,
                validBefore: before_,
                nonce: nonce
            })
        );
        a = KiniPool.Authorization({validAfter: after_, validBefore: before_, v: v, r: r, s: s});
    }
}
