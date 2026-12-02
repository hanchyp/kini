import { NextResponse } from "next/server";
import { createPublicClient, http, isHex, type Address } from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { isAnvilAccount } from "@aevum-kit/aevum";
import { InvoiceStatus, kiniPoolAbi, price, quoteTypedData, underwrite, type QuoteMessage } from "@kini/core";
import { networkByChainId, type Network } from "@/lib/env";
import { DEV_UNDERWRITER_INDEX, devAccount } from "@/lib/devKeys";
import { explain, explainerEnabled } from "@/lib/explain";
import { clientIp, limited } from "@/lib/relayer";

/**
 * Underwriter agent: prices an approved invoice and signs a Quote the pool will accept.
 *
 *   1. score: deterministic, from the buyer's on-chain record only (@kini/core `underwrite`)
 *   2. sign:  EIP-712 Quote with this server's underwriter key (holds no funds)
 *   3. explain (optional): Claude writes 2–3 sentences from the numbers; off without ANTHROPIC_API_KEY
 *
 * The contract enforces the hard limits (discount range, quote fee cap, expiry) whatever this route
 * signs. The quote fee is paid on-chain to the underwriter address when the supplier cashes out:
 * the agent earns per analysis that is used.
 *
 *   GET                       → { underwriter, explainer, quoteFee }
 *   POST { chainId, invoiceId } → { quote, signature, advance, underwriter, analysis, explanation }
 */
export const runtime = "nodejs";

const QUOTE_FEE = 20_000n; // 0.02 tUSD8 per analysis
const VALID_FOR = 300n;
const PER_IP_PER_MIN = 12;
const PER_INVOICE_PER_MIN = 6;

/** Local chains (fork, anvil): anvil account #9, which `pnpm deploy:fork` registers. Aevum: UNDERWRITER_PRIVATE_KEY. */
function underwriter(net: Network): LocalAccount | undefined {
  if (net.local) return devAccount(DEV_UNDERWRITER_INDEX);
  const raw = process.env.UNDERWRITER_PRIVATE_KEY?.trim();
  const key = raw?.startsWith("0x") ? raw : raw ? `0x${raw}` : undefined;
  const account = key && isHex(key) && key.length === 66 ? privateKeyToAccount(key) : undefined;
  // anvil keys are public: never sign quotes with one on a real network.
  if (account && isAnvilAccount(account.address) && !net.local) return undefined;
  return account;
}

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
  const net = networkByChainId(Number(new URL(req.url).searchParams.get("chainId")));
  const signer = net ? underwriter(net) : undefined;
  return NextResponse.json({ underwriter: signer?.address ?? null, explainer: explainerEnabled(), quoteFee: QUOTE_FEE.toString() });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { chainId?: number; invoiceId?: string } | null;
  const net = networkByChainId(Number(body?.chainId));
  if (!net?.pool) return fail("No Kini pool on this network.");
  if (!body?.invoiceId || !/^\d{1,20}$/.test(body.invoiceId)) return fail("Bad invoice id.");
  if (limited(`quote:ip:${clientIp(req)}`, PER_IP_PER_MIN) || limited(`quote:inv:${net.chain.id}:${body.invoiceId}`, PER_INVOICE_PER_MIN))
    return fail("Too many quote requests. Wait a minute and try again.", 429);
  const signer = underwriter(net);
  if (!signer) return fail("The underwriter is not configured on this server.", 503);

  const pool = net.pool;
  const id = BigInt(body.invoiceId);
  const client = createPublicClient({ chain: net.chain, transport: http(net.chain.rpcUrls.default.http[0]) });
  const c = { address: pool, abi: kiniPoolAbi } as const;
  const [inv, params, block, isUw] = await Promise.all([
    client.readContract({ ...c, functionName: "invoiceOf", args: [id] }),
    client.readContract({ ...c, functionName: "getParams" }),
    client.getBlock(),
    client.readContract({ ...c, functionName: "isUnderwriter", args: [signer.address] }),
  ]);
  if (!isUw) return fail("This server's underwriter key is not registered on the pool.", 503);
  if (Number(inv.status) !== InvoiceStatus.Approved) return fail("Only invoices the buyer approved can be priced.");
  const buyer = await client.readContract({ ...c, functionName: "buyerOf", args: [inv.buyer as Address] });

  const now = block.timestamp;
  const tenor = inv.dueDate - now;
  const uw = underwrite({
    face: inv.faceAmount,
    tenor,
    buyer: {
      collateral: buyer.collateral,
      exposure: buyer.exposure,
      onTimeVolume: buyer.onTimeVolume,
      lateCount: Number(buyer.lateCount),
      overdueCount: Number(buyer.overdueCount),
      verified: buyer.verified,
      defaulted: buyer.defaulted,
    },
    params,
  });
  if (uw.decision === "decline") return fail(`The underwriter declined: ${uw.reason}`, 422);

  const quoteFee = QUOTE_FEE < params.maxQuoteFee ? QUOTE_FEE : params.maxQuoteFee;
  let advance: bigint;
  try {
    advance = price(inv.faceAmount, uw.discountBps, quoteFee, params.protocolFeeBps).advance;
  } catch {
    return fail("This invoice is too small to finance.");
  }

  const quote: QuoteMessage = {
    invoiceId: id,
    discountBps: uw.discountBps,
    quoteFee,
    feeRecipient: signer.address,
    validUntil: now + VALID_FOR,
  };
  const signature = await signer.signTypedData(quoteTypedData(net.chain.id, pool, quote));

  const explanation = await explain(`${net.chain.id}:${pool}:${id}:${uw.discountBps}:${uw.score}`, {
    face: (Number(inv.faceAmount) / 1e6).toFixed(2),
    advance: (Number(advance) / 1e6).toFixed(2),
    quoteFee: (Number(quoteFee) / 1e6).toFixed(2),
    tenorDays: Number(tenor) / 86_400,
    uw,
  });

  return NextResponse.json({
    quote: { ...quote, invoiceId: quote.invoiceId.toString(), quoteFee: quote.quoteFee.toString(), validUntil: quote.validUntil.toString() },
    signature,
    advance: advance.toString(),
    underwriter: signer.address,
    analysis: { score: uw.score, grade: uw.grade, coverageBps: uw.coverageBps, factors: uw.factors },
    explanation,
    // kept for older clients
    reasons: uw.factors.map((f) => f.label),
  });
}
