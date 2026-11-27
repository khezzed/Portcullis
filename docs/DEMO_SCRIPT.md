# Portcullis — Two-Minute Reviewer Demo Script

1. **Verify Live On-Chain Parity & Finalized StudioNet Transactions (20s)**
   ```bash
   npm run verify:proof
   ```
   Confirms byte-for-byte `gen_getContractCode` parity on StudioNet for `GenLayerInbox`, `GenLayerOutbox`, and `PortcullisOracle`, plus terminal `FINALIZED` status across all 21 StudioNet transactions in `deploy/proof.json`.

2. **Inspect the Product-First Portcullis Console (30s)**
   ```bash
   npm run dev:frontend
   ```
   Open the local URL. Review the obsidian & amber security console:
   - **Vault #2 (`OpenZeppelin Multicall Treasury`)** shows the frozen Watch Mandate, ETH TVL, custody Deposit/Withdraw controls, and the 5-hop bridge pipeline (`EvmOutbox -> HubInbox -> GenLayer Oracle + Appeal -> GL Outbox -> Vault Gate`).
   - Inspect Petition #3 (Wikipedia `Prompt_injection` rev `1289403591` neutralized as `TRIP_DENIED`), Petition #4 (`GHSA-699g-q6qh-q4v8` finalized as `TRIP_CONFIRMED` with verbatim quote), and Petition #5 (`OpenZeppelin v4.9.5 CHANGELOG.md` finalized as `RECOVERY_VERIFIED` unlocking withdrawals).
   - Click **Protocol Contracts & Proof** in the footer to view StudioNet Explorer links without cluttering the main operator UI.

3. **Run Automated EVM + BridgeCodec + Oracle Tests (30s)**
   ```bash
   npm run test:evm
   python tests/test_portcullis_oracle.py
   npm run test:service
   ```
   Verifies the Solidity `VaultPausedByGenLayerVerdict` withdrawal freeze, false-alarm bond slash, watcher bounty reward, recovery unpause, deadline timeout refund, unauthorized bridge sender rejections, and `BridgeCodec` v1 round-trip compatibility.

4. **Inspect Live StudioNet Explorer Contracts (40s)**
   - `PortcullisOracle`: https://explorer-studio.genlayer.com/address/0x4a2351548e0f127c073C1E63F2D5DDab2Da7ff37
   - `GenLayerInbox`: https://explorer-studio.genlayer.com/address/0xAae9ea773F8461402F0224439fE43eCb5e6e8eC7
   - `GenLayerOutbox`: https://explorer-studio.genlayer.com/address/0xa57a8b67B1D8Cf5a5C5b6a63D43834072F7460B3
