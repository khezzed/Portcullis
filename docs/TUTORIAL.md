# Building Portcullis: A Cross-Chain EVM <-> GenLayer Circuit-Breaker Vault

This tutorial walks through how **Portcullis** connects an EVM treasury custody vault (`PortcullisVault.sol`) to a GenLayer Intelligent Contract oracle (`PortcullisOracle.py`) using the canonical `BridgeCodec` v1 envelope from `genlayer-studio-bridge-boilerplate`, upgraded to **GenVM v0.4** and **Consensus v0.6** fee estimation (`genlayer-js@2.2.0`).

---

## 1. Architecture Boundary: Model Judges, Plain Code Moves Money

Before writing a single line of code, draw a strict boundary between deterministic accounting and non-deterministic judgment:

- **EVM (`PortcullisVault.sol`) owns all value & state invariants:** ETH custody (`deposit`, `withdraw`), pause enforcement (`VaultPausedByGenLayerVerdict`), watcher bounty pools, false-alarm bond slashing, pull-payment withdrawals (`claimPayout`), and deterministic timeout fallbacks (`expireStalledPetition`).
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
- Pinned unrelated advisory (`GHSA-wprv-93r4-jj2p`)
- Wikipedia permanent revision `revids=1289403591` (real prompt-injection fixture)
- IETF RFC 2104 (`www.rfc-editor.org/rfc/rfc2104.txt`)
- Archive.org raw `id_` snapshot (`web.archive.org/web/20040326113623id_/...`)

Every single probe returned `HTTP 200`, `anchor_found: true`, and `MAJORITY_AGREE` with identical `slice_sha256` across validators.

---

## 3. Upgrading the Bridge Contracts to GenVM v0.4 & Consensus v0.6

The upstream `genlayer-studio-bridge-boilerplate` used legacy v0.2 pins (`py-genlayer:1j12s63y...`) and `genlayer-js@0.18.4`. On Studio v0.123+ (Consensus v0.6), transactions without explicit fee distributions revert with `FeesDistributionMissing`, and outgoing `emit()` child messages require `messageAllocations`.

In `intelligent-contracts/genlayer_inbox.py` and `genlayer_outbox.py`, we migrated to the v0.4 API:
- `import genlayer as gl`, `gl.contract.Contract`, `@gl.storage.allow`, `gl.contract.get_at(...)`, `gl.vm.UserError`.
- Canonical `BridgeCodec` v1 wire format: `abi.encode(uint16 version, bytes32 messageId, uint32 srcEid, bytes32 srcSender, bytes32 target, bytes payload)`.

In `service/src/relay.ts` and `scripts/studionet.ts`, every write quotes fees dynamically via `genlayer-js@2.2.0`:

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

Inside `PortcullisOracle.adjudicate_trip`, validators never trust the leader's verdict alone:

1. **Deterministic URL Allowlist:** Rejects mutable `/main/` branches, non-`id_` Archive.org URLs, and arbitrary self-hosted domains before any LLM call runs.
2. **Independent Fetch + Digest + Verbatim Quote:** Both leader and validator independently fetch the immutable URL, extract a bounded $\le 2{,}200$-character window around `anchor_hint`, compare `slice_sha256`, verify `leader_quote in validator_slice` for `TRIGGER_CONFIRMED`, and wrap untrusted text inside `<UNTRUSTED_THIRD_PARTY_EVIDENCE>` delimiters.
3. **Finality Callback to Outbox:** Only after GenLayer's native appeal window closes does `outbox.emit(on="finalized").send_message(...)` queue the ABI-encoded `(petitionId, verdictCode, evidenceDigest, quote)` for the relay to deliver to `PortcullisVault.processBridgeMessage(...)`.

---

## 5. End-to-End Verification

Run the automated test suite and live proof verifier:

```bash
npm run test:evm
python tests/test_portcullis_oracle.py
npm run test:service
npm run verify:proof
```

In our live run (`deploy/proof.json`), `GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` with verbatim quote *"OpenZeppelin Contracts and Contracts Upgradeable duplicated execution of subcalls in v4.9.4"*, freezing `PortcullisVault.withdraw()`. Submitting the pinned `v4.9.5` `CHANGELOG.md` then finalized as `RECOVERY_VERIFIED` with verbatim quote *"- `Multicall`: Patch duplicated `Address.functionDelegateCall`."*, unlocking the vault so depositors could withdraw again.
