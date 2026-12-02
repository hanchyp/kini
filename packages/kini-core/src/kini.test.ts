import { test } from "node:test";
import assert from "node:assert/strict";
import { domainSeparator, hashTypedData, keccak256, recoverTypedDataAddress, stringToBytes, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  ACTION_REPAY,
  InvoiceStatus,
  approveInvoiceTypedData,
  authorizationNonce,
  collateralRatioBps,
  createInvoiceTypedData,
  creditLimit,
  financeInvoiceTypedData,
  formatUsd,
  kiniDomain,
  kiniPoolAbi,
  lateFee,
  price,
  quoteTypedData,
  repayNonce,
  withdrawCollateralTypedData,
  withdrawSharesTypedData,
} from "./index";

// Same inputs and expected values as contracts/test/KiniVectors.t.sol.
const CHAIN = 44005;
const POOL: Address = "0x00000000000000000000000000000000000C1A1A";
const SUPPLIER: Address = "0x1111111111111111111111111111111111111111";
const BUYER: Address = "0x2222222222222222222222222222222222222222";
const LP: Address = "0x3333333333333333333333333333333333333333";
const FEE_TO: Address = "0x4444444444444444444444444444444444444444";
const DEADLINE = 1_800_000_600n;

const expected = {
  domain: "0xab97510113d3a5b92250597434b3f10236cc479a0097c75cc138e8891d12e771",
  quote: "0x5b42e117853e4d7a8ff48888f87871596879e300e066c8f809560ae90f5aa1bc",
  finance: "0x3402f33ed477a1eb5beeb14fee1d131689754c9260159649b679c1eabcef8b76",
  create: "0x1fdee6ef16a20890e1c3e3980f62579c4d557c70d4583aa9e2afc625faa23717",
  approve: "0x1dd9aa3e4447536f6f7c17169c2ace5d5b69b3f6a55d671e7cd6e23120fc3c10",
  withdrawShares: "0x77a29d5b42f36f5e1337c9c84ba593e244be5dab42e6c24eadf57be8e57b0733",
  withdrawCollateral: "0x6989f8c320c2ce064936054d07b29bea2cd2b8234364064c6f9df553456f9721",
  repayNonce: "0x4a1cc1b3acfb45295458aa817f693f9bb1727028d88f7f3e96f21d63cdae4721",
} as const;

const quoteMsg = {
  invoiceId: 7n,
  discountBps: 150,
  quoteFee: 20_000n,
  feeRecipient: FEE_TO,
  validUntil: 1_800_000_300n,
};

test("domain separator matches Solidity", () => {
  assert.equal(domainSeparator({ domain: kiniDomain(CHAIN, POOL) }), expected.domain);
});

test("typed data hashes match Solidity", () => {
  assert.equal(hashTypedData(quoteTypedData(CHAIN, POOL, quoteMsg)), expected.quote);
  assert.equal(
    hashTypedData(
      financeInvoiceTypedData(CHAIN, POOL, {
        supplier: SUPPLIER,
        invoiceId: 7n,
        discountBps: 150,
        quoteFee: 20_000n,
        nonce: 3n,
        deadline: DEADLINE,
      }),
    ),
    expected.finance,
  );
  assert.equal(
    hashTypedData(
      createInvoiceTypedData(CHAIN, POOL, {
        supplier: SUPPLIER,
        buyer: BUYER,
        faceAmount: 400_000_000n,
        dueDate: 1_805_184_000n,
        refHash: keccak256(stringToBytes("invoice-doc")),
        nonce: 0n,
        deadline: DEADLINE,
      }),
    ),
    expected.create,
  );
  assert.equal(
    hashTypedData(approveInvoiceTypedData(CHAIN, POOL, { buyer: BUYER, invoiceId: 7n, nonce: 1n, deadline: DEADLINE })),
    expected.approve,
  );
  assert.equal(
    hashTypedData(
      withdrawSharesTypedData(CHAIN, POOL, { lp: LP, shares: 123n * 10n ** 12n, to: LP, nonce: 2n, deadline: DEADLINE }),
    ),
    expected.withdrawShares,
  );
  assert.equal(
    hashTypedData(
      withdrawCollateralTypedData(CHAIN, POOL, {
        buyer: BUYER,
        amount: 50_000_000n,
        to: BUYER,
        nonce: 4n,
        deadline: DEADLINE,
      }),
    ),
    expected.withdrawCollateral,
  );
});

test("EIP-3009 repay nonce matches Solidity", () => {
  assert.equal(repayNonce(POOL, 7n), expected.repayNonce);
  assert.equal(
    authorizationNonce(POOL, ACTION_REPAY, "0x0000000000000000000000000000000000000000000000000000000000000007"),
    expected.repayNonce,
  );
});

test("a signed quote recovers to the underwriter", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const typed = quoteTypedData(CHAIN, POOL, quoteMsg);
  const signature = await account.signTypedData(typed);
  assert.equal(await recoverTypedDataAddress({ ...typed, signature }), account.address);
});

test("pricing mirrors the contract (400 at 1.5% with a 0.02 fee)", () => {
  const p = price(400_000_000n, 150, 20_000n, 1000);
  assert.equal(p.discount, 6_000_000n);
  assert.equal(p.advance, 393_980_000n);
  assert.equal(p.principal, 394_000_000n);
  assert.equal(p.lpIncome, 5_400_000n);
  assert.equal(p.protocolFee, 600_000n);
  assert.equal(p.advance + 20_000n + p.lpIncome + p.protocolFee, 400_000_000n);
  assert.throws(() => price(1_000n, 1500, 1_000n, 1000));
});

test("late fee: per started day, capped at 10%", () => {
  const face = 400_000_000n;
  const due = 1_000_000n;
  assert.equal(lateFee(face, due, due, 10), 0n);
  assert.equal(lateFee(face, due, due + 1n, 10), 400_000n);
  assert.equal(lateFee(face, due, due + 86_400n, 10), 400_000n);
  assert.equal(lateFee(face, due, due + 86_401n, 10), 800_000n);
  assert.equal(lateFee(face, due, due + 1_000n * 86_400n, 10), 40_000_000n);
});

test("collateral ratio tiers and credit limit", () => {
  const params = { verifiedRatioBps: 5000, trustedRatioBps: 3000, tierVolume: 50_000_000n };
  assert.equal(collateralRatioBps({ verified: false, onTimeVolume: 10n ** 12n }, params), 10_000n);
  assert.equal(collateralRatioBps({ verified: true, onTimeVolume: 0n }, params), 5_000n);
  assert.equal(collateralRatioBps({ verified: true, onTimeVolume: 50_000_000n }, params), 3_000n);
  assert.equal(creditLimit(200_000_000n, 5000), 400_000_000n);
});

test("formatting and status helpers", () => {
  assert.equal(formatUsd(393_980_000n), "393.98");
  assert.equal(formatUsd(1_005_400_000n), "1,005.40");
  assert.equal(formatUsd(-194_000_000n), "-194.00");
  assert.equal(InvoiceStatus.Financed, 3);
});

test("ABI exposes the functions the app needs", () => {
  const names = new Set(kiniPoolAbi.filter((x) => x.type === "function").map((x) => (x as { name: string }).name));
  for (const fn of [
    "deposit",
    "depositWithAuthorization",
    "createInvoiceWithSig",
    "approveInvoiceWithSig",
    "financeInvoiceWithSig",
    "repayWithAuthorization",
    "markDefault",
    "poke",
    "totalAssets",
    "amountOwed",
  ]) {
    assert.ok(names.has(fn), `missing ${fn}`);
  }
});

// ---- underwriter (deterministic pricing) ----
import { underwrite, UW, type UnderwriteBuyer } from "./underwrite";

const UW_PARAMS = { minDiscountBps: 10, maxDiscountBps: 1500, verifiedRatioBps: 5000, trustedRatioBps: 3000, tierVolume: 50_000_000n };
const freshBuyer = (o: Partial<UnderwriteBuyer> = {}): UnderwriteBuyer => ({
  collateral: 400_000_000n, exposure: 0n, onTimeVolume: 0n, lateCount: 0, overdueCount: 0, verified: false, defaulted: false, ...o,
});
const D60 = 60n * 86_400n;

test("underwrite: unverified, fully secured buyer pays only the tenor price", () => {
  const r = underwrite({ face: 400_000_000n, tenor: D60, buyer: freshBuyer(), params: UW_PARAMS });
  assert.equal(r.decision, "offer");
  if (r.decision !== "offer") return;
  assert.equal(r.discountBps, UW.baseBps + 2 * UW.perThirtyDaysBps); // 140 bps = 1.40%, same as M3
  assert.equal(r.score, 100);
  assert.equal(r.grade, "A");
  assert.equal(r.coverageBps, 10_000);
});

test("underwrite: verified buyer pays a credit premium, track record and late history move it", () => {
  const partial = freshBuyer({ verified: true, collateral: 200_000_000n });
  const a = underwrite({ face: 400_000_000n, tenor: D60, buyer: partial, params: UW_PARAMS });
  const b = underwrite({ face: 400_000_000n, tenor: D60, buyer: { ...partial, onTimeVolume: 50_000_000n }, params: UW_PARAMS });
  const c = underwrite({ face: 400_000_000n, tenor: D60, buyer: { ...partial, lateCount: 9 }, params: UW_PARAMS });
  assert.ok(a.decision === "offer" && b.decision === "offer" && c.decision === "offer");
  if (a.decision !== "offer" || b.decision !== "offer" || c.decision !== "offer") return;
  assert.equal(a.discountBps, 140 + UW.creditPremiumBps);
  assert.equal(b.discountBps, a.discountBps - UW.trackRecordDiscountBps);
  assert.equal(c.discountBps, a.discountBps + UW.maxLatePremiumBps); // capped
  assert.ok(b.score > a.score && a.score > c.score);
  // factors add up to the price
  for (const r of [a, b, c]) assert.equal(r.factors.reduce((s, f) => s + f.bps, 0), r.discountBps);
});

test("underwrite: always inside the pool's range", () => {
  const params = { ...UW_PARAMS, minDiscountBps: 200, maxDiscountBps: 250 };
  for (const tenor of [60n, D60, 120n * 86_400n]) {
    for (const lateCount of [0, 1, 5]) {
      const r = underwrite({ face: 1_000_000n, tenor, buyer: freshBuyer({ verified: true, lateCount }), params });
      assert.equal(r.decision, "offer");
      if (r.decision !== "offer") continue;
      assert.ok(r.discountBps >= 200 && r.discountBps <= 250);
      assert.equal(r.factors.reduce((s, f) => s + f.bps, 0), r.discountBps);
    }
  }
});

test("underwrite: declines defaulted or overdue buyers and due invoices", () => {
  assert.equal(underwrite({ face: 1n, tenor: D60, buyer: freshBuyer({ defaulted: true }), params: UW_PARAMS }).decision, "decline");
  assert.equal(underwrite({ face: 1n, tenor: D60, buyer: freshBuyer({ overdueCount: 1 }), params: UW_PARAMS }).decision, "decline");
  assert.equal(underwrite({ face: 1n, tenor: 0n, buyer: freshBuyer(), params: UW_PARAMS }).decision, "decline");
});
