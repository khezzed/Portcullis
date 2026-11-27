import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { createClient, isSuccessful } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';
import { STUDIONET_RPC } from './studionet.ts';

async function main() {
  const proofPath = path.resolve('deploy/proof.json');
  if (!fs.existsSync(proofPath)) {
    throw new Error('deploy/proof.json not found. Run live proof first.');
  }
  const proof = JSON.parse(fs.readFileSync(proofPath, 'utf-8'));
  const glClient = createClient({
    chain: { ...studionet, rpcUrls: { default: { http: [STUDIONET_RPC] } } },
  });

  console.log('Verifying Portcullis live on-chain proof...');
  const glContracts: Array<[string, string, string]> = [
    ['GenLayerInbox', proof.contracts.genlayerInbox, 'intelligent-contracts/genlayer_inbox.py'],
    ['GenLayerOutbox', proof.contracts.genlayerOutbox, 'intelligent-contracts/genlayer_outbox.py'],
    ['PortcullisOracle', proof.contracts.portcullisOracle, 'intelligent-contracts/portcullis_oracle.py'],
  ];

  for (const [name, addr, file] of glContracts) {
    const localCode = fs.readFileSync(path.resolve(file), 'utf-8');
    const remoteCode = await glClient.getContractCode(addr as `0x${string}`);
    const match = localCode === remoteCode;
    console.log(`  [StudioNet Code Parity] ${name} (${addr}): ${match ? 'EXACT MATCH' : 'MISMATCH'}`);
    if (!match) throw new Error(`Source code mismatch for ${name}`);
  }

  let glVerified = 0;
  let evmVerified = 0;
  let evmReachable = false;
  const evmProvider = proof.evmRpcUrl ? new ethers.JsonRpcProvider(proof.evmRpcUrl) : null;
  if (evmProvider) {
    try {
      await evmProvider.getBlockNumber();
      evmReachable = true;
    } catch {
      console.log(`  [NOTE] EVM RPC (${proof.evmRpcUrl}) not running locally; skipping local EVM receipt check.`);
    }
  }

  for (const tx of proof.transactions) {
    if (tx.chain === 'studionet') {
      const rec: any = await glClient.getTransaction({ hash: tx.txHash });
      const status = rec?.status_name || rec?.statusName || String(rec?.status);
      if (status !== 'FINALIZED' && status !== '7' && !isSuccessful(rec)) {
        throw new Error(`StudioNet tx ${tx.txHash} (${tx.step}) is ${status}, not FINALIZED`);
      }
      glVerified++;
    } else if (tx.chain === 'evm' && evmProvider && evmReachable) {
      const rec = await evmProvider.getTransactionReceipt(tx.txHash);
      if (!rec || rec.status !== 1) {
        throw new Error(`EVM tx ${tx.txHash} (${tx.step}) not confirmed with status=1`);
      }
      evmVerified++;
    }
  }

  console.log(`\nVERIFIED: ${glVerified} StudioNet FINALIZED txs + ${evmVerified} EVM confirmed txs + 3/3 exact GenLayer source parity.`);
}

main().catch((err) => {
  console.error('Proof verification failed:', err);
  process.exit(1);
});
