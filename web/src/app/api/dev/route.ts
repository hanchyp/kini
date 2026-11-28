import { NextResponse } from "next/server";
import { createPublicClient, encodeAbiParameters, http, isAddress, keccak256, numberToHex, pad, type Address } from "viem";
import { aevumFork, erc20Abi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { networkByChainId } from "@/lib/env";

/**
 * Dev tools for the LOCAL fork only (chain 440050). Refused on every other chain.
 *   POST { action: "fund", chainId, address }   → +1,000 tUSD8 (writes the balance slot)
 *   POST { action: "time", chainId, seconds }   → moves chain time forward and mines a block
 */
export const runtime = "nodejs";

/** Storage slot of tUSD8's balance mapping (found by contracts/test/fork/BalanceSlot.t.sol). */
const TUSD8_BALANCE_SLOT = 11n;
const FUND_AMOUNT = 1_000_000_000n; // 1,000 tUSD8
const MAX_JUMP = 30n * 86_400n;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { action?: string; chainId?: number; address?: string; seconds?: number } | null;
  if (!body) return fail("Send JSON.");
  const net = networkByChainId(Number(body.chainId));
  if (!net || net.chain.id !== aevumFork.id) return fail("Dev tools only work on the local fork.", 403);

  const client = createPublicClient({ chain: net.chain, transport: http(net.chain.rpcUrls.default.http[0]) });

  if (body.action === "fund") {
    if (!body.address || !isAddress(body.address)) return fail("Bad address.");
    const who = body.address as Address;
    const before = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [who] });
    const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [who, TUSD8_BALANCE_SLOT]));
    await client.request({
      method: "anvil_setStorageAt" as never,
      params: [TUSD8_ADDRESS, slot, pad(numberToHex(before + FUND_AMOUNT), { size: 32 })] as never,
    });
    const after = await client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [who] });
    if (after !== before + FUND_AMOUNT) return fail("The balance slot did not match this token. Nothing changed.", 500);
    return NextResponse.json({ balance: after.toString() });
  }

  if (body.action === "time") {
    const seconds = BigInt(Math.floor(Number(body.seconds ?? 0)));
    if (seconds <= 0n || seconds > MAX_JUMP) return fail("Pick between 1 second and 30 days.");
    await client.request({ method: "evm_increaseTime" as never, params: [numberToHex(seconds)] as never });
    await client.request({ method: "evm_mine" as never, params: [] as never });
    const block = await client.getBlock();
    return NextResponse.json({ timestamp: block.timestamp.toString() });
  }

  return fail("Unknown action.");
}
