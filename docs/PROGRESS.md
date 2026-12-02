# Progress log

Catatan status kerja agar sesi/agent berikutnya bisa melanjutkan tanpa konteks percakapan.

## 2026-12-02 — M8 polish (sebagian, sebelum deploy Aevum)

### Selesai
- **Bersih-bersih starter kit:** halaman `/checkout`, `/activity`, `/receipts/[orderId]`, `POST /api/relay`, `lib/order.ts` dihapus. `short()` pindah ke `lib/format.ts`; `useToken` membaca token dari `KiniPool.token()`; halaman `/setup` mengecek KiniPool (bukan Checkout); variabel `NEXT_PUBLIC_CHECKOUT_*` dihapus dari `.env.example`. Halaman `/docs` tidak diubah (dikerjakan pemilik).
- **UX:**
  - Petunjuk "Connect a wallet" + tombol connect di Supplier/Buyer/Pool saat wallet belum terhubung (sebelumnya tombol hanya nonaktif tanpa penjelasan).
  - Nominal awal form mengikuti jaringan: Aevum 1 / 1 / 2 tUSD8 (faucet hanya 5), lokal 400 / 400 / 500.
  - Pesan "No Kini pool" di Aevum menunjuk ke `pnpm aevum deploy`.
- **Underwriter lokal vs Aevum:** di jaringan lokal `/api/quote` selalu memakai anvil #9 dan `DeployKini.s.sol` mendaftarkan #9 secara default di fork/anvil; `UNDERWRITER_PRIVATE_KEY` hanya untuk Aevum. Mencegah fork rusak setelah `pnpm aevum deploy` menulis key UW ke `.env.local`.
- **README** ditulis ulang untuk Kini (masalah, cara kerja, agent, keamanan, deployment, menjalankan lokal, deploy sendiri, layout, test, lisensi/kredit starter kit). Bagian deployment diisi otomatis: `pnpm aevum status --readme` menulis alamat + tabel tx di antara penanda `<!-- deployment:start/end -->`.

### Belum
- Uji tampilan di browser (fork & Aevum), termasuk mobile.
- Isi tabel deployment README setelah M7 (`pnpm aevum deploy && pnpm aevum seed && pnpm aevum status --readme`).

## 2026-12-02 — M7 deploy Aevum (sedang berjalan)

### Selesai
- `examples/src/kini-aevum.ts` + `pnpm aevum <wallets|deploy|seed|status>`:
  - `wallets` membuat 7 wallet test baru di `.env.aevum` (gitignored; key tidak pernah dicetak): OPS (owner + attester, satu-satunya yang diisi), UW (underwriter), RELAY (relayer + keeper), LP, ACME, STUDIO, SHADY.
  - `deploy` menjalankan `DeployKini.s.sol` (parameter demo, UNDERWRITER=UW, ATTESTER=OPS), mencatat 3 tx, menulis `NEXT_PUBLIC_NETWORKS=aevum,fork`, alamat pool, deploy block, `UNDERWRITER_PRIVATE_KEY`, `RELAYER_PRIVATE_KEY` ke `web/.env.local`.
  - `seed` menjalankan skenario §13 on-chain: semua aksi pengguna gasless (tanda tangan, dikirim RELAY), harga dari `underwrite()` yang sama dengan `/api/quote`, lalu keeper menunggu waktu chain: autopay Acme, poke + markDefault Shady.
  - Semua tx dicatat di `docs/aevum-deployment.json`; `status` mencetak tabel markdown untuk README.
- **Dry run di fork (`KINI_FORK=1`, anvil `--block-time 2`): 21 tx sukses** (3 deploy, 4 pendanaan, 1 verifikasi, 13 aksi Kini). NAV pool 3 → 3,016 tUSD8.

### Menunggu
- Pemilik mengisi OPS `0xa3dd5a92a1758e4962471C4Eb3547C001b378A78` di Aevum dengan ±0,5 tQDAY + 5,7 tUSD8, lalu `pnpm aevum deploy && pnpm aevum seed`.
- Setelah itu: tabel tx ke README, hosting web (Vercel) + pemicu keeper.

## 2026-12-02 — M6 keeper & default

### Selesai
- **Kontrak:** `setAutopay(id, auth)` + `autopayOf(id)` + error `BadAutopay` + event `AutopaySet`. Mandat EIP-3009 buyer diverifikasi on-chain (penanda tangan = buyer, nilai = face, nonce repay invoice, berakhir ≤ due date). 6 test baru (`test_setAutopay_*`), total kontrak 76 test. ABI diperbarui (`pnpm abi`).
- **Relayer:** aksi `autopay` → `setAutopay` (gasless).
- **Keeper** `web/src/lib/keeper.ts`: autopay saat jendela terbuka (cek saldo dulu), `poke` setelah jatuh tempo, `markDefault` setelah grace, pengingat (H-3 tanpa autopay, saldo kurang, overdue). `GET /api/cron/keeper` (publik 1×/10 dtk per jaringan, tanpa batas dengan `CRON_SECRET`), `GET /api/keeper` (status, aktivitas, pengingat per buyer).
- **Pemicu:** heartbeat 10 dtk dari header aplikasi, `pnpm keeper` (`tools/keeper-loop.mjs`, env `KEEPER_URL`, `CRON_SECRET`, `KEEPER_EVERY`).
- **UI:** Buyer: centang "Autopay at the due date" saat approve, kolom autopay per tagihan (status / tombol), kartu Reminders dari keeper. Pool: panel "Keeper agent" (aktivitas + tx).
- **Diuji di fork (cast + relayer + keeper, tanpa langkah manual setelah setup):**
  - §13 langkah 5: Acme jaminan 400 → tagihan 400 jatuh tempo 3 menit → approve → mandat autopay lewat relayer → dicairkan → keeper diam sebelum jendela → +100 dtk → keeper menagih 400, status Repaid, `onTimeVolume` 400.
  - §13 langkah 6: Shady jaminan 400 → tagihan 300 dicairkan tanpa autopay → keeper: pengingat "due in 2 min, autopay off" → lewat jatuh tempo: `poke` + pengingat overdue → lewat grace: `markDefault`, jaminan disita 300,30, Shady `defaulted=true`, NAV pool 1.003,78 → 1.004,26. Run berikutnya tidak mengirim apa pun.
  - Saldo kurang: keeper tidak mengirim tx, pengingat "wallet holds 10.00 of the 50.00 tUSD8 due".
  - Throttle: 8 pemicu publik beruntun → 1 jalan, 7 ditolak.
- Halaman `/buyer`, `/pool`, `/supplier` 200; typecheck web bersih.

### Belum diuji
- UI autopay & panel keeper belum dilihat di browser (hanya SSR 200 + typecheck); alur approve + autopay dari tombol belum diklik.
- Jalur non-gasless autopay (`setAutopay` dari wallet) belum dicoba.

### Langkah berikutnya
1. **M7:** deploy Aevum (KiniPool baru dengan `setAutopay`), seed pool, ≥10 tx hash di README; tentukan hosting + pemicu keeper (Vercel + `pnpm keeper`/cron eksternal).

## 2026-12-02 — M5 underwriter agent

### Selesai
- `packages/kini-core/src/underwrite.ts`: skor deterministik (tenor + premi kredit, track record, riwayat telat, cover jaminan), skor 0–100, grade A–E, daftar faktor dengan efek bps (jumlahnya = potongan final), selalu di dalam rentang pool; tolak buyer default/overdue. 4 test baru → `kini.test.ts` **13/13 lulus**.
- `web/src/lib/explain.ts`: penjelasan Claude (`claude-opus-5-5`, effort low, fallback default) dari angka saja; cache 10 menit; mati tanpa `ANTHROPIC_API_KEY`; gagal → null.
- `/api/quote`: pakai `underwrite`, rate limit (12/menit/IP, 6/menit/invoice → 429), `GET` untuk info agent, respons berisi `analysis` + `explanation`.
- UI Supplier: kartu agent (grade, skor, coverage, penjelasan Claude, tabel faktor, alamat agent penerima fee). UI Pool: stat "Paid to underwriter agent".
- **Diuji di fork (cast + API):** jaminan 400 → tagihan 400/60 hari → disetujui → quote 1,40%, advance 394,38, grade A → `financeInvoice` dengan quote itu diterima kontrak: supplier +394,38, agent **+0,02 tUSD8 on-chain**. Permintaan ke-7 per invoice → 429. Halaman `/supplier` & `/pool` 200. Typecheck web bersih.
- Batas harga dari kontrak (`BadQuote`, `QuoteExpired`) sudah dites sejak M1.

### Belum diuji
- Panggilan Claude sungguhan: belum ada `ANTHROPIC_API_KEY` di mesin ini. Isi di `web/.env.local`, minta quote dari halaman Supplier, dan pastikan paragraf penjelasan muncul.
- Tampilan kartu agent belum dilihat di browser (hanya SSR 200 + typecheck).

### Langkah berikutnya
1. **M6:** keeper (autopay EIP-3009 pra-tanda-tangan saat jatuh tempo, poke, markDefault, pengingat).

## 2026-11-29 — M4 relayer gasless

### Selesai
- `/api/kini/relay` (GET status, POST aksi): hanya KiniPool di jaringan itu, hanya 10 aksi ber-allowlist, tanda tangan user wajib (EIP-712 / EIP-3009), jumlah minimum 1 tUSD8, jendela tanda tangan ≤ 1 jam (waktu chain), simulate dulu, rate limit per IP & penanda tangan, batas harian, kunci in-flight sampai receipt.
- `web/src/lib/actions.ts`: setiap aksi memilih gasless (tanda tangan → relayer) atau transaksi wallet; saklar **Gasless on/off** di header; notifikasi "no gas paid by you".
- **Diuji di browser (fork):** setor LP 1.000, jaminan Acme 400, buat tagihan, setujui, cairkan (394,38), bayar 400, tarik 1.005,03 — semuanya gasless. Saldo tQDAY Lina, Acme, Studio tetap **tepat 10.000** sebelum & sesudah; hanya relayer (akun #8) yang berkurang.

### Langkah berikutnya
1. **M5:** underwriter agent — skor deterministik + penjelasan LLM (Claude), batas permintaan, quote fee on-chain sebagai bukti "agent dibayar per analisis".
2. M6: keeper (autopay EIP-3009 pra-tanda-tangan saat jatuh tempo, poke, markDefault, pengingat).

## 2026-11-28 — M3 web happy path

### Selesai
- Halaman: `/` Overview (statistik pool, 3 peran, alur 8 langkah), `/supplier` (buat tagihan, minta penawaran, cairkan, batal), `/buyer` (jaminan & limit, setujui, bayar, tandai default), `/pool` (setor, tarik, daftar tagihan didanai). Setup starter kit pindah ke `/setup`.
- `web/src/lib/kini.ts`: hook baca pool/invoice/buyer/LP + `useTx` (simulate → kirim → tunggu receipt → refresh).
- **Akun dev satu klik** (fork saja): Lina (LP), Acme Corp (buyer), Studio Nara (supplier), Shady Co (buyer yang default). Tombol +1,000 tUSD8, +90 s, +1 day. Ingat akun lewat reconnect wagmi.
- `/api/quote` (underwriter versi M3, harga deterministik + alasan), `/api/dev` (fund & time, fork saja).
- **Diuji end-to-end di browser pada fork lokal:** setor LP 1.000 → jaminan Acme 400 → tagihan 400 (60 hari) → disetujui → penawaran 1,40% → supplier menerima 394,38 seketika → +60 hari → Acme bayar 400 → pool 1.005,04 (LP +5,04). Jalur default: Shady Co jaminan 400 → tagihan 300 → dicairkan 298,06 → +4 hari → "Mark default" → jaminan disita 300,60, status buyer "Defaulted" permanen, pool 1.007,56.

### Cara menjalankan lokal
1. `anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8555` (atau `pnpm fork`).
2. `DEMO=true UNDERWRITER=0xa0Ee7A142d267C1f36714E4a8F75612F20a79720 pnpm deploy:fork` → salin alamat KiniPool ke `web/.env.local` (`NEXT_PUBLIC_NETWORKS=fork,aevum`, `NEXT_PUBLIC_POOL_FORK=…`).
3. Web: `node web/node_modules/next/dist/bin/next dev web` (lihat catatan pnpm di bawah).

### ⚠️ Temuan: pnpm lambat ±5 menit per perintah
- Bukan antivirus/Node: `next dev` yang dipanggil langsung lewat `node` siap dalam ±3 detik, sedangkan lewat `pnpm` menggantung ±5 menit sebelum menjalankan apa pun (bahkan `pnpm --version` di folder repo). Kemungkinan pnpm menunggu timeout jaringan (cek versi/registry). Belum diselidiki tuntas.
- Sementara: jalankan tool langsung (`node …/next`, `node_modules/.bin/tsx`, `forge`) dan pakai pnpm hanya untuk `install`.

### Langkah berikutnya
1. **M4:** relayer gasless — semua aksi lewat tanda tangan (`*WithSig`, `*WithAuthorization`) + allowlist fungsi, simulate, rate limit; user tanpa tQDAY menjalankan seluruh alur.
2. Tombol "Mark default" juga di halaman Pool (siapa saja boleh memanggil), sebelum keeper M6 mengotomatiskannya.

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
