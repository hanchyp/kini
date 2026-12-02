import { NextResponse } from "next/server";
import { networkByChainId } from "@/lib/env";
import { keeperFor, keeperState } from "@/lib/keeper";

/**
 * Keeper status for the app: its address, the last run (chain time), what it did recently and the
 * current reminders. `?buyer=0x…` keeps only that buyer's reminders.
 *
 *   GET /api/keeper?chainId=…[&buyer=…] → KeeperState
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const net = networkByChainId(Number(url.searchParams.get("chainId")));
  if (!net?.pool) return NextResponse.json({ error: "No Kini pool on this network." }, { status: 400 });
  const state = keeperState(net.chain.id);
  const buyer = url.searchParams.get("buyer")?.toLowerCase();
  return NextResponse.json({
    ...state,
    keeper: state.keeper ?? keeperFor(net)?.address ?? null,
    reminders: buyer ? state.reminders.filter((r) => r.buyer.toLowerCase() === buyer) : state.reminders,
  });
}
