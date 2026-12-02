# Kini

**Get paid kini.** *Kini* is Indonesian for "now".

Kini is invoice financing (reverse factoring) on **QDay Aevum testnet** (chain `44005`). A supplier cashes out an invoice the buyer has already approved, **today**, from an on-chain pool of funders, instead of waiting 30 to 90 days to be paid.

- **Suppliers** get paid now at a small discount, with one signature and no gas.
- **Buyers** keep their payment terms. They approve invoices on-chain and pay at the due date, and autopay can do the paying for them.
- **Funders** earn the discount on real trade. Buyer collateral covers defaults first.

Two agents run the pool, and the contract bounds what each one can do:

- **Underwriter agent:** prices every invoice with deterministic code. Claude can explain the price in plain English, but it never sets the price.
- **Keeper agent:** collects payments on time, flags late invoices, and seizes collateral after a default.

> Built for the Aevum Builder Challenge #1. Based on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).

---

## Contents

- [The problem](#the-problem)
- [How it works](#how-it-works)
- [The agents](#the-agents)
- [Safety](#safety)
- [Deployment on Aevum testnet](#deployment-on-aevum-testnet)
- [Run it locally](#run-it-locally)
- [Deploy your own](#deploy-your-own)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Licenses and credit](#licenses-and-credit)

---

## The problem

Small suppliers wait 30 to 90 days for large buyers to pay invoices for work that is already done. Banks offer early payment (supply-chain finance) only to the biggest suppliers of the biggest buyers. Everyone else waits, or takes expensive short-term loans.

What makes an invoice safe to finance is that **the buyer has approved it**. Kini puts that approval on-chain, lets a pool finance the invoice exactly once, and has the buyer pay the pool at the due date.

## How it works

1. **Funders** deposit tUSD8 into `KiniPool` and receive internal, non-transferable shares.
2. **The buyer** locks collateral and gets a credit limit. An unverified buyer must cover 100% of its exposure. A buyer verified by an attester (KYB) covers 50%, and 30% once it has a record of paying on time.
3. **The supplier** creates an invoice for that buyer.
4. **The buyer** approves it on-chain, which is an irrevocable promise to pay. It can also sign an **autopay mandate** at the same time.
5. **The underwriter agent** signs a price quote. The contract enforces a discount between 0.10% and 15%.
6. **The supplier** cashes out. The pool pays the face amount minus the discount, and the supplier receives the money in the same transaction.
7. **At the due date** the buyer pays the pool the face amount, or the keeper executes the autopay mandate. Funders keep the discount, less a 10% protocol fee.
8. **If the buyer does not pay**, a late fee accrues (0.10% per day, capped at 10%). After the grace period the keeper calls `markDefault`, and the buyer's collateral goes to the pool. The supplier keeps the money it was paid.

**Every user action is gasless.** Users sign EIP-712 messages or EIP-3009 `ReceiveWithAuthorization` permits, and a relayer submits them. Each EIP-3009 nonce is bound to one action in the pool (`authorizationNonce(action, salt)`), so a relayer cannot reuse a signature for anything else.

## The agents

| | Underwriter agent | Keeper agent |
|---|---|---|
| Job | Price each approved invoice | Collect, monitor, enforce |
| How | Deterministic score (`packages/kini-core/src/underwrite.ts`) from tenor, collateral coverage, verification, payment record and late history, giving a grade from A to E | Every run reads the pool and does what anyone is allowed to do: execute due autopay mandates, `poke` invoices past due, `markDefault` after the grace period, show reminders in the app |
| LLM | Claude (`claude-opus-5-5`) explains the quote in plain English from the numbers only. Optional (`ANTHROPIC_API_KEY`) | None |
| Paid | A quote fee (0.02 tUSD8) paid on-chain to the agent | Gas only |
| Limits | The contract rejects quotes outside its bounds, expired quotes, or quotes from unregistered signers | The pool checks every timing rule. An autopay mandate can only pay that invoice's face amount into the pool, on time |

Neither agent holds user funds. The LLM never sets a price.

## Safety

- **Financed at most once.** The invoice status only moves forward (Created → Approved → Financed → Repaid / Defaulted).
- **Bounded pricing.** Discount, quote fee, late fee and the per-buyer concentration limit are all checked on-chain.
- **Honest pool value.** Income accrues linearly until the due date, and an overdue invoice stops accruing (`poke`). Late depositors cannot take earned yield.
- **Collateral first.** A default seizes the buyer's collateral before the pool takes any loss.
- **Owner powers are limited.** The owner can register underwriters and attesters, change parameters within hard caps, pause new financing (never withdrawals), and claim protocol fees. It cannot touch LP funds or collateral.
- **Shanghai EVM.** No `TSTORE`, `TLOAD` or `MCOPY`, and legacy transactions throughout.

The full spec, invariants and threat model are in [`docs/SPEC.md`](docs/SPEC.md). Deviations from the spec are logged in [`docs/DECISIONS.md`](docs/DECISIONS.md).

---

## Deployment on Aevum testnet

<!-- deployment:start -->
_Not deployed yet. `pnpm aevum deploy && pnpm aevum seed` deploys the pool, runs the demo scenario on-chain, and fills this section (`pnpm aevum status --readme`)._
<!-- deployment:end -->

The pool uses **demo parameters**: the minimum tenor is 60 seconds and the grace period is 120 seconds, so due dates and defaults can be shown live. Production parameters are 1 day and 7 days (`DEMO=false` in `DeployKini.s.sol`).

---

## Run it locally

Requirements:

- Node 22 or later.
- pnpm 10.
- [Foundry](https://getfoundry.sh).

```bash
git clone --recurse-submodules https://github.com/hanchyp/kini && cd kini
pnpm install
cp web/.env.example web/.env.local     # then set NEXT_PUBLIC_NETWORKS=fork

pnpm fork                              # terminal 1: local copy of Aevum (chain 440050, real tUSD8)
pnpm deploy:fork                       # terminal 2: deploy KiniPool, put the address in NEXT_PUBLIC_POOL_FORK
pnpm dev                               # http://localhost:3000
```

On the fork, the dev bar in the app gives you named test accounts and funds them:

- Lina: funder.
- Acme: buyer.
- Studio Nara: supplier.
- Shady Co.: a buyer that defaults.

The dev bar can also move time forward, so you can reach due dates and defaults without waiting. The relayer, underwriter and keeper use public anvil keys on the fork, and refuse them on Aevum.

Optional variables in `web/.env.local`:

| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | The underwriter explains each quote with Claude. |
| `RELAYER_PRIVATE_KEY` | The test wallet that pays gas for gasless actions. |
| `UNDERWRITER_PRIVATE_KEY` | Signs quotes. It must be registered on the pool. |
| `KEEPER_PRIVATE_KEY` | The keeper's own wallet. When unset, the keeper uses the relayer wallet. |
| `CRON_SECRET` | Lets your cron call the keeper without the public throttle. |

The keeper runs on a 10-second heartbeat while the app is open. You can also run it with `pnpm keeper`, or from any cron that calls `GET /api/cron/keeper`.

## Deploy your own

```bash
pnpm aevum wallets   # creates test wallets in .env.aevum (gitignored) and shows what to fund
pnpm aevum deploy    # deploys KiniPool and writes the pool and server keys to web/.env.local
pnpm aevum seed      # runs the whole scenario on-chain and records every tx in docs/aevum-deployment.json
pnpm aevum status    # prints the pool state and the transaction table
```

You only fund the `OPS` wallet, with about 0.5 tQDAY and 6 tUSD8, and it funds the others. Test tokens are available from the QDay Discord faucet (`/faucet <address>`) or https://faucet.qday.info. To dry-run the same steps on the local fork, prefix any command with `KINI_FORK=1`.

## Project layout

```
contracts/          Foundry: KiniPool, KiniTypes (EIP-712), unit/fuzz/invariant/fork tests, DeployKini.s.sol
packages/kini-core/ typed data, nonces, pricing math, underwriter scoring, KiniPool ABI
packages/aevum/     Aevum chain config, tUSD8 + EIP-3009 helpers, chunked log reader (from the starter kit)
web/                Next.js app: Supplier, Buyer, Pool screens; /api/quote (underwriter),
                    /api/kini/relay (gasless relayer), /api/cron/keeper + /api/keeper (keeper)
examples/           kini-aevum.ts (deploy + seed), starter kit examples
docs/               SPEC, DECISIONS, PROGRESS, PROJECT
```

## Tests

```bash
pnpm check        # build + Shanghai opcode check + contract tests + fork tests + typecheck
pnpm core:test    # @kini/core: EIP-712 vectors shared with Solidity, pricing, underwriter
```

- **Contracts:** 76 tests. They cover every rule in SPEC §8 and the threat model in §10: double financing, relayer price tampering, collateral collusion, yield sniping, share inflation, and action-bound EIP-3009 nonces. There are also fuzz tests and 5 invariant tests from SPEC §5.
- **Fork tests:** run the full gasless flow against the real tUSD8 on a fork of Aevum.
- **`@kini/core`:** 13 tests, including EIP-712 hash vectors that the Solidity tests also assert.

## Licenses and credit

- Kini is MIT licensed ([LICENSE](LICENSE)).
- It is based on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs). The `packages/aevum` helpers, the chain config and the app scaffolding come from it.
- Third-party libraries and their licenses are listed in [NOTICE.md](NOTICE.md).
