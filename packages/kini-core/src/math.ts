/**
 * Integer math that mirrors KiniPool exactly (same rounding), so the UI shows the amounts the
 * contract will actually move. All amounts are tUSD8 base units (6 decimals).
 */
export const BPS = 10_000n;
export const MAX_LATE_FEE_BPS = 1_000n;
export const DAY = 86_400n;

export interface Pricing {
  discount: bigint;
  /** Paid to the supplier. */
  advance: bigint;
  /** advance + quoteFee: the cash that leaves the pool and must come back. */
  principal: bigint;
  lpIncome: bigint;
  protocolFee: bigint;
}

/** Mirrors KiniPool._price. Throws, like the contract, when the price would eat the whole invoice. */
export function price(
  face: bigint,
  discountBps: number | bigint,
  quoteFee: bigint,
  protocolFeeBps: number | bigint,
): Pricing {
  const discount = (face * BigInt(discountBps)) / BPS;
  if (discount + quoteFee >= face) throw new Error("BadQuote: discount + fee >= face");
  const protocolFee = (discount * BigInt(protocolFeeBps)) / BPS;
  const lpIncome = discount - protocolFee;
  const advance = face - discount - quoteFee;
  return { discount, advance, principal: advance + quoteFee, lpIncome, protocolFee };
}

/** Mirrors KiniPool._lateFee: charged per started day, capped at 10% of face. */
export function lateFee(face: bigint, dueDate: bigint, now: bigint, lateFeeBpsPerDay: number | bigint): bigint {
  if (now <= dueDate) return 0n;
  const days = (now - dueDate + DAY - 1n) / DAY;
  const fee = (face * BigInt(lateFeeBpsPerDay) * days) / BPS;
  const cap = (face * MAX_LATE_FEE_BPS) / BPS;
  return fee < cap ? fee : cap;
}

/** Mirrors KiniPool._ratioBps. */
export function collateralRatioBps(
  buyer: { verified: boolean; onTimeVolume: bigint },
  params: { verifiedRatioBps: number; trustedRatioBps: number; tierVolume: bigint },
): bigint {
  if (!buyer.verified) return BPS;
  return BigInt(buyer.onTimeVolume >= params.tierVolume ? params.trustedRatioBps : params.verifiedRatioBps);
}

/** Mirrors KiniPool.creditLimit. */
export function creditLimit(collateral: bigint, ratioBps: number | bigint): bigint {
  return (collateral * BPS) / BigInt(ratioBps);
}

/** tUSD8 base units → "1,234.56" (2 decimals, rounded down). */
export function formatUsd(amount: bigint): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const whole = abs / 1_000_000n;
  const cents = (abs % 1_000_000n) / 10_000n;
  return `${negative ? "-" : ""}${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
}
