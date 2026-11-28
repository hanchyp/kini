"use client";

import { formatUsd, InvoiceStatus } from "@kini/core";
import { useState } from "react";
import { parseUnits } from "viem";
import { NeedsPool, Stat, StatusPill, TxNotice, Usd, Who, relative } from "@/components/KiniUi";
import { useChainNow, useInvoices, useKini, useLp, usePoolStats, useTokenBalance, useTx } from "@/lib/kini";

export default function PoolPage() {
  const { pool, token, address, ready } = useKini();
  const stats = usePoolStats();
  const { invoices } = useInvoices();
  const lp = useLp(address);
  const wallet = useTokenBalance(address);
  const now = useChainNow();
  const tx = useTx();
  const [amount, setAmount] = useState("500");
  const [done, setDone] = useState<string | null>(null);

  if (!pool) return <main className="shell"><NeedsPool /></main>;

  const utilisation =
    stats.totalAssets && stats.totalAssets > 0n && stats.outstanding !== undefined
      ? Number((stats.outstanding * 10_000n) / stats.totalAssets) / 100
      : 0;
  const financed = invoices.filter((i) => i.financedAt > 0n);
  const earned = financed.filter((i) => i.status === InvoiceStatus.Repaid).reduce((s, i) => s + i.lpIncome, 0n);
  const losses = invoices.filter((i) => i.status === InvoiceStatus.Defaulted);

  async function deposit() {
    if (!address || !pool) return;
    const value = parseUnits(amount || "0", 6);
    setDone(null);
    const ok = await tx.run("Depositing", [tx.approve(address, token, pool, value), tx.poolCall(address, pool, "deposit", [value])]);
    if (ok) setDone(`Deposited ${formatUsd(value)} tUSD8`);
  }

  async function withdrawAll() {
    if (!address || !pool || !lp.shares || !lp.value || !lp.maxWithdraw) return;
    // Withdraw what idle cash allows: all shares, or the share of them that cash covers.
    const shares = lp.maxWithdraw >= lp.value ? lp.shares : (lp.shares * lp.maxWithdraw) / lp.value;
    setDone(null);
    const ok = await tx.run("Withdrawing", [tx.poolCall(address, pool, "withdraw", [shares, address])]);
    if (ok) setDone("Withdrawn to your wallet");
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Funders</p>
          <h1>Earn from real invoices</h1>
          <p className="lede">
            Your tUSD8 pays suppliers early. You earn the discount when buyers pay at the due date. Buyer collateral covers defaults first.
          </p>
        </div>
      </div>

      <section className="stats" aria-label="Pool">
        <Stat label="Pool value">
          <Usd value={stats.totalAssets} size="big" />
        </Stat>
        <Stat label="Idle cash" hint="Can be withdrawn now">
          <Usd value={stats.cash} size="big" />
        </Stat>
        <Stat label="Out on invoices" hint={`${utilisation.toFixed(1)}% utilised`}>
          <Usd value={stats.outstanding} size="big" />
        </Stat>
        <Stat label="Income paid to LPs" hint={`${financed.length} invoices financed`}>
          <Usd value={earned} size="big" />
        </Stat>
      </section>

      <div className="row">
        <section className="card stack" style={{ flex: "1 1 340px" }} aria-label="Your position">
          <h2>Your position</h2>
          <dl className="kv">
            <dt>Value</dt>
            <dd>{lp.value !== undefined ? `${formatUsd(lp.value)} tUSD8` : "—"}</dd>
            <dt>Withdrawable now</dt>
            <dd>{lp.maxWithdraw !== undefined ? `${formatUsd(lp.maxWithdraw)} tUSD8` : "—"}</dd>
            <dt>Wallet</dt>
            <dd>{wallet.data !== undefined ? `${formatUsd(wallet.data)} tUSD8` : "—"}</dd>
          </dl>
          <label className="field-label" htmlFor="dep">
            Deposit (tUSD8)
          </label>
          <input id="dep" className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="btn" disabled={!ready || Boolean(tx.busy) || !Number(amount)} onClick={() => void deposit()}>
              Deposit
            </button>
            <button type="button" className="btn secondary" disabled={!ready || Boolean(tx.busy) || !lp.shares} onClick={() => void withdrawAll()}>
              Withdraw available
            </button>
          </div>
          <TxNotice busy={tx.busy} error={tx.error} hash={tx.lastHash} done={done} />
          <p className="fine">Pool shares are an internal record. They are not a token and cannot be transferred.</p>
        </section>

        <section className="card flush" style={{ flex: "1.6 1 480px" }} aria-label="Financed invoices">
          <div className="card-head">
            <h2>Financed invoices</h2>
            {losses.length > 0 && <span className="status-pill bad">{losses.length} defaulted</span>}
          </div>
          {financed.length === 0 ? (
            <p className="empty">Nothing financed yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Buyer</th>
                    <th className="right">Face</th>
                    <th className="right">LP income</th>
                    <th>Due</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {financed.map((i) => (
                    <tr key={i.id.toString()}>
                      <td className="mono">{i.id.toString()}</td>
                      <td>
                        <Who address={i.buyer} />
                      </td>
                      <td className="right num">{formatUsd(i.faceAmount)}</td>
                      <td className="right num">{formatUsd(i.lpIncome)}</td>
                      <td>{relative(i.dueDate, now)}</td>
                      <td>
                        <StatusPill invoice={i} now={now} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
