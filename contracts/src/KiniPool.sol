// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {KiniTypes} from "./lib/KiniTypes.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009Receive {
    function DOMAIN_SEPARATOR() external view returns (bytes32);

    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title KiniPool
/// @notice Invoice financing (reverse factoring) on Aevum. LPs fund a pool; buyers post collateral
///         and approve invoices; suppliers cash out approved invoices today at a discount priced by a
///         registered underwriter; buyers repay the pool at the due date. If a buyer defaults, its
///         collateral is seized for the pool. See docs/SPEC.md §8.
/// @dev Rules that protect money are enforced here, never by the off-chain agents:
///      - one invoice is financed at most once, and status only moves forward;
///      - exposure is capped by collateral (100% for unverified buyers) and by pool concentration;
///      - quotes must be signed by an underwriter and stay inside owner-set, hard-bounded ranges;
///      - the owner has no function that moves LP cash or buyer collateral;
///      - pausing only stops new risk (financing, LP deposits), never repayments or exits.
///      LP shares are internal, non-transferable records (no new token). NAV accrues each financed
///      invoice's LP income linearly until its due date so late depositors cannot snipe yield.
contract KiniPool is EIP712, Ownable2Step, ReentrancyGuard, Nonces {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ constants

    uint256 internal constant BPS = 10_000;
    /// Late fee never exceeds 10% of the invoice face amount.
    uint256 internal constant MAX_LATE_FEE_BPS = 1_000;
    /// Virtual shares/assets (decimals offset 6) defeat the first-depositor inflation attack.
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;
    uint256 internal constant RATE_SCALE = 1e18;
    uint256 internal constant MAX_TENOR_CAP = 365 days;

    // Hard bounds for owner-set parameters (SPEC §8.1).
    uint256 internal constant MAX_DISCOUNT_CAP_BPS = 2_500;
    uint256 internal constant MAX_QUOTE_FEE_CAP = 1e6; // 1 tUSD8 (6 decimals)
    uint256 internal constant MAX_PROTOCOL_FEE_BPS = 3_000;
    uint256 internal constant MAX_LATE_FEE_PER_DAY_BPS = 50;
    uint256 internal constant MAX_BUYER_EXPOSURE_CAP_BPS = 5_000;
    uint256 internal constant MIN_COLLATERAL_RATIO_BPS = 2_000;

    /// Actions an EIP-3009 authorization can be bound to. See `authorizationNonce`.
    bytes32 public constant ACTION_DEPOSIT = keccak256("KINI_DEPOSIT");
    bytes32 public constant ACTION_COLLATERAL = keccak256("KINI_COLLATERAL");
    bytes32 public constant ACTION_REPAY = keccak256("KINI_REPAY");

    // ------------------------------------------------------------------ types

    enum Status {
        None,
        Created,
        Approved,
        Financed,
        Repaid,
        Defaulted,
        Cancelled
    }

    struct Invoice {
        address supplier;
        uint64 dueDate;
        uint16 discountBps;
        Status status;
        bool matured; // poked after the due date: income moved from accrual to `maturedIncome`
        address buyer;
        uint64 financedAt;
        uint64 closedAt;
        uint128 faceAmount;
        uint128 advance; // paid to the supplier
        uint128 quoteFee; // paid to the underwriter's fee recipient
        uint128 lpIncome; // discount minus protocol fee, earned by LPs
        uint128 protocolFee; // share of the discount kept by the protocol
        uint128 recoverable; // still owed after a default
        bytes32 refHash; // hash of the off-chain invoice document; no personal data on chain
    }

    struct Buyer {
        uint128 collateral;
        uint128 exposure; // sum of faceAmount over this buyer's Financed invoices
        uint128 onTimeVolume; // sum of faceAmount of financed invoices repaid on time
        uint32 lateCount;
        uint32 overdueCount; // financed invoices poked past due and not yet closed
        bool verified;
        bool defaulted;
    }

    struct Params {
        uint16 minDiscountBps;
        uint16 maxDiscountBps;
        uint16 protocolFeeBps; // share of the discount
        uint16 lateFeeBpsPerDay;
        uint16 maxBuyerExposureBps; // of totalAssets
        uint16 verifiedRatioBps; // collateral ratio for verified buyers
        uint16 trustedRatioBps; // collateral ratio for verified buyers with onTimeVolume >= tierVolume
        uint128 maxQuoteFee;
        uint128 tierVolume;
    }

    /// EIP-3009 ReceiveWithAuthorization fields other than from/to/value/nonce.
    struct Authorization {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct Pricing {
        uint256 advance;
        uint256 principal; // advance + quoteFee: cash that left the pool and must come back
        uint256 lpIncome;
        uint256 protocolFee;
    }

    // ------------------------------------------------------------------ storage

    IERC20 public immutable token;
    uint64 public immutable minTenor;
    uint64 public immutable maxTenor;
    uint64 public immutable gracePeriod;

    Params internal _params;
    bool public financingPaused;
    mapping(address account => bool) public isUnderwriter;
    mapping(address account => bool) public isAttester;

    uint256 public invoiceCount;
    mapping(uint256 id => Invoice) internal _invoices;
    mapping(address buyer => Buyer) internal _buyers;
    mapping(uint256 id => uint256) internal _rateOf;
    /// Buyer-signed on-time repayments the keeper may execute (autopay). See `setAutopay`.
    mapping(uint256 id => Authorization) internal _autopay;

    uint256 public totalShares;
    mapping(address lp => uint256) public sharesOf;
    /// Idle tUSD8 belonging to LPs.
    uint256 public cash;
    /// Sum of (advance + quoteFee) over Financed invoices.
    uint256 public outstandingPrincipal;
    uint256 public totalCollateral;
    uint256 public protocolFeesAccrued;
    uint256 public maturedIncome;
    uint256 internal _accruingRate;
    uint256 internal _accruingRateTime;

    // ------------------------------------------------------------------ events

    event Deposited(address indexed lp, uint256 amount, uint256 shares);
    event Withdrawn(address indexed lp, address to, uint256 amount, uint256 shares);
    event CollateralChanged(address indexed buyer, uint256 collateral);
    event InvoiceCreated(
        uint256 indexed id,
        address indexed supplier,
        address indexed buyer,
        uint256 face,
        uint64 dueDate,
        bytes32 refHash
    );
    event InvoiceApproved(uint256 indexed id, address indexed buyer);
    event InvoiceCancelled(uint256 indexed id);
    event InvoiceFinanced(
        uint256 indexed id,
        address indexed supplier,
        address indexed buyer,
        uint256 face,
        uint256 advance,
        uint16 discountBps,
        uint256 quoteFee,
        address underwriter
    );
    event InvoiceRepaid(uint256 indexed id, address indexed payer, uint256 amount, bool late);
    event InvoicePoked(uint256 indexed id);
    event AutopaySet(uint256 indexed id, address indexed buyer, uint256 validAfter, uint256 validBefore);
    event InvoiceDefaulted(uint256 indexed id, address indexed buyer, uint256 seized, uint256 loss);
    event InvoiceRecovered(uint256 indexed id, address indexed payer, uint256 amount);
    event BuyerVerified(address indexed buyer, bool verified, address attester);
    event UnderwriterSet(address indexed underwriter, bool allowed);
    event AttesterSet(address indexed attester, bool allowed);
    event ParamsUpdated(Params params);
    event FinancingPaused(bool paused);
    event ProtocolFeesClaimed(address to, uint256 amount);

    // ------------------------------------------------------------------ errors

    error ZeroAmount();
    error ZeroAddress();
    error SelfInvoice();
    error BadStatus();
    error NotSupplier();
    error NotBuyer();
    error NotAttester();
    error BadTenor();
    error QuoteExpired();
    error BadQuote();
    error UnknownUnderwriter();
    error PriceMismatch();
    error AmountMismatch();
    error InsufficientCollateral();
    error ConcentrationLimit();
    error InsufficientLiquidity();
    error InsufficientShares();
    error BuyerDefaulted();
    error BuyerOverdue();
    error NotYetDue();
    error GraceNotOver();
    error SigExpired();
    error BadSignature();
    error Paused();
    error ParamOutOfRange();
    error BadAutopay();

    // ------------------------------------------------------------------ construction

    constructor(
        IERC20 token_,
        address owner_,
        uint64 minTenor_,
        uint64 maxTenor_,
        uint64 gracePeriod_,
        Params memory params_
    ) EIP712("KiniPool", "1") Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        if (minTenor_ >= maxTenor_ || maxTenor_ > MAX_TENOR_CAP || gracePeriod_ == 0) revert ParamOutOfRange();
        token = token_;
        minTenor = minTenor_;
        maxTenor = maxTenor_;
        gracePeriod = gracePeriod_;
        _setParams(params_);
    }

    // ================================================================== LP

    /// @notice Deposit tUSD8 you approved to this contract and receive pool shares.
    function deposit(uint256 amount) external nonReentrant returns (uint256 shares) {
        shares = _deposit(msg.sender, amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Gasless deposit: `from` signs an EIP-3009 ReceiveWithAuthorization to this pool with
    ///         nonce `authorizationNonce(ACTION_DEPOSIT, salt)`.
    function depositWithAuthorization(address from, uint256 amount, bytes32 salt, Authorization calldata auth)
        external
        nonReentrant
        returns (uint256 shares)
    {
        shares = _deposit(from, amount);
        _pullWithAuthorization(from, amount, authorizationNonce(ACTION_DEPOSIT, salt), auth);
    }

    /// @notice Burn `shares` and receive their value. Only idle cash can be withdrawn.
    function withdraw(uint256 shares, address to) external nonReentrant returns (uint256 amount) {
        amount = _withdraw(msg.sender, shares, to);
    }

    function withdrawWithSig(KiniTypes.WithdrawShares calldata p, bytes calldata sig)
        external
        nonReentrant
        returns (uint256 amount)
    {
        _verify(p.lp, KiniTypes.hash(p), p.nonce, p.deadline, sig);
        amount = _withdraw(p.lp, p.shares, p.to);
    }

    // ================================================================== buyer collateral

    function depositCollateral(uint256 amount) external nonReentrant {
        _addCollateral(msg.sender, amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Gasless collateral deposit; nonce `authorizationNonce(ACTION_COLLATERAL, salt)`.
    function depositCollateralWithAuthorization(
        address from,
        uint256 amount,
        bytes32 salt,
        Authorization calldata auth
    ) external nonReentrant {
        _addCollateral(from, amount);
        _pullWithAuthorization(from, amount, authorizationNonce(ACTION_COLLATERAL, salt), auth);
    }

    function withdrawCollateral(uint256 amount, address to) external nonReentrant {
        _withdrawCollateral(msg.sender, amount, to);
    }

    function withdrawCollateralWithSig(KiniTypes.WithdrawCollateral calldata p, bytes calldata sig)
        external
        nonReentrant
    {
        _verify(p.buyer, KiniTypes.hash(p), p.nonce, p.deadline, sig);
        _withdrawCollateral(p.buyer, p.amount, p.to);
    }

    // ================================================================== invoices

    function createInvoice(address buyer, uint128 faceAmount, uint64 dueDate, bytes32 refHash)
        external
        returns (uint256 id)
    {
        id = _create(msg.sender, buyer, faceAmount, dueDate, refHash);
    }

    function createInvoiceWithSig(KiniTypes.CreateInvoice calldata p, bytes calldata sig)
        external
        returns (uint256 id)
    {
        _verify(p.supplier, KiniTypes.hash(p), p.nonce, p.deadline, sig);
        id = _create(p.supplier, p.buyer, p.faceAmount, p.dueDate, p.refHash);
    }

    /// @notice Buyer turns an invoice into an irrevocable promise to pay `faceAmount` at `dueDate`.
    function approveInvoice(uint256 id) external {
        _approve(msg.sender, id);
    }

    function approveInvoiceWithSig(KiniTypes.ApproveInvoice calldata p, bytes calldata sig) external {
        _verify(p.buyer, KiniTypes.hash(p), p.nonce, p.deadline, sig);
        _approve(p.buyer, p.invoiceId);
    }

    /// @notice Supplier withdraws an invoice that has not been financed or paid.
    function cancelInvoice(uint256 id) external {
        Invoice storage inv = _invoices[id];
        if (inv.supplier != msg.sender) revert NotSupplier();
        if (inv.status != Status.Created && inv.status != Status.Approved) revert BadStatus();
        inv.status = Status.Cancelled;
        inv.closedAt = uint64(block.timestamp);
        emit InvoiceCancelled(id);
    }

    /// @notice Supplier cashes out an approved invoice now, at the underwriter's quoted price.
    function financeInvoice(uint256 id, KiniTypes.Quote calldata q, bytes calldata quoteSig)
        external
        nonReentrant
        returns (uint256 advance)
    {
        advance = _finance(msg.sender, id, q, quoteSig);
    }

    /// @notice Gasless financing. The supplier's signature fixes the price, so a relayer cannot
    ///         finance at a different discount or fee.
    function financeInvoiceWithSig(
        KiniTypes.FinanceInvoice calldata p,
        bytes calldata supplierSig,
        KiniTypes.Quote calldata q,
        bytes calldata quoteSig
    ) external nonReentrant returns (uint256 advance) {
        _verify(p.supplier, KiniTypes.hash(p), p.nonce, p.deadline, supplierSig);
        if (p.invoiceId != q.invoiceId || p.discountBps != q.discountBps || p.quoteFee != q.quoteFee) {
            revert PriceMismatch();
        }
        advance = _finance(p.supplier, p.invoiceId, q, quoteSig);
    }

    /// @notice Pay what `amountOwed(id)` returns, from your allowance. Anyone may pay for a buyer.
    function repay(uint256 id) external nonReentrant {
        (uint256 amount, address forwardTo) = _applyRepayment(id, msg.sender);
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (forwardTo != address(0)) token.safeTransfer(forwardTo, amount);
    }

    /// @notice Gasless repayment (and autopay). `from` signs an EIP-3009 ReceiveWithAuthorization for
    ///         exactly `amountOwed(id)` with nonce `authorizationNonce(ACTION_REPAY, bytes32(id))`.
    function repayWithAuthorization(uint256 id, address from, uint256 amount, Authorization calldata auth)
        external
        nonReentrant
    {
        (uint256 owed, address forwardTo) = _applyRepayment(id, from);
        if (amount != owed) revert AmountMismatch();
        _pullWithAuthorization(from, amount, authorizationNonce(ACTION_REPAY, bytes32(id)), auth);
        if (forwardTo != address(0)) token.safeTransfer(forwardTo, amount);
    }

    /// EIP-3009 `ReceiveWithAuthorization` type, as tUSD8 (and MockUSD8) hash it.
    bytes32 private constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    /// @notice Store the buyer's pre-signed on-time repayment of invoice `id`, so the keeper can pay
    ///         it at the due date (autopay). Anyone may submit it (the relayer does, gasless), but the
    ///         pool only accepts a signature by the invoice's buyer, for exactly `faceAmount`, to this
    ///         pool, with the invoice-bound repay nonce, expiring no later than the due date. So the
    ///         stored authorization can only ever pay this invoice, on time, into the pool.
    function setAutopay(uint256 id, Authorization calldata auth) external {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.Approved && inv.status != Status.Financed) revert BadStatus();
        if (
            auth.validAfter >= auth.validBefore || auth.validBefore <= block.timestamp
                || auth.validBefore > uint256(inv.dueDate) + 1
        ) revert BadAutopay();
        bytes32 structHash = keccak256(
            abi.encode(
                RECEIVE_WITH_AUTHORIZATION_TYPEHASH,
                inv.buyer,
                address(this),
                uint256(inv.faceAmount),
                auth.validAfter,
                auth.validBefore,
                authorizationNonce(ACTION_REPAY, bytes32(id))
            )
        );
        bytes32 digest =
            MessageHashUtils.toTypedDataHash(IERC3009Receive(address(token)).DOMAIN_SEPARATOR(), structHash);
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, auth.v, auth.r, auth.s);
        if (err != ECDSA.RecoverError.NoError || signer != inv.buyer) revert BadSignature();
        _autopay[id] = auth;
        emit AutopaySet(id, inv.buyer, auth.validAfter, auth.validBefore);
    }

    /// @notice The stored autopay authorization of invoice `id` (all zero when none).
    function autopayOf(uint256 id) external view returns (Authorization memory) {
        return _autopay[id];
    }

    /// @notice After the due date, move a financed invoice's income out of accrual and mark the
    ///         buyer overdue. Anyone (the keeper) may call it.
    function poke(uint256 id) external {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.Financed || inv.matured) revert BadStatus();
        if (block.timestamp <= inv.dueDate) revert NotYetDue();
        _stopAccrual(id, inv);
        maturedIncome += inv.lpIncome;
        inv.matured = true;
        _buyers[inv.buyer].overdueCount += 1;
        emit InvoicePoked(id);
    }

    /// @notice After due date + grace period, seize the buyer's collateral for the pool. Anyone may call.
    function markDefault(uint256 id) external nonReentrant {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.Financed) revert BadStatus();
        if (block.timestamp <= uint256(inv.dueDate) + gracePeriod) revert GraceNotOver();

        uint256 face = inv.faceAmount;
        uint256 owed = face + _lateFee(inv);
        Buyer storage b = _buyers[inv.buyer];
        uint256 collateral = b.collateral;
        uint256 seized = collateral < owed ? collateral : owed;

        b.collateral -= uint128(seized);
        totalCollateral -= seized;
        b.exposure -= uint128(face);
        if (inv.matured) b.overdueCount -= 1;
        b.defaulted = true;

        _stopAccrual(id, inv);
        uint256 principal = uint256(inv.advance) + inv.quoteFee;
        outstandingPrincipal -= principal;
        cash += seized;

        inv.status = Status.Defaulted;
        inv.recoverable = uint128(owed - seized);
        inv.closedAt = uint64(block.timestamp);

        uint256 expected = principal + inv.lpIncome;
        emit CollateralChanged(inv.buyer, b.collateral);
        emit InvoiceDefaulted(id, inv.buyer, seized, expected > seized ? expected - seized : 0);
    }

    // ================================================================== admin

    function setUnderwriter(address underwriter, bool allowed) external onlyOwner {
        if (underwriter == address(0)) revert ZeroAddress();
        isUnderwriter[underwriter] = allowed;
        emit UnderwriterSet(underwriter, allowed);
    }

    function setAttester(address attester, bool allowed) external onlyOwner {
        if (attester == address(0)) revert ZeroAddress();
        isAttester[attester] = allowed;
        emit AttesterSet(attester, allowed);
    }

    /// @notice An attester (KYB provider) marks a buyer as verified, allowing partial collateral.
    function setVerified(address buyer, bool verified) external {
        if (!isAttester[msg.sender]) revert NotAttester();
        _buyers[buyer].verified = verified;
        emit BuyerVerified(buyer, verified, msg.sender);
    }

    function setParams(Params calldata p) external onlyOwner {
        _setParams(p);
    }

    /// @notice Stops new risk only: financing and LP deposits. Repay, withdraw and default keep working.
    function pauseFinancing(bool paused) external onlyOwner {
        financingPaused = paused;
        emit FinancingPaused(paused);
    }

    /// @notice The owner can take only the protocol's share of discounts, never LP cash or collateral.
    function claimProtocolFees(address to) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = protocolFeesAccrued;
        protocolFeesAccrued = 0;
        token.safeTransfer(to, amount);
        emit ProtocolFeesClaimed(to, amount);
    }

    // ================================================================== views

    function invoiceOf(uint256 id) external view returns (Invoice memory) {
        return _invoices[id];
    }

    function buyerOf(address buyer) external view returns (Buyer memory) {
        return _buyers[buyer];
    }

    function getParams() external view returns (Params memory) {
        return _params;
    }

    /// @notice Pool value used to price shares: idle cash + money out on invoices + earned income.
    function totalAssets() public view returns (uint256) {
        uint256 accrued = (_accruingRate * block.timestamp - _accruingRateTime) / RATE_SCALE;
        return cash + outstandingPrincipal + maturedIncome + accrued;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return assets * (totalShares + VIRTUAL_SHARES) / (totalAssets() + VIRTUAL_ASSETS);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return shares * (totalAssets() + VIRTUAL_ASSETS) / (totalShares + VIRTUAL_SHARES);
    }

    function maxWithdraw(address lp) external view returns (uint256) {
        uint256 value = convertToAssets(sharesOf[lp]);
        return value < cash ? value : cash;
    }

    /// @notice Collateral ratio (bps) the buyer must keep against its exposure.
    function collateralRatioBps(address buyer) public view returns (uint256) {
        return _ratioBps(_buyers[buyer]);
    }

    function creditLimit(address buyer) public view returns (uint256) {
        return uint256(_buyers[buyer].collateral) * BPS / _ratioBps(_buyers[buyer]);
    }

    function availableCredit(address buyer) external view returns (uint256) {
        uint256 limit = creditLimit(buyer);
        uint256 exposure = _buyers[buyer].exposure;
        return limit > exposure ? limit - exposure : 0;
    }

    /// @notice What `repay(id)` would charge now (0 if nothing is owed).
    function amountOwed(uint256 id) public view returns (uint256) {
        Invoice storage inv = _invoices[id];
        if (inv.status == Status.Approved) return inv.faceAmount;
        if (inv.status == Status.Financed) return uint256(inv.faceAmount) + _lateFee(inv);
        if (inv.status == Status.Defaulted) return inv.recoverable;
        return 0;
    }

    /// @notice Price preview: what the supplier would receive for `id` at this discount and fee.
    function previewAdvance(uint256 id, uint16 discountBps, uint128 quoteFee) external view returns (uint256) {
        return _price(_invoices[id].faceAmount, discountBps, quoteFee).advance;
    }

    /// @notice The EIP-3009 nonce that binds an authorization to one action in this pool, so a
    ///         relayer cannot reuse a signature meant for something else.
    function authorizationNonce(bytes32 action, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), action, salt));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function hashQuote(KiniTypes.Quote calldata q) external view returns (bytes32) {
        return _hashTypedDataV4(KiniTypes.hash(q));
    }

    function hashFinance(KiniTypes.FinanceInvoice calldata p) external view returns (bytes32) {
        return _hashTypedDataV4(KiniTypes.hash(p));
    }

    // ================================================================== internals: LP

    function _deposit(address lp, uint256 amount) internal returns (uint256 shares) {
        if (financingPaused) revert Paused();
        if (amount == 0) revert ZeroAmount();
        if (lp == address(0)) revert ZeroAddress();
        shares = convertToShares(amount);
        if (shares == 0) revert ZeroAmount();
        totalShares += shares;
        sharesOf[lp] += shares;
        cash += amount;
        emit Deposited(lp, amount, shares);
    }

    function _withdraw(address lp, uint256 shares, address to) internal returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        if (shares == 0) revert ZeroAmount();
        if (shares > sharesOf[lp]) revert InsufficientShares();
        amount = convertToAssets(shares);
        if (amount > cash) revert InsufficientLiquidity();
        sharesOf[lp] -= shares;
        totalShares -= shares;
        cash -= amount;
        token.safeTransfer(to, amount);
        emit Withdrawn(lp, to, amount, shares);
    }

    // ================================================================== internals: collateral

    function _addCollateral(address buyer, uint256 amount) internal {
        if (amount == 0) revert ZeroAmount();
        if (buyer == address(0)) revert ZeroAddress();
        Buyer storage b = _buyers[buyer];
        b.collateral += SafeCast.toUint128(amount);
        totalCollateral += amount;
        emit CollateralChanged(buyer, b.collateral);
    }

    function _withdrawCollateral(address buyer, uint256 amount, address to) internal {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        Buyer storage b = _buyers[buyer];
        if (amount > b.collateral) revert InsufficientCollateral();
        if (b.defaulted && b.exposure != 0) revert BuyerDefaulted();
        uint256 remaining = b.collateral - amount;
        if (uint256(b.exposure) * _ratioBps(b) > remaining * BPS) revert InsufficientCollateral();
        b.collateral = uint128(remaining);
        totalCollateral -= amount;
        token.safeTransfer(to, amount);
        emit CollateralChanged(buyer, remaining);
    }

    function _ratioBps(Buyer storage b) internal view returns (uint256) {
        if (!b.verified) return BPS;
        if (b.onTimeVolume >= _params.tierVolume) return _params.trustedRatioBps;
        return _params.verifiedRatioBps;
    }

    // ================================================================== internals: invoices

    function _create(address supplier, address buyer, uint128 faceAmount, uint64 dueDate, bytes32 refHash)
        internal
        returns (uint256 id)
    {
        if (buyer == address(0) || supplier == address(0)) revert ZeroAddress();
        if (buyer == supplier) revert SelfInvoice();
        if (faceAmount == 0) revert ZeroAmount();
        if (dueDate <= block.timestamp || dueDate > block.timestamp + maxTenor) revert BadTenor();
        id = ++invoiceCount;
        Invoice storage inv = _invoices[id];
        inv.supplier = supplier;
        inv.buyer = buyer;
        inv.faceAmount = faceAmount;
        inv.dueDate = dueDate;
        inv.refHash = refHash;
        inv.status = Status.Created;
        emit InvoiceCreated(id, supplier, buyer, faceAmount, dueDate, refHash);
    }

    function _approve(address buyer, uint256 id) internal {
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.Created) revert BadStatus();
        if (inv.buyer != buyer) revert NotBuyer();
        if (block.timestamp >= inv.dueDate) revert BadTenor();
        inv.status = Status.Approved;
        emit InvoiceApproved(id, buyer);
    }

    function _finance(address supplier, uint256 id, KiniTypes.Quote calldata q, bytes calldata quoteSig)
        internal
        returns (uint256)
    {
        if (financingPaused) revert Paused();
        Invoice storage inv = _invoices[id];
        if (inv.status != Status.Approved) revert BadStatus();
        if (inv.supplier != supplier) revert NotSupplier();
        if (inv.dueDate < block.timestamp + minTenor || inv.dueDate > block.timestamp + maxTenor) revert BadTenor();
        address underwriter = _checkQuote(id, q, quoteSig);

        Buyer storage b = _buyers[inv.buyer];
        _checkCredit(b, inv.faceAmount);

        Pricing memory pr = _price(inv.faceAmount, q.discountBps, q.quoteFee);
        if (pr.principal > cash) revert InsufficientLiquidity();

        // effects
        inv.status = Status.Financed;
        inv.advance = uint128(pr.advance);
        inv.quoteFee = q.quoteFee;
        inv.lpIncome = uint128(pr.lpIncome);
        inv.protocolFee = uint128(pr.protocolFee);
        inv.discountBps = q.discountBps;
        inv.financedAt = uint64(block.timestamp);
        b.exposure += inv.faceAmount;
        cash -= pr.principal;
        outstandingPrincipal += pr.principal;
        {
            uint256 rate = pr.lpIncome * RATE_SCALE / (uint256(inv.dueDate) - block.timestamp);
            _rateOf[id] = rate;
            _accruingRate += rate;
            _accruingRateTime += rate * block.timestamp;
        }

        // interactions
        token.safeTransfer(supplier, pr.advance);
        if (q.quoteFee != 0) token.safeTransfer(q.feeRecipient, q.quoteFee);
        _emitFinanced(id, inv, underwriter);
        return pr.advance;
    }

    function _emitFinanced(uint256 id, Invoice storage inv, address underwriter) internal {
        emit InvoiceFinanced(
            id, inv.supplier, inv.buyer, inv.faceAmount, inv.advance, inv.discountBps, inv.quoteFee, underwriter
        );
    }

    function _checkQuote(uint256 id, KiniTypes.Quote calldata q, bytes calldata sig)
        internal
        view
        returns (address signer)
    {
        if (block.timestamp > q.validUntil) revert QuoteExpired();
        if (q.invoiceId != id) revert BadQuote();
        if (q.discountBps < _params.minDiscountBps || q.discountBps > _params.maxDiscountBps) revert BadQuote();
        if (q.quoteFee > _params.maxQuoteFee) revert BadQuote();
        if (q.quoteFee != 0 && q.feeRecipient == address(0)) revert ZeroAddress();
        signer = ECDSA.recover(_hashTypedDataV4(KiniTypes.hash(q)), sig);
        if (!isUnderwriter[signer]) revert UnknownUnderwriter();
    }

    function _checkCredit(Buyer storage b, uint256 face) internal view {
        if (b.defaulted) revert BuyerDefaulted();
        if (b.overdueCount != 0) revert BuyerOverdue();
        uint256 newExposure = uint256(b.exposure) + face;
        if (newExposure * _ratioBps(b) > uint256(b.collateral) * BPS) revert InsufficientCollateral();
        if (newExposure * BPS > uint256(_params.maxBuyerExposureBps) * totalAssets()) revert ConcentrationLimit();
    }

    function _price(uint256 face, uint16 discountBps, uint128 quoteFee) internal view returns (Pricing memory pr) {
        uint256 discount = face * discountBps / BPS;
        if (discount + quoteFee >= face) revert BadQuote();
        pr.protocolFee = discount * _params.protocolFeeBps / BPS;
        pr.lpIncome = discount - pr.protocolFee;
        pr.advance = face - discount - quoteFee;
        pr.principal = pr.advance + quoteFee;
    }

    /// @dev Effects of a repayment. Returns the amount to pull and, for an invoice that was never
    ///      financed, the supplier to forward it to.
    function _applyRepayment(uint256 id, address payer) internal returns (uint256 amount, address forwardTo) {
        Invoice storage inv = _invoices[id];
        Status s = inv.status;

        if (s == Status.Approved) {
            amount = inv.faceAmount;
            forwardTo = inv.supplier;
            inv.status = Status.Repaid;
            inv.closedAt = uint64(block.timestamp);
            emit InvoiceRepaid(id, payer, amount, block.timestamp > inv.dueDate);
        } else if (s == Status.Financed) {
            uint256 face = inv.faceAmount;
            uint256 late = _lateFee(inv);
            amount = face + late;
            bool isLate = block.timestamp > inv.dueDate;

            Buyer storage b = _buyers[inv.buyer];
            b.exposure -= uint128(face);
            if (isLate) b.lateCount += 1;
            else b.onTimeVolume += uint128(face);
            if (inv.matured) b.overdueCount -= 1;

            _stopAccrual(id, inv);
            uint256 principal = uint256(inv.advance) + inv.quoteFee;
            outstandingPrincipal -= principal;
            cash += principal + inv.lpIncome + late;
            protocolFeesAccrued += inv.protocolFee;

            inv.status = Status.Repaid;
            inv.closedAt = uint64(block.timestamp);
            emit InvoiceRepaid(id, payer, amount, isLate);
        } else if (s == Status.Defaulted && inv.recoverable != 0) {
            amount = inv.recoverable;
            inv.recoverable = 0;
            cash += amount;
            emit InvoiceRecovered(id, payer, amount);
        } else {
            revert BadStatus();
        }
    }

    /// @dev Removes a financed invoice's income from accrual (or from matured income if poked).
    function _stopAccrual(uint256 id, Invoice storage inv) internal {
        if (inv.matured) {
            maturedIncome -= inv.lpIncome;
            return;
        }
        uint256 rate = _rateOf[id];
        _accruingRate -= rate;
        _accruingRateTime -= rate * inv.financedAt;
        _rateOf[id] = 0;
    }

    function _lateFee(Invoice storage inv) internal view returns (uint256) {
        if (block.timestamp <= inv.dueDate) return 0;
        uint256 lateDays = (block.timestamp - inv.dueDate + 1 days - 1) / 1 days;
        uint256 fee = uint256(inv.faceAmount) * _params.lateFeeBpsPerDay * lateDays / BPS;
        uint256 cap = uint256(inv.faceAmount) * MAX_LATE_FEE_BPS / BPS;
        return fee < cap ? fee : cap;
    }

    // ================================================================== internals: misc

    function _setParams(Params memory p) internal {
        if (
            p.minDiscountBps > p.maxDiscountBps || p.maxDiscountBps > MAX_DISCOUNT_CAP_BPS
                || p.maxQuoteFee > MAX_QUOTE_FEE_CAP || p.protocolFeeBps > MAX_PROTOCOL_FEE_BPS
                || p.lateFeeBpsPerDay > MAX_LATE_FEE_PER_DAY_BPS || p.maxBuyerExposureBps == 0
                || p.maxBuyerExposureBps > MAX_BUYER_EXPOSURE_CAP_BPS || p.trustedRatioBps < MIN_COLLATERAL_RATIO_BPS
                || p.trustedRatioBps > p.verifiedRatioBps || p.verifiedRatioBps > BPS
        ) revert ParamOutOfRange();
        _params = p;
        emit ParamsUpdated(p);
    }

    function _verify(address signer, bytes32 structHash, uint256 nonce, uint256 deadline, bytes calldata sig)
        internal
    {
        if (block.timestamp > deadline) revert SigExpired();
        _useCheckedNonce(signer, nonce);
        if (ECDSA.recover(_hashTypedDataV4(structHash), sig) != signer) revert BadSignature();
    }

    function _pullWithAuthorization(address from, uint256 amount, bytes32 nonce, Authorization calldata a)
        internal
    {
        IERC3009Receive(address(token)).receiveWithAuthorization(
            from, address(this), amount, a.validAfter, a.validBefore, nonce, a.v, a.r, a.s
        );
    }
}
