/**
 * Kini underwriter: the deterministic part. Prices an approved invoice from the buyer's on-chain
 * record only. No LLM and no free text goes in here: the price is code, and KiniPool still
 * enforces the hard limits (discount range, quote fee cap, quote expiry), so a bug or a stolen
 * underwriter key cannot price outside them.
 *
 * Every factor that moves the price is returned with its effect in bps, so the UI (and the
 * optional LLM explanation) can show exactly why the price is what it is.
 */
import { BPS, DAY } from "./math";

export interface UnderwriteBuyer {
  collateral: bigint;
  exposure: bigint;
  onTimeVolume: bigint;
  lateCount: number;
  overdueCount: number;
  verified: boolean;
  defaulted: boolean;
}

export interface UnderwriteParams {
  minDiscountBps: number;
  maxDiscountBps: number;
  verifiedRatioBps: number;
  trustedRatioBps: number;
  tierVolume: bigint;
}

export interface UnderwriteInput {
  face: bigint;
  /** dueDate − now, in seconds (chain time). */
  tenor: bigint;
  buyer: UnderwriteBuyer;
  params: UnderwriteParams;
}

export type FactorCode =
  | "tenor"
  | "secured"
  | "credit"
  | "track_record"
  | "late_history"
  | "extra_cover"
  | "clamped";

export interface Factor {
  code: FactorCode;
  /** Plain-English, written by code (never by the LLM). */
  label: string;
  /** Effect on the discount, in bps of face. Negative = cheaper for the supplier. */
  bps: number;
}

export type Grade = "A" | "B" | "C" | "D" | "E";

export type Underwriting =
  | {
      decision: "offer";
      discountBps: number;
      /** 0–100, higher = safer for the pool. */
      score: number;
      grade: Grade;
      /** Buyer collateral ÷ exposure after this invoice, in bps (10000 = fully covered). */
      coverageBps: number;
      factors: Factor[];
    }
  | { decision: "decline"; reason: string; factors: Factor[] };

/** Model constants. Published in the Docs page; changing them changes prices. */
export const UW = {
  baseBps: 60,
  perThirtyDaysBps: 40,
  creditPremiumBps: 60,
  trackRecordDiscountBps: 20,
  perLateBps: 30,
  maxLatePremiumBps: 150,
  extraCoverDiscountBps: 15,
} as const;

const days = (s: bigint) => Number(s) / Number(DAY);

function grade(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "E";
}

export function underwrite({ face, tenor, buyer, params }: UnderwriteInput): Underwriting {
  const factors: Factor[] = [];
  if (buyer.defaulted) return { decision: "decline", reason: "The buyer defaulted on an earlier invoice.", factors };
  if (buyer.overdueCount > 0)
    return { decision: "decline", reason: "The buyer has an invoice past its due date that is not paid yet.", factors };
  if (tenor <= 0n) return { decision: "decline", reason: "The invoice is already due.", factors };

  const newExposure = buyer.exposure + face;
  const coverage = newExposure === 0n ? BPS : (buyer.collateral * BPS) / newExposure;
  const coverageBps = Number(coverage > 100_000n ? 100_000n : coverage);

  // 1. Time value: longer until the due date = the pool's cash is tied up longer.
  const d = days(tenor);
  const tenorBps = UW.baseBps + Math.round((UW.perThirtyDaysBps * d) / 30);
  factors.push({
    code: "tenor",
    label: d >= 1 ? `Base price for ${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"} until the due date.` : "Base price for under a day until the due date.",
    bps: tenorBps,
  });

  // 2. Credit risk.
  let risk = 0;
  if (!buyer.verified) {
    factors.push({
      code: "secured",
      label: "The buyer is not verified, so it locked collateral for 100% of what it owes. No credit premium.",
      bps: 0,
    });
  } else {
    risk += UW.creditPremiumBps;
    factors.push({
      code: "credit",
      label: "The buyer is verified and only posts partial collateral, so the pool carries some credit risk.",
      bps: UW.creditPremiumBps,
    });
    if (buyer.onTimeVolume >= params.tierVolume) {
      risk -= UW.trackRecordDiscountBps;
      factors.push({
        code: "track_record",
        label: "The buyer has a record of paying financed invoices on time.",
        bps: -UW.trackRecordDiscountBps,
      });
    }
    if (coverage >= BPS) {
      risk -= UW.extraCoverDiscountBps;
      factors.push({
        code: "extra_cover",
        label: "The buyer's collateral covers everything it owes, more than the verified tier requires.",
        bps: -UW.extraCoverDiscountBps,
      });
    }
  }
  if (buyer.lateCount > 0) {
    const late = Math.min(UW.perLateBps * buyer.lateCount, UW.maxLatePremiumBps);
    risk += late;
    factors.push({
      code: "late_history",
      label: `The buyer paid ${buyer.lateCount} financed invoice${buyer.lateCount === 1 ? "" : "s"} late before.`,
      bps: late,
    });
  }

  // 3. Clamp to what the pool accepts.
  const raw = tenorBps + risk;
  const discountBps = Math.min(Math.max(raw, params.minDiscountBps), params.maxDiscountBps);
  if (discountBps !== raw) {
    factors.push({
      code: "clamped",
      label: `Adjusted to the pool's allowed range (${(params.minDiscountBps / 100).toFixed(2)}%–${(params.maxDiscountBps / 100).toFixed(2)}%).`,
      bps: discountBps - raw,
    });
  }

  const score = Math.max(0, Math.min(100, 100 - Math.round(Math.max(risk, 0) / 2)));
  return { decision: "offer", discountBps, score, grade: grade(score), coverageBps, factors };
}
