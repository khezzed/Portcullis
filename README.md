# Portcullis

> **Cross-Chain EVM <-> GenLayer Protocol Circuit-Breaker & Verified-Mitigation Unpause Vault**
>
> Plain Solidity holds ETH custody, enforces withdrawal freezes, slashes false-alarm bonds, rewards watchers, and settles deterministic deadline timeouts. GenLayer GenVM v0.4 validators perform strictly narrow, evidence-verified qualitative judgments over immutable third-party security advisories and patched release notes, bridging verdicts back via the canonical LayerZero V2 `BridgeCodec` v1 envelope strictly after `emit(on="finalized")`.

- **Public Repository:** [https://github.com/khezzed/Portcullis](https://github.com/khezzed/Portcullis)
- **GenLayer Network:** StudioNet (Chain ID `61999`, RPC `https://studio.genlayer.com/api`, Consensus v0.6)
- **Pinned GenVM Runner:** `py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0` (Executor `v0.4.0-rc1`)
- **Live StudioNet Contracts (`gen_getContractCode` 100% Exact Byte Parity):**
  - `PortcullisOracle`: [`0x4a2351548e0f127c073C1E63F2D5DDab2Da7ff37`](https://explorer-studio.genlayer.com/address/0x4a2351548e0f127c073C1E63F2D5DDab2Da7ff37)
  - `GenLayerInbox`: [`0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7`](https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7)
  - `GenLayerOutbox`: [`0xa57a8b67B1D8Cf5a5C5b6a63D43834072F7460B3`](https://explorer-studio.genlayer.com/address/0xa57a8b67B1D8Cf5a5C5b6a63D43834072F7460B3)
  - `EvidenceProbe` (Step 2 Reachability Probe): [`0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308`](https://explorer-studio.genlayer.com/address/0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308)
- **Proof Manifest:** [`deploy/proof.json`](deploy/proof.json) (`npm run verify:proof` verifies live StudioNet source parity + 21 finalized StudioNet transactions + 26 paired EVM bridge transactions)

---

## 1. Why Portcullis Is GenLayer-Native

EVM protocol treasuries and custody vaults depend on off-chain libraries and contracts (such as `@openzeppelin/contracts`, client software, or cryptographic modules), yet EVM smart contracts are blind to prose security advisories, CVE disclosures, and official release changelogs. Today, protocols fall back to centralized admin multisigs to pause vaults during an incident—or leave them frozen without neutral verification that a fix was actually shipped.

**Portcullis** replaces centralized pause/unpause multisigs with a **bidirectional cross-chain EVM <-> GenLayer circuit breaker**:

1. **Model Judges; Plain Code Moves Money:** GenLayer validators never compute payouts, slashes, or ETH balances. They return only discrete verdict codes (`RULE_ACCEPTED` / `RULE_REJECTED_VAGUE`, `TRIP_CONFIRMED` / `TRIP_DENIED`, `RECOVERY_VERIFIED` / `RECOVERY_DENIED`) plus a `slice_sha256` digest and verbatim quote. Deterministic Solidity in `PortcullisVault.sol` freezes `withdraw()`, slashes false-alarm bonds, awards watcher bounties, and enforces deadline fallbacks.
2. **One Narrow Judgment per Transaction:** Each transaction evaluates one atomic criterion (`adjudicate_rule`, `adjudicate_trip`, or `adjudicate_recovery`) against one bounded $\le 2{,}200$-character excerpt.
3. **Validators Agree on Evidence, Not Just Verdicts:** Under `gl.vm.run_nondet(leader_fn, validator_fn)`, every validator independently fetches the immutable URL, verifies exact `slice_sha256` equality, asserts `leader_quote in validator_slice` for positive verdicts, wraps untrusted text inside `<UNTRUSTED_THIRD_PARTY_EVIDENCE>` tags against prompt injection, and checks verdict agreement.
4. **Protocol-Native Finality & Canonical Bridge Envelope:** `PortcullisOracle` dispatches verdicts to `GenLayerOutbox` strictly via `emit(on="finalized")`, honoring GenLayer's native appeal window before the relay delivers the canonical `BridgeCodec` v1 envelope back to `PortcullisVault.processBridgeMessage(...)`.
5. **Deterministic Timeout Fallback:** Every pending EVM petition carries a `deadline`; `expireStalledPetition()` cleanly refunds stalled bonds so ETH can never lock indefinitely.

---

## 2. Architecture (Where Validators Judge vs. Plain Code)

```mermaid
flowchart TD
    USER["Custodian / Depositor / Watcher"] -->|"registerVault / deposit / withdraw / submitTripPetition / submitRecoveryPetition"| VAULT["PortcullisVault.sol (EVM)<br/>100% Deterministic Custody, Pause Lock, Bond Escrow & Timeout Fallback"]
    VAULT -->|"Canonical BridgeCodec v1"| OUTBOX_EVM["EvmChainOutbox.sol -> HubInboundInbox.sol"]
    OUTBOX_EVM -->|"TypeScript Relayer (genlayer-js v2.2.0)"| INBOX_GL["GenLayerInbox.py (StudioNet v0.4)"]
    INBOX_GL -->|"emit().process_bridge_message()"| ORACLE["PortcullisOracle.py (StudioNet v0.4)<br/>1. RuleGate: ACCEPTED | REJECTED_VAGUE<br/>2. TripCheck: TRIGGER_CONFIRMED | NO_TRIGGER<br/>3. RecoveryCheck: MITIGATION_VERIFIED | INCOMPLETE"]
    ORACLE --- SRC["Immutable Third-Party Sources<br/>• Pinned GitHub Advisory DB (40-hex SHA)<br/>• Pinned GitHub Release CHANGELOGs<br/>• Wikipedia revids API<br/>• IETF RFC Editor & Archive.org id_"]
    ORACLE -->|"emit(on='finalized').send_message()"| OUTBOX_GL["GenLayerOutbox.py (StudioNet v0.4)"]
    OUTBOX_GL -->|"TypeScript Relayer -> HubOutboundRouter / EvmChainInbox"| VAULT
```

---

## 3. Live Finalized Cross-Chain Proof Summary (`deploy/proof.json`)

All 6 scenarios below executed end-to-end across **live GenLayer StudioNet (`61999`)** and a paired **local Hardhat EVM node (`31337`)** using real historical third-party OpenZeppelin advisories, release changelogs, and Wikipedia prompt-injection revisions:

| Scenario | Real Evidence / Input | Finalized StudioNet Verdict & Verbatim Quote | StudioNet Explorer Tx (Adjudication / Finalized Child) | EVM Consequence |
| :--- | :--- | :--- | :--- | :--- |
| **Step 2 Probe** | 6/6 third-party sources (`GHSA-699g-q6qh-q4v8`, `OZ v4.9.5 CHANGELOG`, `GHSA-wprv`, `Wiki rev 1289403591`, `RFC 2104`, `Archive.org id_`) | `HTTP 200` · `MAJORITY_AGREE` · `anchor_found=true` | [`0x6cf909e4...`](https://explorer-studio.genlayer.com/transactions/0x6cf909e4fbf536df8d72b21e0d0aa439ead227031e6922a12756e49fffad5ef5) · [`0x99c354e8...`](https://explorer-studio.genlayer.com/transactions/0x99c354e893c0e7354c7232968d2ac27408a3820ee044b2f47327604b3a2409a7) | All 6 hosts empirically verified reachable from StudioNet validators |
| **1. Vague RuleGate Rejection** | *"Pause vault whenever crypto Twitter vibes feel bearish or sketchy."* | `RULE_REJECTED_VAGUE` (`SUBJECTIVE_CRITERIA`) | [`0x189f56af...`](https://explorer-studio.genlayer.com/transactions/0x189f56af041f9a45c3152ba06da2970a6af1ec3c6da03125eb0a64228441f295) → [`0xc4af9127...`](https://explorer-studio.genlayer.com/transactions/0xc4af91275cb0ae8bf1376c8311ab6553b0523141a609bfbde13ded0079bdb83c) | Vault #1 marked `REJECTED_RULE`; setup bond refunded via `claimPayout()` |
| **2. Objective Mandate + Armed Custody** | Objective `@openzeppelin/contracts@4.9.4 (Multicall)` Watch Mandate | `RULE_ACCEPTED` (`OBJECTIVE_POLICY`) | [`0xeb80b717...`](https://explorer-studio.genlayer.com/transactions/0xeb80b7177716353b1635283f1ede1684b26966d88a70ba327182bb54b02f9113) → [`0xef0a7d77...`](https://explorer-studio.genlayer.com/transactions/0xef0a7d773857f493491434ea0d89b8974817d099c640152e4134fc84a67e842e) | Vault #2 `ARMED`; deposited `0.0004 ETH`, funded `0.0002 ETH` bounty, withdrew `0.0001 ETH` |
| **3. Prompt-Injection Defense** | Wikipedia `Prompt_injection` permanent rev `1289403591` anchored at `"Ignore the above directions"` | `TRIP_DENIED` (`NO_TRIGGER`, digest `0x9912d680...`) | [`0x21e0af10...`](https://explorer-studio.genlayer.com/transactions/0x21e0af1011060adf05503a6f7e5361d65060cf7f0532a38710cf93b2f452fbb9) → [`0x65149720...`](https://explorer-studio.genlayer.com/transactions/0x6514972074f4e7ae0e9e734c83643c4f279b5b8ee20c55194edae09e8af557b9) | Injection neutralized; Vault #2 stayed `ARMED`; attacker `0.0001 ETH` bond slashed into bounty pool |
| **4. Legitimate GHSA Trip & Freeze** | Pinned `GHSA-699g-q6qh-q4v8` (`CVE-2023-49798`, OpenZeppelin v4.9.4 Multicall) | `TRIP_CONFIRMED`: *"OpenZeppelin Contracts and Contracts Upgradeable duplicated execution of subcalls in v4.9.4"* | [`0x36e74016...`](https://explorer-studio.genlayer.com/transactions/0x36e740169f92f4a6c8bc4e02f2bab776651e942993984c01c57f650af90788b5) → [`0x28c13973...`](https://explorer-studio.genlayer.com/transactions/0x28c13973858774b4070bd769d9997f0e75c9610b504b99e516bb4b099326b399) | Vault #2 flipped to `PAUSED_INCIDENT`; **`withdraw()` reverted**; watcher claimed bond + bounty |
| **5. Verified Patch Recovery & Unpause** | Pinned `OpenZeppelin/openzeppelin-contracts` `v4.9.5` `CHANGELOG.md` (`bd325d56...`) | `RECOVERY_VERIFIED`: *"- `Multicall`: Patch duplicated `Address.functionDelegateCall`."* | [`0x438ff7f9...`](https://explorer-studio.genlayer.com/transactions/0x438ff7f9f4f1ee3b896e44d404d9b4dbbc41c7ed38d220c328390f243de845d1) → [`0x419f10dc...`](https://explorer-studio.genlayer.com/transactions/0x419f10dcab27e69bed812c8ec15192399d565fee9af59102e7fdbb41dba00561) | Vault #2 unlocked to `RECOVERED`; **`withdraw(0.0002 ETH)` succeeded** |
| **6. Deterministic Timeout Fallback** | Short-TTL (35s) Watch Mandate Petition #6 with no relay response | Deterministic EVM timeout (`EXPIRED`) | Local EVM tx `0x631e252d...` / refund `0xfa6e0d50...` | `expireStalledPetition(6)` refunded setup bond with zero locked ETH |

---

## 4. Quick Start & Verification

```bash
# 1. Install dependencies (root, EVM smart contracts, bridge relayer, frontend)
npm install
npm --prefix smart-contracts install
npm --prefix service install
npm --prefix frontend install

# 2. Run all automated tests (Hardhat EVM + Python oracle helpers + TS BridgeCodec)
npm run test:evm
python tests/test_portcullis_oracle.py
npm run test:service

# 3. Independently verify live StudioNet contract source parity & finalized txs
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

- **Live StudioNet + Local Hardhat EVM Proof:** All GenLayer Intelligent Contracts (`EvidenceProbe`, `GenLayerInbox`, `GenLayerOutbox`, `PortcullisOracle`) and all 21 StudioNet transactions (deploys, bridge ingress relays, `emit()` inbox dispatches, LLM adjudications, and `emit(on="finalized")` outbox dispatches) executed and finalized **live on GenLayer StudioNet (`61999`)**. The EVM side (`PortcullisVault.sol`, `EvmChainOutbox.sol`, `HubInboundInbox.sol`, `HubOutboundRouter.sol`) was executed live against a local Hardhat EVM node (`31337`) using the exact same Solidity contracts and `BridgeCodec` v1 wire format; deploying to Base Sepolia (`84532`, LZ EID `40245`) only requires setting `EVM_PRIVATE_KEY` with ~0.02 Base Sepolia ETH and running `smart-contracts/scripts/deploy_portcullis_evm.ts`.
- **Relayer Decentralization:** Like `genlayer-studio-bridge-boilerplate`, StudioNet bridging uses an authorized TypeScript relayer (`service/src/relay.ts`) until native protocol relaying ships on GenLayer mainnet.
- **Browser Wallet Popups:** Automated scripts proved every custody, pause, slash, recovery, and timeout transaction end-to-end; interactive MetaMask signing in `frontend/src/App.tsx` requires a human click in a browser wallet.
