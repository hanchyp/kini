import { NextResponse } from "next/server";
import { networkByChainId, networks } from "@/lib/env";
import { runKeeper } from "@/lib/keeper";
import { limited } from "@/lib/relayer";

/**
 * Runs the keeper agent once (autopay, poke, markDefault, reminders). See src/lib/keeper.ts.
 *
 * Everything the keeper sends is permissionless and checked by the pool, and a run with nothing
 * due sends nothing, so anyone may trigger it: callers without `Authorization: Bearer $CRON_SECRET`
 * are throttled to one run per network every 10 seconds. That lets the open app act as a heartbeat
 * on hosts without a fast cron. Vercel Cron, an external cron or `pnpm keeper` send the secret.
 *
 *   GET /api/cron/keeper[?chainId=…] → { results: [{ chainId, ran, reason?, sent, reminders }] }
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PUBLIC_EVERY_SECONDS = 10;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const trusted = Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
  const chainId = new URL(req.url).searchParams.get("chainId");
  const targets = chainId ? [networkByChainId(Number(chainId))].filter((n) => n !== undefined) : networks;

  const results = [];
  for (const net of targets) {
    if (!net.pool) continue;
    // `limited` counts per minute: 60 / 10 s = 6 runs per minute per network.
    if (!trusted && limited(`keeper-public:${net.chain.id}`, 60 / PUBLIC_EVERY_SECONDS)) {
      results.push({ chainId: net.chain.id, ran: false, reason: "Throttled.", sent: [], reminders: 0 });
      continue;
    }
    try {
      results.push({ chainId: net.chain.id, ...(await runKeeper(net)) });
    } catch (e) {
      console.error("[keeper]", e);
      results.push({ chainId: net.chain.id, ran: false, reason: "The keeper run failed.", sent: [], reminders: 0 });
    }
  }
  return NextResponse.json({ results });
}
