"use client";

import { formatUsd, InvoiceStatus } from "@kini/core";
import { useEffect, useState } from "react";
import { isAddress, keccak256, parseUnits, stringToBytes, type Address, type Hex } from "viem";
import { ConnectHint, NeedsPool, useDemoAmount, Stat, StatusPill, TxNotice, Usd, Who, relative } from "@/components/KiniUi";
import type { Factor, Grade } from "@kini/core";
import { devRoles } from "@/lib/devAccounts";
import { devAccount } from "@/lib/devKeys";
import { useKiniActions } from "@/lib/actions";
import { useChainNow, useInvoices, useKini, usePoolStats, useTokenBalance, type Invoice } from "@/lib/kini";

interface Offer {
  invoiceId: bigint;
  quote: { invoiceId: string; discountBps: number; quoteFee: string; feeRecipient: Address; validUntil: string };
  signature: Hex;
  advance: bigint;
  underwriter: Address;
  analysis: Analysis;
  explanation: string | null;
}

interface Analysis {
  score: number;
  grade: Grade;
  coverageBps: number;
  factors: Factor[];
}

const pct = (bps: number) => `${bps > 0 ? "+" : bps < 0 ? "−" : ""}${(Math.abs(bps) / 100).toFixed(2)}%`;

const UNITS = { min: 60n, h: 3_600n, d: 86_400n } as const;
type Unit = keyof typeof UNITS;

export default function SupplierPage() {
  const { pool, address, ready, chainId, net } = useKini();
  const { invoices } = useInvoices();
  const { minTenor } = usePoolStats();
  const wallet = useTokenBalance(address);
  const now = useChainNow();
  const actions = useKiniActions();
  const tx = actions.tx;

  const demoBuyers = net.local ? devRoles.filter((r) => r.role.startsWith("buyer")) : [];
  const [buyer, setBuyer] = useState<string>(demoBuyers[0] ? devAccount(demoBuyers[0].index).address : "");
  const demoAmount = useDemoAmount("400", "1");
  const [amount, setAmount] = useState(demoAmount);
  useEffect(() => setAmount(demoAmount), [demoAmount]);
  const [dueIn, setDueIn] = useState("60");
  const [unit, setUnit] = useState<Unit>(net.local ? "d" : "d");
  const [reference, setReference] = useState("INV-2026-001 · Brand identity project");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [pricing, setPricing] = useState<bigint | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!pool) return <main className="shell"><NeedsPool /></main>;

  const mine = invoices.filter((i) => address && i.supplier.toLowerCase() === address.toLowerCase());
  const cashedOut = mine.filter((i) => i.financedAt > 0n).reduce((s, i) => s + i.advance, 0n);

  async function create() {
    if (!address || !pool || !isAddress(buyer)) return;
    const face = parseUnits(amount || "0", 6);
    const due = now + BigInt(Math.max(1, Math.floor(Number(dueIn) || 0))) * UNITS[unit];
    // Only the document hash goes on chain; the invoice itself stays with you and the buyer.
    const refHash = keccak256(stringToBytes(reference));
    setDone(null);
    const ok = await tx.run("Creating invoice", actions.createInvoice(buyer as Address, face, due, refHash));
    if (ok) setDone("Invoice sent. It shows up for the buyer to approve.");
  }

  async function getOffer(inv: Invoice) {
    setOffer(null);
    setOfferError(null);
    setPricing(inv.id);
    try {
      const res = await fetch("/api/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId, invoiceId: inv.id.toString() }),
      });
      const data = (await res.json()) as Omit<Offer, "invoiceId" | "advance"> & { advance: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "The underwriter did not answer.");
      setOffer({ ...data, invoiceId: inv.id, advance: BigInt(data.advance) });
    } catch (e) {
      setOfferError(e instanceof Error ? e.message : "The underwriter did not answer.");
    } finally {
      setPricing(null);
    }
  }

  async function accept() {
    if (!address || !pool || !offer) return;
    setDone(null);
    const ok = await tx.run(`Cashing out invoice #${offer.invoiceId}`, actions.finance(offer));
    if (ok) {
      setDone(`Received ${formatUsd(offer.advance)} tUSD8 for invoice #${offer.invoiceId}`);
      setOffer(null);
    }
  }

  async function cancel(inv: Invoice) {
    if (!address || !pool) return;
    setDone(null);
    const ok = await tx.run(`Cancelling invoice #${inv.id}`, actions.cancel(inv.id));
    if (ok) setDone(`Invoice #${inv.id} cancelled`);
  }

  const offerExpired = offer ? now > BigInt(offer.quote.validUntil) : false;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Suppliers</p>
          <h1>Get paid kini</h1>
          <p className="lede">Send an invoice. Once your buyer approves it, cash it out today instead of waiting for the due date.</p>
        </div>
      </div>

      <ConnectHint role="supplier" />

      <section className="stats" aria-label="Your numbers">
        <Stat label="Wallet">
          <Usd value={wallet.data} size="big" />
        </Stat>
        <Stat label="Cashed out early" hint={`${mine.filter((i) => i.financedAt > 0n).length} invoices`}>
          <Usd value={cashedOut} size="big" />
        </Stat>
        <Stat label="Invoices sent">
          <span className="stat-value">{mine.length}</span>
        </Stat>
      </section>

      <div className="row">
        <section className="card stack" style={{ flex: "1 1 340px" }} aria-label="New invoice">
          <h2>New invoice</h2>
          {demoBuyers.length > 0 && (
            <div className="chips" role="group" aria-label="Demo buyers">
              {demoBuyers.map((r) => {
                const a = devAccount(r.index).address;
                return (
                  <button key={r.role} type="button" className="chip-btn" aria-pressed={buyer === a} onClick={() => setBuyer(a)}>
                    {r.name}
                  </button>
                );
              })}
            </div>
          )}
          <label className="field-label" htmlFor="buyer">
            Buyer address
          </label>
          <input id="buyer" className="field" value={buyer} onChange={(e) => setBuyer(e.target.value.trim())} placeholder="0x…" />
          <label className="field-label" htmlFor="amt">
            Amount (tUSD8)
          </label>
          <input id="amt" className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
          <label className="field-label" htmlFor="due">
            Due in
          </label>
          <div className="row" style={{ gap: 10, flexWrap: "nowrap" }}>
            <input id="due" className="field" inputMode="numeric" value={dueIn} onChange={(e) => setDueIn(e.target.value.replace(/\D/g, ""))} />
            <select className="field" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="Unit">
              <option value="min">minutes</option>
              <option value="h">hours</option>
              <option value="d">days</option>
            </select>
          </div>
          {minTenor !== undefined && (
            <p className="fine">Invoices can be cashed out until {minTenor < 3_600n ? `${minTenor} seconds` : `${minTenor / 86_400n} day(s)`} before the due date.</p>
          )}
          <label className="field-label" htmlFor="ref">
            Reference (stays off chain, only its hash is stored)
          </label>
          <input id="ref" className="field" value={reference} onChange={(e) => setReference(e.target.value)} />
          <button type="button" className="btn" disabled={!ready || Boolean(tx.busy) || !isAddress(buyer) || !Number(amount)} onClick={() => void create()}>
            Send invoice
          </button>
          <TxNotice busy={tx.busy} error={tx.error} hash={tx.lastHash} done={done} gasless={actions.gasless.on} />
        </section>

        <div className="stack" style={{ flex: "1.6 1 480px" }}>
          {(offer || offerError) && (
            <section className="card stack offer" aria-label="Offer">
              {offerError ? (
                <div className="notice bad" role="alert">
                  <strong>No offer</strong>
                  <span>{offerError}</span>
                </div>
              ) : (
                offer && (
                  <>
                    <div className="row-between">
                      <h2>Cash out invoice #{offer.invoiceId.toString()}</h2>
                      <span className="fine">{offerExpired ? "Offer expired" : `Offer valid ${relative(BigInt(offer.quote.validUntil), now)}`}</span>
                    </div>
                    <div className="offer-amount">
                      <span className="receipt-amount num">{formatUsd(offer.advance)}</span>
                      <span className="muted"> tUSD8 now</span>
                    </div>
                    <dl className="kv">
                      <dt>Discount</dt>
                      <dd>{(offer.quote.discountBps / 100).toFixed(2)}%</dd>
                      <dt>Underwriter fee</dt>
                      <dd>{formatUsd(BigInt(offer.quote.quoteFee))} tUSD8</dd>
                    </dl>
                    <div className="uw">
                      <div className="uw-head">
                        <span className={`grade grade-${offer.analysis.grade}`} aria-label={`Risk grade ${offer.analysis.grade}`}>
                          {offer.analysis.grade}
                        </span>
                        <div>
                          <strong>Underwriter agent · score {offer.analysis.score}/100</strong>
                          <span className="fine">
                            Buyer collateral covers {Math.min(offer.analysis.coverageBps / 100, 999).toFixed(0)}% of what it owes after this invoice
                          </span>
                        </div>
                      </div>
                      {offer.explanation && (
                        <p className="uw-explain">
                          {offer.explanation}
                          <span className="fine"> Written by Claude from the numbers below. The price itself is set by code and checked by the pool.</span>
                        </p>
                      )}
                      <table className="data uw-factors">
                        <tbody>
                          {offer.analysis.factors.map((f) => (
                            <tr key={f.code}>
                              <td>{f.label}</td>
                              <td className="right num">{f.code === "tenor" ? `${(f.bps / 100).toFixed(2)}%` : pct(f.bps)}</td>
                            </tr>
                          ))}
                          <tr className="total">
                            <td>Discount</td>
                            <td className="right num">{(offer.quote.discountBps / 100).toFixed(2)}%</td>
                          </tr>
                        </tbody>
                      </table>
                      <p className="fine">
                        The {formatUsd(BigInt(offer.quote.quoteFee))} tUSD8 analysis fee goes on-chain to the agent <Who address={offer.underwriter} /> only if you cash out.
                      </p>
                    </div>
                    <div className="row" style={{ gap: 10 }}>
                      <button type="button" className="btn big" disabled={!ready || Boolean(tx.busy) || offerExpired} onClick={() => void accept()}>
                        Cash out {formatUsd(offer.advance)} tUSD8
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setOffer(null)}>
                        Not now
                      </button>
                    </div>
                    <p className="fine">The pool checks the price, the buyer&apos;s collateral and the due date again before paying you.</p>
                  </>
                )
              )}
            </section>
          )}

          <section className="card flush" aria-label="Your invoices">
            <div className="card-head">
              <h2>Your invoices</h2>
            </div>
            {mine.length === 0 ? (
              <p className="empty">No invoices yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Buyer</th>
                      <th className="right">Amount</th>
                      <th>Due</th>
                      <th>Status</th>
                      <th className="right" />
                    </tr>
                  </thead>
                  <tbody>
                    {mine.map((i) => (
                      <tr key={i.id.toString()}>
                        <td className="mono">{i.id.toString()}</td>
                        <td>
                          <Who address={i.buyer} />
                        </td>
                        <td className="right num">
                          {formatUsd(i.faceAmount)}
                          {i.financedAt > 0n && <div className="fine">received {formatUsd(i.advance)}</div>}
                        </td>
                        <td>{relative(i.dueDate, now)}</td>
                        <td>
                          <StatusPill invoice={i} now={now} />
                        </td>
                        <td className="right">
                          <span className="row" style={{ gap: 8, flexWrap: "nowrap", justifyContent: "flex-end" }}>
                            {i.status === InvoiceStatus.Approved && (
                              <button type="button" className="btn small" disabled={!ready || pricing !== null || Boolean(tx.busy)} onClick={() => void getOffer(i)}>
                                {pricing === i.id ? "Pricing…" : "Cash out"}
                              </button>
                            )}
                            {(i.status === InvoiceStatus.Created || i.status === InvoiceStatus.Approved) && (
                              <button type="button" className="btn small ghost" disabled={!ready || Boolean(tx.busy)} onClick={() => void cancel(i)}>
                                Cancel
                              </button>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
