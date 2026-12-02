# Kini — Get paid now

> Supplier mencairkan tagihan yang sudah disetujui pembeli **hari ini**, dari pool pendana, tanpa menunggu 30–90 hari.
> Dokumen ini adalah *baseline* untuk semua agent/engineer. Jika ada konflik dengan rules resmi DoraHacks, **rules resmi menang**.

- Status: **Spesifikasi v1 (2026-11-27)**, menggantikan konsep Saku (offline cash). Arsip Saku: `../archive/saku/` dan `../docs/offline-cash.md`.
- Target: **Juara 1 Aevum Builder Challenge #1** (QDay, DoraHacks). Builder solo full-stack. Pasar global.
- **Nama: Kini** (bahasa Indonesia, "sekarang"; dibaca *KEE-nee*). Tagline: *"Get paid kini."* Merek dagang & domain belum dicek.
- Identifier teknis: kontrak `KiniPool`, domain EIP-712 `"KiniPool"` versi `"1"`, paket `kini-core`.

---

## Daftar isi

1. [Konteks hackathon](#1-konteks-hackathon)
2. [Problem](#2-problem)
3. [Solusi](#3-solusi)
4. [Prior art & diferensiasi](#4-prior-art--diferensiasi)
5. [Peran & istilah](#5-peran--istilah)
6. [Alur user](#6-alur-user)
7. [Arsitektur](#7-arsitektur)
8. [Spesifikasi smart contract](#8-spesifikasi-smart-contract)
9. [Komponen off-chain](#9-komponen-off-chain)
10. [Threat model](#10-threat-model)
11. [UX & layar](#11-ux--layar)
12. [Pemetaan ke kriteria juri](#12-pemetaan-ke-kriteria-juri)
13. [Skrip demo](#13-skrip-demo)
14. [Model bisnis & GTM](#14-model-bisnis--gtm)
15. [Tech stack & catatan Aevum](#15-tech-stack--catatan-aevum)
16. [Struktur repo & env](#16-struktur-repo--env)
17. [Milestone](#17-milestone)
18. [Testing](#18-testing)
19. [Deliverable](#19-deliverable)
20. [Risiko, keputusan terbuka, roadmap](#20-risiko-keputusan-terbuka-roadmap)
21. [Aturan kerja agent implementer](#21-aturan-kerja-agent-implementer)
22. [Referensi](#22-referensi)

---

## 1. Konteks hackathon

| Item | Nilai |
|---|---|
| Event | Aevum Builder Challenge #1 — https://dorahacks.io/hackathon/qday/detail |
| Penyelenggara | QDay (PQA Labs), post-quantum EVM L2 di atas Abelian, Polygon CDK |
| Hadiah | $800 / $500 / $200 USDT + fast-track QDay mainnet builder program |
| Deadline | **2026-12-11 08:00 UTC** (firm) |
| Demo Day | 2026-12-15 06:00 UTC — top 5 presentasi **live** 3–5 menit |
| Wajib | Repo publik (MIT), integrasi Aevum, live demo, dokumentasi (problem, arsitektur, workflow, tech) |
| Larangan | Settlement wajib di **Aevum testnet**; core build 16 Nov–11 Des; **tidak ada token baru** |
| Track utama | **Invoice** (dengan diferensiasi: pendanaan, bukan sekadar penagihan) |

**Bobot penilaian:** Inovasi 20 · UX 15 · Teknis & integrasi 15 · Utilitas 15 · Safety & controls 15 · Demo 10 · Dokumentasi 10.

**Lanskap kompetitor (snapshot explorer 2026-11-27):** ~10 kontrak invoice di Aevum, semuanya *kirim tagihan & bayar*. **Belum ada yang mendanai tagihan** (factoring/SCF), dan belum ada protokol lending/yield. → ruang kosong.

**Validasi dari hackathon lain (2026):** PayMate (pool kredit + agent analis, menang track Arc di ETHGlobal Cannes), Mandinga (AI invoice factoring) dan ACN (pengganti letter of credit) disorot di HackMoney 2026. Juri Arc mencatat tren "alur keuangan tradisional di rail stablecoin".

---

## 2. Problem

**UKM & freelancer menunggu 30–90 hari untuk dibayar, padahal pekerjaan sudah selesai.** Biaya gaji, sewa, dan bahan baku jatuh tempo lebih dulu. Akibatnya kas habis walau bisnisnya untung; keterlambatan pembayaran sering disebut sebagai salah satu penyebab utama kegagalan UKM (cek sumber sebelum pitch, mis. laporan Komisi Eropa tentang late payment).

**Solusi yang ada tidak menjangkau mereka:**
- **Factoring bank**: berminggu-minggu, banyak dokumen, minimum nilai tinggi; UKM kecil dan freelancer lintas negara biasanya ditolak.
- **Supply chain finance** (reverse factoring) hanya tersedia untuk supplier perusahaan besar lewat platform tertutup.
- **Penipuan double financing**: tagihan yang sama dijual ke dua pendana. Ini masalah klasik industri factoring karena tidak ada registri tagihan bersama.

**Problem statement (pitch):**
> "Supplier sudah menyelesaikan pekerjaan, pembeli sudah setuju membayar — tapi uangnya baru datang dua bulan lagi. Kini menjembatani dua bulan itu dalam hitungan detik."

---

## 3. Solusi

**Kini** adalah pool pendanaan tagihan (*reverse factoring*) di Aevum:

1. **Pendana** menyetor tUSD8 ke `KiniPool`.
2. **Pembeli** menaruh **jaminan** (collateral tUSD8) dan mendapat limit kredit.
3. **Supplier** membuat tagihan ke pembeli; **pembeli menyetujui** on-chain → tagihan menjadi **janji bayar yang tidak bisa dibatalkan**.
4. **Agent underwriter** menilai risiko pembeli dan menandatangani **penawaran potongan** (mis. 1,5%).
5. **Supplier klik "Cairkan"** → pool langsung membayar nilai tagihan dikurangi potongan.
6. Saat jatuh tempo, **pembeli membayar** ke pool (bisa otomatis lewat *autopay*). Pendana mendapat selisihnya.
7. Jika pembeli **gagal bayar**, jaminannya disita untuk pool dan statusnya tercatat publik. Supplier tetap aman (*non-recourse*).

**Jaminan yang bisa diklaim dengan jujur:**
- Satu tagihan **hanya bisa didanai sekali** (registri on-chain) → double financing mustahil.
- Supplier menerima dana **dalam satu transaksi**, tanpa gas.
- Kerugian pendana per pembeli dibatasi oleh **jaminan + batas konsentrasi**; limit tanpa jaminan penuh hanya untuk pembeli terverifikasi.
- Agent **tidak pernah** memegang dana; harga yang ia tawarkan dibatasi aturan keras di kontrak.

---

## 4. Prior art & diferensiasi

| Prior art | Apa | Beda dengan Kini |
|---|---|---|
| Taulia, C2FO, Greensill (TradFi SCF) | Reverse factoring / dynamic discounting untuk korporasi | Tertutup, hanya supplier perusahaan besar, settlement hari kerja |
| Huma Finance (PayFi) | Pendanaan receivables on-chain, institusional | Permissioned & berbasis originator; Kini self-serve per tagihan, disetujui pembeli on-chain |
| Centrifuge, Credix, Goldfinch | Pool kredit RWA / pasar berkembang | Pool tingkat originator; Kini per tagihan, instan, dengan registri anti-double-financing |
| PayMate (ETHGlobal Cannes 2026) | Pool kredit untuk payment provider + agent analis | Kini: tagihan disetujui pembeli, jaminan pembeli, batas keras kontrak atas output agent |
| Mandinga (HackMoney 2026) | AI invoice factoring | Kini: underwriting deterministik + agent hanya menetapkan harga dalam batas |

**Kalimat diferensiasi:**
> "Factoring tradisional lambat dan rawan double financing. Kini membuat setiap tagihan yang disetujui pembeli menjadi klaim on-chain yang hanya bisa didanai sekali, dicairkan dalam detik, dihargai oleh agent yang dibatasi aturan kontrak, dan tercatat di chain post-quantum — cocok untuk klaim keuangan berjangka."

Jangan klaim "yang pertama" secara global. Klaim aman: *"pendanaan tagihan pertama di QDay."*

---

## 5. Peran & istilah

| Istilah | Definisi |
|---|---|
| **Supplier** | Penerbit tagihan; penerima dana pencairan |
| **Buyer (pembeli)** | Pihak yang berutang; menyetujui tagihan dan membayar saat jatuh tempo |
| **LP (pendana)** | Penyetor tUSD8 ke pool; memegang *share* internal yang **tidak bisa ditransfer** (bukan token) |
| **Invoice** | Tagihan on-chain: supplier, buyer, `faceAmount`, `dueDate`, `refHash` (hash dokumen off-chain) |
| **Approval** | Tanda tangan buyer yang menjadikan invoice janji bayar tak dapat dibatalkan |
| **Quote** | Penawaran EIP-712 dari underwriter: `discountBps`, `quoteFee`, `validUntil` untuk satu invoice |
| **Advance** | Uang yang diterima supplier = `face − discount − quoteFee` |
| **Collateral** | Jaminan tUSD8 buyer di kontrak |
| **Exposure** | Σ `faceAmount` invoice buyer yang sedang didanai dan belum lunas |
| **Collateral ratio** | Jaminan minimum relatif terhadap exposure; 100% untuk buyer belum terverifikasi |
| **Verified buyer** | Buyer yang diberi atestasi oleh *attester* (KYB, roadmap: identitas on-chain) |
| **Grace period** | Masa tenggang setelah jatuh tempo sebelum invoice boleh dinyatakan default |
| **Underwriter agent** | Layanan off-chain yang menilai risiko dan menandatangani Quote |
| **Keeper agent** | Layanan off-chain yang menjalankan autopay, pengingat, `poke`, dan `markDefault` |

**Invariant utama (wajib dijaga kode & test):**
1. `token.balanceOf(pool) == cash + Σ collateral + protocolFeesAccrued` (akuntansi tidak bocor).
2. Satu invoice didanai **paling banyak sekali**; status hanya bergerak maju (`Created → Approved → Financed → Repaid | Defaulted`, atau `Created → Cancelled`, `Approved → Repaid` untuk yang tidak didanai).
3. Saat pendanaan: `exposure(buyer) × collateralRatio(buyer) ≤ collateral(buyer) × 10000` dan `exposure(buyer) ≤ maxBuyerExposureBps × totalAssets`.
4. Owner, underwriter, relayer, dan keeper **tidak bisa** memindahkan cash LP atau collateral buyer selain lewat aturan kontrak.
5. `discountBps ∈ [minDiscountBps, maxDiscountBps]` dan `quoteFee ≤ maxQuoteFee` untuk setiap pendanaan.
6. LP hanya bisa menarik dari `cash` (dana yang tidak sedang disalurkan).

---

## 6. Alur user

### 6.1 Intinya

1. **Pendana** menyetor tUSD8 ke pool.
2. **Pembeli** menaruh jaminan, lalu mendapat limit kredit (awalnya sama dengan jaminan).
3. **Supplier** mengirim tagihan ke **pembeli** (misal 400, jatuh tempo 60 hari).
4. **Pembeli** menyetujui tagihan → janji bayar sah.
5. **Supplier** klik "Cairkan" → **pool** langsung membayar 394 ke supplier (potongan 1,5%).
6. Hari ke-60, **pembeli** membayar 400 ke **pool**.
7. **Pendana** mendapat untung 6 dari selisihnya.
8. Kalau **pembeli** gagal bayar → jaminannya disita untuk **pool**; supplier tetap aman.

### 6.2 Cabang penting

| Kejadian | Hasil |
|---|---|
| Supplier memilih tidak mencairkan | Buyer membayar ke kontrak saat jatuh tempo → diteruskan penuh ke supplier, tanpa biaya |
| Supplier membatalkan sebelum disetujui/didanai | Status `Cancelled` |
| Buyer telat (dalam grace) | Denda harian kecil masuk pool; buyer tidak bisa mendanai invoice baru selama ada yang telat |
| Lewat grace | Siapa saja (keeper) memanggil `markDefault` → collateral disita sebesar utang; buyer ditandai default permanen |
| Buyer membayar setelah default | Diterima sebagai *recovery* → kerugian pool berkurang |
| LP menarik dana | Hanya dari cash yang menganggur; UI menampilkan jumlah yang bisa ditarik |

---

## 7. Arsitektur

```mermaid
flowchart LR
  subgraph Users["Pengguna (browser, wallet)"]
    S[Supplier]
    B[Buyer]
    L[LP / Pendana]
  end
  subgraph Backend["Backend (Next.js API + worker)"]
    REL[Relayer<br/>gasless tx]
    UW[Underwriter agent<br/>skor + Quote EIP-712]
    KP[Keeper agent<br/>autopay, poke, default]
  end
  subgraph Aevum["QDay Aevum Testnet (44005)"]
    POOL[KiniPool.sol]
    TUSD[tUSD8<br/>EIP-3009 / 2612]
  end
  S -- create / finance (sig) --> REL
  B -- approve (sig), collateral & repay (EIP-3009) --> REL
  L -- deposit (EIP-3009) / withdraw (sig) --> REL
  REL --> POOL
  S -- minta quote --> UW
  UW -- baca riwayat on-chain --> POOL
  UW -- Quote + sig --> S
  KP -- autopay / poke / markDefault --> POOL
  POOL <--> TUSD
```

**Prinsip:**
- **Kontrak = sumber kebenaran.** Relayer, underwriter, keeper hanya kemudahan; semua batas ditegakkan on-chain.
- **Gasless untuk semua peran.** Setoran via EIP-3009 `receiveWithAuthorization`; aksi lain via tanda tangan EIP-712 + relayer.
- **Agent dibatasi.** Underwriter hanya bisa menetapkan harga dalam rentang; limit kredit ditentukan aturan deterministik kontrak.
- **Tanpa ERC-4337** (tidak didukung resmi untuk challenge ini).

---

## 8. Spesifikasi smart contract

Solidity `0.8.24`, **`evm_version = "shanghai"`**, OpenZeppelin 5.1 (tanpa varian `*Transient`). Lisensi MIT. Satu kontrak utama `KiniPool.sol` + library typed data `KiniTypes.sol`.

### 8.1 Parameter

| Nama | Default produksi | Default demo | Batas yang ditegakkan |
|---|---|---|---|
| `token` | tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` | sama | immutable |
| `minTenor` | 1 hari | 60 detik | immutable |
| `maxTenor` | 120 hari | 120 hari | immutable |
| `gracePeriod` | 7 hari | 120 detik | immutable |
| `minDiscountBps` / `maxDiscountBps` | 10 / 1500 | sama | owner, `max ≤ 2500` |
| `maxQuoteFee` | 0,10 tUSD8 | sama | owner, `≤ 1 tUSD8` |
| `protocolFeeBps` (porsi dari potongan) | 1000 (10%) | sama | owner, `≤ 3000` |
| `lateFeeBpsPerDay` | 10 (0,1%/hari) | sama | owner, `≤ 50` |
| `maxBuyerExposureBps` (dari totalAssets) | 2000 (20%) | 5000 | owner, `≤ 5000` |
| `collateralRatioBps` per tier | unverified 10000; verified 5000; verified + riwayat ≥ `tierVolume` 3000 | sama | owner, `≥ 2000`, unverified selalu 10000 |
| `tierVolume` | 10.000 tUSD8 lunas tepat waktu | 50 tUSD8 | owner |

> Parameter "demo" dipakai saat deploy testnet agar alur jatuh tempo & default bisa dipertontonkan dalam hitungan menit. Nilai ini ditulis jelas di README.

### 8.2 Storage

```solidity
enum Status { None, Created, Approved, Financed, Repaid, Defaulted, Cancelled }

struct Invoice {
    address supplier;
    address buyer;
    uint128 faceAmount;
    uint64  dueDate;
    Status  status;
    bytes32 refHash;        // hash dokumen tagihan (PDF/JSON) off-chain; tidak ada PII on-chain
    // diisi saat didanai
    uint128 advance;        // dibayar ke supplier
    uint128 lpIncome;       // (discount − protocolFee), diakru linear ke LP
    uint64  financedAt;
    uint16  discountBps;
    // diisi saat selesai
    uint128 repaidAmount;
    uint64  closedAt;
}

struct Buyer {
    uint128 collateral;
    uint128 exposure;          // Σ faceAmount invoice Financed
    uint128 onTimeVolume;      // Σ faceAmount invoice didanai yang lunas ≤ dueDate
    uint32  lateCount;
    uint32  overdueCount;      // invoice Financed yang sudah lewat dueDate dan belum lunas
    bool    verified;
    bool    defaulted;
}

// LP
uint256 public totalShares;
mapping(address lp => uint256) public sharesOf;
uint256 public cash;                    // tUSD8 menganggur milik LP
uint256 public outstandingPrincipal;    // Σ (advance + quoteFee) invoice Financed
// akrual linear (lihat 8.5)
uint256 internal accruingRate;          // Σ lpIncome_i / tenor_i, skala 1e18
uint256 internal accruingRateTime;      // Σ rate_i × financedAt_i
uint256 internal maturedIncome;         // income invoice yang sudah melewati dueDate (sudah di-poke)
uint256 public protocolFeesAccrued;     // milik treasury
```

### 8.3 EIP-712

Domain: `name = "KiniPool"`, `version = "1"`, `chainId = 44005` (dinamis, fork = 440050), `verifyingContract = pool`.

```text
CreateInvoice(address supplier,address buyer,uint128 faceAmount,uint64 dueDate,bytes32 refHash,uint256 nonce,uint256 deadline)
ApproveInvoice(address buyer,uint256 invoiceId,uint256 nonce,uint256 deadline)
FinanceInvoice(address supplier,uint256 invoiceId,uint16 discountBps,uint128 quoteFee,uint256 nonce,uint256 deadline)
Quote(uint256 invoiceId,uint16 discountBps,uint128 quoteFee,address feeRecipient,uint64 validUntil)
WithdrawShares(address lp,uint256 shares,address to,uint256 nonce,uint256 deadline)
WithdrawCollateral(address buyer,uint256 amount,address to,uint256 nonce,uint256 deadline)
```

- `FinanceInvoice` ditandatangani **supplier** dan menyebut `discountBps`/`quoteFee` yang ia setujui → relayer tidak bisa mendanai dengan harga lain.
- `Quote` ditandatangani **underwriter** terdaftar.
- Nonce per akun (`nonces[account]`) + `deadline` untuk semua tanda tangan owner aksi.
- Nonce EIP-3009 diikat ke aksi (pola `Checkout.authorizationNonce`): `keccak256(abi.encode(address(this), "repay", invoiceId))`, `keccak256(abi.encode(address(this), "deposit", from, salt))`, dst. → relayer tidak bisa memakai tanda tangan untuk aksi lain.

### 8.4 Fungsi

**LP**
```solidity
// struct Authorization { uint256 validAfter; uint256 validBefore; uint8 v; bytes32 r; bytes32 s; }  — field EIP-3009 selain from/to/value/nonce
function deposit(uint256 amount) external returns (uint256 shares);
function depositWithAuthorization(address from, uint256 amount, bytes32 salt, Authorization calldata auth) external returns (uint256 shares);
function withdraw(uint256 shares, address to) external returns (uint256 amount);       // revert InsufficientLiquidity jika > cash
function withdrawWithSig(WithdrawShares calldata p, bytes calldata sig) external returns (uint256 amount);
```

**Buyer**
```solidity
function depositCollateral(uint256 amount) external;
function depositCollateralWithAuthorization(address from, uint256 amount, bytes32 salt, Authorization calldata auth) external;
function withdrawCollateral(uint256 amount, address to) external;   // sisa collateral harus tetap memenuhi rasio exposure
function withdrawCollateralWithSig(WithdrawCollateral calldata p, bytes calldata sig) external;
function approveInvoice(uint256 id) external;
function approveInvoiceWithSig(uint256 id, uint256 deadline, bytes calldata buyerSig) external;
function repay(uint256 id) external;                                 // dari allowance buyer (atau siapa saja atas nama buyer)
function repayWithAuthorization(uint256 id, address from, uint256 amount, Authorization calldata auth) external;   // dipakai autopay keeper
function setAutopay(uint256 id, Authorization calldata auth) external;   // simpan mandat autopay buyer (sig diverifikasi on-chain; lihat DECISIONS 2026-12-02)
function autopayOf(uint256 id) external view returns (Authorization memory);
```

**Supplier**
```solidity
function createInvoice(address buyer, uint128 faceAmount, uint64 dueDate, bytes32 refHash) external returns (uint256 id);
function createInvoiceWithSig(CreateInvoice calldata p, bytes calldata supplierSig) external returns (uint256 id);
function cancelInvoice(uint256 id) external;                         // hanya Created/Approved yang belum didanai
function financeInvoice(uint256 id, Quote calldata q, bytes calldata quoteSig) external returns (uint256 advance);
function financeInvoiceWithSig(FinanceInvoice calldata p, bytes calldata supplierSig,
                               Quote calldata q, bytes calldata quoteSig) external returns (uint256 advance);
```

**Siapa saja (keeper)**
```solidity
function poke(uint256 id) external;          // setelah dueDate: pindahkan income invoice dari akrual ke matured
function markDefault(uint256 id) external;   // setelah dueDate + gracePeriod
```

**Owner / attester (Ownable2Step)**
```solidity
function setUnderwriter(address uw, bool allowed) external;
function setAttester(address a, bool allowed) external;
function setParams(...) external;            // hanya dalam batas §8.1
function pauseFinancing(bool paused) external; // hanya menghentikan financeInvoice & deposit LP baru
function claimProtocolFees(address to) external;
// attester:
function setVerified(address buyer, bool verified) external;
```

### 8.5 Algoritma normatif

**`financeInvoice`**
```text
1. inv.status == Approved; !paused; now + minTenor ≤ inv.dueDate ≤ now + maxTenor
2. Quote: signer ∈ underwriters; q.invoiceId == id; now ≤ q.validUntil;
   minDiscountBps ≤ q.discountBps ≤ maxDiscountBps; q.quoteFee ≤ maxQuoteFee
   (versi WithSig: p.discountBps == q.discountBps && p.quoteFee == q.quoteFee)
3. msg.sender == inv.supplier (atau sig supplier valid)
4. b = buyers[inv.buyer]; !b.defaulted; b.overdueCount == 0
5. newExposure = b.exposure + face
   require newExposure × ratioBps(b) ≤ b.collateral × 10000            → InsufficientCollateral
   require newExposure ≤ maxBuyerExposureBps × totalAssets() / 10000   → ConcentrationLimit
6. discount = face × discountBps / 10000; protocolFee = discount × protocolFeeBps / 10000
   advance = face − discount − quoteFee; lpIncome = discount − protocolFee
   require cash ≥ advance + quoteFee                                   → InsufficientLiquidity
7. Effects: status = Financed; simpan advance, lpIncome, financedAt, discountBps;
   b.exposure = newExposure; cash −= advance + quoteFee; outstandingPrincipal += advance + quoteFee;
   protocolFee dicatat saat pelunasan (kasnya baru ada saat buyer membayar);
   akrual: rate = lpIncome × 1e18 / (dueDate − now); accruingRate += rate; accruingRateTime += rate × now
8. Interactions: transfer advance → supplier; transfer quoteFee → q.feeRecipient
9. emit InvoiceFinanced(id, supplier, buyer, face, advance, discountBps, quoteFee, signer)
```
> Catatan: principal yang harus kembali ke LP = `advance + quoteFee`; income LP = `lpIncome`; protokol = `protocolFee`. Jumlahnya = `face`.

**`totalAssets()`** (NAV pool untuk harga share)
```text
accrued = accruingRate × now − accruingRateTime        (dibagi 1e18)
totalAssets = cash + outstandingPrincipal + maturedIncome + accrued
```
- `poke(id)` setelah dueDate: keluarkan rate invoice dari akrual, tambahkan `lpIncome` ke `maturedIncome`, `overdueCount++` jika belum lunas. Keeper memanggilnya; NAV yang terlambat di-poke hanya sedikit lebih tinggi dan terbatas oleh grace period.
- Share: `deposit` → `shares = amount × totalShares / totalAssets` (pertama 1:1, plus *virtual shares* untuk mencegah serangan inflasi share). `withdraw` → `amount = shares × totalAssets / totalShares`, wajib `≤ cash`.

**`repay(id)`** (status Financed, Approved, atau Defaulted)
```text
owed = face + lateFee, lateFee = face × lateFeeBpsPerDay × ceil((now − dueDate)/1 day) / 10000 jika now > dueDate (maks 10% face)
- Approved (tidak didanai): tarik face dari buyer → teruskan ke supplier; status Repaid
- Financed: tarik owed; keluarkan dari akrual (atau dari matured); cash += advance + quoteFee + lpIncome + lateFee;
  protocolFeesAccrued += protocolFee; outstandingPrincipal −= advance + quoteFee;
  b.exposure −= face; jika now ≤ dueDate → b.onTimeVolume += face, else b.lateCount++, b.overdueCount−− (jika di-poke)
- Defaulted: recovery → cash += min(dibayar, sisa kerugian), sisanya (jika ada) ke treasury
emit InvoiceRepaid(id, payer, amount, late)
```

**`markDefault(id)`**
```text
1. status == Financed && now > dueDate + gracePeriod
2. owed = face + lateFee(max); seized = min(b.collateral, owed)
3. b.collateral −= seized; b.exposure −= face; b.defaulted = true; status = Defaulted
4. LP: keluarkan income dari akrual/matured; outstandingPrincipal −= advance + quoteFee;
   cash += seized; kerugian = (advance + quoteFee + lpIncome) − seized (jika positif) — otomatis menurunkan NAV
5. emit InvoiceDefaulted(id, buyer, seized, loss)
```

**`withdrawCollateral`**: setelah penarikan, `b.exposure × ratioBps(b) ≤ (b.collateral − amount) × 10000`. Buyer default boleh menarik sisa collateral hanya setelah `exposure == 0`.

### 8.6 Events

```solidity
event Deposited(address indexed lp, uint256 amount, uint256 shares);
event Withdrawn(address indexed lp, address to, uint256 amount, uint256 shares);
event CollateralChanged(address indexed buyer, uint256 collateral);
event InvoiceCreated(uint256 indexed id, address indexed supplier, address indexed buyer, uint256 face, uint64 dueDate, bytes32 refHash);
event InvoiceApproved(uint256 indexed id, address indexed buyer);
event InvoiceCancelled(uint256 indexed id);
event InvoiceFinanced(uint256 indexed id, address indexed supplier, address indexed buyer, uint256 face,
                      uint256 advance, uint16 discountBps, uint256 quoteFee, address underwriter);
event InvoiceRepaid(uint256 indexed id, address indexed payer, uint256 amount, bool late);
event InvoiceDefaulted(uint256 indexed id, address indexed buyer, uint256 seized, uint256 loss);
event BuyerVerified(address indexed buyer, bool verified, address attester);
event ParamsUpdated();
event FinancingPaused(bool paused);
```

### 8.7 Custom errors

`ZeroAmount, ZeroAddress, BadStatus, NotSupplier, NotBuyer, BadTenor, QuoteExpired, BadQuote, UnknownUnderwriter, PriceMismatch, InsufficientCollateral, ConcentrationLimit, InsufficientLiquidity, BuyerDefaulted, BuyerOverdue, NotYetDue, GraceNotOver, SigExpired, BadSignature, Paused, ParamOutOfRange`.

### 8.8 View helpers

`invoiceOf(id)`, `buyerOf(addr)`, `creditLimit(buyer)` (= collateral × 10000 / ratioBps), `availableCredit(buyer)`, `totalAssets()`, `sharePrice()`, `maxWithdraw(lp)`, `amountOwed(id)`, `domainSeparator()`, `hashQuote(q)`, `hashFinance(p)`.

### 8.9 Checklist keamanan kontrak

- `SafeERC20`, checks-effects-interactions, `ReentrancyGuard` (non-transient) di semua fungsi yang mentransfer.
- Tidak upgradeable, tanpa `delegatecall`. `Ownable2Step`.
- `ECDSA.recover` OZ; semua tanda tangan punya nonce + deadline; Quote punya `validUntil`.
- Virtual shares/offset untuk mencegah *inflation attack* pada deposit LP pertama.
- Owner tidak punya fungsi untuk menarik cash LP atau collateral. `claimProtocolFees` hanya mengambil `protocolFeesAccrued`.
- Pause hanya menghentikan aliran risiko baru (finance & deposit); **tidak pernah** memblokir repay, withdraw, atau markDefault.

---

## 9. Komponen off-chain

| Komponen | Teknologi | Tanggung jawab | Batas |
|---|---|---|---|
| **Web app** | Next.js (starter kit), wagmi + viem + RainbowKit | Layar Supplier, Buyer, Pool, detail invoice, Docs | Semua tanda tangan dibuat di wallet user |
| **Relayer** | Next.js route `/api/relay/*`, viem, **legacy tx** | Submit aksi gasless | Hanya fungsi `KiniPool` yang di-allowlist; simulate dulu; rate limit; saldo tQDAY kecil |
| **Underwriter agent** | Route `/api/quote/:id` + Claude (Anthropic SDK, model terbaru) | (1) skor deterministik dari riwayat on-chain buyer (onTimeVolume, lateCount, defaulted, umur akun, exposure); (2) harga = kurva dasar per tenor + premi risiko; (3) penjelasan bahasa sederhana oleh LLM; (4) tanda tangan Quote | **Key underwriter terpisah**; LLM tidak memegang key, hanya menulis penjelasan; harga final dihitung kode & dibatasi kontrak; fitur LLM mati jika `ANTHROPIC_API_KEY` kosong |
| **Keeper agent** | Vercel Cron / worker, poll log via `getLogsChunked` | Autopay (eksekusi `repayWithAuthorization` pra-tanda-tangan buyer saat jatuh tempo), pengingat H-3/H-0, `poke`, `markDefault` | Deterministik; tidak bisa mengubah penerima dana |
| **Indexer ringan** | Poll event per 1.000 blok sejak deploy block | Feed aktivitas, dashboard pool, riwayat kredit buyer | Simpan deploy block di env |

**Autopay:** saat menyetujui invoice, buyer boleh sekaligus menandatangani EIP-3009 `ReceiveWithAuthorization` senilai `face` dengan `validAfter = dueDate − 1 hari`, `validBefore = dueDate + 1`, nonce terikat invoice. Keeper mengeksekusinya saat jatuh tempo. Autopay hanya berlaku untuk pembayaran tepat waktu, karena kontrak mewajibkan `amount == amountOwed(id)` dan setelah jatuh tempo jumlahnya bertambah denda. Gagal (saldo kurang) → keeper mengirim pengingat; buyer membayar manual dengan denda.

**Peran "agentic" untuk pitch:** underwriter = *autonomous credit analyst* yang dibayar per analisis (`quoteFee` on-chain ke alamatnya); keeper = *autonomous collections agent*. Keduanya dibatasi aturan kontrak.

---

## 10. Threat model

| # | Ancaman | Dampak | Kontrol |
|---|---|---|---|
| T1 | Kolusi buyer–supplier (tagihan palsu lalu gagal bayar) | LP rugi | Buyer belum terverifikasi: rasio jaminan 100% → penipuan tidak untung; verified: rasio ≥ 30% + atestasi KYB (jalur hukum off-chain) + batas konsentrasi |
| T2 | Membangun riwayat palsu dengan invoice yang tidak didanai | Limit naik tanpa biaya | Hanya invoice **yang didanai** (membayar potongan) yang menambah `onTimeVolume`; tier hanya untuk verified |
| T3 | Double financing | LP rugi | Registri on-chain; status hanya maju; satu invoice satu kali `Financed` |
| T4 | Relayer mendanai dengan harga lain / ke penerima lain | Supplier rugi | `FinanceInvoice` ditandatangani supplier dengan harga; penerima selalu `inv.supplier` |
| T5 | Underwriter terkompromi memberi potongan ekstrem | LP/supplier rugi | Rentang `minDiscount–maxDiscount`, `maxQuoteFee`, quote berumur pendek, supplier tetap harus menyetujui harga; owner bisa mencabut underwriter |
| T6 | Prompt injection ke agent (lewat `refHash`/memo) | Penilaian bias | LLM hanya menulis penjelasan; harga & limit dihitung kode |
| T7 | Inflation attack pada share LP pertama | LP kedua rugi | Virtual shares + deposit awal oleh deployer |
| T8 | Sniping yield (deposit tepat sebelum pelunasan) | Mencuri income LP lama | Akrual linear `totalAssets` |
| T9 | Bank run LP | LP terakhir tidak bisa tarik | Withdraw hanya dari cash; UI jujur menampilkan likuiditas; roadmap: antrean penarikan |
| T10 | Buyer menarik collateral sebelum jatuh tempo | LP tanpa jaminan | `withdrawCollateral` menjaga rasio terhadap exposure |
| T11 | Replay tanda tangan | Aksi ganda | Nonce + deadline per akun; nonce EIP-3009 terikat aksi |
| T12 | Owner jahat | Dana dicuri | Tidak ada fungsi owner untuk dana user; parameter dibatasi; pause tidak memblokir exit |
| T13 | Privasi tagihan | Data bisnis bocor | On-chain hanya `refHash`; dokumen tagihan disimpan off-chain oleh supplier/buyer |

**Kontrol yang ditonjolkan untuk juri (Safety 15):** least privilege (agent tanpa dana), batas harga & konsentrasi, quote kedaluwarsa, autopay yang bisa dibatalkan (buyer cukup memindahkan saldo / roadmap: `cancelAuthorization`), pause tanpa memblokir exit, audit trail lengkap (event + explorer), riwayat kredit publik.

---

## 11. UX & layar

| Layar | Isi kunci |
|---|---|
| **Beranda** | Pilih peran: *Saya supplier* / *Saya pembeli* / *Saya pendana*; statistik pool |
| **Supplier** | Buat tagihan (buyer, nominal, jatuh tempo, upload dokumen → hash); daftar tagihan; tombol **Cairkan** dengan kartu penawaran: "Terima 394,00 sekarang (potongan 1,5%)" + penjelasan agent |
| **Buyer** | Jaminan & limit (bar), tagihan menunggu persetujuan, tagihan berjalan + countdown, toggle **Autopay**, riwayat kredit |
| **Pool (LP)** | Setor/tarik, nilai share, imbal hasil teralisasi & terakru, utilisasi, daftar invoice yang didanai, kerugian |
| **Detail invoice** | Timeline status dengan tx hash + link explorer setiap langkah |
| **Docs** | Diagram, alamat kontrak, parameter demo |

Pedoman: angka besar, status jelas (Menunggu persetujuan / Siap dicairkan / Didanai / Lunas / Telat / Default), error dengan solusi, tidak ada istilah kripto di layar supplier kecuali saat diperlukan.

---

## 12. Pemetaan ke kriteria juri

| Kriteria (poin) | Bagaimana Kini mencetak poin |
|---|---|
| Inovasi (20) | Pendanaan tagihan pertama di Aevum; registri anti-double-financing; agent underwriter yang dibayar on-chain tapi dibatasi kontrak; autopay EIP-3009 |
| UX (15) | Tiga peran, satu klik "Cairkan", semua gasless, penjelasan harga dalam bahasa sederhana |
| Teknis (15) | EIP-712 multi-aksi, EIP-3009 dengan nonce terikat aksi, akuntansi share dengan akrual linear, invariant tests, Shanghai-safe |
| Utilitas (15) | Masalah kas UKM/freelancer yang universal; imbal hasil LP yang nyata dari potongan tagihan |
| Safety (15) | Rasio jaminan, batas konsentrasi & harga, quote expiry, pause tanpa blok exit, audit trail |
| Demo (10) | Alur lengkap 3 peran + skenario default dalam hitungan menit (parameter demo) |
| Dokumentasi (10) | README dengan mermaid, env vars, alamat & tx hash, parameter, reproduksi |

---

## 13. Skrip demo (3–5 menit)

Siapkan 3 wallet (Supplier "Studio Nara", Buyer "Acme", LP "Lina") + buyer kedua "Shady Co", explorer di tab lain, video cadangan. Deploy dengan parameter demo (tenor minimum 60 detik, grace 120 detik).

1. **(0:00–0:30) Hook.** "Studio Nara menyelesaikan proyek senilai 400 dolar. Klien setuju membayar — 60 hari lagi. Gaji tim jatuh tempo Jumat ini."
2. **(0:30–1:00) Pool.** Lina menyetor 1.000 tUSD8 (gasless). Tunjukkan tx.
3. **(1:00–1:40) Buyer.** Acme menaruh jaminan 400, limit 400. Studio membuat tagihan 400; Acme menyetujui + mengaktifkan autopay.
4. **(1:40–2:30) Momen wow.** Studio klik **Cairkan** → agent menampilkan penawaran 1,5% + alasannya → konfirmasi → **394 tUSD8 masuk dalam ±2 detik**. Klik explorer.
5. **(2:30–3:10) Jatuh tempo.** Autopay keeper membayar 400 ke pool. Dashboard Lina: imbal hasil +5,4 (setelah fee protokol). Limit Acme bertambah (riwayat on-time).
6. **(3:10–4:00) Default.** Shady Co menyetujui tagihan yang didanai lalu tidak membayar. Lewat grace → keeper `markDefault` → jaminan disita, status publik "Default", Shady Co tidak bisa mendanai lagi. Supplier tetap menyimpan uangnya.
7. **(4:00–4:40) Safety & bisnis.** Coba danai tagihan yang sama dua kali → ditolak. Coba harga di luar batas → ditolak. Model: fee 10% dari potongan; GTM via platform freelance & marketplace B2B.

---

## 14. Model bisnis & GTM

- **Fee protokol**: 10% dari potongan setiap invoice yang didanai (mis. potongan 1,5% → protokol 0,15% dari nilai tagihan).
- **Quote fee** kecil per analisis untuk operator underwriter (membuka pasar underwriter).
- **Pasar awal (wedge):**
  1. **Agensi & studio kreatif / dev shop** yang menagih klien dengan termin 30–60 hari.
  2. **Platform freelance & marketplace B2B** sebagai distributor: satu integrasi = ribuan supplier (embedded finance).
  3. **Pembeli korporasi** yang ingin membantu supplier mereka tanpa membayar lebih awal (program SCF terbuka).
- **Sisi LP**: DAO treasury & pemegang stablecoin yang mencari imbal hasil dari aktivitas riil (bukan emisi token).
- **Jalur QDay:** mainnet Q1 2027 dengan USD8 native + paymaster → sepenuhnya tanpa token gas.

> Hindari angka pasar tanpa sumber. Jika menyebut ukuran pasar factoring/SCF, cantumkan sumbernya.

---

## 15. Tech stack & catatan Aevum

**Stack:** Foundry · Next.js + wagmi + viem + RainbowKit (fork `qday-io/aevum-starter-kit`, MIT) · TypeScript · Anthropic SDK (underwriter) · Vercel (web + cron) · pnpm workspace.

| | |
|---|---|
| Chain ID | `44005` (0xABE5) |
| RPC | `https://rpc-test.qday.info` (HTTPS saja, **tanpa WebSocket**) |
| Explorer | https://explorer-test.qday.info |
| Gas | tQDAY, ±1 gwei; faucet https://faucet.qday.info + Discord `/faucet` |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` — 6 desimal, EIP-2612 + EIP-3009, domain `name "tUSD8"`, `version "2"` |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

**Gotcha (wajib):** EVM **Shanghai** (tanpa `TSTORE/TLOAD/MCOPY`), `eth_getLogs` maks **1.000 blok**, **legacy tx**, tanpa WebSocket, AA/4337 tidak didukung resmi, SDK `@qday-io/sdk` belum terbit (pakai viem). Detail di skill `aevum`.

---

## 16. Struktur repo & env

```
kini/                          (fork aevum-starter-kit; LICENSE & NOTICE dipertahankan)
├─ contracts/
│  ├─ src/KiniPool.sol
│  ├─ src/lib/KiniTypes.sol      (struct + typehash EIP-712)
│  ├─ src/Checkout.sol           (starter kit; dipertahankan sebagai referensi, tidak dideploy)
│  ├─ src/mocks/MockUSD8.sol
│  ├─ test/KiniPool.t.sol        (unit)
│  ├─ test/KiniPool.fuzz.t.sol   (fuzz)
│  ├─ test/invariant/PoolInvariant.t.sol
│  ├─ test/fork/AevumFork.t.sol  (tUSD8 asli)
│  └─ script/Deploy.s.sol
├─ packages/
│  ├─ aevum/                     (starter kit: chain, ABI, eip3009, getLogsChunked)
│  └─ kini-core/                 (typed data, hashing, helper nonce, kalkulasi advance/owed)
├─ web/
│  ├─ src/app/{supplier,buyer,pool,invoice/[id],docs}/
│  ├─ src/app/api/relay/[action]/route.ts
│  ├─ src/app/api/quote/[id]/route.ts
│  └─ src/app/api/cron/keeper/route.ts
├─ docs/ (SPEC, DECISIONS, PROGRESS)
└─ README.md NOTICE.md LICENSE
```

`packages/kini-core` dipakai bersama oleh web, API, dan test agar hashing EIP-712 **identik**.

| Var | Dipakai di | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_NETWORKS` | web | `aevum` (atau `fork,aevum` lokal) |
| `NEXT_PUBLIC_POOL_AEVUM` / `_FORK` | web | alamat KiniPool |
| `NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM` | web, keeper | block awal scan log |
| `RELAYER_PRIVATE_KEY` | API | wallet test, saldo tQDAY kecil |
| `UNDERWRITER_PRIVATE_KEY` | API | **berbeda** dari relayer |
| `KEEPER_PRIVATE_KEY` | cron | bisa sama dengan relayer di MVP (dicatat) |
| `CRON_SECRET` | cron | melindungi endpoint keeper |
| `TRUSTED_IP_HEADER` | API | `x-vercel-forwarded-for` di Vercel |
| `ANTHROPIC_API_KEY` | API | opsional; penjelasan agent mati jika kosong |

---

## 17. Milestone

Prioritas: **alur demo utama end-to-end dulu**, lalu jalur default, lalu polish.

| Fase | Isi | Definition of done |
|---|---|---|
| **M0 Setup** | Repo, rename ke Kini, baseline starter kit hijau | `pnpm check` lulus |
| **M1 Kontrak inti** | `KiniPool` (LP, collateral, invoice lifecycle, finance, repay, default, akrual) + unit test | Semua aturan §8 punya test; invariant §5 lulus fuzz |
| **M2 Core lib** | `kini-core`: typed data, hash, nonce EIP-3009, kalkulasi | Vektor uji: hash TS == hash Solidity |
| **M3 Web happy path** | Layar Supplier/Buyer/Pool dengan tx langsung (user bayar gas di fork) | Alur §6.1 langkah 1–7 jalan di fork |
| **M4 Relayer & gasless** | Semua aksi gasless | User tanpa tQDAY menjalankan seluruh alur |
| **M5 Underwriter agent** | Skor deterministik + Quote + penjelasan LLM | Quote ditolak kontrak jika di luar batas; LLM bisa dimatikan |
| **M6 Keeper & default** | Autopay, poke, markDefault, pengingat | Skenario §13 langkah 5–6 tanpa intervensi manual |
| **M7 Deploy Aevum** | Deploy parameter demo, seed pool, transaksi nyata | Alamat + ≥10 tx hash di README |
| **M8 Polish** | UX, README | Alur lengkap mulus di Aevum; README berisi alamat, tx hash, cara menjalankan |

Stretch: antrean penarikan LP, tranche senior/junior, atestasi buyer via registri identitas, invoice parsial (*partial financing*), multi-underwriter dengan stake.

---

## 18. Testing

**Unit (Foundry):**
- LP: deposit/withdraw, harga share, virtual shares (inflation attack), withdraw > cash → revert.
- Collateral: deposit, withdraw menjaga rasio, buyer default.
- Invoice: create/approve/cancel (termasuk WithSig, nonce, deadline), status tidak bisa mundur.
- Finance: quote valid/kedaluwarsa/underwriter asing/di luar batas; harga tidak cocok dengan tanda tangan supplier; collateral kurang; batas konsentrasi; likuiditas kurang; tenor di luar batas; buyer overdue/default; danai dua kali → revert.
- Repay: tepat waktu (onTimeVolume naik), telat (late fee, lateCount), tidak didanai (diteruskan ke supplier), recovery setelah default, `repayWithAuthorization` dengan nonce terikat.
- Default: sebelum grace → revert; penyitaan collateral; kerugian menurunkan NAV.
- Akrual: NAV naik linear; `poke` setelah jatuh tempo; deposit menjelang pelunasan tidak mencuri income.
- Owner: parameter di luar batas → revert; tidak bisa menarik dana user; pause tidak memblokir repay/withdraw.

**Fuzz & invariant:** handler acak (deposit, withdraw, collateral, create, approve, finance, repay tepat/telat, poke, default, warp waktu) → assert invariant §5.1–5.6 di setiap langkah.

**Fork test:** alur lengkap dengan tUSD8 asli (EIP-3009 asli) di fork lokal.

**TS (vitest):** kesetaraan hash EIP-712 TS vs Solidity, kalkulasi advance/owed, nonce EIP-3009.

**E2E manual:** skrip demo §13 direkam sebagai video cadangan.

---

## 19. Deliverable

- [ ] Repo publik, MIT, "Based on Aevum Starter Kit (MIT, PQA Labs)" di README, NOTICE.md.
- [ ] README: problem, solusi, **diagram mermaid**, alur, alamat kontrak + link explorer, **≥10 tx hash** (deposit LP, collateral, create, approve, finance, repay, late, default, withdraw), env vars, parameter demo, reproduksi lokal & testnet, known constraints, roadmap.
- [ ] Live URL (Vercel) dengan `NEXT_PUBLIC_NETWORKS=aevum`.
- [ ] Video demo 3–5 menit.
- [ ] Commit hash yang dideploy.
- [ ] Siap demo live 15 Des 06:00 UTC.

---

## 20. Risiko, keputusan terbuka, roadmap

| Risiko | Mitigasi |
|---|---|
| Juri: "buyer dengan jaminan 100% kenapa tidak bayar di depan saja?" | Jaminan 100% hanya untuk buyer baru/tidak terverifikasi (fase bootstrap). Nilai utama: buyer terverifikasi dengan rasio 30–50% menjaga termin 60 hari sementara supplier dibayar hari ini |
| Risiko kredit nyata tidak bisa dihapus on-chain | Jujur di pitch: Kini membatasi & mentransparankan risiko; penegakan hukum off-chain untuk buyer terverifikasi |
| Akuntansi share kompleks → bug | Invariant test sejak M1; desain akrual dibuat sederhana dan terdokumentasi |
| "Sama dengan Huma/PayMate" | Diferensiasi §4: per-invoice, disetujui buyer, anti double-financing, agent dibatasi kontrak |
| Demo jatuh tempo butuh waktu | Parameter demo (tenor 60 detik, grace 120 detik) |

**Keputusan terbuka:**
1. Satu pool vs tranche senior/junior (MVP: satu pool).
2. Siapa attester buyer terverifikasi di demo (MVP: owner sebagai attester, dicatat jujur).
3. Apakah `quoteFee` dipotong dari advance (sekarang: ya, transparan di penawaran).
4. Nama & domain final (cek merek dagang "Kini").

**Roadmap:** antrean penarikan LP · tranche · registri identitas buyer (ERC-8004 bila dibuka) · invoice parsial & multi-pendana · pasar underwriter dengan stake · tanda tangan hybrid ML-DSA untuk approval jangka panjang (selaras QDay Phase 2) · mainnet USD8 + paymaster.

---

## 21. Aturan kerja agent implementer

1. **Baca dokumen ini penuh** sebelum menulis kode. §8 (kontrak) dan §10 (threat model) **normatif**.
2. Setiap penyimpangan dicatat di `docs/DECISIONS.md` (tanggal, keputusan, alasan, dampak).
3. Hashing EIP-712 hanya di **satu tempat per bahasa** (`KiniTypes.sol`, `kini-core`) dan diuji silang.
4. Jangan menulis private key ke file yang di-commit, chat, atau log.
5. Selalu `evm_version = shanghai`; `pnpm check` hijau sebelum commit.
6. Fitur baru: test aturan keamanannya dulu.
7. Tidak ada token baru (share LP internal, tidak bisa ditransfer), tidak ada klaim yield di luar income nyata dari potongan tagihan.
8. LLM tidak pernah memegang key atau menentukan harga final.
9. Commit tanpa atribusi co-author AI (aturan pemilik repo).
10. Definition of done = checklist §19 + skrip demo §13 berjalan tanpa intervensi manual selain yang tertulis.

---

## 22. Referensi

- Hackathon: https://dorahacks.io/hackathon/qday/detail
- Starter kit: https://github.com/qday-io/aevum-starter-kit
- EIP-712: https://eips.ethereum.org/EIPS/eip-712 · EIP-3009: https://eips.ethereum.org/EIPS/eip-3009
- Pemenang hackathon yang dijadikan acuan: Arc track ETHGlobal Cannes 2026 (https://www.arc.io/blog/meet-the-arc-track-winners-from-ethglobal-cannes-hackathon-and-what-we-learned) · HackMoney 2026 (https://www.arc.io/blog/meet-the-arc-track-winners-from-the-hackmoney-2026-hackathon-and-what-we-learned)
- Prior art (riset lanjutan sebelum pitch): Huma Finance, Centrifuge, Credix, Goldfinch, Taulia, C2FO.
