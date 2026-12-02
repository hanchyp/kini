"use client";

import { txUrl } from "@aevum-kit/aevum";
import { formatUsd, InvoiceStatus, statusLabel } from "@kini/core";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import type { ReactNode } from "react";
import { useAccount } from "wagmi";
import type { Address, Hash } from "viem";
import { devName } from "@/lib/devAccounts";
import { useGasless } from "@/lib/actions";
import type { Invoice } from "@/lib/kini";
import { useNetwork } from "@/lib/network";
import { short } from "@/lib/format";

export function Usd({ value, size }: { value: bigint | undefined; size?: "big" }) {
  return (
    <span className={`num ${size === "big" ? "stat-value" : ""}`}>
      {value === undefined ? "—" : formatUsd(value)}
      <small> tUSD8</small>
    </span>
  );
}

export function Who({ address }: { address: Address | undefined }) {
  if (!address) return <span>—</span>;
  const name = devName(address);
  return (
    <span title={address}>
      {name ? <strong>{name}</strong> : null} <span className="mono muted">{short(address)}</span>
    </span>
  );
}

const statusTone: Record<number, string> = {
  [InvoiceStatus.Created]: "idle",
  [InvoiceStatus.Approved]: "info",
  [InvoiceStatus.Financed]: "info",
  [InvoiceStatus.Repaid]: "good",
  [InvoiceStatus.Defaulted]: "bad",
  [InvoiceStatus.Cancelled]: "idle",
};

export function StatusPill({ invoice, now }: { invoice: Invoice; now: bigint }) {
  const late = invoice.status === InvoiceStatus.Financed && now > invoice.dueDate;
  const tone = late ? "warn" : (statusTone[invoice.status] ?? "idle");
  const label = late ? "Overdue" : statusLabel[invoice.status];
  return <span className={`status-pill ${tone}`}>{label}</span>;
}

/** "in 3 days", "in 45 s", "2 min ago". Seconds matter here: demo invoices are due in minutes. */
export function relative(target: bigint, now: bigint): string {
  const d = Number(target - now);
  const abs = Math.abs(d);
  const unit =
    abs < 90 ? `${abs} s` : abs < 5_400 ? `${Math.round(abs / 60)} min` : abs < 129_600 ? `${Math.round(abs / 3_600)} h` : `${Math.round(abs / 86_400)} days`;
  return d >= 0 ? `in ${unit}` : `${unit} ago`;
}

export function TxNotice({
  busy,
  error,
  hash,
  done,
  gasless,
}: {
  busy: string | null;
  error: string | null;
  hash: Hash | null;
  done?: string | null;
  gasless?: boolean;
}) {
  const { net } = useNetwork();
  if (busy)
    return (
      <div className="notice info" role="status">
        {busy}… {gasless ? "sign in your wallet; the relayer pays the gas." : "check your wallet if it asks."}
      </div>
    );
  if (error)
    return (
      <div className="notice bad" role="alert">
        <strong>That didn&apos;t go through</strong>
        <span>{error}</span>
      </div>
    );
  if (done)
    return (
      <div className="notice good" role="status">
        <div className="row-between">
          <strong>
            {done}
            {gasless && <span className="gas-note"> · no gas paid by you</span>}
          </strong>
          {hash && net.hasExplorer && (
            <a href={txUrl(hash)} target="_blank" rel="noreferrer">
              View on explorer
            </a>
          )}
          {hash && !net.hasExplorer && <span className="mono">{short(hash, 10, 6)}</span>}
        </div>
      </div>
    );
  return null;
}

export function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-body">{children}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function NeedsPool() {
  const { net } = useNetwork();
  return (
    <div className="notice warn" role="status">
      <strong>No Kini pool on {net.label}</strong>
      {net.key === "aevum" ? (
        <span>
          Deploy one with <code>pnpm aevum deploy</code>: it writes <code>NEXT_PUBLIC_POOL_AEVUM</code> to <code>web/.env.local</code>.
        </span>
      ) : (
        <span>
          Deploy one (<code>pnpm fork</code> then <code>pnpm deploy:fork</code>) and set <code>NEXT_PUBLIC_POOL_{net.key.toUpperCase()}</code> in{" "}
          <code>web/.env.local</code>.
        </span>
      )}
    </div>
  );
}

/** Header switch: sign-only (relayer pays gas) or send from the wallet. */
export function GaslessToggle() {
  const { available, on, set } = useGasless();
  if (!available) return null;
  return (
    <button type="button" className="gasless-toggle" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <span className="gasless-dot" aria-hidden="true" />
      Gasless {on ? "on" : "off"}
    </button>
  );
}

/** Shown on the role pages while no wallet is connected, so disabled buttons aren't a mystery. */
export function ConnectHint({ role }: { role: string }) {
  const { isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  if (isConnected) return null;
  return (
    <div className="notice info row-between" role="status">
      <span>Connect a wallet to act as the {role}. You can look around without one.</span>
      {openConnectModal && (
        <button type="button" className="btn small" onClick={openConnectModal}>
          Connect wallet
        </button>
      )}
    </div>
  );
}

/**
 * Starting amount for the forms. The Aevum faucet gives 5 tUSD8, so real-testnet defaults are small;
 * local chains are funded freely.
 */
export function useDemoAmount(local: string, aevum: string) {
  const { net } = useNetwork();
  return net.key === "aevum" ? aevum : local;
}
