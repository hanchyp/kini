import Anthropic from "@anthropic-ai/sdk";
import type { Underwriting } from "@kini/core";

/**
 * Optional LLM layer of the underwriter: turns the deterministic result into two or three plain
 * sentences for the supplier. It never sees free text from users (no refHash, no memo, no names):
 * only numbers and the code-written factor labels, so there is nothing to prompt-inject (SPEC T6).
 * It never changes the price: the quote is signed before and regardless of this call.
 *
 * Off when ANTHROPIC_API_KEY is unset. Any failure (timeout, refusal, rate limit) returns null and
 * the page shows the factor list instead.
 */
const MODEL = "claude-opus-5-5";
const TIMEOUT_MS = 12_000;

let client: Anthropic | null | undefined;
function getClient(): Anthropic | null {
  if (client !== undefined) return client;
  client = process.env.ANTHROPIC_API_KEY?.trim() ? new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 1 }) : null;
  return client;
}

export const explainerEnabled = () => getClient() !== null;

const SYSTEM = `You are the credit analyst agent of Kini, an invoice financing pool. A supplier asked to be paid today for an invoice its buyer already approved. Code has already priced the invoice; you explain that price to the supplier.

Write 2 or 3 short sentences in plain English, no lists, no headings, no markdown. Say what drives the price, using only the facts and numbers you are given; never invent figures, names or promises, and never suggest the price could be negotiated or changed. Use "you" for the supplier and "the buyer" for the buyer. Amounts are in tUSD8.`;

export interface ExplainInput {
  face: string;
  advance: string;
  quoteFee: string;
  tenorDays: number;
  uw: Extract<Underwriting, { decision: "offer" }>;
}

// Same invoice + same price → same text: don't pay twice while the supplier clicks again.
const cache = new Map<string, { text: string; at: number }>();
const CACHE_MS = 10 * 60_000;

export async function explain(key: string, input: ExplainInput): Promise<string | null> {
  const c = getClient();
  if (!c) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;

  const facts = {
    invoice_amount: input.face,
    paid_to_you_now: input.advance,
    discount_percent: (input.uw.discountBps / 100).toFixed(2),
    analyst_fee: input.quoteFee,
    days_until_due: Math.max(0, Math.round(input.tenorDays)),
    risk_score_out_of_100: input.uw.score,
    grade: input.uw.grade,
    collateral_covers_percent_of_buyer_debt: Math.round(input.uw.coverageBps / 100),
    price_factors: input.uw.factors.map((f) => ({ reason: f.label, effect_percent: (f.bps / 100).toFixed(2) })),
  };

  try {
    const res = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 2_000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: `Facts (JSON):\n${JSON.stringify(facts)}` }],
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join(" ")
      .trim();
    if (!text) return null;
    const clean = text.length > 600 ? `${text.slice(0, 597)}…` : text;
    cache.set(key, { text: clean, at: Date.now() });
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    return clean;
  } catch (e) {
    if (e instanceof Anthropic.APIError) console.warn(`[underwriter] explanation skipped: ${e.status} ${e.name}`);
    else console.warn("[underwriter] explanation skipped:", e instanceof Error ? e.message : e);
    return null;
  }
}
