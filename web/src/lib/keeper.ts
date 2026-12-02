import { createPublicClient, createWalletClient, erc20Abi, http, isHex, type Address, type Hash, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { isAnvilAccount } from "@aevum-kit/aevum";
import { InvoiceStatus, formatUsd, kiniPoolAbi } from "@kini/core";
import type { Network } from "./env";
import { explain } from "./errors";
import { claimInFlight, countSent, overDailyLimit, relayerFor, releaseInFlight } from "./relayer";

/**
 * Keeper agent: the pool's autonomous collections agent. Deterministic, no LLM, holds no funds.
 * Every run reads the pool and does only what anyone is allowed to do:
 *
 *   1. autopay   — when a buyer's stored mandate window opens, execute it (`repayWithAuthorization`).
 *                  The mandate can only pay that invoice's face amount into the pool, on time.
 *   2. poke      — after the due date, move the invoice's income out of accrual (NAV stays honest).
 *   3. default   — after the grace period, `markDefault`: the buyer's collateral goes to the pool.
 *   4. reminders — due in ≤ 3 days without autopay, autopay that will fail for lack of funds,
 *                  overdue invoices. Shown in the app (Buyer page); no email/push in the MVP.
 *
 * The pool checks every timing rule itself, so a wrong or malicious keeper can only fail a call.
 * Triggered by /api/cron/keeper (Vercel Cron, an external cron, `pnpm keeper`, or the dev bar).
 */

const MAX_INVOICES = 300;
const REMIND_BEFORE = 3n * 86_400n;
const MAX_EVENTS = 60;

export type KeeperKind = "autopay" | "poke" | "default" | "error";

export interface KeeperEvent {
  /** Chain time of the run. */
  at: string;
  kind: KeeperKind;
  invoiceId: string;
  buyer: Address;
  message: string;
  hash?: Hash;
}

export interface Reminder {
  invoiceId: string;
  buyer: Address;
  level: "info" | "warn" | "bad";
  message: string;
}

export interface KeeperState {
  keeper: Address | null;
  lastRun: string | null;
  events: KeeperEvent[];
  reminders: Reminder[];
}

const states = new Map<number, KeeperState>();
export function keeperState(chainId: number): KeeperState {
  let s = states.get(chainId);
  if (!s) {
    s = { keeper: null, lastRun: null, events: [], reminders: [] };
    states.set(chainId, s);
  }
  return s;
}

let configured: LocalAccount | null | undefined;
/** KEEPER_PRIVATE_KEY, else the relayer account (allowed for the MVP, SPEC §16). */
export function keeperFor(net: Network): LocalAccount | undefined {
  if (configured === undefined) {
    const raw = process.env.KEEPER_PRIVATE_KEY?.trim();
    const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
    configured = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  }
  if (configured) return isAnvilAccount(configured.address) && !net.local ? undefined : configured;
  return relayerFor(net);
}

const rel = (seconds: bigint) => {
  const s = Number(seconds < 0n ? -seconds : seconds);
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 129_600) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} days`;
};

export interface RunResult {
  ran: boolean;
  reason?: string;
  sent: KeeperEvent[];
  reminders: number;
}

export async function runKeeper(net: Network): Promise<RunResult> {
  const pool = net.pool;
  if (!pool) return { ran: false, reason: "No pool on this network.", sent: [], reminders: 0 };
  const account = keeperFor(net);
  if (!account) return { ran: false, reason: "No keeper key on this network.", sent: [], reminders: 0 };
  const lock = `keeper:${net.chain.id}`;
  if (!claimInFlight(lock)) return { ran: false, reason: "A keeper run is already in progress.", sent: [], reminders: 0 };

  const state = keeperState(net.chain.id);
  state.keeper = account.address;
  const sent: KeeperEvent[] = [];
  try {
    const transport = http(net.chain.rpcUrls.default.http[0]);
    const client = createPublicClient({ chain: net.chain, transport });
    const wallet = createWalletClient({ account, chain: net.chain, transport });
    const c = { address: pool, abi: kiniPoolAbi } as const;

    const [count, grace, token, block] = await Promise.all([
      client.readContract({ ...c, functionName: "invoiceCount" }),
      client.readContract({ ...c, functionName: "gracePeriod" }),
      client.readContract({ ...c, functionName: "token" }),
      client.getBlock(),
    ]);
    const now = block.timestamp;
    const n = Number(count > BigInt(MAX_INVOICES) ? BigInt(MAX_INVOICES) : count);
    const ids = Array.from({ length: n }, (_, i) => BigInt(n - i)); // newest first
    const reads = await client.multicall({
      allowFailure: false,
      contracts: ids.flatMap((id) => [
        { ...c, functionName: "invoiceOf", args: [id] } as const,
        { ...c, functionName: "autopayOf", args: [id] } as const,
      ]),
    });

    const balances = new Map<Address, bigint>();
    const balanceOf = async (who: Address) => {
      const key = who.toLowerCase() as Address;
      if (!balances.has(key)) balances.set(key, await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who] }));
      return balances.get(key)!;
    };

    const send = async (kind: KeeperKind, id: bigint, buyer: Address, functionName: string, args: readonly unknown[], message: string) => {
      if (overDailyLimit()) throw new Error("The relayer's daily transaction limit is reached.");
      const request = { account, address: pool, abi: kiniPoolAbi, functionName, args } as never;
      try {
        await client.simulateContract(request);
        const hash = await wallet.writeContract({ ...(request as object), type: "legacy" } as never);
        countSent();
        await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
        sent.push({ at: now.toString(), kind, invoiceId: id.toString(), buyer, message, hash });
      } catch (e) {
        sent.push({ at: now.toString(), kind: "error", invoiceId: id.toString(), buyer, message: `${message} failed: ${explain(e)}` });
      }
    };

    const reminders: Reminder[] = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const inv = reads[i * 2] as { status: number; buyer: Address; dueDate: bigint; faceAmount: bigint; matured: boolean };
      const ap = reads[i * 2 + 1] as { validAfter: bigint; validBefore: bigint; v: number; r: Hex; s: Hex };
      const status = Number(inv.status);
      if (status !== InvoiceStatus.Approved && status !== InvoiceStatus.Financed) continue;
      const hasAutopay = ap.validBefore > 0n;
      const face = inv.faceAmount;

      // 1. autopay
      if (hasAutopay && now >= ap.validAfter && now < ap.validBefore) {
        const bal = await balanceOf(inv.buyer);
        if (bal >= face) {
          await send("autopay", id, inv.buyer, "repayWithAuthorization", [id, inv.buyer, face, ap], `Autopay: collected ${formatUsd(face)} tUSD8 for invoice #${id}`);
          balances.set(inv.buyer.toLowerCase() as Address, bal - face);
          continue;
        }
        reminders.push({
          invoiceId: id.toString(),
          buyer: inv.buyer,
          level: "bad",
          message: `Autopay for invoice #${id} can't run: your wallet holds ${formatUsd(bal)} of the ${formatUsd(face)} tUSD8 due. Add funds before it is due (in ${rel(inv.dueDate - now)}).`,
        });
      }

      if (status === InvoiceStatus.Financed && now > inv.dueDate) {
        // 3. default (markDefault also closes accrual, so no poke needed first)
        if (now > inv.dueDate + grace) {
          await send("default", id, inv.buyer, "markDefault", [id], `Default: invoice #${id} unpaid after the grace period, collateral moved to the pool`);
          continue;
        }
        // 2. poke
        if (!inv.matured) await send("poke", id, inv.buyer, "poke", [id], `Poke: invoice #${id} is past due, income moved out of accrual`);
        reminders.push({
          invoiceId: id.toString(),
          buyer: inv.buyer,
          level: "bad",
          message: `Invoice #${id} is overdue: a late fee is adding up, and your collateral will be seized in ${rel(inv.dueDate + grace - now)} if it stays unpaid.`,
        });
        continue;
      }

      // 4. reminders before the due date
      if (now <= inv.dueDate && inv.dueDate - now <= REMIND_BEFORE && !hasAutopay) {
        reminders.push({
          invoiceId: id.toString(),
          buyer: inv.buyer,
          level: "warn",
          message: `Invoice #${id} (${formatUsd(face)} tUSD8) is due in ${rel(inv.dueDate - now)} and autopay is off. Pay it or turn autopay on.`,
        });
      }
    }

    state.lastRun = now.toString();
    state.reminders = reminders;
    state.events = [...sent, ...state.events].slice(0, MAX_EVENTS);
    return { ran: true, sent, reminders: reminders.length };
  } finally {
    releaseInFlight(lock);
  }
}
