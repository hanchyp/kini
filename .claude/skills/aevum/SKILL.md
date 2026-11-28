---
name: aevum
description: QDay Aevum testnet (chain 44005) facts and gotchas for building, testing and deploying contracts and dapps — Shanghai EVM, tUSD8 (EIP-3009/2612) addresses and EIP-712 domain, 1,000-block log limit, legacy transactions, no WebSocket, faucet, explorer verification, local fork. Use whenever writing Solidity, deploy scripts, viem/wagmi code, relayers or indexers that target Aevum, or debugging "invalid opcode", getLogs range errors or signature mismatches.
---

# QDay Aevum testnet — build reference

Sources: `qday-io/aevum-starter-kit` README (2026-11-20), qday.io/build, wiki.qday.info, and RPC checks on 2026-11-27. When something here conflicts with the official challenge rules on DoraHacks, the rules win.

## Network

| | |
|---|---|
| Chain ID | `44005` (`0xABE5`), name "QDay Aevum Testnet" |
| RPC | `https://rpc-test.qday.info` — **HTTPS only, no WebSocket** |
| Explorer | https://explorer-test.qday.info (Blockscout; API `https://explorer-test.qday.info/api/v2/...`) |
| Gas token | tQDAY, 18 decimals, ~1 gwei; 1 tQDAY covers hundreds of calls |
| Block | ~1 s block time, 30,000,000 gas limit |
| Faucet | https://faucet.qday.info (5 tQDAY / 24 h) and Discord `/faucet <addr>` in #faucet (1 tQDAY + 5 tUSD8, once) |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |
| EntryPoint v0.7 | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` exists, but AA is **not supported** for the challenge |
| CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` exists |
| Not deployed | Permit2, EntryPoint v0.6/v0.8, Safe singletons, canonical ERC-8004 registries |

## tUSD8 (the challenge stablecoin)

- Address `0x456569838f1d43009A91ebA4263147Afd7233483`, **6 decimals**, USDC FiatTokenV2-style.
- Supports EIP-2612 `permit` and EIP-3009 `transferWithAuthorization` / `receiveWithAuthorization` / `authorizationState`.
- EIP-712 domain: `{ name: "tUSD8", version: "2", chainId, verifyingContract: tUSD8 }`.
- Prefer `receiveWithAuthorization` when a contract pulls funds: only the `to` contract can execute it, so it cannot be front-run into a plain transfer. Bind the EIP-3009 `nonce` to your own object (e.g. `keccak256(abi.encode(address(this), orderId))`).
- Fork-only minting: master minter `0x4d4b7031D35B74215bebe33F6AF6e682Ea99d0b1` (impersonate on anvil fork, `configureMinter`, then `mint`).

## Gotchas (each one has bitten builders)

1. **Shanghai EVM.** No `MCOPY`, `TSTORE/TLOAD`, blob opcodes. Keep `evm_version = "shanghai"` and `solc_version = "0.8.24"` in `foundry.toml`; never use OpenZeppelin `*Transient` contracts (`ReentrancyGuardTransient` etc.). Cancun bytecode deploys fine and then reverts with `invalid opcode`. Run `node tools/check-shanghai.mjs contracts/out` after every build.
2. **anvil hides it.** Plain `anvil --fork-url` runs Cancun. Always pass `--hardfork shanghai`.
3. **`eth_getLogs` max 1,000 blocks per call.** Use `getLogsChunked` from `@aevum-kit/aevum`; store the deploy block and scan from there.
4. **No WebSocket.** `watchContractEvent` over WS will not connect. Poll over HTTPS (`http()` transport). Wait for receipts by polling.
5. **Legacy transactions.** Use type 0: `forge script ... --legacy`, `cast send --legacy`, viem `type: "legacy"`.
6. **Explorer verification** was reported broken in the starter kit, yet many participant contracts are verified. Try:
   `forge verify-contract <addr> src/X.sol:X --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api/`
   If it fails, list address + exact commit in the README.
7. **Fork chain ID.** The starter kit fork runs as chain `440050` on port `8555`. EIP-712 signatures made there are invalid on 44005 — never hard-code the chain ID in typed data; read it from the client.
8. **Public anvil keys.** Never use them on Aevum (bots drain them). The starter relayer refuses them on real networks.
9. **AA / QDay SDK.** ERC-4337 bundler/paymaster are not officially supported for this challenge; `@qday-io/sdk` is not published. Implement caps, expiry and revocation in your own contracts and use viem directly.
10. **x402.** No public QDay facilitator endpoint; settlement on Base does not count. Run your own facilitator that settles on Aevum (EIP-3009 "exact" scheme fits tUSD8).
11. **Post-quantum.** No ML-DSA precompile yet (Phase 2, 2027). Solidity verifiers exist but are gas-heavy; mention PQ as roadmap unless it is core.

## Deploying

```bash
cast wallet import aevum-deployer --interactive     # test wallet only
cast wallet address --account aevum-deployer        # fund from faucet
cd contracts && forge script script/Deploy.s.sol --rpc-url https://rpc-test.qday.info --broadcast --legacy --account aevum-deployer
```

Never paste private keys into chat, issues or committed files.

## viem chain

Import `aevumTestnet`, `aevumFork`, `localAnvil`, `tusd8Domain`, `eip3009Abi`, `getLogsChunked`, `txUrl`, `addressUrl` from `@aevum-kit/aevum` (`packages/aevum`). Do not redefine them.

## Judging reminders

Judges count activity on Aevum: put contract addresses with explorer links and several real tx hashes in the README. They reward caps, expiry, revocation, least privilege, audit trail, retries/async confirmation handling, and a README with architecture flowchart, env vars and reproduction steps.
