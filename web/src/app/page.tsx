"use client";

import { InvoiceStatus } from "@kini/core";
import Link from "next/link";
import { NeedsPool, Stat, Usd } from "@/components/KiniUi";
import { useInvoices, useKini, usePoolStats } from "@/lib/kini";

const roles = [
  {
    href: "/supplier",
    eyebrow: "Supplier",
    title: "Get paid today",
    body: "Send an invoice. When the buyer approves it, cash it out at a small discount instead of waiting 30 to 90 days.",
  },
  {
    href: "/buyer",
    eyebrow: "Buyer",
    title: "Keep your terms",
    body: "Approve invoices on chain and pay at the due date. Collateral backs what you approve; paying on time builds your record.",
  },
  {
    href: "/pool",
    eyebrow: "Funder",
    title: "Earn from real trade",
    body: "Fund the pool and earn the discount on every invoice it finances. Buyer collateral covers defaults first.",
  },
];

const steps = [
  "Funders deposit tUSD8 into the pool.",
  "The buyer posts collateral and gets a credit limit.",
  "The supplier sends an invoice to the buyer.",
  "The buyer approves it: an irrevocable promise to pay.",
  "The supplier cashes out: the pool pays now, minus a small discount.",
  "On the due date the buyer pays the pool in full.",
  "Funders keep the difference.",
  "If the buyer defaults, its collateral goes to the pool. The supplier keeps the money.",
];

export default function OverviewPage() {
  const { pool } = useKini();
  const stats = usePoolStats();
  const { invoices } = useInvoices();
  const financed = invoices.filter((i) => i.financedAt > 0n);
  const advanced = financed.reduce((s, i) => s + i.advance, 0n);
  const repaid = financed.filter((i) => i.status === InvoiceStatus.Repaid).length;
  const defaulted = financed.filter((i) => i.status === InvoiceStatus.Defaulted).length;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Kini · invoice financing on QDay Aevum</p>
          <h1>The work is done. The money comes kini.</h1>
          <p className="lede">
            Suppliers wait 30 to 90 days to be paid for work that is already finished. Kini turns a buyer-approved invoice into cash today, funded by
            an on-chain pool. Every invoice can be financed only once.
          </p>
        </div>
      </div>

      {!pool && <NeedsPool />}

      <section className="stats" aria-label="Pool at a glance">
        <Stat label="Pool value">
          <Usd value={stats.totalAssets} size="big" />
        </Stat>
        <Stat label="Paid to suppliers early" hint={`${financed.length} invoices`}>
          <Usd value={advanced} size="big" />
        </Stat>
        <Stat label="Repaid on chain">
          <span className="stat-value">{repaid}</span>
        </Stat>
        <Stat label="Defaults" hint="Covered by collateral first">
          <span className="stat-value">{defaulted}</span>
        </Stat>
      </section>

      <section className="roles" aria-label="Choose your role">
        {roles.map((r) => (
          <Link key={r.href} href={r.href} className="card role-card">
            <span className="eyebrow">{r.eyebrow}</span>
            <h2>{r.title}</h2>
            <p>{r.body}</p>
            <span className="role-go">Open →</span>
          </Link>
        ))}
      </section>

      <section className="card stack" aria-label="How it works">
        <h2>How it works</h2>
        <ol className="flow">
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
    </main>
  );
}
