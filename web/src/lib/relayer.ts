import { NextResponse } from "next/server";
import { isHex, type Hex } from "viem";
import { nonceManager, privateKeyToAccount, type LocalAccount, type PrivateKeyAccount } from "viem/accounts";
import { isAnvilAccount } from "@aevum-kit/aevum";
import { devAccount } from "./devKeys";
import type { Network } from "./env";

/**
 * Shared rails for the relayers (/api/relay for the starter Checkout, /api/kini/relay for Kini).
 *
 * The limits live in this process's memory. That's fine for `next start` on one server. On
 * serverless (Vercel…) every instance has its own copy: move them to a shared store (Redis,
 * Upstash, your database) before relying on them in production.
 */

/** anvil account #8 relays on local chains when RELAYER_PRIVATE_KEY is not set. */
const DEV_RELAYER_INDEX = 8;

// One account for the whole process, so viem's nonce manager can hand out nonces to
// concurrent requests without two transactions colliding.
let cachedAccount: PrivateKeyAccount | null | undefined;
function configuredRelayer(): PrivateKeyAccount | undefined {
  if (cachedAccount !== undefined) return cachedAccount ?? undefined;
  const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  cachedAccount = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  return cachedAccount ?? undefined;
}

let devRelayer: LocalAccount | undefined;

/**
 * The account that pays gas on `net`, or undefined if gasless is off there.
 * anvil's default keys are public: on a real network, bots would empty that relayer in seconds.
 */
export function relayerFor(net: Network): LocalAccount | undefined {
  const configured = configuredRelayer();
  if (configured) return isAnvilAccount(configured.address) && !net.local ? undefined : configured;
  if (!net.local) return undefined;
  devRelayer ??= devAccount(DEV_RELAYER_INDEX);
  return devRelayer;
}

// ---- rate limits ----
const hits = new Map<string, number[]>();
export function limited(bucket: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(bucket) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(bucket, recent);
  if (hits.size > 10_000) {
    for (const [k, times] of hits) if (times.every((t) => now - t >= 60_000)) hits.delete(k);
  }
  return recent.length > max;
}

const DAILY_TX_LIMIT = Number(process.env.RELAYER_DAILY_TX_LIMIT ?? 500);
let day = "";
let sentToday = 0;
export function overDailyLimit(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
  }
  return sentToday >= DAILY_TX_LIMIT;
}
export function countSent() {
  sentToday++;
}

const IN_FLIGHT_MS = 120_000;
const inFlight = new Map<string, number>();
/** One submission per key at a time (an order, an invoice action…). */
export function claimInFlight(key: string): boolean {
  const now = Date.now();
  for (const [k, t] of inFlight) if (now - t > IN_FLIGHT_MS) inFlight.delete(k);
  if (inFlight.has(key)) return false;
  inFlight.set(key, now);
  return true;
}
export function releaseInFlight(key: string) {
  inFlight.delete(key);
}

/**
 * The caller's IP. Clients can write any X-Forwarded-For they like, so never trust its first entry.
 * Set TRUSTED_IP_HEADER to the header your host sets itself (Vercel: x-vercel-forwarded-for,
 * Cloudflare: cf-connecting-ip). Otherwise this takes the entry your own proxy appended last.
 */
export function clientIp(req: Request): string {
  const trusted = process.env.TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trusted) return req.headers.get(trusted)?.split(",")[0]?.trim() || "unknown";
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",").at(-1)?.trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export const isUint = (v: unknown): v is string => typeof v === "string" && /^\d{1,78}$/.test(v);
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
