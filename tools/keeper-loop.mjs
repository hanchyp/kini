#!/usr/bin/env node
// Runs the Kini keeper agent on a loop by calling the app's /api/cron/keeper endpoint.
// Use it when the app is hosted somewhere without a fast cron (Vercel Hobby crons run daily).
//
//   KEEPER_URL=https://your-app.vercel.app CRON_SECRET=… node tools/keeper-loop.mjs
//   (defaults: KEEPER_URL=http://localhost:3000, every KEEPER_EVERY=15 seconds)
const base = (process.env.KEEPER_URL || "http://localhost:3000").replace(/\/+$/, "");
const every = Math.max(5, Number(process.env.KEEPER_EVERY || 15)) * 1000;
const secret = process.env.CRON_SECRET?.trim();
const headers = secret ? { authorization: `Bearer ${secret}` } : {};

async function tick() {
  const at = new Date().toISOString().slice(11, 19);
  try {
    const res = await fetch(`${base}/api/cron/keeper`, { headers });
    const { results = [] } = await res.json();
    for (const r of results) {
      const sent = r.sent ?? [];
      if (!r.ran) console.log(`${at} chain ${r.chainId}: skipped (${r.reason})`);
      else if (sent.length === 0) console.log(`${at} chain ${r.chainId}: nothing due · ${r.reminders} reminder(s)`);
      for (const e of sent) console.log(`${at} chain ${r.chainId}: ${e.kind} #${e.invoiceId} ${e.message}${e.hash ? ` ${e.hash}` : ""}`);
    }
  } catch (e) {
    console.log(`${at} keeper call failed: ${e instanceof Error ? e.message : e}`);
  }
}

console.log(`keeper loop → ${base}/api/cron/keeper every ${every / 1000}s${secret ? " (with CRON_SECRET)" : ""}`);
await tick();
setInterval(tick, every);
