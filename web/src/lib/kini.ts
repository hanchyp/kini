"use client";

import { erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { kiniPoolAbi, type InvoiceStatus } from "@kini/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { Abi, Address, Hash } from "viem";
import { useAccount, useConfig, useReadContract, useReadContracts } from "wagmi";
import { readContract, simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { explain } from "./errors";
import { useNetwork } from "./network";

/** How often on-chain views refresh while a page is open. Aevum makes a block every ~1 s. */
const REFRESH_MS = 3_000;

export interface Invoice {
  id: bigint;
  supplier: Address;
  dueDate: bigint;
  discountBps: number;
  status: InvoiceStatus;
  matured: boolean;
  buyer: Address;
  financedAt: bigint;
  closedAt: bigint;
  faceAmount: bigint;
  advance: bigint;
  quoteFee: bigint;
  lpIncome: bigint;
  protocolFee: bigint;
  recoverable: bigint;
  refHash: `0x${string}`;
  /** What repay() would charge now. */
  owed: bigint;
  /** Stored autopay mandate window (both 0 when none). The keeper pays from `autopayAfter`. */
  autopayAfter: bigint;
  autopayBefore: bigint;
}

export interface BuyerState {
  collateral: bigint;
  exposure: bigint;
  onTimeVolume: bigint;
  lateCount: number;
  overdueCount: number;
  verified: boolean;
  defaulted: boolean;
}

/** The pool on the app's network, and whether the connected wallet is on that network. */
export function useKini() {
  const { net } = useNetwork();
  const { address, isConnected, chainId } = useAccount();
  return {
    net,
    chainId: net.chain.id,
    pool: net.pool,
    token: TUSD8_ADDRESS as Address,
    address,
    ready: Boolean(net.pool) && isConnected && chainId === net.chain.id,
  };
}

/** Pool-wide numbers for the dashboards. */
export function usePoolStats() {
  const { pool, chainId } = useKini();
  const c = { address: pool, abi: kiniPoolAbi, chainId } as const;
  const q = useReadContracts({
    contracts: [
      { ...c, functionName: "totalAssets" },
      { ...c, functionName: "cash" },
      { ...c, functionName: "outstandingPrincipal" },
      { ...c, functionName: "totalShares" },
      { ...c, functionName: "totalCollateral" },
      { ...c, functionName: "protocolFeesAccrued" },
      { ...c, functionName: "invoiceCount" },
      { ...c, functionName: "getParams" },
      { ...c, functionName: "minTenor" },
      { ...c, functionName: "gracePeriod" },
      { ...c, functionName: "financingPaused" },
    ],
    query: { enabled: Boolean(pool), refetchInterval: REFRESH_MS },
  });
  const r = q.data;
  const get = <T,>(i: number) => r?.[i]?.result as T | undefined;
  return {
    ...q,
    totalAssets: get<bigint>(0),
    cash: get<bigint>(1),
    outstanding: get<bigint>(2),
    totalShares: get<bigint>(3),
    totalCollateral: get<bigint>(4),
    protocolFees: get<bigint>(5),
    invoiceCount: get<bigint>(6),
    params: get<{
      minDiscountBps: number;
      maxDiscountBps: number;
      protocolFeeBps: number;
      lateFeeBpsPerDay: number;
      maxBuyerExposureBps: number;
      verifiedRatioBps: number;
      trustedRatioBps: number;
      maxQuoteFee: bigint;
      tierVolume: bigint;
    }>(7),
    minTenor: get<bigint>(8),
    gracePeriod: get<bigint>(9),
    paused: get<boolean>(10),
  };
}

/** Every invoice in the pool (the MVP reads them all; fine for a demo-sized pool). */
export function useInvoices() {
  const { pool, chainId } = useKini();
  const { invoiceCount } = usePoolStats();
  const n = Number(invoiceCount ?? 0n);
  const ids = Array.from({ length: Math.min(n, 300) }, (_, i) => BigInt(i + 1));
  const q = useReadContracts({
    contracts: ids.flatMap((id) => [
      { address: pool, abi: kiniPoolAbi, chainId, functionName: "invoiceOf", args: [id] } as const,
      { address: pool, abi: kiniPoolAbi, chainId, functionName: "amountOwed", args: [id] } as const,
      { address: pool, abi: kiniPoolAbi, chainId, functionName: "autopayOf", args: [id] } as const,
    ]),
    query: { enabled: Boolean(pool) && n > 0, refetchInterval: REFRESH_MS },
  });
  const invoices: Invoice[] = [];
  ids.forEach((id, i) => {
    const raw = q.data?.[i * 3]?.result as Omit<Invoice, "id" | "owed" | "autopayAfter" | "autopayBefore"> | undefined;
    const owed = q.data?.[i * 3 + 1]?.result as bigint | undefined;
    const ap = q.data?.[i * 3 + 2]?.result as { validAfter: bigint; validBefore: bigint } | undefined;
    if (raw)
      invoices.push({
        ...raw,
        id,
        status: Number(raw.status) as InvoiceStatus,
        owed: owed ?? 0n,
        autopayAfter: ap?.validAfter ?? 0n,
        autopayBefore: ap?.validBefore ?? 0n,
      });
  });
  return { ...q, invoices: invoices.reverse() };
}

export function useBuyer(buyer: Address | undefined) {
  const { pool, chainId } = useKini();
  const c = { address: pool, abi: kiniPoolAbi, chainId } as const;
  const q = useReadContracts({
    contracts: buyer
      ? [
          { ...c, functionName: "buyerOf", args: [buyer] },
          { ...c, functionName: "creditLimit", args: [buyer] },
          { ...c, functionName: "availableCredit", args: [buyer] },
          { ...c, functionName: "collateralRatioBps", args: [buyer] },
        ]
      : [],
    query: { enabled: Boolean(pool && buyer), refetchInterval: REFRESH_MS },
  });
  return {
    ...q,
    state: q.data?.[0]?.result as BuyerState | undefined,
    limit: q.data?.[1]?.result as bigint | undefined,
    available: q.data?.[2]?.result as bigint | undefined,
    ratioBps: q.data?.[3]?.result as bigint | undefined,
  };
}

export function useLp(lp: Address | undefined) {
  const { pool, chainId } = useKini();
  const c = { address: pool, abi: kiniPoolAbi, chainId } as const;
  const shares = useReadContract({
    ...c,
    functionName: "sharesOf",
    args: lp ? [lp] : undefined,
    query: { enabled: Boolean(pool && lp), refetchInterval: REFRESH_MS },
  });
  const value = useReadContract({
    ...c,
    functionName: "convertToAssets",
    args: [shares.data ?? 0n],
    query: { enabled: Boolean(pool && shares.data !== undefined), refetchInterval: REFRESH_MS },
  });
  const max = useReadContract({
    ...c,
    functionName: "maxWithdraw",
    args: lp ? [lp] : undefined,
    query: { enabled: Boolean(pool && lp), refetchInterval: REFRESH_MS },
  });
  return { shares: shares.data, value: value.data, maxWithdraw: max.data };
}

export function useTokenBalance(owner: Address | undefined) {
  const { token, chainId } = useKini();
  return useReadContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: owner ? [owner] : undefined,
    chainId,
    query: { enabled: Boolean(owner), refetchInterval: REFRESH_MS },
  });
}

/** Chain time (block timestamp), so countdowns match what the contract sees, also on a fork. */
export function useChainNow() {
  const { chainId } = useKini();
  const q = useReadContract({
    address: "0xcA11bde05977b3631167028862bE2a173976CA11",
    abi: [{ type: "function", name: "getCurrentBlockTimestamp", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const,
    functionName: "getCurrentBlockTimestamp",
    chainId,
    query: { refetchInterval: 2_000 },
  });
  return q.data ?? BigInt(Math.floor(Date.now() / 1000));
}

type TxStep = () => Promise<Hash | undefined>;

/**
 * Runs one user action: one or more wallet transactions in order, each simulated first so a revert
 * shows its reason before the wallet asks for anything. Refreshes all reads when done.
 */
export function useTx() {
  const config = useConfig();
  const queryClient = useQueryClient();
  const { chainId } = useKini();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastHash, setLastHash] = useState<Hash | null>(null);

  const run = useCallback(
    async (label: string, steps: TxStep[]) => {
      setBusy(label);
      setError(null);
      try {
        for (const step of steps) {
          const hash = await step();
          if (!hash) continue;
          setLastHash(hash);
          const receipt = await waitForTransactionReceipt(config, { hash, chainId });
          if (receipt.status !== "success") throw new Error("The transaction reverted on chain.");
        }
        await queryClient.invalidateQueries();
        return true;
      } catch (e) {
        setError(explain(e));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [chainId, config, queryClient],
  );

  /** Simulate, then send, a KiniPool call from the connected account. */
  const poolCall = useCallback(
    (account: Address, pool: Address, functionName: string, args: readonly unknown[]): TxStep =>
      async () => {
        const { request } = await simulateContract(config, {
          account,
          address: pool,
          abi: kiniPoolAbi as Abi,
          functionName,
          args,
          chainId,
        });
        return writeContract(config, request);
      },
    [chainId, config],
  );

  /** Approve exactly `amount` of tUSD8 to the pool if the current allowance is lower. */
  const approve = useCallback(
    (account: Address, token: Address, spender: Address, amount: bigint): TxStep =>
      async () => {
        const allowance = await readContract(config, { address: token, abi: erc20Abi, functionName: "allowance", args: [account, spender], chainId });
        if (allowance >= amount) return undefined;
        return writeContract(config, { account, address: token, abi: erc20Abi, functionName: "approve", args: [spender, amount], chainId });
      },
    [chainId, config],
  );

  return { run, busy, error, lastHash, setError, poolCall, approve };
}

// ---- keeper agent ----

export interface KeeperEventView {
  at: string;
  kind: "autopay" | "poke" | "default" | "error";
  invoiceId: string;
  buyer: Address;
  message: string;
  hash?: Hash;
}
export interface ReminderView {
  invoiceId: string;
  buyer: Address;
  level: "info" | "warn" | "bad";
  message: string;
}
export interface KeeperView {
  keeper: Address | null;
  lastRun: string | null;
  events: KeeperEventView[];
  reminders: ReminderView[];
}

/** What the keeper agent did lately, and its reminders (for `buyer` only when given). */
export function useKeeper(buyer?: Address) {
  const { chainId, pool } = useKini();
  return useQuery({
    queryKey: ["kini-keeper", chainId, buyer?.toLowerCase() ?? null],
    queryFn: async () => {
      const q = new URLSearchParams({ chainId: String(chainId) });
      if (buyer) q.set("buyer", buyer);
      const res = await fetch(`/api/keeper?${q}`);
      if (!res.ok) throw new Error("Keeper status unavailable.");
      return (await res.json()) as KeeperView;
    },
    enabled: Boolean(pool),
    refetchInterval: REFRESH_MS,
  });
}

const HEARTBEAT_MS = 10_000;
/**
 * While the app is open, ask the server to run the keeper every 10 s. The server throttles public
 * triggers and a run with nothing due sends nothing; a real cron (`pnpm keeper`, Vercel Cron)
 * keeps it running when nobody has the app open.
 */
export function useKeeperHeartbeat() {
  const { chainId, pool } = useKini();
  const qc = useQueryClient();
  useEffect(() => {
    if (!pool) return;
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch(`/api/cron/keeper?chainId=${chainId}`, { cache: "no-store" });
        const data = (await res.json()) as { results?: { sent?: unknown[] }[] };
        if (!stopped && data.results?.some((r) => (r.sent?.length ?? 0) > 0)) void qc.invalidateQueries();
      } catch {
        // offline or server restarting: try again next tick
      }
    };
    void tick();
    const t = setInterval(() => void tick(), HEARTBEAT_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [chainId, pool, qc]);
}
