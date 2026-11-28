"use client";

import { formatUsd, InvoiceStatus } from "@kini/core";
import { useState, type ReactNode } from "react";
import { parseUnits } from "viem";
import { NeedsPool, Stat, StatusPill, TxNotice, Usd, Who, relative } from "@/components/KiniUi";
import { useBuyer, useChainNow, useInvoices, useKini, usePoolStats, useTokenBalance, useTx, type Invoice } from "@/lib/kini";

export default function BuyerPage() {
  const { pool, token, address, ready } = useKini();
  const { invoices } = useInvoices();
  const { gracePeriod } = usePoolStats();
  const buyer = useBuyer(address);
  const wallet = useTokenBalance(address);
  const now = useChainNow();
  const tx = useTx();
  const [amount, setAmount] = useState("400");
  const [done, setDone] = useState<string | null>(null);

  if (!pool) return <main className="shell"><NeedsPool /></main>;

  const mine = invoices.filter((i) => address && i.buyer.toLowerCase() === address.toLowerCase());
  const toApprove = mine.filter((i) => i.status === InvoiceStatus.Created);
  const open = mine.filter((i) => i.owed > 0n && i.status !== InvoiceStatus.Created);
  const history = mine.filter((i) => i.status === InvoiceStatus.Repaid || i.status === InvoiceStatus.Cancelled);
  const s = buyer.state;
  const usedPct = buyer.limit && buyer.limit > 0n && s ? Math.min(100, Number((s.exposure * 100n) / buyer.limit)) : 0;

  async function addCollateral() {
    if (!address || !pool) return;
    const value = parseUnits(amount || "0", 6);
    setDone(null);
    const ok = await tx.run("Adding collateral", [tx.approve(address, token, pool, value), tx.poolCall(address, pool, "depositCollateral", [value])]);
    if (ok) setDone(`Collateral +${formatUsd(value)} tUSD8`);
  }

  async function withdrawCollateral() {
    if (!address || !pool) return;
    const value = parseUnits(amount || "0", 6);
    setDone(null);
    const ok = await tx.run("Withdrawing collateral", [tx.poolCall(address, pool, "withdrawCollateral", [value, address])]);
    if (ok) setDone(`Collateral −${formatUsd(value)} tUSD8`);
  }

  async function approve(inv: Invoice) {
    if (!address || !pool) return;
    setDone(null);
    const ok = await tx.run(`Approving invoice #${inv.id}`, [tx.poolCall(address, pool, "approveInvoice", [inv.id])]);
    if (ok) setDone(`Invoice #${inv.id} approved. The supplier can now cash it out.`);
  }

  async function pay(inv: Invoice) {
    if (!address || !pool) return;
    setDone(null);
    // Approve a little above what is owed now: a late fee may tick up while the wallet is open.
    const ok = await tx.run(`Paying invoice #${inv.id}`, [tx.approve(address, token, pool, inv.owed + inv.faceAmount / 100n), tx.poolCall(address, pool, "repay", [inv.id])]);
    if (ok) setDone(`Invoice #${inv.id} paid`);
  }

  async function markDefault(inv: Invoice) {
    if (!address || !pool) return;
    setDone(null);
    const ok = await tx.run(`Marking invoice #${inv.id} as defaulted`, [tx.poolCall(address, pool, "markDefault", [inv.id])]);
    if (ok) setDone(`Invoice #${inv.id} defaulted: collateral moved to the pool`);
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Buyers</p>
          <h1>Keep your payment terms</h1>
          <p className="lede">
            Approve your suppliers&apos; invoices so they can get paid today. You still pay on the due date. Collateral backs what you approve.
          </p>
        </div>
      </div>

      <section className="stats" aria-label="Your credit">
        <Stat label="Collateral">
          <Usd value={s?.collateral} size="big" />
        </Stat>
        <Stat label="Credit limit" hint={buyer.ratioBps ? `Collateral ratio ${Number(buyer.ratioBps) / 100}%` : undefined}>
          <Usd value={buyer.limit} size="big" />
        </Stat>
        <Stat label="In use" hint={`${usedPct}% of limit`}>
          <Usd value={s?.exposure} size="big" />
        </Stat>
        <Stat label="Record" hint={s?.verified ? "Verified buyer" : "Not verified: 100% collateral"}>
          <span className="stat-value">
            {s?.defaulted ? "Defaulted" : s ? `${formatUsd(s.onTimeVolume)} on time · ${s.lateCount} late` : "—"}
          </span>
        </Stat>
      </section>

      <div className="row">
        <section className="card stack" style={{ flex: "1 1 320px" }} aria-label="Collateral">
          <h2>Collateral</h2>
          <div className="progress" aria-label="Credit used">
            <span style={{ width: `${usedPct}%` }} />
          </div>
          <dl className="kv">
            <dt>Available credit</dt>
            <dd>{s?.defaulted ? "Blocked: this buyer defaulted" : buyer.available !== undefined ? `${formatUsd(buyer.available)} tUSD8` : "—"}</dd>
            <dt>Wallet</dt>
            <dd>{wallet.data !== undefined ? `${formatUsd(wallet.data)} tUSD8` : "—"}</dd>
          </dl>
          <label className="field-label" htmlFor="col">
            Amount (tUSD8)
          </label>
          <input id="col" className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="btn" disabled={!ready || Boolean(tx.busy) || !Number(amount)} onClick={() => void addCollateral()}>
              Add collateral
            </button>
            <button type="button" className="btn secondary" disabled={!ready || Boolean(tx.busy) || !s?.collateral} onClick={() => void withdrawCollateral()}>
              Withdraw
            </button>
          </div>
          <TxNotice busy={tx.busy} error={tx.error} hash={tx.lastHash} done={done} />
        </section>

        <div className="stack" style={{ flex: "1.6 1 480px" }}>
          <section className="card flush" aria-label="Waiting for your approval">
            <div className="card-head">
              <h2>Waiting for your approval</h2>
            </div>
            {toApprove.length === 0 ? (
              <p className="empty">No invoices waiting.</p>
            ) : (
              <InvoiceTable
                rows={toApprove}
                now={now}
                action={(i) => (
                  <button type="button" className="btn small" disabled={!ready || Boolean(tx.busy)} onClick={() => void approve(i)}>
                    Approve
                  </button>
                )}
              />
            )}
          </section>

          <section className="card flush" aria-label="To pay">
            <div className="card-head">
              <h2>To pay</h2>
            </div>
            {open.length === 0 ? (
              <p className="empty">Nothing to pay.</p>
            ) : (
              <InvoiceTable
                rows={open}
                now={now}
                showOwed
                action={(i) => (
                  <span className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                    <button type="button" className="btn small" disabled={!ready || Boolean(tx.busy)} onClick={() => void pay(i)}>
                      Pay {formatUsd(i.owed)}
                    </button>
                    {i.status === InvoiceStatus.Financed && gracePeriod !== undefined && now > i.dueDate + gracePeriod && (
                      <button type="button" className="btn small warn" disabled={!ready || Boolean(tx.busy)} onClick={() => void markDefault(i)}>
                        Mark default
                      </button>
                    )}
                  </span>
                )}
              />
            )}
          </section>

          {history.length > 0 && (
            <section className="card flush" aria-label="History">
              <div className="card-head">
                <h2>History</h2>
              </div>
              <InvoiceTable rows={history} now={now} />
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

function InvoiceTable({
  rows,
  now,
  showOwed,
  action,
}: {
  rows: Invoice[];
  now: bigint;
  showOwed?: boolean;
  action?: (i: Invoice) => ReactNode;
}) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>#</th>
            <th>Supplier</th>
            <th className="right">{showOwed ? "Owed" : "Amount"}</th>
            <th>Due</th>
            <th>Status</th>
            {action && <th className="right" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => (
            <tr key={i.id.toString()}>
              <td className="mono">{i.id.toString()}</td>
              <td>
                <Who address={i.supplier} />
              </td>
              <td className="right num">{formatUsd(showOwed ? i.owed : i.faceAmount)}</td>
              <td>{relative(i.dueDate, now)}</td>
              <td>
                <StatusPill invoice={i} now={now} />
              </td>
              {action && <td className="right">{action(i)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
