# Portcullis — Two-Minute Reviewer Demo Script

1. **Verify Live On-Chain Parity & Finalized StudioNet Transactions (20s)**
   ```bash
   npm run verify:proof
   ```
   Confirms byte-for-byte `gen_getContractCode` parity on StudioNet for all 4 live contracts (`EvidenceProbe`, `GenLayerInbox`, `GenLayerOutbox`, `PortcullisOracle`), plus terminal `FINALIZED` & successful status across all **38 StudioNet transactions** in `deploy/proof.json` (and exits cleanly without hanging when no local Hardhat node is running).

2. **Inspect the Live Product-First Portcullis Console (30s)**
   Open **[https://portcullis-three.vercel.app](https://portcullis-three.vercel.app)** (or run `npm run dev:frontend`):
   - Top bar displays live **GenLayer StudioNet (61999)** connectivity read directly from `PortcullisOracle` and `GenLayerOutbox` via `genlayer-js@2.2.0` (`Live (8 verdicts)`).
   - **Vault #2 (`OpenZeppelin Multicall Treasury`)** shows the frozen Watch Mandate, separate Deposit/Withdraw ETH inputs, Watcher Bounty Pool, and the 5-hop bridge pipeline (`EvmOutbox -> HubInbox -> GenLayer Oracle + Appeal -> GL Outbox -> Vault Gate`) with clickable StudioNet Explorer transaction links on every bridged petition:
     - Petition #3: mutable `/main/` URL deterministically rejected (`NON_IMMUTABLE_SOURCE_URL`).
     - Petition #4: Wikipedia `Prompt_injection` (`revids=1289403591`) defeated (`TRIP_DENIED`).
     - Petition #5: unrelated `GHSA-wprv-93r4-jj2p` (MerkleProof) rejected (`TRIP_DENIED`).
     - Petition #6: real `GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` with verbatim quote, freezing EVM `withdraw()`.
     - Petition #7: unrelated `IETF RFC 2104` bogus recovery rejected (`RECOVERY_DENIED`), keeping vault paused.
     - Petition #8: real OpenZeppelin `v4.9.5` `CHANGELOG.md` finalized as `RECOVERY_VERIFIED`, unlocking EVM `withdraw()`.
   - **Vault #3 (`Short-TTL Timeout Guard`)** shows Petition #9 (`EXPIRED`) with Hops 3–5 accurately marked timed out / never emitted on GenLayer.
   - Click **Protocol Contracts & Proof** in the footer to open StudioNet Explorer links for all 4 live contracts.

3. **Run Automated EVM + BridgeCodec + Oracle Tests (30s)**
   ```bash
   npm run test:evm
   python tests/test_portcullis_oracle.py
   npm run test:service
   ```
   Runs 4 Hardhat Solidity tests (including `VaultPausedByGenLayerVerdict`, `RECOVERY_DENIED`, `VaultRejectedRule`, `InvalidVerdictForPetition` bounds checking, `EvmChainOutbox` local fee guard, `receive()`, pagination, and exact ETH conservation), 7 Python oracle tests (including ABI decoding, access/EID guards, Byzantine `validator_fn` checks, and Archive.org CDX checks), and `BridgeCodec` v1 round-trip tests.

4. **Inspect Live StudioNet Explorer Contracts (40s)**
   - `PortcullisOracle`: https://explorer-studio.genlayer.com/address/0x3005BBEbCc0cDCF043228e0C2C5B0820e36e8361
   - `GenLayerInbox`: https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7
   - `GenLayerOutbox`: https://explorer-studio.genlayer.com/address/0x533Bd1E1c0316F25ca21A49Fa6FB33f642517e15
   - `EvidenceProbe`: https://explorer-studio.genlayer.com/address/0x62A3083c3f07b02B12c8C2fB9C9D23501E71B308
