/**
 * Kini on Aevum testnet (M7): create test wallets, deploy KiniPool, run the demo scenario on-chain.
 *
 *   pnpm aevum wallets   create .env.aevum (gitignored) once and show each wallet's balances
 *   pnpm aevum deploy    deploy KiniPool (demo params) and write the pool + server keys to web/.env.local
 *   pnpm aevum seed      run the full scenario (deposit, collateral, invoices, finance, autopay, default)
 *   pnpm aevum status    show the pool and the recorded transactions (--readme: write them into README.md)
 *
 * Wallets (fresh keys generated on this machine, testnet only, never printed):
 *   OPS     pool owner + attester; the only wallet you fund (tQDAY + tUSD8). It funds the others.
 *   UW      underwriter: signs quotes, holds nothing.
 *   RELAY   relayer + keeper: submits every signed action and pays the gas, like the web app does.
 *   LP, ACME (buyer, verified), STUDIO (supplier), SHADY (buyer that defaults): sign only, no gas.
 *
 * Every transaction is appended to docs/aevum-deployment.json (public data: addresses and hashes).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseEther,
  parseSignature,
  parseUnits,
  stringToHex,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { TUSD8_ADDRESS, addressUrl, aevumFork, aevumTestnet, checkoutTypedData, erc20Abi, txUrl } from "@aevum-kit/aevum";
import {
  ACTION_COLLATERAL,
  ACTION_DEPOSIT,
  InvoiceStatus,
  approveInvoiceTypedData,
  authorizationNonce,
  createInvoiceTypedData,
  financeInvoiceTypedData,
  kiniPoolAbi,
  price,
  quoteTypedData,
  randomSalt,
  repayNonce,
  underwrite,
} from "@kini/core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WALLETS_FILE = resolve(ROOT, ".env.aevum");
const WEB_ENV = resolve(ROOT, "web/.env.local");
// KINI_FORK=1: dry run against the local fork (`pnpm fork`, chain 440050). Nothing in docs/ or web/ is touched.
const FORK = process.env.KINI_FORK === "1";
const RECORD = resolve(ROOT, FORK ? "contracts/broadcast/kini-fork-deployment.json" : "docs/aevum-deployment.json");
const ROLES = ["OPS", "UW", "RELAY", "LP", "ACME", "STUDIO", "SHADY"] as const;
type Role = (typeof ROLES)[number];

// Scenario amounts (tUSD8). The Discord faucet gives 5 tUSD8 per address, so they are small.
const usd = (n: string) => parseUnits(n, 6);
const AMOUNTS = {
  lpDeposit: usd(process.env.SEED_LP ?? "3"),
  acmeCollateral: usd("1"),
  acmeInvoice: usd("1.2"),
  shadyCollateral: usd("0.5"),
  shadyInvoice: usd("0.5"),
  relayGas: parseEther(process.env.SEED_RELAY_GAS ?? "0.2"),
};
const QUOTE_FEE = 20_000n; // 0.02 tUSD8, same as /api/quote
const ACME_TENOR = 240n; // autopay window opens halfway, keeper collects it
const SHADY_TENOR = 90n; // + 120 s grace, then markDefault

const chain = FORK ? aevumFork : aevumTestnet;
const client = createPublicClient({ chain, transport: http() });
const chainId = chain.id;

// ---------- wallets & record ----------

function loadWallets(create = false): Record<Role, PrivateKeyAccount> {
  if (!existsSync(WALLETS_FILE)) {
    if (!create) throw new Error("No .env.aevum yet. Run `pnpm aevum wallets` first.");
    const lines = ROLES.map((r) => `KINI_${r}_KEY=${generatePrivateKey()}`);
    writeFileSync(WALLETS_FILE, `# Kini Aevum testnet wallets. TEST ONLY. Never commit, never share.\n${lines.join("\n")}\n`);
    console.log("Created .env.aevum (gitignored) with 7 fresh test wallets.\n");
  }
  const env = Object.fromEntries(
    readFileSync(WALLETS_FILE, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.includes("="))
      .map((l) => l.split("=", 2) as [string, string]),
  );
  return Object.fromEntries(ROLES.map((r) => [r, privateKeyToAccount(env[`KINI_${r}_KEY`] as Hex)])) as Record<Role, PrivateKeyAccount>;
}

interface TxRecord {
  step: string;
  hash: Hash;
  from: Address;
  at: string;
}
interface Deployment {
  network: string;
  chainId: number;
  token: Address;
  pool?: Address;
  deployBlock?: string;
  owner?: Address;
  underwriter?: Address;
  relayer?: Address;
  demoParams?: boolean;
  transactions: TxRecord[];
}

function loadRecord(): Deployment {
  if (existsSync(RECORD)) return JSON.parse(readFileSync(RECORD, "utf8"));
  return { network: FORK ? "local fork of Aevum" : "QDay Aevum testnet", chainId, token: TUSD8_ADDRESS, transactions: [] };
}
function saveRecord(d: Deployment) {
  writeFileSync(RECORD, `${JSON.stringify(d, null, 2)}\n`);
}
function record(d: Deployment, step: string, hash: Hash, from: Address) {
  d.transactions.push({ step, hash, from, at: new Date().toISOString() });
  saveRecord(d);
  console.log(`  ✓ ${step.padEnd(46)} ${txUrl(hash)}`);
}

/** Sets KEY=value lines in web/.env.local, keeping everything else. Values are never printed. */
function setWebEnv(values: Record<string, string>) {
  let text = existsSync(WEB_ENV) ? readFileSync(WEB_ENV, "utf8") : "";
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, line) : `${text.replace(/\s*$/, "")}\n${line}\n`;
  }
  writeFileSync(WEB_ENV, text);
}

const tusd = (a: bigint) => formatUnits(a, 6);
const tusdBalance = (who: Address) =>
  client.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const chainNow = async () => (await client.getBlock()).timestamp;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- commands ----------

async function cmdWallets() {
  const w = loadWallets(true);
  console.log("Role    Address                                     tQDAY        tUSD8");
  for (const r of ROLES) {
    const a = w[r].address;
    const [gas, bal] = await Promise.all([client.getBalance({ address: a }), tusdBalance(a)]);
    console.log(`${r.padEnd(7)} ${a}  ${Number(formatEther(gas)).toFixed(4).padStart(9)}  ${tusd(bal).padStart(10)}`);
  }
  const need = AMOUNTS.lpDeposit + AMOUNTS.acmeCollateral + AMOUNTS.acmeInvoice + AMOUNTS.shadyCollateral;
  console.log(`\nFund OPS (${w.OPS.address}) with about 0.5 tQDAY and ${tusd(need)} tUSD8,`);
  console.log("from the faucet (README: Discord /faucet or https://faucet.qday.info) or your own wallet.");
}

async function cmdDeploy() {
  const w = loadWallets();
  const d = loadRecord();
  if (d.pool && !process.argv.includes("--force")) {
    console.log(`Already deployed: ${d.pool}. Pass --force to deploy a new pool.`);
    return;
  }
  const gas = await client.getBalance({ address: w.OPS.address });
  if (gas < parseEther("0.05")) throw new Error(`OPS needs tQDAY for gas (has ${formatEther(gas)}). Run \`pnpm aevum wallets\`.`);

  console.log("Deploying KiniPool (demo params) with forge…");
  const key = readFileSync(WALLETS_FILE, "utf8").match(/^KINI_OPS_KEY=(0x[0-9a-fA-F]{64})/m)![1];
  const res = spawnSync(
    "forge",
    ["script", "script/DeployKini.s.sol", "--rpc-url", FORK ? "http://127.0.0.1:8555" : "aevum", "--broadcast", "--legacy", "--slow", "--private-key", key],
    {
      cwd: resolve(ROOT, "contracts"),
      env: { ...process.env, DEMO: "true", UNDERWRITER: w.UW.address, ATTESTER: w.OPS.address },
      encoding: "utf8",
      shell: false,
    },
  );
  const out = `${res.stdout ?? ""}${res.stderr ?? ""}`.replaceAll(key, "<key>");
  if (res.status !== 0) throw new Error(`forge failed:\n${out}`);
  const pool = out.match(/KiniPool\s+(0x[0-9a-fA-F]{40})/)?.[1] as Address | undefined;
  if (!pool) throw new Error(`Could not find the pool address in forge output:\n${out}`);

  const run = JSON.parse(readFileSync(resolve(ROOT, `contracts/broadcast/DeployKini.s.sol/${chainId}/run-latest.json`), "utf8"));
  const receipts: { transactionHash: Hash; blockNumber: string }[] = run.receipts;
  const names = ["Deploy KiniPool (demo params)", "Register the underwriter agent", "Register the attester"];
  if (process.argv.includes("--force")) d.transactions = [];
  d.pool = pool;
  d.deployBlock = BigInt(receipts[0].blockNumber).toString();
  d.owner = w.OPS.address;
  d.underwriter = w.UW.address;
  d.relayer = w.RELAY.address;
  d.demoParams = true;
  receipts.forEach((r, i) => record(d, names[i] ?? `Deploy step ${i + 1}`, r.transactionHash, w.OPS.address));

  if (FORK) return console.log(`
KiniPool (fork): ${pool}. web/.env.local left alone.`);
  setWebEnv({
    NEXT_PUBLIC_NETWORKS: "aevum,fork",
    NEXT_PUBLIC_POOL_AEVUM: pool,
    NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM: d.deployBlock,
    UNDERWRITER_PRIVATE_KEY: readFileSync(WALLETS_FILE, "utf8").match(/^KINI_UW_KEY=(0x[0-9a-fA-F]{64})/m)![1],
    RELAYER_PRIVATE_KEY: readFileSync(WALLETS_FILE, "utf8").match(/^KINI_RELAY_KEY=(0x[0-9a-fA-F]{64})/m)![1],
  });
  console.log(`\nKiniPool: ${pool} (block ${d.deployBlock})`);
  console.log("web/.env.local updated: NEXT_PUBLIC_NETWORKS (aevum first), NEXT_PUBLIC_POOL_AEVUM, NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM, UNDERWRITER_PRIVATE_KEY, RELAYER_PRIVATE_KEY.");
  console.log("Next: pnpm aevum seed");
}

async function cmdSeed() {
  const w = loadWallets();
  const d = loadRecord();
  if (!d.pool) throw new Error("Deploy first: pnpm aevum deploy");
  const pool = d.pool;
  const c = { address: pool, abi: kiniPoolAbi } as const;
  const wallet = (a: PrivateKeyAccount) => createWalletClient({ account: a, chain, transport: http() });
  const ops = wallet(w.OPS);
  const relay = wallet(w.RELAY);

  const send = async (step: string, from: PrivateKeyAccount, request: Record<string, unknown>) => {
    const wc = from === w.OPS ? ops : from === w.RELAY ? relay : wallet(from);
    const { request: sim } = await client.simulateContract({ account: from, ...request } as never);
    const hash = await wc.writeContract({ ...(sim as object), type: "legacy" } as never);
    const rc = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (rc.status !== "success") throw new Error(`${step} reverted: ${hash}`);
    record(d, step, hash, from.address);
    return rc;
  };
  const transfer = (step: string, to: Address, amount: bigint) =>
    send(step, w.OPS, { address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [to, amount] });

  /** EIP-3009 ReceiveWithAuthorization to the pool, split into the pool's Authorization struct. */
  const receive = async (from: PrivateKeyAccount, value: bigint, nonce: Hex, validAfter = 0n, validBefore?: bigint) => {
    const vb = validBefore ?? (await chainNow()) + 3600n;
    const sig = await from.signTypedData(checkoutTypedData(chainId, TUSD8_ADDRESS, { from: from.address, to: pool, value, validAfter, validBefore: vb, nonce }));
    const { v, r, s, yParity } = parseSignature(sig);
    return { validAfter, validBefore: vb, v: Number(v ?? BigInt(27 + (yParity ?? 0))), r, s };
  };
  const sigNonce = (who: Address) => client.readContract({ ...c, functionName: "nonces", args: [who] });

  console.log(`Seeding KiniPool ${pool}\n`);

  // 0. Funding: OPS pays the relayer's gas and hands out tUSD8. Skipped when a wallet already has enough.
  if ((await client.getBalance({ address: w.RELAY.address })) < parseEther("0.05")) {
    const hash = await ops.sendTransaction({ to: w.RELAY.address, value: AMOUNTS.relayGas, type: "legacy" });
    await client.waitForTransactionReceipt({ hash });
    record(d, "Fund the relayer/keeper with tQDAY for gas", hash, w.OPS.address);
  }
  const want: [Role, bigint][] = [
    ["LP", AMOUNTS.lpDeposit],
    ["ACME", AMOUNTS.acmeCollateral + AMOUNTS.acmeInvoice],
    ["SHADY", AMOUNTS.shadyCollateral],
  ];
  for (const [r, amount] of want) {
    const have = await tusdBalance(w[r].address);
    if (have < amount) await transfer(`Send ${tusd(amount - have)} tUSD8 to ${r}`, w[r].address, amount - have);
  }

  // 1. Attester verifies Acme (KYB), so Acme posts partial collateral.
  const acmeInfo = await client.readContract({ ...c, functionName: "buyerOf", args: [w.ACME.address] });
  if (!acmeInfo.verified) await send("Attester verifies buyer Acme", w.OPS, { ...c, functionName: "setVerified", args: [w.ACME.address, true] });

  // 2. LP deposit, buyers' collateral: gasless (EIP-3009 signatures submitted by the relayer).
  {
    const salt = randomSalt();
    const auth = await receive(w.LP, AMOUNTS.lpDeposit, authorizationNonce(pool, ACTION_DEPOSIT, salt));
    await send(`LP deposits ${tusd(AMOUNTS.lpDeposit)} tUSD8 (gasless)`, w.RELAY, { ...c, functionName: "depositWithAuthorization", args: [w.LP.address, AMOUNTS.lpDeposit, salt, auth] });
  }
  for (const [r, amount] of [["ACME", AMOUNTS.acmeCollateral], ["SHADY", AMOUNTS.shadyCollateral]] as const) {
    const salt = randomSalt();
    const auth = await receive(w[r], amount, authorizationNonce(pool, ACTION_COLLATERAL, salt));
    await send(`${r} locks ${tusd(amount)} tUSD8 collateral (gasless)`, w.RELAY, { ...c, functionName: "depositCollateralWithAuthorization", args: [w[r].address, amount, salt, auth] });
  }

  // 3. Studio Nara invoices both buyers.
  const createInvoice = async (buyer: PrivateKeyAccount, name: string, face: bigint, tenor: bigint, ref: string) => {
    const now = await chainNow();
    const m = {
      supplier: w.STUDIO.address,
      buyer: buyer.address,
      faceAmount: face,
      dueDate: now + tenor,
      refHash: keccak256(stringToHex(ref)),
      nonce: await sigNonce(w.STUDIO.address),
      deadline: now + 3600n,
    };
    const sig = await w.STUDIO.signTypedData(createInvoiceTypedData(chainId, pool, m));
    await send(`Studio Nara invoices ${name} ${tusd(face)} tUSD8 (gasless)`, w.RELAY, { ...c, functionName: "createInvoiceWithSig", args: [m, sig] });
    return client.readContract({ ...c, functionName: "invoiceCount" });
  };
  const acmeId = await createInvoice(w.ACME, "Acme", AMOUNTS.acmeInvoice, ACME_TENOR, `INV-ACME-${Date.now()}`);
  const shadyId = await createInvoice(w.SHADY, "Shady Co.", AMOUNTS.shadyInvoice, SHADY_TENOR, `INV-SHADY-${Date.now()}`);

  // 4. Buyers approve on-chain; Acme also signs an autopay mandate.
  const approve = async (buyer: PrivateKeyAccount, name: string, id: bigint) => {
    const now = await chainNow();
    const m = { buyer: buyer.address, invoiceId: id, nonce: await sigNonce(buyer.address), deadline: now + 3600n };
    const sig = await buyer.signTypedData(approveInvoiceTypedData(chainId, pool, m));
    await send(`${name} approves invoice #${id} (gasless)`, w.RELAY, { ...c, functionName: "approveInvoiceWithSig", args: [m, sig] });
  };
  await approve(w.ACME, "Acme", acmeId);
  await approve(w.SHADY, "Shady Co.", shadyId);
  {
    const inv = await client.readContract({ ...c, functionName: "invoiceOf", args: [acmeId] });
    const now = await chainNow();
    const lead = (inv.dueDate - now) / 2n < 86_400n ? (inv.dueDate - now) / 2n : 86_400n;
    const auth = await receive(w.ACME, inv.faceAmount, repayNonce(pool, acmeId), inv.dueDate - lead, inv.dueDate + 1n);
    await send(`Acme turns on autopay for invoice #${acmeId} (gasless)`, w.RELAY, { ...c, functionName: "setAutopay", args: [acmeId, auth] });
  }

  // 5. Underwriter agent prices each invoice (same code as /api/quote); Studio finances both.
  const finance = async (id: bigint) => {
    const [inv, params, now] = await Promise.all([
      client.readContract({ ...c, functionName: "invoiceOf", args: [id] }),
      client.readContract({ ...c, functionName: "getParams" }),
      chainNow(),
    ]);
    const b = await client.readContract({ ...c, functionName: "buyerOf", args: [inv.buyer] });
    const uw = underwrite({
      face: inv.faceAmount,
      tenor: inv.dueDate - now,
      buyer: { collateral: b.collateral, exposure: b.exposure, onTimeVolume: b.onTimeVolume, lateCount: Number(b.lateCount), overdueCount: Number(b.overdueCount), verified: b.verified, defaulted: b.defaulted },
      params,
    });
    if (uw.decision !== "offer") throw new Error(`Underwriter declined #${id}: ${uw.reason}`);
    const quoteFee = QUOTE_FEE < params.maxQuoteFee ? QUOTE_FEE : params.maxQuoteFee;
    const quote = { invoiceId: id, discountBps: uw.discountBps, quoteFee, feeRecipient: w.UW.address, validUntil: now + 300n };
    const quoteSig = await w.UW.signTypedData(quoteTypedData(chainId, pool, quote));
    const m = { supplier: w.STUDIO.address, invoiceId: id, discountBps: uw.discountBps, quoteFee, nonce: await sigNonce(w.STUDIO.address), deadline: now + 3600n };
    const sig = await w.STUDIO.signTypedData(financeInvoiceTypedData(chainId, pool, m));
    const advance = price(inv.faceAmount, uw.discountBps, quoteFee, params.protocolFeeBps).advance;
    await send(
      `Studio finances #${id}: grade ${uw.grade}, ${(uw.discountBps / 100).toFixed(2)}%, gets ${tusd(advance)} (gasless)`,
      w.RELAY,
      { ...c, functionName: "financeInvoiceWithSig", args: [m, sig, quote, quoteSig] },
    );
  };
  await finance(acmeId);
  await finance(shadyId);

  // 6. Keeper: wait for real chain time, then autopay Acme, poke and default Shady.
  const grace = await client.readContract({ ...c, functionName: "gracePeriod" });
  console.log("\nKeeper: waiting for due dates (about 4 minutes of real time)…");
  for (let done = { acme: false, poke: false, shady: false }; !(done.acme && done.shady); await sleep(10_000)) {
    const now = await chainNow();
    const [acme, shady, ap] = await Promise.all([
      client.readContract({ ...c, functionName: "invoiceOf", args: [acmeId] }),
      client.readContract({ ...c, functionName: "invoiceOf", args: [shadyId] }),
      client.readContract({ ...c, functionName: "autopayOf", args: [acmeId] }),
    ]);
    if (!done.acme && Number(acme.status) === InvoiceStatus.Financed && now >= ap.validAfter && now < ap.validBefore) {
      await send(`Keeper runs Acme's autopay: #${acmeId} repaid ${tusd(acme.faceAmount)} tUSD8`, w.RELAY, {
        ...c,
        functionName: "repayWithAuthorization",
        args: [acmeId, w.ACME.address, acme.faceAmount, ap],
      });
      done.acme = true;
    } else if (Number(acme.status) !== InvoiceStatus.Financed) done.acme = true;

    if (Number(shady.status) === InvoiceStatus.Financed) {
      if (!done.poke && now > shady.dueDate && !shady.matured) {
        await send(`Keeper pokes overdue invoice #${shadyId}`, w.RELAY, { ...c, functionName: "poke", args: [shadyId] });
        done.poke = true;
      }
      if (now > shady.dueDate + grace) {
        await send(`Keeper marks #${shadyId} defaulted: collateral to the pool`, w.RELAY, { ...c, functionName: "markDefault", args: [shadyId] });
        done.shady = true;
      }
    } else done.shady = true;
  }

  await cmdStatus();
}

async function cmdStatus() {
  const d = loadRecord();
  if (!d.pool) return console.log("Not deployed yet.");
  const c = { address: d.pool, abi: kiniPoolAbi } as const;
  const [assets, count] = await Promise.all([
    client.readContract({ ...c, functionName: "totalAssets" }),
    client.readContract({ ...c, functionName: "invoiceCount" }),
  ]);
  const md = deploymentMarkdown(d);
  console.log(`\nKiniPool ${d.pool}: total assets ${tusd(assets)} tUSD8, ${count} invoices, ${d.transactions.length} recorded transactions.\n`);
  console.log(md);
  if (process.argv.includes("--readme")) {
    if (FORK) throw new Error("--readme only writes the real Aevum deployment, not a fork run.");
    const file = resolve(ROOT, "README.md");
    const text = readFileSync(file, "utf8");
    const re = /<!-- deployment:start -->[\s\S]*?<!-- deployment:end -->/;
    if (!re.test(text)) throw new Error("README.md has no <!-- deployment:start/end --> markers.");
    writeFileSync(file, text.replace(re, `<!-- deployment:start -->\n${md}\n<!-- deployment:end -->`));
    console.log("\nREADME.md deployment section updated.");
  }
}

function deploymentMarkdown(d: Deployment): string {
  const addr = (a?: string) => (a ? `[\`${a}\`](${addressUrl(a)})` : "—");
  const lines = [
    "| | Address |",
    "|---|---|",
    `| KiniPool | ${addr(d.pool)} |`,
    `| tUSD8 | ${addr(d.token)} |`,
    `| Owner + attester | ${addr(d.owner)} |`,
    `| Underwriter agent | ${addr(d.underwriter)} |`,
    `| Relayer + keeper agent | ${addr(d.relayer)} |`,
    "",
    `Deployed in block ${d.deployBlock ?? "—"}. ${d.transactions.length} transactions recorded by \`pnpm aevum seed\` (all in [\`docs/aevum-deployment.json\`](docs/aevum-deployment.json)):`,
    "",
    "| # | Step | Transaction |",
    "|---|---|---|",
    ...d.transactions.map((t, i) => `| ${i + 1} | ${t.step} | [\`${t.hash.slice(0, 10)}…${t.hash.slice(-6)}\`](${txUrl(t.hash)}) |`),
  ];
  return lines.join("\n");
}

const commands: Record<string, () => Promise<void>> = { wallets: cmdWallets, deploy: cmdDeploy, seed: cmdSeed, status: cmdStatus };
const cmd = commands[process.argv[2] ?? ""];
if (!cmd) {
  console.log("Usage: pnpm aevum <wallets|deploy|seed|status>");
  process.exit(1);
}
cmd().catch((e) => {
  console.error(`\n✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
