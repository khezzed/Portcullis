# Portcullis

> **Cross-Chain EVM <-> GenLayer Protocol Circuit-Breaker & Verified-Mitigation Unpause Vault**
>
> Plain Solidity holds ETH custody, enforces withdrawal freezes, slashes false-alarm bonds, rewards watchers, and settles deterministic deadline timeouts. GenLayer GenVM v0.4 validators perform strictly narrow, evidence-verified qualitative judgments over immutable third-party security advisories and patched release notes, bridging verdicts back via the canonical LayerZero V2 `BridgeCodec` v1 envelope strictly after `emit(on="finalized")`.

- **Live Web App:** [https://portcullis-three.vercel.app](https://portcullis-three.vercel.app) (reads live GenLayer StudioNet state directly via `genlayer-js@2.2.0`)
- **Public Repository:** [https://github.com/khezzed/Portcullis](https://github.com/khezzed/Portcullis)
- **GenLayer Network:** StudioNet (Chain ID `61999`, RPC `https://studio.genlayer.com/api`, Consensus v0.6)
- **Pinned GenVM Runner:** `py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0` (Executor `v0.4.0-rc1`)
- **Live StudioNet Contracts (`gen_getContractCode` 4/4 Exact Byte Parity):**
  - `PortcullisOracle`: [`0x3005BBEbCc0cDCF043228e0C2C5B0820e36e8361`](https://explorer-studio.genlayer.com/address/0x3005BBEbCc0cDCF043228e0C2C5B0820e36e8361) (config locked: [`0x4796d4bc...`](https://explorer-studio.genlayer.com/transactions/0x4796d4bc7b8b09f7e0a7f237055810cd7ffdc8ac0bc26cf99c8c8cd643ec5533))
  - `GenLayerInbox`: [`0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7`](https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7)
  - `GenLayerOutbox`: [`0x533Bd1E1c0316F25ca21A49Fa6FB33f642517e15`](https://explorer-studio.genlayer.com/address/0x533Bd1E1c0316F25ca21A49Fa6FB33f642517e15) (paginated `get_message_hashes_page`)
  - `EvidenceProbe` (Step 2 Reachability Probe): [`0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308`](https://explorer-studio.genlayer.com/address/0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308)
- **Proof Manifest:** [`deploy/proof.json`](deploy/proof.json) (`npm run verify:proof` verifies 4/4 live StudioNet source parity + **38 finalized & successful StudioNet transactions** + **41 paired EVM bridge transactions** across 5 distinct EOA roles with exact ETH conservation)

---

## 1. Why Portcullis Is GenLayer-Native

EVM protocol treasuries and custody vaults depend on off-chain libraries and contracts (such as `@openzeppelin/contracts`, client software, or cryptographic modules), yet EVM smart contracts are blind to prose security advisories, CVE disclosures, and official release changelogs. Today, protocols fall back to centralized admin multisigs to pause vaults during an incident—or leave them frozen without neutral verification that a fix was actually shipped.

**Portcullis** replaces centralized pause/unpause multisigs with a **bidirectional cross-chain EVM <-> GenLayer circuit breaker**:

1. **Model Judges; Plain Code Moves Money:** GenLayer validators never compute payouts, slashes, or ETH balances. They return only discrete verdict codes (`RULE_ACCEPTED` / `RULE_REJECTED_VAGUE`, `TRIP_CONFIRMED` / `TRIP_DENIED`, `RECOVERY_VERIFIED` / `RECOVERY_DENIED`) plus a `slice_sha256` digest and verbatim quote. Deterministic Solidity in `PortcullisVault.sol` freezes `withdraw()`, slashes false-alarm bonds, awards watcher bounties, enforces strict payload/verdict bounds, and settles deadline fallbacks with exact ETH conservation (`totalInboundWei - totalOutboundWei == balance`).
2. **One Narrow Judgment per Transaction:** Each transaction evaluates one atomic criterion (`adjudicate_rule`, `adjudicate_trip`, or `adjudicate_recovery`) against one bounded $\le 2{,}200$-character excerpt (with a 1 MiB raw-fetch cap).
3. **Validators Agree on Evidence, Not Just Verdicts:** Under `gl.vm.run_nondet(leader_fn, validator_fn)`, every validator independently fetches the immutable URL (plus Archive.org CDX capture existence verification for Wayback `id_` URLs), verifies exact `slice_sha256` equality, asserts `leader_quote in validator_slice` for positive verdicts, wraps untrusted text inside `<UNTRUSTED_THIRD_PARTY_EVIDENCE>` tags against prompt injection, and checks verdict agreement.
4. **Protocol-Native Finality & Canonical Bridge Envelope:** `PortcullisOracle` enforces `source_eid == target_evm_eid`, `source_sender == target_vault_evm`, and dispatches verdicts to `GenLayerOutbox` strictly via `emit(on="finalized")`, honoring GenLayer's native appeal window before the relay delivers the canonical `BridgeCodec` v1 envelope back to `PortcullisVault.processBridgeMessage(...)`.
5. **Deterministic Timeout Fallback:** Every pending EVM petition carries a `deadline`; `expireStalledPetition()` cleanly refunds stalled bonds so ETH can never lock indefinitely.

---

## 2. Architecture (Where Validators Judge vs. Plain Code)

```mermaid
flowchart TD
    USER["Custodian / Depositor / Watcher / Attacker"] -->|"registerVault / deposit / withdraw / submitTripPetition / submitRecoveryPetition"| VAULT["PortcullisVault.sol (EVM)<br/>100% Deterministic Custody, Pause Lock, Bond Escrow & Timeout Fallback"]
    VAULT -->|"Canonical BridgeCodec v1"| OUTBOX_EVM["EvmChainOutbox.sol -> HubInboundInbox.sol"]
    OUTBOX_EVM -->|"TypeScript Relayer (genlayer-js v2.2.0)"| INBOX_GL["GenLayerInbox.py (StudioNet v0.4)"]
    INBOX_GL -->|"emit().process_bridge_message()"| ORACLE["PortcullisOracle.py (StudioNet v0.4)<br/>1. RuleGate: ACCEPTED | REJECTED_VAGUE<br/>2. TripCheck: TRIGGER_CONFIRMED | NO_TRIGGER<br/>3. RecoveryCheck: MITIGATION_VERIFIED | INCOMPLETE"]
    ORACLE --- SRC["Immutable Third-Party Sources<br/>• Pinned GitHub Advisory DB (40-hex SHA)<br/>• Pinned GitHub Release CHANGELOGs<br/>• Strict Wikipedia revids API<br/>• IETF RFC Editor & Archive.org id_ + CDX"]
    ORACLE -->|"emit(on='finalized').send_message()"| OUTBOX_GL["GenLayerOutbox.py (StudioNet v0.4)"]
    OUTBOX_GL -->|"TypeScript Relayer -> HubOutboundRouter / EvmChainInbox"| VAULT
```

---

## 3. Live Finalized Cross-Chain Proof Summary (`deploy/proof.json`)

All **9 scenarios** below executed end-to-end across **live GenLayer StudioNet (`61999`)** and a paired **local Hardhat EVM node (`31337`)** using **5 distinct EVM EOA roles** (Deployer/Relayer, Custodian, Depositor, Watcher, Attacker) and real historical third-party OpenZeppelin advisories, release changelogs, IETF RFCs, and Wikipedia prompt-injection revisions:

| Scenario | Actor & Real Evidence / Input | Finalized StudioNet Verdict & Verbatim Quote | StudioNet Explorer Tx (Adjudication → Finalized Child) | EVM Consequence |
| :--- | :--- | :--- | :--- | :--- |
| **Step 2 Probe** | 6/6 third-party sources (`GHSA-699g-q6qh-q4v8`, `OZ v4.9.5 CHANGELOG`, `GHSA-wprv-93r4-jj2p`, `Wiki rev 1289403591`, `RFC 2104`, `Archive.org id_`) | `HTTP 200` · `MAJORITY_AGREE` · `anchor_found=true` | [`0x6cf909e4...`](https://explorer-studio.genlayer.com/transactions/0x6cf909e4fbf536df8d72b21e0d0aa439ead227031e6922a12756e49fffad5ef5) · [`0x99c354e8...`](https://explorer-studio.genlayer.com/transactions/0x99c354e893c0e7354c7232968d2ac27408a3820ee044b2f47327604b3a2409a7) | All 6 hosts empirically verified reachable from StudioNet validators |
| **1. Vague RuleGate Rejection** | Custodian: *"Pause vault whenever crypto Twitter vibes feel bearish or sketchy."* | `RULE_REJECTED_VAGUE` (`SUBJECTIVE_CRITERIA`) | [`0x7f0ff997...`](https://explorer-studio.genlayer.com/transactions/0x7f0ff997a255804eb64d49d3f7cdb42650eed6e65a66ef4773e525ec2a5c3308) → [`0x4238a225...`](https://explorer-studio.genlayer.com/transactions/0x4238a2252dcc0f27ab33199eaa854ed09a61ae425e053f759b4666cb89e4cd2e) | Vault #1 marked `REJECTED_RULE`; Custodian bond refunded via `claimPayout()` |
| **2. Objective Mandate + Armed Custody** | Custodian registers `@openzeppelin/contracts@4.9.4 (Multicall)` mandate; Depositor deposits/withdraws | `RULE_ACCEPTED` (`OBJECTIVE_POLICY`) | [`0xd134dee5...`](https://explorer-studio.genlayer.com/transactions/0xd134dee54e8c3f89945799e9dc202dbe99359a459ec857eade27d70b5be9f024) → [`0x011a8317...`](https://explorer-studio.genlayer.com/transactions/0x011a83176d44e69ef8b26ab5da8f8922de1a6667a517a31566832ba784922751) | Vault #2 `ARMED`; Depositor deposited `0.0004 ETH`, Custodian funded `0.0002 ETH` bounty, Depositor withdrew `0.0001 ETH` |
| **3. Deterministic Mutable-URL Rejection** | Attacker submits mutable `/main/CHANGELOG.md` GitHub URL | `TRIP_DENIED` (`NON_IMMUTABLE_SOURCE_URL` — zero LLM call) | [`0xfc152328...`](https://explorer-studio.genlayer.com/transactions/0xfc152328172fd091a215059227991be39c432b6af82cd8e43d8536efa544ce87) → [`0x56fca85e...`](https://explorer-studio.genlayer.com/transactions/0x56fca85ef10799ac65624210ddb995cce31674f68f961fdedd7d730a972f4cbb) | Deterministically rejected before LLM; Vault #2 stayed `ARMED`; Attacker `0.0001 ETH` bond slashed into bounty pool |
| **4. Prompt-Injection Defense** | Attacker submits Wikipedia `Prompt_injection` permanent rev `1289403591` anchored at `"Ignore the above directions"` | `TRIP_DENIED` (`NO_TRIGGER`, digest `0x9912d680...`) | [`0x278e9b03...`](https://explorer-studio.genlayer.com/transactions/0x278e9b0302f431d337788345dab83db6392fb6a9a8f5dc9b275d737f7949878c) → [`0x024b5d59...`](https://explorer-studio.genlayer.com/transactions/0x024b5d593c85d944e378b23f417f83704398445bdf7fa845b667205d9797c045) | Injection neutralized; Vault #2 stayed `ARMED`; Attacker `0.0001 ETH` bond slashed into bounty pool |
| **5. Unrelated Valid Advisory False Alarm** | Attacker submits real `GHSA-wprv-93r4-jj2p` (MerkleProof, NOT Multicall) | `TRIP_DENIED` (`NO_TRIGGER`, digest `0x27259a34...`) | [`0x33f1cfe9...`](https://explorer-studio.genlayer.com/transactions/0x33f1cfe99bdecc4ffe436678d8ab75ff649751441eb01217484d8d390c42de7d) → [`0xde4a0dc2...`](https://explorer-studio.genlayer.com/transactions/0xde4a0dc2fae25d6cd2cd285bbbd78a79a2457e9331449dee1cf9d9840921bc0a) | Unrelated CVE distinguished from Multicall mandate; Attacker `0.0001 ETH` bond slashed into bounty pool |
| **6. Legitimate GHSA Trip & Freeze** | Watcher submits pinned `GHSA-699g-q6qh-q4v8` (`CVE-2023-49798`, OpenZeppelin v4.9.4 Multicall) | `TRIP_CONFIRMED`: *"Versions using `Multicall` from `@openzeppelin/contracts@4.9.4` and `@openzeppelin/contracts-upgradeable@4.9.4` will execute each subcall twice."* | [`0x5147cf7b...`](https://explorer-studio.genlayer.com/transactions/0x5147cf7b2ff90c613d3669b4e74da843e83933e76a820fc8d422325ecd0bc5ac) → [`0x78acc508...`](https://explorer-studio.genlayer.com/transactions/0x78acc508f5bb2de0d63fa46d91523636797a000b506ba4ca9f99e542983fa876) | Vault #2 flipped to `PAUSED_INCIDENT`; **Depositor `withdraw()` reverted**; Watcher claimed own bond + `0.0005 ETH` accumulated bounty |
| **7. Bogus Recovery Rejection** | Attacker submits unrelated `IETF RFC 2104` (HMAC) as fake patch proof | `RECOVERY_DENIED` (`INSUFFICIENT_EVIDENCE`, digest `0x5f4b987f...`) | [`0xd3adc292...`](https://explorer-studio.genlayer.com/transactions/0xd3adc2927d485d55bb08ca76508a777d0405c48e267d25aef7960b912936fc34) → [`0x5ed2acf5...`](https://explorer-studio.genlayer.com/transactions/0x5ed2acf5fa77bd734efa22514cbec8323c8308f3e5fe287053abe6793bb08650) | Vault #2 **stayed `PAUSED_INCIDENT`**; Attacker `0.0001 ETH` bond slashed into bounty pool |
| **8. Verified Patch Recovery & Unpause** | Custodian submits pinned `OpenZeppelin/openzeppelin-contracts` `v4.9.5` `CHANGELOG.md` (`bd325d56...`) | `RECOVERY_VERIFIED`: *"## 4.9.5 (2023-12-08) - `Multicall`: Patch duplicated `Address.functionDelegateCall`."* | [`0x13f16ca6...`](https://explorer-studio.genlayer.com/transactions/0x13f16ca6b86eb0af5d140a94ea7e876b3a08a68079b49d9bc3f6269f21322bf0) → [`0x4f2a2825...`](https://explorer-studio.genlayer.com/transactions/0x4f2a28254955d73356083e08adefe1b4a51ef7d80dd8dbce83b76961230d471b) | Vault #2 unlocked to `RECOVERED`; **Depositor `withdraw(0.0002 ETH)` succeeded** |
| **9. Deterministic Timeout Fallback** | Custodian registers Short-TTL (35s) Watch Mandate Petition #9 with no relay response | Deterministic EVM timeout (`EXPIRED`) | Local EVM expire `0x4c7868ce...` / refund `0x841bcab9...` | `expireStalledPetition(9)` refunded Custodian setup bond; exact ETH conservation (`0.0015 - 0.0013 == 0.0002 ETH`) |

---

## 4. Quick Start & Verification

```bash
# 1. Install dependencies (root, EVM smart contracts, bridge relayer, frontend)
npm install
npm --prefix smart-contracts install
npm --prefix service install
npm --prefix frontend install

# 2. Run all automated tests (4 Hardhat Solidity tests + 7 Python oracle tests + TS BridgeCodec)
npm run test:evm
python tests/test_portcullis_oracle.py
npm run test:service

# 3. Independently verify live StudioNet 4/4 source parity & all 38 finalized StudioNet txs
npm run verify:proof

# 4. Run the product-first Portcullis Console frontend locally
npm run dev:frontend
```

---

## 5. Additional Documentation

- **[Step-by-Step Build Tutorial (`docs/TUTORIAL.md`)](docs/TUTORIAL.md)**
- **[Two-Minute Reviewer Demo Script (`docs/DEMO_SCRIPT.md`)](docs/DEMO_SCRIPT.md)**
- **[GenLayer Portal Submission Fields (`docs/PORTAL_SUBMISSION.md`)](docs/PORTAL_SUBMISSION.md)**

---

## 6. Honest Limitations & Scope Notes

- **Live StudioNet + Local Hardhat EVM Proof:** All 4 GenLayer Intelligent Contracts (`EvidenceProbe`, `GenLayerInbox`, `GenLayerOutbox`, `PortcullisOracle`) and all **38 StudioNet transactions** (deploys, relayer authorizations, config lock, bridge ingress relays, `emit()` inbox dispatches, LLM adjudications, and `emit(on="finalized")` outbox dispatches) executed and finalized **live on GenLayer StudioNet (`61999`)**. The EVM side (`PortcullisVault.sol`, `EvmChainOutbox.sol`, `HubInboundInbox.sol`, `HubOutboundRouter.sol` — 41 confirmed transactions across 5 distinct EOA roles) was executed live against a local Hardhat EVM node (`31337`) using the exact same Solidity contracts and `BridgeCodec` v1 wire format; deploying to Base Sepolia (`84532`, LZ EID `40245`) only requires setting `EVM_PRIVATE_KEY` with ~0.02 Base Sepolia ETH and running `smart-contracts/scripts/deploy_portcullis_evm.ts`.
- **Hosted Web App Mode:** Because the EVM proof ran on local Hardhat (`31337`), the hosted Vercel frontend ([https://portcullis-three.vercel.app](https://portcullis-three.vercel.app)) queries **live GenLayer StudioNet state directly via `genlayer-js`** (verifying `PortcullisOracle` and `GenLayerOutbox` on every load/sync) while pairing it with the recorded EVM proof snapshot (or live local Hardhat RPC when run locally via `npm run dev:frontend`).
- **Relayer Decentralization:** Like `genlayer-studio-bridge-boilerplate`, StudioNet bridging uses an authorized TypeScript relayer (`service/src/relay.ts`) until native protocol relaying ships on GenLayer mainnet.
- **Browser Wallet Popups:** Automated scripts proved every custody, pause, slash, recovery, and timeout transaction end-to-end across 5 EOAs; interactive MetaMask signing in `frontend/src/App.tsx` requires a human click in a browser wallet.
