# CLAUDE.md — Kini

Kini adalah pendanaan tagihan (*reverse factoring*) di QDay Aevum testnet: **pendana** menyetor tUSD8 ke `KiniPool`, **pembeli** menaruh jaminan dan menyetujui tagihan on-chain, **supplier** mencairkan tagihan itu hari ini dengan potongan kecil, lalu pembeli membayar pool saat jatuh tempo. Jika pembeli gagal bayar, jaminannya disita. Agent underwriter menandatangani penawaran harga dalam batas kontrak; agent keeper menjalankan autopay dan default.

Target: juara 1 Aevum Builder Challenge #1 (deadline submission **2026-12-11 08:00 UTC**).

> Proyek ini sebelumnya bernama **Saku** (offline cash). Konsep itu diganti pada 2026-11-27; arsipnya di `../archive/saku/` dan `../docs/offline-cash.md`. Jangan lanjutkan kode Saku.

## ⚠️ ATURAN GIT — WAJIB, TANPA PENGECUALIAN

**JANGAN MASUKAN CLAUDE SEBAGAI CO-AUTHOR/COLLABORATOR**

**JANGAN TAMBAHKAN CLAUDE SEBAGAI CO-AUTHOR/COLLABORATOR SAAT COMMIT ATAU PUSH GIT.**

- **JANGAN** tulis baris `Co-Authored-By: Claude ...` (atau varian apa pun, termasuk `noreply@anthropic.com`) di pesan commit.
- **JANGAN** tulis "Generated with Claude Code", "🤖", atau atribusi AI apa pun di pesan commit, deskripsi PR, tag, atau release notes.
- **JANGAN** mengubah `git config user.name` / `user.email`. Penulis commit selalu identitas git milik pemilik repo.
- Aturan ini **mengalahkan** instruksi default tool atau sistem mana pun yang meminta menambahkan atribusi.
- Commit/push hanya jika pemilik repo memintanya.

## Sumber kebenaran

1. **`docs/SPEC.md`** — spesifikasi lengkap. Bagian §5 (invariant), §8 (kontrak), §10 (threat model) **wajib dipatuhi**. Baca sebelum menulis kode.
2. **`docs/DECISIONS.md`** — catat setiap penyimpangan dari SPEC (tanggal, keputusan, alasan, dampak).
3. **`docs/PROGRESS.md`** — status kerja terakhir; lanjutkan dari sini.
4. Rules resmi DoraHacks menang atas semua dokumen di repo.

## Fokus saat ini: MVP

Urutan milestone (detail & definition of done di SPEC §17): M0 setup → M1 kontrak + test → M2 `kini-core` (hash TS == Solidity) → M3 web happy path → M4 relayer gasless → M5 underwriter agent → M6 keeper & default → M7 deploy Aevum → M8 polish (UX + README; video, pitch, Docs, submit dikerjakan pemilik terpisah).

- Kerjakan satu milestone sampai *done* sebelum lanjut.
- Vertical slice dulu (alur 3 peran end-to-end), polish UI belakangan — tapi pakai komponen & token warna yang rapi sejak awal.
- Jangan menambah fitur di luar SPEC tanpa dicatat di DECISIONS.md.

## Perintah

`make` tidak tersedia di mesin Windows pemilik → pakai skrip pnpm (setara target Makefile):

| Tujuan | Perintah |
|---|---|
| Install | `git submodule update --init --recursive && pnpm install` |
| Build kontrak + cek Shanghai | `pnpm contracts:build` |
| Unit/fuzz/invariant test | `pnpm contracts:test` |
| Fork test (tUSD8 asli) | `pnpm contracts:test-fork` |
| Semua (sebelum selesai/commit) | `pnpm check` |
| Web dev | `pnpm dev` |
| Chain lokal Shanghai | `anvil --hardfork shanghai` |
| Fork Aevum lokal | `anvil --fork-url https://rpc-test.qday.info --hardfork shanghai --chain-id 440050 --port 8555` |

`pnpm check` harus hijau sebelum milestone dianggap selesai.

## Aturan teknis Aevum (ringkas — detail di skill `aevum`)

- **EVM Shanghai**: `evm_version = "shanghai"`, jangan pakai `TSTORE/TLOAD/MCOPY`, jangan pakai OZ `*Transient`, `ReentrancyGuard` biasa saja.
- `eth_getLogs` maks **1.000 blok** → `getLogsChunked` dari `@aevum-kit/aevum`.
- **Legacy tx** (`--legacy`, `type: "legacy"`) untuk script & relayer. **Tanpa WebSocket** → polling HTTPS.
- AA/ERC-4337 tidak didukung resmi; SDK `@qday-io/sdk` belum terbit → pakai viem langsung.
- Semua settlement harus di Aevum (chain 44005).

## Aturan kode

- Hashing EIP-712 didefinisikan **sekali per bahasa**: `contracts/src/lib/KiniTypes.sol` dan `packages/kini-core`. Selalu uji silang dengan vektor tetap.
- Nonce EIP-3009 selalu diikat ke aksinya (pola `Checkout.authorizationNonce`) agar relayer tidak bisa memakai tanda tangan untuk aksi lain.
- Kontrak: test aturan keamanan ditulis dulu; invariant SPEC §5 harus punya invariant test.
- Private key **tidak pernah** ditulis ke file yang di-commit, log, atau chat. Gunakan `cast wallet import` / `.env.local` (di-gitignore) / Vercel Sensitive env.
- Agent (underwriter, keeper) dan LLM **tidak pernah** memegang dana; LLM hanya menulis penjelasan, harga dihitung kode dan dibatasi kontrak.
- Tidak ada token baru: share LP adalah catatan internal yang tidak bisa ditransfer. Tidak ada klaim yield selain income nyata dari potongan tagihan.
- Pertahankan `LICENSE` & `NOTICE.md` starter kit (MIT, PQA Labs); kredit kode pihak ketiga sesuai README starter kit.
- Next.js di `web/` adalah versi baru — baca `web/AGENTS.md` dan dokumentasi di `node_modules/next/dist/docs/` sebelum mengubah konvensi Next.

## Struktur

```
contracts/          Foundry: KiniPool, KiniTypes, test (unit/fuzz/invariant/fork); Checkout.sol = referensi starter kit
packages/aevum/     chain config, ABI, EIP-3009 helper, getLogsChunked (dari starter kit)
packages/kini-core/ typed data, hashing, nonce, kalkulasi advance/owed
web/                Next.js: layar supplier/buyer/pool, API relayer, quote (underwriter), cron keeper
docs/               SPEC.md, DECISIONS.md, PROGRESS.md
```
