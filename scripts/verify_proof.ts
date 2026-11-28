import fs from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { createClient, isSuccessful } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';
import { STUDIONET_RPC } from './studionet.ts';

async function isEvmRpcReachable(rpcUrl: string): Promise<boolean> {
  try {
    const resp = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: AbortSignal.timeout(4000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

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
    ['EvidenceProbe', proof.contracts.evidenceProbe, 'intelligent-contracts/evidence_probe.py'],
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
  let evmSkipped = 0;
  let evmProvider: ethers.JsonRpcProvider | null = null;

  try {
    const evmReachable = proof.evmRpcUrl ? await isEvmRpcReachable(proof.evmRpcUrl) : false;
    if (evmReachable && proof.evmRpcUrl) {
      const staticNet = ethers.Network.from(Number(proof.evmChainId || 31337));
      evmProvider = new ethers.JsonRpcProvider(proof.evmRpcUrl, staticNet, {
        staticNetwork: staticNet,
        cacheTimeout: -1,
      });
    } else if (proof.evmRpcUrl) {
      console.log(`  [NOTE] EVM RPC (${proof.evmRpcUrl}) not running locally; skipping local EVM receipt check.`);
    }

    for (const tx of proof.transactions) {
      if (tx.chain === 'studionet') {
        const rec: any = await glClient.getTransaction({ hash: tx.txHash });
        const status = rec?.status_name || rec?.statusName || String(rec?.status);
        const finalized = status === 'FINALIZED' || status === '7';
        if (!finalized || !isSuccessful(rec)) {
          throw new Error(
            `StudioNet tx ${tx.txHash} (${tx.step}) failed verification: status=${status}, result=${rec?.result_name || rec?.result}`
          );
        }
        glVerified++;
      } else if (tx.chain === 'evm') {
        if (evmProvider) {
          const rec = await evmProvider.getTransactionReceipt(tx.txHash);
          if (!rec || rec.status !== 1) {
            throw new Error(`EVM tx ${tx.txHash} (${tx.step}) not confirmed with status=1`);
          }
          evmVerified++;
        } else {
          evmSkipped++;
        }
      }
    }

    console.log(
      `\nVERIFIED: ${glVerified} StudioNet FINALIZED & SUCCESSFUL txs + ${evmVerified} EVM confirmed txs` +
        (evmSkipped ? ` (${evmSkipped} local EVM txs skipped while node offline)` : '') +
        ` + ${glContracts.length}/${glContracts.length} exact GenLayer source parity.`
    );
  } finally {
    evmProvider?.destroy();
  }
}

main().catch((err) => {
  console.error('Proof verification failed:', err);
  process.exit(1);
});
