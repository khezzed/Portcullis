# Building Portcullis: A Cross-Chain EVM <-> GenLayer Circuit-Breaker Vault

This tutorial walks through how **Portcullis** connects an EVM treasury custody vault (`PortcullisVault.sol`) to a GenLayer Intelligent Contract oracle (`PortcullisOracle.py`) using the canonical `BridgeCodec` v1 envelope from `genlayer-studio-bridge-boilerplate`, upgraded to **GenVM v0.4** and **Consensus v0.6** fee estimation (`genlayer-js@2.2.0`).

---

## 1. Architecture Boundary: Model Judges, Plain Code Moves Money

Before writing a single line of code, draw a strict boundary between deterministic accounting and non-deterministic judgment:

- **EVM (`PortcullisVault.sol`) owns all value & state invariants:** ETH custody (`deposit`, `withdraw`), pause enforcement (`VaultPausedByGenLayerVerdict`), watcher bounty pools (blocked on `REJECTED_RULE`), false-alarm bond slashing, pull-payment withdrawals (`claimPayout`), bounds-checked verdict decoding (`InvalidVerdictForPetition`), LayerZero refund receipt (`receive()`), and deterministic timeout fallbacks (`expireStalledPetition`).
- **GenLayer (`PortcullisOracle.py`) owns only narrow qualitative adjudication:**
  1. `adjudicate_rule(petition_id)` — vets whether a plain-English Watch Mandate is objective and verifiable (`ACCEPTED` vs. `REJECTED_VAGUE`).
  2. `adjudicate_trip(petition_id)` — judges whether one immutable third-party advisory excerpt proves a qualifying vulnerability (`TRIGGER_CONFIRMED` vs. `NO_TRIGGER` / `INSUFFICIENT_EVIDENCE`).
  3. `adjudicate_recovery(petition_id)` — judges whether one immutable release changelog/advisory confirms a patched version (`MITIGATION_VERIFIED` vs. `MITIGATION_INCOMPLETE` / `INSUFFICIENT_EVIDENCE`).

---

## 2. Probing Third-Party Evidence Reachability on StudioNet First

Never build an Intelligent Contract around URLs you have only opened in a local browser. Deploy a minimal GenVM v0.4 probe (`intelligent-contracts/evidence_probe.py`) pinned to the live StudioNet runner:

```python
# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }
```

Using `npm run probe`, we verified 6 immutable third-party sources live on StudioNet (`0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308`):
- Pinned GitHub Advisory DB (`GHSA-699g-q6qh-q4v8` / `CVE-2023-49798`, OpenZeppelin v4.9.4 Multicall bug)
- Pinned OpenZeppelin Contracts `v4.9.5` `CHANGELOG.md` (`bd325d56b4c62c9c5c1aff048c37c6bb18ac0290`)
- Pinned unrelated advisory (`GHSA-wprv-93r4-jj2p`, MerkleProof)
- Wikipedia permanent revision `revids=1289403591` (real prompt-injection fixture)
- IETF RFC 2104 (`www.rfc-editor.org/rfc/rfc2104.txt`)
- Archive.org raw `id_` snapshot (`web.archive.org/web/20040326113623id_/...`)

Every single probe returned `HTTP 200`, `anchor_found: true`, and `MAJORITY_AGREE` with identical `slice_sha256` across validators.

---

## 3. Upgrading the Bridge Contracts to GenVM v0.4 & Consensus v0.6

The upstream `genlayer-studio-bridge-boilerplate` used legacy v0.2 pins (`py-genlayer:1j12s63y...`) and `genlayer-js@0.18.4`. On Studio v0.123+ (Consensus v0.6), transactions without explicit fee distributions revert with `FeesDistributionMissing`, and outgoing `emit()` child messages require `messageAllocations`.

In `intelligent-contracts/genlayer_inbox.py` and `genlayer_outbox.py`, we migrated to the v0.4 API and added paginated cursor reads (`get_message_hashes_page(offset, limit)` on `GenLayerOutbox` and `getPendingMessagesPage(offset, limit)` on `HubInboundInbox`) so relay latency remains $O(1)$ per page as message volume grows:
- `import genlayer as gl`, `gl.contract.Contract`, `@gl.storage.allow`, `gl.contract.get_at(...)`, `gl.vm.UserError`.
- Canonical `BridgeCodec` v1 wire format: `abi.encode(uint16 version, bytes32 messageId, uint32 srcEid, bytes32 srcSender, bytes32 target, bytes payload)`.

In `service/src/relay.ts` and `scripts/studionet.ts`, every write quotes fees dynamically via `genlayer-js@2.2.0` and waits for `GenLayerInbox` child `emit()` transactions to finalize before marking EVM messages relayed:

```ts
const fees = await client.estimateTransactionFeesForWrite({
  address,
  functionName,
  args,
});
const txHash = await client.writeContract({
  address,
  functionName,
  args,
  fees: {
    distribution: fees.distribution,
    messageAllocations: fees.messageAllocations,
    feeValue: fees.feeValue,
  },
});
```

---

## 4. Evidence-Verified Consensus & Finality-Gated Bridging

Inside `PortcullisOracle.adjudicate_trip` and `adjudicate_recovery`, validators never trust the leader's verdict alone:

1. **Deterministic URL Allowlist + CDX Check:** Rejects mutable `/main/` branches, loose Wikipedia queries, non-`id_` Archive.org URLs, and self-hosted domains before any LLM call runs, and verifies Archive.org CDX capture existence for `id_` snapshots.
2. **Independent Fetch + Digest + Verbatim Quote:** Both leader and validator independently fetch the immutable URL (capped at `1_000_000` raw bytes), extract a bounded $\le 2{,}200$-character window around `anchor_hint`, compare `slice_sha256`, verify `leader_quote in validator_slice` for positive verdicts, wrap untrusted text inside `<UNTRUSTED_THIRD_PARTY_EVIDENCE>` delimiters, and compare verdicts without spurious validator quote-mismatch faults.
3. **Finality Callback to Outbox:** Only after GenLayer's native appeal window closes does `outbox.emit(on="finalized").send_message(...)` queue the ABI-encoded `(petitionId, verdictCode, evidenceDigest, quote)` for the relay to deliver to `PortcullisVault.processBridgeMessage(...)`.

---

## 5. End-to-End Verification

Run the automated test suites and live proof verifier:

```bash
npm run test:evm
python tests/test_portcullis_oracle.py
npm run test:service
npm run verify:proof
```

In our 9-scenario live run (`deploy/proof.json`, 38 finalized StudioNet txs + 41 confirmed EVM txs across 5 distinct EOA roles):
- Mutable `/main/` URLs failed deterministically as `NON_IMMUTABLE_SOURCE_URL` (`0xfc152328...`), Wikipedia `Prompt_injection` failed as `NO_TRIGGER` (`0x278e9b03...`), and unrelated `GHSA-wprv-93r4-jj2p` (MerkleProof) failed as `NO_TRIGGER` (`0x33f1cfe9...`), slashing all three attacker bonds into the watcher bounty pool.
- Real `GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` (`0x5147cf7b...`) with verbatim quote *"Versions using `Multicall` from `@openzeppelin/contracts@4.9.4` and `@openzeppelin/contracts-upgradeable@4.9.4` will execute each subcall twice."*, freezing `PortcullisVault.withdraw()`.
- Bogus recovery using `IETF RFC 2104` finalized as `RECOVERY_DENIED` (`0xd3adc292...`), keeping the vault paused and slashing the attacker bond.
- Pinned OpenZeppelin `v4.9.5` `CHANGELOG.md` finalized as `RECOVERY_VERIFIED` (`0x13f16ca6...`) with verbatim quote *"## 4.9.5 (2023-12-08) - `Multicall`: Patch duplicated `Address.functionDelegateCall`."*, unlocking withdrawals and preserving exact ETH conservation (`0.0015 - 0.0013 == 0.0002 ETH`).
