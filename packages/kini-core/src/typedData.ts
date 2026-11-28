import type { Address, Hex } from "viem";

/**
 * EIP-712 typed data for KiniPool. MUST stay identical to contracts/src/lib/KiniTypes.sol.
 * kini.test.ts checks fixed vectors that contracts/test/KiniVectors.t.sol also asserts.
 */
export function kiniDomain(chainId: number, pool: Address) {
  return { name: "KiniPool", version: "1", chainId, verifyingContract: pool } as const;
}

export const kiniTypes = {
  CreateInvoice: [
    { name: "supplier", type: "address" },
    { name: "buyer", type: "address" },
    { name: "faceAmount", type: "uint128" },
    { name: "dueDate", type: "uint64" },
    { name: "refHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  ApproveInvoice: [
    { name: "buyer", type: "address" },
    { name: "invoiceId", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  FinanceInvoice: [
    { name: "supplier", type: "address" },
    { name: "invoiceId", type: "uint256" },
    { name: "discountBps", type: "uint16" },
    { name: "quoteFee", type: "uint128" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  Quote: [
    { name: "invoiceId", type: "uint256" },
    { name: "discountBps", type: "uint16" },
    { name: "quoteFee", type: "uint128" },
    { name: "feeRecipient", type: "address" },
    { name: "validUntil", type: "uint64" },
  ],
  WithdrawShares: [
    { name: "lp", type: "address" },
    { name: "shares", type: "uint256" },
    { name: "to", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  WithdrawCollateral: [
    { name: "buyer", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "to", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface CreateInvoiceMessage {
  supplier: Address;
  buyer: Address;
  faceAmount: bigint;
  dueDate: bigint;
  refHash: Hex;
  nonce: bigint;
  deadline: bigint;
}

export interface ApproveInvoiceMessage {
  buyer: Address;
  invoiceId: bigint;
  nonce: bigint;
  deadline: bigint;
}

export interface FinanceInvoiceMessage {
  supplier: Address;
  invoiceId: bigint;
  discountBps: number;
  quoteFee: bigint;
  nonce: bigint;
  deadline: bigint;
}

export interface QuoteMessage {
  invoiceId: bigint;
  discountBps: number;
  quoteFee: bigint;
  feeRecipient: Address;
  validUntil: bigint;
}

export interface WithdrawSharesMessage {
  lp: Address;
  shares: bigint;
  to: Address;
  nonce: bigint;
  deadline: bigint;
}

export interface WithdrawCollateralMessage {
  buyer: Address;
  amount: bigint;
  to: Address;
  nonce: bigint;
  deadline: bigint;
}

type Primary = keyof typeof kiniTypes;

function typed<P extends Primary, M>(chainId: number, pool: Address, primaryType: P, message: M) {
  return { domain: kiniDomain(chainId, pool), types: kiniTypes, primaryType, message };
}

/** Pass the result to viem/wagmi `signTypedData` or `hashTypedData`. */
export const createInvoiceTypedData = (chainId: number, pool: Address, m: CreateInvoiceMessage) =>
  typed(chainId, pool, "CreateInvoice", m);
export const approveInvoiceTypedData = (chainId: number, pool: Address, m: ApproveInvoiceMessage) =>
  typed(chainId, pool, "ApproveInvoice", m);
export const financeInvoiceTypedData = (chainId: number, pool: Address, m: FinanceInvoiceMessage) =>
  typed(chainId, pool, "FinanceInvoice", m);
export const quoteTypedData = (chainId: number, pool: Address, m: QuoteMessage) =>
  typed(chainId, pool, "Quote", m);
export const withdrawSharesTypedData = (chainId: number, pool: Address, m: WithdrawSharesMessage) =>
  typed(chainId, pool, "WithdrawShares", m);
export const withdrawCollateralTypedData = (chainId: number, pool: Address, m: WithdrawCollateralMessage) =>
  typed(chainId, pool, "WithdrawCollateral", m);
