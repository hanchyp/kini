import { NextResponse } from "next/server";
import { createPublicClient, http, isHex, type Address } from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { isAnvilAccount } from "@aevum-kit/aevum";
import { InvoiceStatus, kiniPoolAbi, price, quoteTypedData, type QuoteMessage } from "@kini/core";
import { networkByChainId, type Network } from "@/lib/env";
import { DEV_UNDERWRITER_INDEX, devAccount } from "@/lib/devKeys";

/**
 * Underwriter: prices an approved invoice and signs a Quote the pool will accept.
 *
 * M3 version: deterministic pricing from the buyer's on-chain record (no LLM yet). The contract
 * still enforces the hard limits (discount range, quote fee cap, 5-minute validity), so a bug or a
 * compromised key here cannot price outside them.
 *
 *   POST { chainId, invoiceId } → { quote, signature, advance, reasons }
 */
export const runtime = "nodejs";

const QUOTE_FEE = 20_000n; // 0.02 tUSD8 per analysis
const VALID_FOR = 300n;

function underwriter(net: Network): LocalAccount | undefined {
  const raw = process.env.UNDERWRITER_PRIVATE_KEY?.trim();
  const key = raw?.startsWith("0x") ? raw : raw ? `0x${raw}` : undefined;
  const account = key && isHex(key) && key.length === 66 ? privateKeyToAccount(key) : net.local ? devAccount(DEV_UNDERWRITER_INDEX) : undefined;
  // anvil keys are public: never sign quotes with one on a real network.
  if (account && isAnvilAccount(account.address) && !net.local) return undefined;
  return account;
}

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { chainId?: number; invoiceId?: string } | null;
  const net = networkByChainId(Number(body?.chainId));
  if (!net?.pool) return fail("No Kini pool on this network.");
  if (!body?.invoiceId || !/^\d{1,20}$/.test(body.invoiceId)) return fail("Bad invoice id.");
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

  // ---- pricing (bps of face). Simple, explainable, bounded by the contract. ----
  const now = block.timestamp;
  const tenorDays = Number(inv.dueDate - now) / 86_400;
  const reasons: string[] = [];
  let bps = 60 + Math.round((40 * tenorDays) / 30);
  reasons.push(`Base price for ${tenorDays >= 1 ? `${tenorDays.toFixed(0)} days` : "under a day"} until the due date.`);
  if (!buyer.verified) {
    reasons.push("The buyer locked collateral for 100% of this invoice, so the pool's risk is low.");
  } else {
    bps += 60;
    reasons.push("The buyer is verified and posted partial collateral: a credit premium applies.");
    if (buyer.onTimeVolume >= params.tierVolume) {
      bps -= 20;
      reasons.push("The buyer has a record of paying financed invoices on time.");
    }
  }
  if (buyer.lateCount > 0) {
    bps += 30 * buyer.lateCount;
    reasons.push(`The buyer paid ${buyer.lateCount} invoice(s) late before.`);
  }
  bps = Math.min(Math.max(bps, params.minDiscountBps), params.maxDiscountBps);

  const quoteFee = QUOTE_FEE < params.maxQuoteFee ? QUOTE_FEE : params.maxQuoteFee;
  let advance: bigint;
  try {
    advance = price(inv.faceAmount, bps, quoteFee, params.protocolFeeBps).advance;
  } catch {
    return fail("This invoice is too small to finance.");
  }

  const quote: QuoteMessage = {
    invoiceId: id,
    discountBps: bps,
    quoteFee,
    feeRecipient: signer.address,
    validUntil: now + VALID_FOR,
  };
  const signature = await signer.signTypedData(quoteTypedData(net.chain.id, pool, quote));

  return NextResponse.json({
    quote: { ...quote, invoiceId: quote.invoiceId.toString(), quoteFee: quote.quoteFee.toString(), validUntil: quote.validUntil.toString() },
    signature,
    advance: advance.toString(),
    underwriter: signer.address,
    reasons,
  });
}
