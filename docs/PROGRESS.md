# Progress log

Catatan status kerja agar sesi/agent berikutnya bisa melanjutkan tanpa konteks percakapan.

## 2026-11-28 — M2 `kini-core`

### Selesai
- `packages/kini-core` (`@kini/core`): `typedData.ts` (domain + 6 typed data, identik dengan `KiniTypes.sol`), `nonce.ts` (ACTION_*, `authorizationNonce`, `repayNonce`, `randomSalt`), `math.ts` (`price`, `lateFee`, `collateralRatioBps`, `creditLimit`, `formatUsd` — pembulatan sama dengan kontrak), `status.ts`, `abi.ts` (dihasilkan `pnpm abi`).
- Vektor silang: `contracts/test/KiniVectors.t.sol` (Solidity) dan `packages/kini-core/src/kini.test.ts` (TS) mengunci domain, 6 hash typed data, dan nonce repay ke konstanta yang sama. **Keduanya lulus** (forge 1/1, `pnpm core:test` 9/9).
- Skrip root: `pnpm core:test`, `pnpm abi`.

### Langkah berikutnya
1. **M3:** web happy path. Layar Supplier / Buyer / Pool memakai `@kini/core` (tambahkan `"@kini/core": "workspace:*"` ke `web/package.json`), tx langsung dari wallet di fork lokal. Tambahkan skrip deploy fork untuk `DeployKini.s.sol` dan env `NEXT_PUBLIC_POOL_FORK`.
2. Baca `web/AGENTS.md` + docs Next di `node_modules/next/dist/docs/` sebelum mengubah struktur app.

## 2026-11-28 — M1 kontrak inti

### Selesai
- `contracts/src/lib/KiniTypes.sol`: struct + typehash EIP-712 (CreateInvoice, ApproveInvoice, FinanceInvoice, Quote, WithdrawShares, WithdrawCollateral) sesuai SPEC §8.3.
- `contracts/src/KiniPool.sol`: LP (share internal + virtual shares, deposit/withdraw, gasless), collateral buyer (rasio per tier, gasless), siklus invoice (create/approve/cancel/finance/repay/poke/markDefault, semua varian WithSig), akrual linear NAV, late fee ber-cap 10%, recovery setelah default, admin terbatas (underwriter, attester, params ber-batas, pause tanpa blok exit, claim fee protokol saja).
- Test (`pnpm contracts:test`):
  - `test/KiniPool.t.sol` — 48 unit test (aturan §8, threat model §10: double financing, harga relayer, kolusi via jaminan 100%, sniping yield, inflation attack, nonce EIP-3009 terikat aksi).
  - `test/KiniPool.fuzz.t.sol` — 4 fuzz (pembagian face tepat, deposit-withdraw tanpa untung, late fee cap, repay mengembalikan principal + income).
  - `test/invariant/PoolInvariant.t.sol` — 5 invariant SPEC §5 (saldo = cash + collateral + fee; didanai ≤ 1×; status tidak mundur; exposure & principal = jumlah invoice Financed; harga dalam batas; cash ≤ saldo) + sanity test handler.
  - `test/fork/KiniFork.t.sol` — alur gasless lengkap (deposit LP, collateral, finance, autopay) dengan **tUSD8 asli** di fork Aevum.
- `contracts/script/DeployKini.s.sol` — deploy KiniPool (env `DEMO`, `UNDERWRITER`, `ATTESTER`); `Deploy.s.sol` (Checkout) dibiarkan untuk web starter kit.
- `foundry.toml`: invariant default 128 runs × 200 depth (profil `deep` = 256 × 500).
- Keputusan baru dicatat di `docs/DECISIONS.md` (struct `Authorization`, autopay tepat waktu, deploy script terpisah, default tanpa fee protokol).

- **M1 hijau (2026-11-28):** `pnpm contracts:build`, `pnpm contracts:test`, `pnpm contracts:test-fork` lulus. Typecheck web/examples tidak dijalankan ulang (kode TS belum berubah; pemilik menyatakan tidak perlu untuk M1).
- Setelah rename folder, `node_modules` di-install ulang (`CI=true pnpm install --frozen-lockfile --config.confirmModulesPurge=false`) karena symlink pnpm masih menunjuk ke `saku/`.

### Catatan
- Perintah forge kini ±30–45 detik (lambat ±5 menit di sesi sebelumnya kemungkinan karena cache/antivirus saat pertama kali).
- Satu run invariant penuh (256 × 500) ±16 menit — gunakan `FOUNDRY_PROFILE=deep` hanya sebelum submit.

### Langkah berikutnya
1. **M2:** `packages/kini-core` — typed data (sama persis dengan `KiniTypes.sol`), helper `authorizationNonce`, kalkulasi advance/owed/late fee; vitest dengan vektor hash yang dicek silang dengan Solidity (`pool.hashQuote`, `pool.hashFinance`, `domainSeparator`).
2. M3: web happy path (layar Supplier/Buyer/Pool) di fork lokal; tambahkan skrip pnpm `deploy:fork` untuk `DeployKini.s.sol`.

## 2026-11-27 — pivot Saku → Kini & M0

- Repo dibuat dari `qday-io/aevum-starter-kit` commit `e87bcff` (remote asli = `upstream`; belum ada remote milik pemilik, **belum ada commit baru**).
- Konsep diganti ke **Kini**; materi Saku diarsipkan ke `../archive/saku/`. Folder repo di-rename `saku/` → `kini/` (2026-11-28).
- `CLAUDE.md`, `docs/SPEC.md`, `docs/DECISIONS.md` ditulis untuk Kini. `package.json` bernama `kini` dengan skrip `contracts:*` & `check`.
- **M0 hijau:** build (Shanghai-safe), test starter kit 11/11, fork 3/3, typecheck web & examples.
