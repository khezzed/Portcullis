import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createAccount,
  createClient,
  generatePrivateKey,
  isSuccessful,
  type TransactionFeeEstimate,
} from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const origFetch = globalThis.fetch;
globalThis.fetch = (url: any, init: any = {}) => {
  const headers = new Headers(init?.headers || {});
  if (!headers.has('User-Agent')) {
    headers.set('User-Agent', BROWSER_UA);
  }
  return origFetch(url, { ...init, headers });
};

export const STUDIONET_RPC = process.env.GENLAYER_RPC_URL || 'https://studio.genlayer.com/api';
export const STUDIONET_EXPLORER = 'https://explorer-studio.genlayer.com';
export const STUDIONET_CHAIN_ID = 61999;

const STATE_FILE = path.resolve('deploy/state.json');

export function sha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function loadContractLF(relPath: string): { code: string; sha256Hex: string } {
  const raw = fs.readFileSync(path.resolve(relPath));
  if (raw.includes(Buffer.from('\r\n'))) {
    throw new Error(`CRLF detected in ${relPath}; convert to LF before deploying.`);
  }
  return { code: raw.toString('utf-8'), sha256Hex: sha256(raw) };
}

export function loadState(): Record<string, any> {
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
    } catch {
      return {};
    }
  }
  return {};
}

export function saveState(patch: Record<string, any>): Record<string, any> {
  const current = loadState();
  const updated = { ...current, ...patch, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(updated, null, 2) + '\n', 'utf-8');
  return updated;
}

export function getOrCreateActor(role: string) {
  const state = loadState();
  const actors = state.actors || {};
  let pk: string | undefined = actors[role]?.privateKey;
  if (!pk || typeof pk !== 'string' || pk.length !== 66) {
    pk = generatePrivateKey();
    const acc = createAccount(pk as `0x${string}`);
    actors[role] = { privateKey: pk, address: acc.address };
    saveState({ actors });
  }
  const account = createAccount(pk as `0x${string}`);
  const client = createClient({
    chain: {
      ...studionet,
      rpcUrls: { default: { http: [STUDIONET_RPC] } },
    },
    account,
  });
  return { client, account, privateKey: pk };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function withRetry<T>(fn: () => Promise<T>, label: string, maxAttempts = 5): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= maxAttempts; i++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err);
      const retryable = /429|-32429|-32603|Internal database error|InternalRpcError|timeout|ECONNRESET|502|503|504|fetch failed|Unexpected token|UnknownRpcError|DOCTYPE/i.test(msg);
      if (!retryable || i === maxAttempts) throw err;
      const delay = 4000 * i;
      console.warn(`  [RETRY ${i}/${maxAttempts}] ${label}: ${msg.slice(0, 120)} -> waiting ${delay}ms`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

export async function quoteFees(client: any, extraMessageFees = false): Promise<TransactionFeeEstimate> {
  return withRetry(
    () =>
      client.estimateTransactionFees(
        extraMessageFees
          ? {
              leaderTimeunitsAllocation: 120n,
              validatorTimeunitsAllocation: 120n,
              totalMessageFees: 20_000_000_000_000_000n,
            }
          : undefined
      ),
    'estimateTransactionFees'
  );
}

export async function deployAndFinalize(
  client: any,
  relPath: string,
  args: any[] = [],
  label = relPath
): Promise<{ address: string; txHash: string; receipt: any; sha256Hex: string }> {
  const { code, sha256Hex } = loadContractLF(relPath);
  const fees = await quoteFees(client);
  console.log(`  [DEPLOY] ${label} (feeValue=${fees.feeValue.toString()})...`);
  const txHash = await withRetry(
    () =>
      client.deployContract({
        code,
        args,
        fees: {
          distribution: fees.distribution,
          messageAllocations: fees.messageAllocations,
          feeValue: fees.feeValue,
        },
      }),
    `deploy ${label}`
  );
  console.log(`  [DEPLOY] txHash=${txHash}`);
  const receipt = await client.waitForFinalization({
    hash: txHash,
    interval: 7000,
    retries: 60,
  });
  if (!isSuccessful(receipt)) {
    throw new Error(`Deploy ${label} failed: status=${receipt.status_name} result=${receipt.result_name}`);
  }
  const address =
    receipt.data?.contract_address ||
    receipt.to_address ||
    receipt.consensus_data?.leader_receipt?.[0]?.execution_result;
  if (!address) {
    throw new Error(`Could not extract contract address from deploy receipt for ${label}`);
  }
  console.log(`  [DEPLOY] ${label} finalized at ${address}`);
  return { address, txHash, receipt, sha256Hex };
}

export async function writeAndFinalize(
  client: any,
  address: `0x${string}`,
  functionName: string,
  args: any[] = [],
  opts: { extraMessageFees?: boolean; label?: string } = {}
): Promise<{ txHash: string; receipt: any; ok: boolean }> {
  const label = opts.label || `${functionName}`;
  let fees: TransactionFeeEstimate;
  try {
    fees = await withRetry(
      () =>
        client.estimateTransactionFeesForWrite({
          address,
          functionName,
          args,
        }),
      `estimateTransactionFeesForWrite ${label}`
    );
  } catch (err: any) {
    console.warn(
      `  [FEE FALLBACK] estimateTransactionFeesForWrite(${label}): ${String(err?.message || err).slice(0, 100)}`
    );
    fees = await quoteFees(client, Boolean(opts.extraMessageFees));
  }
  console.log(
    `  [WRITE] ${label} (feeValue=${fees.feeValue.toString()}, msgAllocs=${fees.messageAllocations?.length ?? 0})...`
  );
  const txHash = await withRetry(
    () =>
      client.writeContract({
        address,
        functionName,
        args,
        fees: {
          distribution: fees.distribution,
          messageAllocations: fees.messageAllocations,
          feeValue: fees.feeValue,
        },
      }),
    `write ${label}`
  );
  console.log(`  [WRITE] ${label} txHash=${txHash}`);
  const receipt = await withRetry(
    () =>
      client.waitForFinalization({
        hash: txHash,
        interval: 8000,
        retries: 80,
      }),
    `waitForFinalization ${label}`
  );
  const ok = isSuccessful(receipt);
  console.log(
    `  [WRITE] ${label} finalized status=${receipt.status_name} result=${receipt.result_name} ok=${ok}`
  );
  return { txHash, receipt, ok };
}
