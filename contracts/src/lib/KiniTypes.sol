// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title KiniTypes
/// @notice EIP-712 typed data used by KiniPool (domain: name "KiniPool", version "1").
/// @dev This is the ONLY place the Solidity side defines these hashes. `packages/kini-core`
///      mirrors them for TypeScript, and tests compare both against fixed vectors.
library KiniTypes {
    /// Supplier creates an invoice without paying gas.
    struct CreateInvoice {
        address supplier;
        address buyer;
        uint128 faceAmount;
        uint64 dueDate;
        bytes32 refHash;
        uint256 nonce;
        uint256 deadline;
    }

    /// Buyer approves an invoice: it becomes an irrevocable promise to pay.
    struct ApproveInvoice {
        address buyer;
        uint256 invoiceId;
        uint256 nonce;
        uint256 deadline;
    }

    /// Supplier accepts a price and asks the pool to finance the invoice.
    struct FinanceInvoice {
        address supplier;
        uint256 invoiceId;
        uint16 discountBps;
        uint128 quoteFee;
        uint256 nonce;
        uint256 deadline;
    }

    /// Underwriter's signed price for one invoice.
    struct Quote {
        uint256 invoiceId;
        uint16 discountBps;
        uint128 quoteFee;
        address feeRecipient;
        uint64 validUntil;
    }

    /// LP withdraws shares without paying gas.
    struct WithdrawShares {
        address lp;
        uint256 shares;
        address to;
        uint256 nonce;
        uint256 deadline;
    }

    /// Buyer withdraws collateral without paying gas.
    struct WithdrawCollateral {
        address buyer;
        uint256 amount;
        address to;
        uint256 nonce;
        uint256 deadline;
    }

    bytes32 internal constant CREATE_INVOICE_TYPEHASH = keccak256(
        "CreateInvoice(address supplier,address buyer,uint128 faceAmount,uint64 dueDate,bytes32 refHash,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant APPROVE_INVOICE_TYPEHASH =
        keccak256("ApproveInvoice(address buyer,uint256 invoiceId,uint256 nonce,uint256 deadline)");
    bytes32 internal constant FINANCE_INVOICE_TYPEHASH = keccak256(
        "FinanceInvoice(address supplier,uint256 invoiceId,uint16 discountBps,uint128 quoteFee,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant QUOTE_TYPEHASH = keccak256(
        "Quote(uint256 invoiceId,uint16 discountBps,uint128 quoteFee,address feeRecipient,uint64 validUntil)"
    );
    bytes32 internal constant WITHDRAW_SHARES_TYPEHASH =
        keccak256("WithdrawShares(address lp,uint256 shares,address to,uint256 nonce,uint256 deadline)");
    bytes32 internal constant WITHDRAW_COLLATERAL_TYPEHASH =
        keccak256("WithdrawCollateral(address buyer,uint256 amount,address to,uint256 nonce,uint256 deadline)");

    function hash(CreateInvoice memory p) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                CREATE_INVOICE_TYPEHASH, p.supplier, p.buyer, p.faceAmount, p.dueDate, p.refHash, p.nonce, p.deadline
            )
        );
    }

    function hash(ApproveInvoice memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(APPROVE_INVOICE_TYPEHASH, p.buyer, p.invoiceId, p.nonce, p.deadline));
    }

    function hash(FinanceInvoice memory p) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                FINANCE_INVOICE_TYPEHASH, p.supplier, p.invoiceId, p.discountBps, p.quoteFee, p.nonce, p.deadline
            )
        );
    }

    function hash(Quote memory q) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(QUOTE_TYPEHASH, q.invoiceId, q.discountBps, q.quoteFee, q.feeRecipient, q.validUntil)
        );
    }

    function hash(WithdrawShares memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(WITHDRAW_SHARES_TYPEHASH, p.lp, p.shares, p.to, p.nonce, p.deadline));
    }

    function hash(WithdrawCollateral memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(WITHDRAW_COLLATERAL_TYPEHASH, p.buyer, p.amount, p.to, p.nonce, p.deadline));
    }
}
