"use client";

import { checkoutTypedData } from "@aevum-kit/aevum";
import {
  ACTION_COLLATERAL,
  ACTION_DEPOSIT,
  approveInvoiceTypedData,
  authorizationNonce,
  createInvoiceTypedData,
  financeInvoiceTypedData,
  kiniPoolAbi,
  randomSalt,
  repayNonce,
  withdrawCollateralTypedData,
  withdrawSharesTypedData,
} from "@kini/core";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { parseSignature, type Address, type Hash, type Hex } from "viem";
import { useConfig } from "wagmi";
import { getBlock, readContract, signTypedData } from "wagmi/actions";
import { useKini, useTx, type Invoice } from "./kini";

type Step = () => Promise<Hash | undefined>;

/** A signed quote from /api/quote, as the supplier page holds it. */
export interface SignedQuote {
  quote: { invoiceId: string; discountBps: number; quoteFee: string; feeRecipient: Address; validUntil: string };
  signature: Hex;
}

const PREF_KEY = "kini:gasless";
const WINDOW = 600n; // signatures are valid for 10 minutes (the relayer accepts up to 1 hour)
const AUTOPAY_LEAD = 86_400n; // autopay may run from 1 day before the due date (half the time left if sooner)

// The user's gasless preference, shared by every component (header switch and pages).
const prefListeners = new Set<() => void>();
function readPref(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== "off";
  } catch {
    return true;
  }
}
function writePref(on: boolean) {
  try {
    localStorage.setItem(PREF_KEY, on ? "on" : "off");
  } catch {
    // Not remembering the choice across reloads is fine.
  }
  memoryPref = on;
  prefListeners.forEach((l) => l());
}
let memoryPref: boolean | null = null;
const subscribe = (l: () => void) => {
  prefListeners.add(l);
  return () => prefListeners.delete(l);
};
const snapshot = () => memoryPref ?? readPref();

/** Whether the Kini relayer runs on this network, and whether the user wants to use it. */
export function useGasless() {
  const { chainId } = useKini();
  const status = useQuery({
    queryKey: ["kini-relay", chainId],
    queryFn: async () => (await fetch(`/api/kini/relay?chainId=${chainId}`)).json() as Promise<{ enabled: boolean; relayer: Address | null }>,
  });
  const wanted = useSyncExternalStore(subscribe, snapshot, () => true);
  const available = status.data?.enabled ?? false;
  return { available, on: available && wanted, wanted, set: writePref, relayer: status.data?.relayer ?? null };
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

async function relay(body: Record<string, unknown>): Promise<Hash> {
  const res = await fetch("/api/kini/relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: json(body) });
  const data = (await res.json()) as { hash?: Hash; error?: string };
  if (!res.ok || !data.hash) throw new Error(data.error ?? "The relayer didn't accept it.");
  return data.hash;
}

/**
 * Every Kini action, as steps for `useTx().run`. With gasless on, the user signs once and the
 * relayer pays gas; otherwise the wallet sends the transaction (approve + call where needed).
 */
export function useKiniActions() {
  const config = useConfig();
  const { pool, token, chainId, address } = useKini();
  const gasless = useGasless();
  const tx = useTx();

  // Signature windows follow chain time (the contract checks block.timestamp), not this computer's clock.
  const nowSec = async () => (await getBlock(config, { chainId })).timestamp;
  const ownerNonce = useCallback(
    (who: Address) => readContract(config, { address: pool!, abi: kiniPoolAbi, functionName: "nonces", args: [who], chainId }),
    [chainId, config, pool],
  );

  /** EIP-3009 ReceiveWithAuthorization to the pool, bound to one action by its nonce. */
  const signReceive = useCallback(
    async (from: Address, value: bigint, nonce: Hex, window?: { validAfter: bigint; validBefore: bigint }) => {
      const validAfter = window?.validAfter ?? 0n;
      const validBefore = window?.validBefore ?? (await nowSec()) + WINDOW;
      const signature = await signTypedData(config, {
        account: from,
        ...checkoutTypedData(chainId, token, { from, to: pool!, value, validAfter, validBefore, nonce }),
      });
      return { validAfter, validBefore, signature };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chainId, config, pool, token],
  );

  const me = address as Address;
  const p = pool as Address;

  return {
    gasless,
    tx,

    deposit(amount: bigint): Step[] {
      if (!gasless.on) return [tx.approve(me, token, p, amount), tx.poolCall(me, p, "deposit", [amount])];
      return [
        async () => {
          const salt = randomSalt();
          const auth = await signReceive(me, amount, authorizationNonce(p, ACTION_DEPOSIT, salt));
          return relay({ chainId, action: "deposit", from: me, amount, salt, auth });
        },
      ];
    },

    withdraw(shares: bigint): Step[] {
      if (!gasless.on) return [tx.poolCall(me, p, "withdraw", [shares, me])];
      return [
        async () => {
          const msg = { lp: me, shares, to: me, nonce: await ownerNonce(me), deadline: (await nowSec()) + WINDOW };
          const sig = await signTypedData(config, { account: me, ...withdrawSharesTypedData(chainId, p, msg) });
          return relay({ chainId, action: "withdraw", p: msg, sig });
        },
      ];
    },

    addCollateral(amount: bigint): Step[] {
      if (!gasless.on) return [tx.approve(me, token, p, amount), tx.poolCall(me, p, "depositCollateral", [amount])];
      return [
        async () => {
          const salt = randomSalt();
          const auth = await signReceive(me, amount, authorizationNonce(p, ACTION_COLLATERAL, salt));
          return relay({ chainId, action: "collateral", from: me, amount, salt, auth });
        },
      ];
    },

    withdrawCollateral(amount: bigint): Step[] {
      if (!gasless.on) return [tx.poolCall(me, p, "withdrawCollateral", [amount, me])];
      return [
        async () => {
          const msg = { buyer: me, amount, to: me, nonce: await ownerNonce(me), deadline: (await nowSec()) + WINDOW };
          const sig = await signTypedData(config, { account: me, ...withdrawCollateralTypedData(chainId, p, msg) });
          return relay({ chainId, action: "withdrawCollateral", p: msg, sig });
        },
      ];
    },

    createInvoice(buyer: Address, faceAmount: bigint, dueDate: bigint, refHash: Hex): Step[] {
      if (!gasless.on) return [tx.poolCall(me, p, "createInvoice", [buyer, faceAmount, dueDate, refHash])];
      return [
        async () => {
          const msg = { supplier: me, buyer, faceAmount, dueDate, refHash, nonce: await ownerNonce(me), deadline: (await nowSec()) + WINDOW };
          const sig = await signTypedData(config, { account: me, ...createInvoiceTypedData(chainId, p, msg) });
          return relay({ chainId, action: "create", p: msg, sig });
        },
      ];
    },

    approveInvoice(id: bigint): Step[] {
      if (!gasless.on) return [tx.poolCall(me, p, "approveInvoice", [id])];
      return [
        async () => {
          const msg = { buyer: me, invoiceId: id, nonce: await ownerNonce(me), deadline: (await nowSec()) + WINDOW };
          const sig = await signTypedData(config, { account: me, ...approveInvoiceTypedData(chainId, p, msg) });
          return relay({ chainId, action: "approve", p: msg, sig });
        },
      ];
    },

    finance(offer: SignedQuote): Step[] {
      const q = {
        invoiceId: BigInt(offer.quote.invoiceId),
        discountBps: offer.quote.discountBps,
        quoteFee: BigInt(offer.quote.quoteFee),
        feeRecipient: offer.quote.feeRecipient,
        validUntil: BigInt(offer.quote.validUntil),
      };
      if (!gasless.on) return [tx.poolCall(me, p, "financeInvoice", [q.invoiceId, q, offer.signature])];
      return [
        async () => {
          // The supplier signs the exact price, so the relayer cannot finance at another one.
          const msg = {
            supplier: me,
            invoiceId: q.invoiceId,
            discountBps: q.discountBps,
            quoteFee: q.quoteFee,
            nonce: await ownerNonce(me),
            deadline: (await nowSec()) + WINDOW,
          };
          const sig = await signTypedData(config, { account: me, ...financeInvoiceTypedData(chainId, p, msg) });
          return relay({ chainId, action: "finance", p: msg, sig, q, quoteSig: offer.signature });
        },
      ];
    },

    repay(inv: Invoice): Step[] {
      if (!gasless.on) return [tx.approve(me, token, p, inv.owed + inv.faceAmount / 100n), tx.poolCall(me, p, "repay", [inv.id])];
      return [
        async () => {
          // Signed for exactly what is owed now; the pool refuses any other amount.
          const owed = await readContract(config, { address: p, abi: kiniPoolAbi, functionName: "amountOwed", args: [inv.id], chainId });
          const auth = await signReceive(me, owed, repayNonce(p, inv.id));
          return relay({ chainId, action: "repay", invoiceId: inv.id, from: me, amount: owed, auth });
        },
      ];
    },

    /**
     * Autopay: the buyer pre-signs the on-time repayment (exactly the face amount, valid from shortly
     * before the due date until the due date). It is stored on-chain with `setAutopay`; the keeper
     * pays with it when the window opens. Nothing moves before then, and only into the pool.
     */
    autopay(inv: Invoice): Step[] {
      const step = async (send: (auth: Awaited<ReturnType<typeof signReceive>>) => Promise<Hash | undefined>) => {
        const now = await nowSec();
        const left = inv.dueDate > now ? inv.dueDate - now : 0n;
        const lead = left / 2n < AUTOPAY_LEAD ? left / 2n : AUTOPAY_LEAD;
        const auth = await signReceive(me, inv.faceAmount, repayNonce(p, inv.id), {
          validAfter: inv.dueDate - lead,
          validBefore: inv.dueDate + 1n,
        });
        return send(auth);
      };
      if (!gasless.on)
        return [
          () =>
            step(async (a) => {
              const { v, r, s, yParity } = parseSignature(a.signature);
              const auth = { validAfter: a.validAfter, validBefore: a.validBefore, v: v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s };
              return tx.poolCall(me, p, "setAutopay", [inv.id, auth])();
            }),
        ];
      return [() => step((auth) => relay({ chainId, action: "autopay", invoiceId: inv.id, from: me, auth }))];
    },

    markDefault(id: bigint): Step[] {
      if (!gasless.on) return [tx.poolCall(me, p, "markDefault", [id])];
      return [async () => relay({ chainId, action: "markDefault", invoiceId: id })];
    },

    /** No signed variant exists for cancel: it always goes from the wallet. */
    cancel(id: bigint): Step[] {
      return [tx.poolCall(me, p, "cancelInvoice", [id])];
    },
  };
}
