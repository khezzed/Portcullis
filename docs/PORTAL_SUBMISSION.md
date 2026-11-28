# GenLayer Portal Submission Fields — Portcullis

- **Contribution Type:** Projects / deployed contract (with GitHub repository + Tutorial)
- **Project Name:** Portcullis
- **One-Liner:** Cross-chain EVM <-> GenLayer protocol circuit-breaker vault that pauses withdrawals on verified security advisories and unpauses only after GenLayer validators confirm a patched release.
- **Description (<= 1,000 chars):**
  Portcullis is a bidirectional EVM <-> GenLayer circuit-breaker vault built on the canonical LayerZero V2 BridgeCodec v1 envelope and upgraded to GenVM v0.4 (py-genlayer:kzybg95x...) + Consensus v0.6 fee estimation (genlayer-js@2.2.0). Plain Solidity (PortcullisVault.sol) holds ETH custody, enforces withdrawal freezes (VaultPausedByGenLayerVerdict), slashes false-alarm bonds, awards watcher bounties, and settles stalled petitions via deterministic deadlines. GenLayer validators (PortcullisOracle.py) execute narrow, single-criterion judgments—RuleGate mandate vetting, incident trip verification, and patched-release recovery verification—over immutable third-party sources (pinned GitHub Security Advisories, release changelogs, strict Wikipedia revids, IETF RFCs, and Archive.org id_ + CDX) with independent slice_sha256 + verbatim-quote verification and finality-gated emit(on="finalized") outbound bridging.
- **Live Frontend URL:** https://portcullis-three.vercel.app
- **Public Repository:** https://github.com/khezzed/Portcullis
- **Live StudioNet Contract Explorer Links:**
  - `PortcullisOracle`: https://explorer-studio.genlayer.com/address/0x3005BBEbCc0cDCF043228e0C2C5B0820e36e8361
  - `GenLayerInbox`: https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7
  - `GenLayerOutbox`: https://explorer-studio.genlayer.com/address/0x533Bd1E1c0316F25ca21A49Fa6FB33f642517e15
  - `EvidenceProbe`: https://explorer-studio.genlayer.com/address/0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308
- **How-To Verification Steps:**
  1. Open https://portcullis-three.vercel.app (queries live StudioNet PortcullisOracle & GenLayerOutbox via genlayer-js and displays clickable StudioNet Explorer verdict links).
  2. Clone https://github.com/khezzed/Portcullis and install dependencies (`npm install && npm --prefix smart-contracts install && npm --prefix service install && npm --prefix frontend install`).
  3. Run `npm run verify:proof` to verify 4/4 exact `gen_getContractCode` source parity and all 38 finalized & successful StudioNet transactions in `deploy/proof.json`.
  4. Run `npm run test:evm`, `python tests/test_portcullis_oracle.py`, and `npm run test:service`.
- **Expected Outcomes Proven Live (9 Scenarios, 38 StudioNet Finalized Txs + 41 EVM Txs across 5 Distinct EOA Roles):**
  1. Vague RuleGate mandate rejected (`0x7f0ff997...` -> `0x4238a225...`), setup bond refunded to Custodian.
  2. Objective OpenZeppelin v4.9.4 Multicall mandate armed (`0xd134dee5...` -> `0x011a8317...`), Depositor ETH deposited & withdrawn.
  3. Mutable `/main/` URL deterministically rejected (`0xfc152328...`, `NON_IMMUTABLE_SOURCE_URL`, zero LLM call), Attacker bond slashed.
  4. Real Wikipedia `Prompt_injection` (`revids=1289403591`) defeated as `TRIP_DENIED` (`0x278e9b03...`), Attacker bond slashed.
  5. Real unrelated advisory `GHSA-wprv-93r4-jj2p` (MerkleProof) rejected as `TRIP_DENIED` (`0x33f1cfe9...`), Attacker bond slashed.
  6. Real `GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` (`0x5147cf7b...` -> `0x78acc508...`), freezing EVM `withdraw()` and rewarding Watcher.
  7. Bogus recovery using `IETF RFC 2104` rejected as `RECOVERY_DENIED` (`0xd3adc292...`), keeping vault paused and slashing Attacker bond.
  8. Real OpenZeppelin `v4.9.5` `CHANGELOG.md` finalized as `RECOVERY_VERIFIED` (`0x13f16ca6...` -> `0x4f2a2825...`), unlocking EVM `withdraw()`.
  9. Short-TTL (35s) petition expired via deterministic EVM deadline (`expireStalledPetition`), refunding Custodian bond with exact ETH conservation (`0.0015 - 0.0013 == 0.0002 ETH`).
