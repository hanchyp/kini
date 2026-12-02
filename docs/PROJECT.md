# Kini — Ringkasan Proyek & Hackathon

> **Get paid kini.** Supplier mencairkan tagihan yang sudah disetujui pembeli **hari ini**, dari pool pendana on-chain, tanpa menunggu 30–90 hari.

Dokumen ini adalah gambaran lengkap dan mudah dibaca tentang Kini: hackathon yang diikuti, masalah yang diselesaikan, cara kerja, AI agent, teknologi, status pembangunan, dan rencana demo. Spesifikasi teknis yang normatif ada di [`SPEC.md`](SPEC.md); keputusan desain di [`DECISIONS.md`](DECISIONS.md); status kerja harian di [`PROGRESS.md`](PROGRESS.md).

- **Repo:** https://github.com/hanchyp/kini
- **Nama:** *Kini* (bahasa Indonesia, "sekarang"; dibaca *KEE-nee*)
- **Builder:** solo full-stack
- **Status:** M0–M4 selesai (kontrak, paket bersama, web, gasless). Lihat [Status pembangunan](#9-status-pembangunan).

---

## Daftar isi

1. [Hackathon](#1-hackathon)
2. [Masalah](#2-masalah)
3. [Solusi](#3-solusi)
4. [Cara kerja (alur user)](#4-cara-kerja-alur-user)
5. [AI agent](#5-ai-agent)
6. [Keamanan & kontrol](#6-keamanan--kontrol)
7. [Arsitektur & teknologi](#7-arsitektur--teknologi)
8. [Kenapa Aevum](#8-kenapa-aevum)
9. [Status pembangunan](#9-status-pembangunan)
10. [Rencana demo](#10-rencana-demo)
11. [Model bisnis & go-to-market](#11-model-bisnis--go-to-market)
12. [Kompetitor & diferensiasi](#12-kompetitor--diferensiasi)
13. [Pemetaan ke kriteria juri](#13-pemetaan-ke-kriteria-juri)
14. [Risiko & jawaban](#14-risiko--jawaban)
15. [Perjalanan ide](#15-perjalanan-ide)
16. [Istilah](#16-istilah)

---

## 1. Hackathon

| Item | Detail |
|---|---|
| Nama | **Aevum Builder Challenge #1** |
| Platform | DoraHacks — https://dorahacks.io/hackathon/qday/detail |
| Penyelenggara | **QDay** (produk PQA Labs): EVM Layer-2 *post-quantum* di atas Abelian, dibangun dengan Polygon CDK |
| Tema | Pembayaran stablecoin di **Aevum testnet** (chain `44005`) memakai **tUSD8** |
| Hadiah | Juara 1 **$800**, juara 2 **$500**, juara 3 **$200** (USDT) + jalur cepat ke QDay mainnet builder program |
| Deadline submission | **11 Desember 2026, 08:00 UTC** |
| Demo Day | **15 Desember 2026, 06:00 UTC** — 5 besar presentasi **live** 3–5 menit (minimal satu anggota hadir) |
| Target kita | **Juara 1** |

**Syarat wajib**
- Repo publik dengan lisensi open source (MIT/Apache-2.0).
- Terintegrasi dengan Aevum; **semua settlement di Aevum testnet** (transaksi di jaringan lain seperti Base tidak dihitung).
- Ada live demo / prototype yang bisa dicoba.
- Dokumentasi: problem, arsitektur, workflow, teknologi.
- Pekerjaan inti dibangun dalam periode challenge (16 Nov – 11 Des 2026).
- **Tidak boleh menerbitkan token baru.**

**Track yang tersedia:** Invoice, Payroll & Vesting, Crowdfunding, Confirmation of Payee, Decentralized Payments, Digital Ownership, Native AI Assistants, atau alat pembayaran bisnis lain. **Kini masuk track Invoice**, dengan pembeda: bukan sekadar menagih, tetapi **mendanai** tagihan.

**Bobot penilaian (100 poin)**

| Kriteria | Poin |
|---|---|
| Inovasi & orisinalitas | 20 |
| UX & presentasi | 15 |
| Kualitas teknis & integrasi | 15 |
| Utilitas nyata | 15 |
| Safety, trust & controls | 15 |
| Demo | 10 |
| Dokumentasi | 10 |

**Yang disebut eksplisit oleh juri:** izin seminimal mungkin (*least privilege*), sesi yang kedaluwarsa, batas pengeluaran, pencabutan instan, jejak audit on-chain yang bisa diverifikasi, tx hash + link explorer, README dengan flowchart + env vars + alamat testnet, penanganan retry / konfirmasi async / edge case, dan **"creative agentic mechanics"** (mekanisme AI agent yang kreatif).

**Lanskap peserta lain** (snapshot explorer Aevum, 27 Nov 2026, 171 kontrak terverifikasi): ramai di agent spend vault / allowance (~25), paywall x402 (~25), invoice (~10, semuanya hanya *kirim tagihan & bayar*), payee registry (~9), payroll (~8). **Belum ada yang mendanai tagihan**, dan Aevum testnet belum punya protokol lending/AMM/yield. Ruang Kini kosong.

---

## 2. Masalah

**UKM dan freelancer menunggu 30–90 hari untuk dibayar, padahal pekerjaannya sudah selesai.**

Gaji tim, sewa, dan bahan baku jatuh tempo lebih dulu daripada pembayaran klien. Akibatnya bisnis yang sebenarnya untung bisa kehabisan kas. Keterlambatan pembayaran sering disebut sebagai salah satu penyebab utama kegagalan UKM (cek sumber sebelum dipakai di pitch, misalnya laporan Komisi Eropa tentang *late payment*).

**Solusi yang ada tidak menjangkau mereka**
- **Factoring bank** — berminggu-minggu, banyak dokumen, nilai minimum tinggi; UKM kecil dan freelancer lintas negara biasanya ditolak.
- **Supply chain finance** (*reverse factoring*) — hanya tersedia untuk supplier perusahaan besar lewat platform tertutup.
- **Penipuan double financing** — tagihan yang sama dijual ke dua pendana, karena tidak ada registri tagihan bersama.

> *"Supplier sudah menyelesaikan pekerjaan, pembeli sudah setuju membayar — tapi uangnya baru datang dua bulan lagi. Kini menjembatani dua bulan itu dalam hitungan detik."*

---

## 3. Solusi

**Kini adalah pool pendanaan tagihan (*reverse factoring*) di Aevum.**

Dalam satu kalimat:
> Aplikasi untuk mencairkan tagihan lebih awal: supplier langsung dapat uang hari ini dari dana pool, tanpa menunggu pembeli membayar 30–90 hari lagi.

**Empat pihak**

| Pihak | Contoh demo | Kepentingan |
|---|---|---|
| **Supplier** | Studio Nara (studio desain) | Ingin uang tagihannya **sekarang** |
| **Pembeli** | Acme Corp (klien) | Tetap membayar pada hari jatuh tempo |
| **Pendana (LP)** | Lina | Ingin imbal hasil yang **nyata** |
| **Agent** | Underwriter & keeper | Menilai risiko, menagih, menegakkan aturan |

**Yang bisa diklaim dengan jujur**
- Satu tagihan **hanya bisa didanai sekali** (registri on-chain) → double financing mustahil.
- Supplier menerima dana **dalam satu transaksi, tanpa gas**.
- Imbal hasil pendana berasal dari **potongan tagihan sungguhan**, bukan emisi token.
- Kerugian pendana per pembeli dibatasi **jaminan + batas konsentrasi**.
- Agent **tidak pernah memegang dana**; harga yang ia tawarkan dibatasi aturan keras kontrak.

**Apa itu jaminan?** Uang tUSD8 milik pembeli yang dikunci di kontrak sebagai pengaman. Kalau pembeli gagal bayar, jaminan disita untuk menutup kerugian pool. Pembeli baru wajib jaminan 100% dari tagihan yang didanai; pembeli terverifikasi cukup 30–50%. Kalau pembayaran lancar, jaminan tetap milik pembeli dan bisa ditarik kembali.

---

## 4. Cara kerja (alur user)

### Intinya

1. **Pendana** menyetor tUSD8 ke pool.
2. **Pembeli** menaruh jaminan, lalu mendapat limit kredit (awalnya sama dengan jaminan).
3. **Supplier** mengirim tagihan ke **pembeli** (misal 400, jatuh tempo 60 hari).
4. **Pembeli** menyetujui tagihan → janji bayar yang sah dan tidak bisa dibatalkan.
5. **Supplier** klik "Cairkan" → **underwriter agent** memberi harga → **pool** langsung membayar ±394 ke supplier.
6. Hari ke-60, **pembeli** membayar 400 ke **pool** (bisa otomatis lewat autopay oleh **keeper agent**).
7. **Pendana** mendapat untung dari selisihnya.
8. Kalau **pembeli** gagal bayar → jaminannya disita untuk **pool**; supplier tetap aman.

### Contoh angka (hasil uji nyata di fork lokal)

| Langkah | Angka |
|---|---|
| Tagihan | 400,00 tUSD8, jatuh tempo 60 hari |
| Potongan dari underwriter | 1,40% = 5,60 |
| Fee underwriter (agent) | 0,02 |
| **Diterima supplier seketika** | **394,38** |
| Fee protokol (10% dari potongan) | 0,56 |
| **Imbal hasil pendana** | **5,04** |
| Pool setelah pelunasan | 1.000 → **1.005,04** |

### Cabang penting

| Kejadian | Hasil |
|---|---|
| Supplier tidak mencairkan | Pembeli membayar ke kontrak saat jatuh tempo → diteruskan penuh ke supplier, tanpa biaya |
| Pembeli telat (masih dalam masa tenggang) | Denda 0,1%/hari (maks 10%); pembeli tidak bisa mendanai tagihan baru |
| Lewat masa tenggang | Dinyatakan gagal bayar → jaminan disita, pembeli ditandai permanen |
| Pembeli membayar setelah default | Diterima sebagai pemulihan, mengurangi kerugian pool |
| Pendana menarik dana | Hanya dari kas yang sedang menganggur |

---

## 5. AI agent

Kini punya **dua agent**. Keduanya **punya wewenang, tetapi dibatasi kontrak**: tidak bisa memegang dana, dan hanya bisa bertindak dalam aturan yang ditegakkan on-chain.

### 5.1 Underwriter agent — analis kredit

**Tugas:** menentukan potongan yang adil saat supplier ingin mencairkan tagihan.

1. Membaca riwayat pembeli di blockchain: pembayaran tepat waktu, keterlambatan, jaminan, status verifikasi.
2. Menghitung risiko dan menetapkan potongan, misalnya *"1,4% karena jaminan penuh dan belum pernah telat"*.
3. **Menolak** memberi penawaran kalau ada pola mencurigakan (misalnya pembeli baru dengan tagihan besar atau pola mirip kolusi).
4. Menandatangani penawaran (EIP-712) dan **dibayar 0,02 tUSD8 on-chain** setiap pencairan.

**Batas:** harga harus dalam rentang kontrak (0,1%–15%), fee maks 0,10 tUSD8, penawaran kedaluwarsa dalam 5 menit, dan supplier tetap harus menyetujui harga. LLM (Claude) hanya menulis penjelasan dan analisis; **angka final dihitung kode dan dibatasi kontrak**.

### 5.2 Keeper agent — penagih otomatis

**Tugas:** memastikan setiap tagihan selesai tepat waktu tanpa ada yang menekan tombol.

1. **H-3 dan H-0:** mengirim pengingat ke pembeli.
2. **Jatuh tempo:** menjalankan **autopay** dari tanda tangan EIP-3009 yang sudah disiapkan pembeli.
3. **Lewat jatuh tempo:** menandai tagihan telat (`poke`) → pembeli diblokir dari pendanaan baru.
4. **Lewat masa tenggang:** menyatakan gagal bayar (`markDefault`) → jaminan disita untuk pool.

**Batas:** hanya bisa menjalankan aturan kontrak; tidak bisa mengubah penerima dana.

### 5.3 Status jujur agent

| Komponen | Status |
|---|---|
| Kerangka agent di kontrak (registri underwriter, batas harga, fee on-chain, fungsi `poke`/`markDefault` yang bisa dipanggil siapa saja) | ✅ Selesai |
| Underwriter versi awal (`/api/quote`, harga dari rumus + alasan) | ✅ Selesai, **belum memakai AI** |
| Underwriter agent dengan Claude (analisis + penjelasan, fallback ke rumus) | ⏳ M5 |
| Keeper agent otomatis (autopay, poke, default, pengingat) | ⏳ M6 |

> **Kalimat pitch:** *"Kini has two agents. One prices risk and gets paid on-chain for every analysis. The other collects payments and enforces defaults on its own. Neither can touch the money: the contract sets the limits."*

---

## 6. Keamanan & kontrol

**Invariant yang dijaga kontrak dan diuji** (unit, fuzz, invariant):
1. Saldo token pool = kas pendana + total jaminan + fee protokol (akuntansi tidak bocor).
2. Satu tagihan didanai paling banyak sekali; status hanya bergerak maju.
3. Exposure pembeli ≤ jaminan × rasio, dan ≤ batas konsentrasi pool.
4. Owner, underwriter, relayer, dan keeper **tidak bisa** memindahkan dana pendana atau jaminan pembeli.
5. Harga selalu dalam rentang yang diizinkan.
6. Pendana hanya bisa menarik dari kas yang menganggur.

**Ancaman utama dan penangkalnya**

| Ancaman | Penangkal |
|---|---|
| Kolusi pembeli–supplier (tagihan palsu lalu kabur) | Pembeli belum terverifikasi wajib jaminan 100% → curang selalu rugi |
| Membangun riwayat palsu dengan tagihan gratis | Riwayat hanya bertambah dari tagihan yang **didanai** (ada biayanya) |
| Double financing | Registri on-chain, status satu arah |
| Relayer mengubah harga/penerima | Supplier menandatangani harga; penerima selalu supplier tagihan itu |
| Underwriter terkompromi | Rentang harga keras, penawaran 5 menit, owner bisa mencabut underwriter |
| Prompt injection ke LLM | LLM hanya menulis penjelasan; harga & limit dihitung kode |
| Pendana baru "mencuri" imbal hasil | Nilai pool naik linear setiap detik (akrual) |
| Serangan inflasi share | *Virtual shares* |
| Owner jahat | Tidak ada fungsi owner untuk mengambil dana user; pause tidak memblokir penarikan |

**Kontrol yang ditonjolkan untuk juri:** least privilege (agent tanpa dana), batas harga & konsentrasi, penawaran kedaluwarsa, tanda tangan dengan deadline pendek, pause yang tidak memblokir exit, jejak audit lengkap (event + explorer), riwayat kredit publik.

---

## 7. Arsitektur & teknologi

```mermaid
flowchart LR
  subgraph Users["Pengguna (browser)"]
    S[Supplier]
    B[Pembeli]
    L[Pendana]
  end
  subgraph Backend["Backend (Next.js)"]
    REL[Relayer<br/>gasless]
    UW[Underwriter agent<br/>harga + penjelasan]
    KP[Keeper agent<br/>autopay, poke, default]
  end
  subgraph Aevum["QDay Aevum Testnet 44005"]
    POOL[KiniPool.sol]
    TUSD[tUSD8<br/>EIP-3009 / 2612]
  end
  S -- tanda tangan --> REL
  B -- tanda tangan --> REL
  L -- tanda tangan --> REL
  REL --> POOL
  S -- minta penawaran --> UW
  UW -- baca riwayat --> POOL
  UW -- penawaran bertanda tangan --> S
  KP --> POOL
  POOL <--> TUSD
```

| Lapisan | Teknologi |
|---|---|
| Smart contract | Solidity 0.8.24, **EVM Shanghai**, OpenZeppelin 5.1, Foundry (unit, fuzz, invariant, fork test) |
| Kontrak utama | `KiniPool.sol` (pool, jaminan, siklus tagihan, akrual) + `KiniTypes.sol` (format tanda tangan EIP-712) |
| Paket bersama | `@kini/core` — typed data, nonce, hitungan harga, ABI; hash TS dikunci sama dengan Solidity |
| Web | Next.js 16, React 19, wagmi + viem + RainbowKit (fork dari Aevum Starter Kit, MIT) |
| Gasless | Tanda tangan EIP-712 (aksi) dan **EIP-3009** (pembayaran tUSD8) + relayer |
| Agent | Underwriter (Next.js API + Claude via Anthropic SDK), keeper (cron) |
| Hosting | Vercel (web + cron) |

**Prinsip:** kontrak adalah sumber kebenaran; relayer dan agent hanya kemudahan; semua batas ditegakkan on-chain.

---

## 8. Kenapa Aevum

- **Stablecoin tUSD8 mendukung EIP-3009** → pengguna bisa membayar hanya dengan tanda tangan, tanpa token gas.
- **Post-quantum** → tagihan dan janji bayar adalah klaim keuangan berjangka (berbulan-bulan); keamanan tanda tangan jangka panjang relevan. Roadmap: tanda tangan hybrid ML-DSA untuk persetujuan tagihan (selaras QDay Phase 2).
- **Kategori kosong** di Aevum → Kini menjadi pendanaan tagihan pertama di QDay.
- **Mainnet QDay (Q1 2027)** dengan USD8 native + paymaster → pengalaman tanpa gas sepenuhnya.

**Gotcha Aevum yang sudah ditangani:** EVM Shanghai (tanpa TSTORE/MCOPY), `eth_getLogs` maks 1.000 blok, transaksi legacy, tanpa WebSocket, AA/4337 tidak didukung resmi.

---

## 9. Status pembangunan

| Milestone | Isi | Status |
|---|---|---|
| **M0** Setup | Repo dari Aevum Starter Kit, build & test baseline | ✅ |
| **M1** Kontrak | `KiniPool` + 48 unit test, 4 fuzz, 5 invariant (25.600 panggilan acak), fork test dengan tUSD8 asli | ✅ |
| **M2** Paket bersama | `@kini/core`, hash TypeScript terbukti identik dengan Solidity (9/9 test) | ✅ |
| **M3** Web | Layar Overview, Supplier, Buyer, Pool + akun demo satu klik; jalur bayar & default diuji di browser | ✅ |
| **M4** Gasless | Relayer dengan allowlist 10 aksi; seluruh alur diuji tanpa gas (saldo gas pengguna tidak berubah) | ✅ |
| **M5** Underwriter agent | Skor + penjelasan Claude, batas permintaan | ✅ |
| **M6** Keeper agent | Autopay, poke, default, pengingat otomatis | ✅ |
| **M7** Deploy Aevum | Deploy dengan parameter demo, ≥10 tx hash nyata | ⏳ |
| **M8** Polish | UX, README | ⏳ |

---

## 10. Rencana demo

Demo memakai **parameter demo** (tenor minimum 60 detik, masa tenggang 120 detik) agar jatuh tempo dan gagal bayar bisa dipertontonkan dalam hitungan menit. Akun: Lina (pendana), Acme Corp (pembeli), Studio Nara (supplier), Shady Co (pembeli yang gagal bayar).

| Waktu | Adegan |
|---|---|
| 0:00–0:30 | **Hook.** "Studio Nara menyelesaikan proyek 400 dolar. Klien setuju membayar — 60 hari lagi. Gaji tim jatuh tempo Jumat ini." |
| 0:30–1:00 | Lina menyetor ke pool (tanpa gas). Tunjukkan tx di explorer. |
| 1:00–1:40 | Acme menaruh jaminan; Studio mengirim tagihan; Acme menyetujui + mengaktifkan autopay. |
| 1:40–2:30 | **Momen wow.** Studio klik "Cairkan" → underwriter agent menjelaskan harganya → **394 tUSD8 masuk dalam ±2 detik**. |
| 2:30–3:10 | Jatuh tempo: **keeper agent** menagih otomatis tanpa ada yang klik. Imbal hasil Lina naik. |
| 3:10–4:00 | Shady Co tidak membayar → keeper menyatakan gagal bayar → jaminan disita, status publik "Defaulted". Supplier tetap menyimpan uangnya. |
| 4:00–4:40 | **Safety.** Coba danai tagihan yang sama dua kali → ditolak. Coba harga di luar batas → ditolak. Model bisnis & GTM. |

---

## 11. Model bisnis & go-to-market

- **Fee protokol:** 10% dari potongan setiap tagihan yang didanai (potongan 1,5% → protokol 0,15% dari nilai tagihan).
- **Fee underwriter:** kecil per analisis (0,02 tUSD8), membuka pasar operator underwriter.
- **Pasar awal:**
  1. Agensi, studio kreatif, dev shop yang menagih klien dengan termin 30–60 hari.
  2. Platform freelance & marketplace B2B sebagai distributor (satu integrasi = ribuan supplier).
  3. Pembeli korporat yang ingin membantu supplier tanpa membayar lebih awal.
- **Sisi pendana:** treasury DAO dan pemegang stablecoin yang mencari imbal hasil dari aktivitas riil.

> Hindari angka pasar tanpa sumber di pitch.

---

## 12. Kompetitor & diferensiasi

| Pemain | Apa | Beda dengan Kini |
|---|---|---|
| Taulia, C2FO (TradFi) | Reverse factoring untuk korporat | Tertutup, hanya supplier besar, settlement hari kerja |
| Huma Finance (PayFi) | Pendanaan receivables on-chain, institusional | Permissioned; Kini self-serve per tagihan, disetujui pembeli on-chain |
| Centrifuge, Credix, Goldfinch | Pool kredit RWA | Tingkat originator; Kini per tagihan, instan, anti double financing |
| PayMate (ETHGlobal Cannes 2026) | Pool kredit + agent analis | Kini: tagihan disetujui pembeli, jaminan pembeli, batas keras atas output agent |
| Mandinga (HackMoney 2026) | AI invoice factoring | Kini: harga deterministik + agent dibatasi kontrak |
| ~10 kontrak invoice di Aevum | Kirim tagihan & bayar | **Tidak ada yang mendanai tagihan** |

> Jangan klaim "yang pertama" secara global. Klaim aman: **"pendanaan tagihan pertama di QDay."**

**Kalimat diferensiasi:** *Factoring tradisional lambat dan rawan double financing. Kini membuat setiap tagihan yang disetujui pembeli menjadi klaim on-chain yang hanya bisa didanai sekali, dicairkan dalam detik, dihargai oleh agent yang dibatasi aturan kontrak, dan tercatat di chain post-quantum.*

---

## 13. Pemetaan ke kriteria juri

| Kriteria (poin) | Cara Kini mencetak poin |
|---|---|
| Inovasi (20) | Pendanaan tagihan pertama di Aevum; registri anti double financing; dua agent yang dibayar/bertindak on-chain tapi dibatasi kontrak; autopay EIP-3009 |
| UX (15) | Tiga peran jelas, satu klik "Cairkan", semua tanpa gas, penjelasan harga dalam bahasa sederhana |
| Teknis (15) | EIP-712 multi-aksi, EIP-3009 dengan nonce terikat aksi, akuntansi share + akrual linear, invariant test, Shanghai-safe |
| Utilitas (15) | Masalah kas UKM/freelancer yang universal; imbal hasil pendana dari aktivitas riil |
| Safety (15) | Rasio jaminan, batas konsentrasi & harga, penawaran kedaluwarsa, pause tanpa blok exit, audit trail |
| Demo (10) | Alur 3 peran + gagal bayar dalam hitungan menit, dengan link explorer |
| Dokumentasi (10) | README dengan diagram, env vars, alamat & tx hash, parameter demo, cara reproduksi |

---

## 14. Risiko & jawaban

| Pertanyaan / risiko | Jawaban |
|---|---|
| "Kalau pembeli harus jaminan 100%, kenapa tidak bayar di depan saja?" | Jaminan 100% hanya untuk pembeli baru (fase awal). Nilai utamanya ada pada pembeli terverifikasi dengan rasio 30–50%: termin 60 hari tetap, supplier dibayar hari ini. |
| Risiko kredit nyata tidak bisa dihapus on-chain | Kini membatasi dan membuat risiko transparan; penegakan hukum off-chain untuk pembeli terverifikasi. |
| "Sama dengan Huma/PayMate?" | Per tagihan, disetujui pembeli on-chain, anti double financing, agent dibatasi kontrak. |
| Demo jatuh tempo butuh waktu | Parameter demo: tenor 60 detik, masa tenggang 120 detik. |
| Agent dianggap "AI tempelan" | Keeper benar-benar otonom; underwriter dibayar on-chain dan bisa menolak penawaran mencurigakan. |

---

## 15. Perjalanan ide

1. **Saku** (pembayaran stablecoin offline dengan voucher, bond, watchtower) — dinilai terlalu kompleks untuk builder solo. Arsip: `../archive/saku/`, `../docs/offline-cash.md`.
2. Eksplorasi alternatif: Saku Lite, escrow & sengketa, crowdfunding, pool tabungan, Janji (deposit anti no-show), Patungan (bayar bareng), Aman (perlindungan pembeli).
3. Riset pemenang hackathon tingkat menengah (Arc di ETHGlobal Cannes & HackMoney 2026, Kaia, Hedera, PYUSD, Colosseum) dengan metode *Amati–Tiru–Modifikasi*. Pola yang menang: masalah sempit dan konkret, alur keuangan tradisional di rail stablecoin, pool dengan imbal hasil nyata.
4. **Kini dipilih**: menjawab keinginan "pool dengan imbal hasil nyata" (dari potongan tagihan, bukan dari protokol lain yang memang belum ada di Aevum), kategorinya kosong di Aevum, dan polanya terbukti menang.

---

## 16. Istilah

| Istilah | Arti |
|---|---|
| **Reverse factoring** | Pendanaan tagihan yang disetujui pembeli; supplier dibayar lebih awal oleh pendana |
| **Potongan (discount)** | Selisih antara nilai tagihan dan uang yang diterima supplier sekarang |
| **Jaminan (collateral)** | tUSD8 pembeli yang dikunci sebagai pengaman gagal bayar |
| **Exposure** | Total nilai tagihan pembeli yang sedang didanai dan belum lunas |
| **Masa tenggang (grace period)** | Waktu setelah jatuh tempo sebelum tagihan boleh dinyatakan gagal bayar |
| **Share LP** | Catatan kepemilikan pendana di pool; **bukan token**, tidak bisa dipindahtangankan |
| **Gasless** | Pengguna hanya menandatangani; relayer yang mengirim transaksi dan membayar gas |
| **EIP-712** | Standar tanda tangan data terstruktur (dipakai untuk aksi seperti menyetujui tagihan) |
| **EIP-3009** | Standar pembayaran token lewat tanda tangan (dipakai untuk setor, jaminan, dan bayar) |
| **Underwriter agent** | Agent yang menilai risiko dan memberi harga pencairan |
| **Keeper agent** | Agent yang menagih dan menegakkan aturan secara otomatis |
