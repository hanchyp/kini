import { NextResponse } from "next/server";
import { BaseError, createPublicClient, createWalletClient, http, isAddress, isHex, parseSignature, type Address, type Hex } from "viem";
import { kiniPoolAbi } from "@kini/core";
import { networkByChainId, type Network } from "@/lib/env";
import { explain } from "@/lib/errors";
import { claimInFlight, clientIp, countSent, fail, isUint, limited, overDailyLimit, relayerFor, releaseInFlight } from "@/lib/relayer";

/**
 * Kini relayer: users only sign; this route submits their signed action to KiniPool and pays the gas.
 *
 * Anyone on the internet can call this route, and every transaction it sends costs the relayer's
 * gas. The rails, in order:
 *  1. Only this network's KiniPool, and only the functions in ACTIONS. Never arbitrary calls.
 *  2. Every action carries the user's own signature (EIP-712 or EIP-3009); the pool checks it.
 *     The relayer cannot change who pays, who receives, or the price.
 *  3. Minimum amounts and short signature windows, so nobody makes it pay gas for dust.
 *  4. One submission per action at a time; simulated first, so a bad or stale signature costs nothing.
 *  5. Rate limits per IP and per signer, and a daily transaction cap (src/lib/relayer.ts).
 *
 *   GET  /api/kini/relay?chainId=…          → { enabled, relayer }
 *   POST /api/kini/relay { chainId, action, … } → { hash }
 */
export const runtime = "nodejs";

const PER_IP_PER_MINUTE = 20;
const PER_SIGNER_PER_MINUTE = 8;
const MAX_WINDOW_SECONDS = 3_600n;
const MIN_AMOUNT = 1_000_000n; // 1 tUSD8

type Body = Record<string, unknown>;
interface Call {
  functionName: string;
  args: readonly unknown[];
  /** Whose signature authorizes this (for the per-signer limit). */
  signer: Address;
  /** One submission at a time per key. */
  flightKey: string;
}

const addr = (v: unknown): v is Address => typeof v === "string" && isAddress(v);
const hex = (v: unknown): v is Hex => typeof v === "string" && isHex(v);
const bytes32 = (v: unknown): v is Hex => hex(v) && v.length === 66;
const obj = (v: unknown): v is Body => typeof v === "object" && v !== null;

/** EIP-3009 signature fields → KiniPool.Authorization. `longWindow` is only for autopay mandates,
 *  whose window ends at the invoice's due date (the pool caps it there). */
function authorization(b: Body, now: bigint, longWindow = false): { validAfter: bigint; validBefore: bigint; v: number; r: Hex; s: Hex } | string {
  const a = b.auth;
  if (!obj(a) || !isUint(a.validAfter) || !isUint(a.validBefore) || !hex(a.signature)) return "Malformed authorization.";
  const validBefore = BigInt(a.validBefore);
  if (!longWindow && validBefore > now + MAX_WINDOW_SECONDS) return "Signature window is too long (max 1 hour).";
  try {
    const { v, r, s, yParity } = parseSignature(a.signature);
    return { validAfter: BigInt(a.validAfter), validBefore, v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s };
  } catch {
    return "Invalid signature.";
  }
}

/** EIP-712 owner-action deadlines must be short too. */
function shortDeadline(p: Body, now: bigint): boolean {
  return isUint(p.deadline) && BigInt(p.deadline) <= now + MAX_WINDOW_SECONDS;
}

/**
 * Turns a request into exactly one allowed KiniPool call, or an error message.
 * `now` is the chain's block time (equal to the wall clock on Aevum; a local fork may run ahead).
 */
function build(b: Body, chainId: number, now: bigint): Call | string {
  switch (b.action) {
    case "deposit":
    case "collateral": {
      if (!addr(b.from) || !isUint(b.amount) || !bytes32(b.salt)) return "Malformed deposit.";
      if (BigInt(b.amount) < MIN_AMOUNT) return "The minimum is 1 tUSD8.";
      const auth = authorization(b, now);
      if (typeof auth === "string") return auth;
      return {
        functionName: b.action === "deposit" ? "depositWithAuthorization" : "depositCollateralWithAuthorization",
        args: [b.from, BigInt(b.amount), b.salt, auth],
        signer: b.from,
        flightKey: `${chainId}:${b.action}:${b.from.toLowerCase()}:${b.salt}`,
      };
    }
    case "repay": {
      if (!isUint(b.invoiceId) || !addr(b.from) || !isUint(b.amount)) return "Malformed repayment.";
      const auth = authorization(b, now);
      if (typeof auth === "string") return auth;
      return {
        functionName: "repayWithAuthorization",
        args: [BigInt(b.invoiceId), b.from, BigInt(b.amount), auth],
        signer: b.from,
        flightKey: `${chainId}:invoice:${b.invoiceId}`,
      };
    }
    // Store the buyer's pre-signed on-time repayment so the keeper can pay at the due date. The pool
    // only accepts the buyer's signature for exactly this invoice's face, expiring by the due date.
    case "autopay": {
      if (!isUint(b.invoiceId) || !addr(b.from)) return "Malformed autopay.";
      const auth = authorization(b, now, true);
      if (typeof auth === "string") return auth;
      return {
        functionName: "setAutopay",
        args: [BigInt(b.invoiceId), auth],
        signer: b.from,
        flightKey: `${chainId}:autopay:${b.invoiceId}`,
      };
    }
    case "create": {
      const p = b.p;
      if (!obj(p) || !addr(p.supplier) || !addr(p.buyer) || !isUint(p.faceAmount) || !isUint(p.dueDate) || !bytes32(p.refHash) || !isUint(p.nonce) || !hex(b.sig))
        return "Malformed invoice.";
      if (BigInt(p.faceAmount) < MIN_AMOUNT) return "The minimum invoice is 1 tUSD8.";
      if (!shortDeadline(p, now)) return "Signature deadline is too far (max 1 hour).";
      return {
        functionName: "createInvoiceWithSig",
        args: [
          { supplier: p.supplier, buyer: p.buyer, faceAmount: BigInt(p.faceAmount), dueDate: BigInt(p.dueDate), refHash: p.refHash, nonce: BigInt(p.nonce), deadline: BigInt(p.deadline as string) },
          b.sig,
        ],
        signer: p.supplier,
        flightKey: `${chainId}:nonce:${p.supplier.toLowerCase()}:${p.nonce}`,
      };
    }
    case "approve": {
      const p = b.p;
      if (!obj(p) || !addr(p.buyer) || !isUint(p.invoiceId) || !isUint(p.nonce) || !hex(b.sig)) return "Malformed approval.";
      if (!shortDeadline(p, now)) return "Signature deadline is too far (max 1 hour).";
      return {
        functionName: "approveInvoiceWithSig",
        args: [{ buyer: p.buyer, invoiceId: BigInt(p.invoiceId), nonce: BigInt(p.nonce), deadline: BigInt(p.deadline as string) }, b.sig],
        signer: p.buyer,
        flightKey: `${chainId}:invoice:${p.invoiceId}`,
      };
    }
    case "finance": {
      const p = b.p;
      const q = b.q;
      if (!obj(p) || !addr(p.supplier) || !isUint(p.invoiceId) || typeof p.discountBps !== "number" || !isUint(p.quoteFee) || !isUint(p.nonce) || !hex(b.sig))
        return "Malformed financing request.";
      if (!obj(q) || !isUint(q.invoiceId) || typeof q.discountBps !== "number" || !isUint(q.quoteFee) || !addr(q.feeRecipient) || !isUint(q.validUntil) || !hex(b.quoteSig))
        return "Malformed quote.";
      if (!shortDeadline(p, now)) return "Signature deadline is too far (max 1 hour).";
      return {
        functionName: "financeInvoiceWithSig",
        args: [
          { supplier: p.supplier, invoiceId: BigInt(p.invoiceId), discountBps: p.discountBps, quoteFee: BigInt(p.quoteFee), nonce: BigInt(p.nonce), deadline: BigInt(p.deadline as string) },
          b.sig,
          { invoiceId: BigInt(q.invoiceId), discountBps: q.discountBps, quoteFee: BigInt(q.quoteFee), feeRecipient: q.feeRecipient, validUntil: BigInt(q.validUntil) },
          b.quoteSig,
        ],
        signer: p.supplier,
        flightKey: `${chainId}:invoice:${p.invoiceId}`,
      };
    }
    case "withdraw": {
      const p = b.p;
      if (!obj(p) || !addr(p.lp) || !isUint(p.shares) || !addr(p.to) || !isUint(p.nonce) || !hex(b.sig)) return "Malformed withdrawal.";
      if (!shortDeadline(p, now)) return "Signature deadline is too far (max 1 hour).";
      return {
        functionName: "withdrawWithSig",
        args: [{ lp: p.lp, shares: BigInt(p.shares), to: p.to, nonce: BigInt(p.nonce), deadline: BigInt(p.deadline as string) }, b.sig],
        signer: p.lp,
        flightKey: `${chainId}:nonce:${p.lp.toLowerCase()}:${p.nonce}`,
      };
    }
    case "withdrawCollateral": {
      const p = b.p;
      if (!obj(p) || !addr(p.buyer) || !isUint(p.amount) || !addr(p.to) || !isUint(p.nonce) || !hex(b.sig)) return "Malformed withdrawal.";
      if (!shortDeadline(p, now)) return "Signature deadline is too far (max 1 hour).";
      return {
        functionName: "withdrawCollateralWithSig",
        args: [{ buyer: p.buyer, amount: BigInt(p.amount), to: p.to, nonce: BigInt(p.nonce), deadline: BigInt(p.deadline as string) }, b.sig],
        signer: p.buyer,
        flightKey: `${chainId}:nonce:${p.buyer.toLowerCase()}:${p.nonce}`,
      };
    }
    // Permissionless upkeep: anyone may call these, the pool checks the timing.
    case "markDefault":
    case "poke": {
      if (!isUint(b.invoiceId)) return "Bad invoice id.";
      return {
        functionName: b.action,
        args: [BigInt(b.invoiceId)],
        signer: "0x0000000000000000000000000000000000000000",
        flightKey: `${chainId}:invoice:${b.invoiceId}`,
      };
    }
    default:
      return "Unknown action.";
  }
}

function networkFor(chainId: unknown): Network | undefined {
  return networkByChainId(Number(chainId));
}

export async function GET(req: Request) {
  const net = networkFor(new URL(req.url).searchParams.get("chainId"));
  const account = net ? relayerFor(net) : undefined;
  return NextResponse.json({ enabled: Boolean(account && net?.pool), relayer: account?.address ?? null });
}

export async function POST(req: Request) {
  if (limited(`kini-ip:${clientIp(req)}`, PER_IP_PER_MINUTE)) return fail("Too many requests. Wait a minute.", 429);
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return fail("Invalid JSON.");
  }

  const net = networkFor(body.chainId);
  if (!net?.pool) return fail("No Kini pool on this network.");
  const account = relayerFor(net);
  if (!account) return fail("Gasless mode isn't available on this network right now.", 503);

  const transport = http(net.chain.rpcUrls.default.http[0]);
  const client = createPublicClient({ chain: net.chain, transport });
  const chainNow = (await client.getBlock()).timestamp;

  const call = build(body, net.chain.id, chainNow);
  if (typeof call === "string") return fail(call);
  if (limited(`kini-signer:${call.signer.toLowerCase()}`, PER_SIGNER_PER_MINUTE)) return fail("Too many actions from this address. Wait a minute.", 429);
  if (overDailyLimit()) return fail("The relayer reached its daily limit. Try again tomorrow or send it from your wallet.", 503);
  if (!claimInFlight(call.flightKey)) return fail("This action is already being submitted.", 409);

  const wallet = createWalletClient({ account, chain: net.chain, transport });
  const request = { account, address: net.pool, abi: kiniPoolAbi, functionName: call.functionName, args: call.args } as never;

  try {
    // A revert (bad signature, wrong state, limits) shows up here and costs no gas.
    await client.simulateContract(request);
    const hash = await wallet.writeContract({ ...(request as object), type: "legacy" } as never);
    countSent();
    // Hold the in-flight claim until the transaction is mined (~1 s on Aevum), so a double click
    // can't pay gas for a resend that would revert, but the next step on the same invoice can follow.
    await client.waitForTransactionReceipt({ hash, timeout: 60_000 }).catch(() => undefined);
    return NextResponse.json({ hash, relayer: account.address });
  } catch (e) {
    if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
      console.error("[kini-relay] relayer is out of gas", account.address);
      return fail("The relayer is out of gas. Send it from your wallet for now.", 503);
    }
    return fail(explain(e));
  } finally {
    releaseInFlight(call.flightKey);
  }
}
