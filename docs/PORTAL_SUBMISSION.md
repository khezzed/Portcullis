# GenLayer Portal Submission Fields — Portcullis

- **Contribution Type:** Projects / deployed contract (with GitHub repository + Tutorial)
- **Project Name:** Portcullis
- **One-Liner:** Cross-chain EVM <-> GenLayer protocol circuit-breaker vault that pauses withdrawals on verified security advisories and unpauses only after GenLayer validators confirm a patched release.
- **Description (<= 1,000 chars):**
  Portcullis is a bidirectional EVM <-> GenLayer circuit-breaker vault built on the canonical LayerZero V2 `BridgeCodec` v1 envelope and upgraded to GenVM v0.4 (`py-genlayer:kzybg95x...`) + Consensus v0.6 fee estimation (`genlayer-js@2.2.0`). EVM smart contracts (`PortcullisVault.sol`) hold ETH custody, enforce deterministic withdrawal freezes (`VaultPausedByGenLayerVerdict`), slash false-alarm bonds, award watcher bounties, and refund stalled petitions via deadline fallbacks. GenLayer validators (`PortcullisOracle.py`) run narrow, single-criterion judgments—RuleGate mandate vetting, incident trigger checks, and patched-release recovery checks—over immutable third-party sources (pinned GitHub Security Advisories, release changelogs, Wikipedia permanent revisions, IETF RFCs, and Archive.org `id_` snapshots) with independent `slice_sha256` + verbatim-quote verification and finality-gated `emit(on="finalized")` outbound bridging.
- **Public Repository:** https://github.com/khezzed/Portcullis
- **Live StudioNet Contract Explorer Links:**
  - `PortcullisOracle`: https://explorer-studio.genlayer.com/address/0x4a2351548e0f127c073C1E63F2D5DDab2Da7ff37
  - `GenLayerInbox`: https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7
  - `GenLayerOutbox`: https://explorer-studio.genlayer.com/address/0xa57a8b67B1D8Cf5a5C5b6a63D43834072F7460B3
  - `EvidenceProbe`: https://explorer-studio.genlayer.com/address/0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308
- **How-To Verification Steps:**
  1. Clone `https://github.com/khezzed/Portcullis` and run `npm install`.
  2. Run `npm run verify:proof` to verify 3/3 exact `gen_getContractCode` source parity and all 21 finalized StudioNet transactions in `deploy/proof.json`.
  3. Run `npm run test:evm`, `python tests/test_portcullis_oracle.py`, and `npm run test:service`.
  4. Run `npm --prefix frontend install && npm run dev:frontend` to launch the Portcullis security console.
- **Expected Outcomes Proven Live:**
  - Up-front vague RuleGate mandate rejected (`0x189f56af...`) and setup bond refunded.
  - Objective OpenZeppelin v4.9.4 Multicall mandate armed (`0xeb80b717...`), ETH deposited & withdrawn.
  - Real Wikipedia `Prompt_injection` (`revids=1289403591`) defeated as `TRIP_DENIED` (`0x21e0af10...`), slashing attacker bond.
  - Real `GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` (`0x36e74016...`), freezing EVM `withdraw()`.
  - Real OpenZeppelin `v4.9.5` `CHANGELOG.md` finalized as `RECOVERY_VERIFIED` (`0x438ff7f9...`), unlocking EVM `withdraw()`.
  - Deterministic EVM deadline timeout fallback (`expireStalledPetition`) cleanly refunds stalled bonds.
