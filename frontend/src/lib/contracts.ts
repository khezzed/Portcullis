import { ethers } from 'ethers';
import { createClient } from 'genlayer-js';
import { studionet } from 'genlayer-js/chains';
import type {
  PetitionKind,
  PetitionRecord,
  PetitionStatus,
  StudioNetLiveState,
  StudioNetPetitionLive,
  VaultRecord,
  VaultStatus,
} from '../types';

export const PORTCULLIS_VAULT_ABI = [
  'function getVaultCount() external view returns (uint256)',
  'function getPetitionCount() external view returns (uint256)',
  'function getVault(uint256 vaultId) external view returns (tuple(uint256 id, address custodian, string name, string dependencyTarget, string mandateText, bytes32 mandateHash, uint8 status, uint256 totalDeposited, uint256 watcherBountyPool, uint256 minWatcherBond, uint256 activeTripPetitionId, bytes32 lastEvidenceDigest, string lastVerdictQuote, bytes32 lastBridgeMessageId, uint64 createdAt))',
  'function getPetition(uint256 petitionId) external view returns (tuple(uint256 id, uint256 vaultId, uint8 kind, uint8 status, address petitioner, uint256 bondAmount, uint64 createdAt, uint64 deadline, string evidenceUrl, string anchorHint, bytes32 outboundMessageId, bytes32 verdictMessageId, uint8 verdict, bytes32 evidenceDigest, string quote))',
  'function userDeposits(uint256 vaultId, address user) external view returns (uint256)',
  'function claimableBalances(address user) external view returns (uint256)',
  'function minSetupBond() external view returns (uint256)',
  'function registerVault(string name, string dependencyTarget, string mandateText, uint256 minWatcherBond, uint64 vetTimeoutSeconds, bytes lzOptions) external payable returns (uint256, uint256, bytes32)',
  'function deposit(uint256 vaultId) external payable',
  'function withdraw(uint256 vaultId, uint256 amount) external',
  'function fundWatcherBounty(uint256 vaultId) external payable',
  'function submitTripPetition(uint256 vaultId, string evidenceUrl, string anchorHint, uint64 timeoutSeconds, bytes lzOptions) external payable returns (uint256, bytes32)',
  'function submitRecoveryPetition(uint256 vaultId, string evidenceUrl, string anchorHint, uint64 timeoutSeconds, bytes lzOptions) external payable returns (uint256, bytes32)',
  'function expireStalledPetition(uint256 petitionId) external',
  'function claimPayout() external',
];

const VAULT_STATUS_MAP: VaultStatus[] = [
  'VETTING',
  'ARMED',
  'REJECTED_RULE',
  'PAUSED_INCIDENT',
  'RECOVERED',
];

const PETITION_KIND_MAP: PetitionKind[] = ['RULE_VET', 'TRIP_CHECK', 'RECOVERY_CHECK'];
const PETITION_STATUS_MAP: PetitionStatus[] = [
  'PENDING',
  'RESOLVED_POSITIVE',
  'RESOLVED_NEGATIVE',
  'EXPIRED',
];
const VERDICT_LABEL_MAP = [
  'PENDING',
  'RULE_ACCEPTED',
  'RULE_REJECTED_VAGUE',
  'TRIP_CONFIRMED',
  'TRIP_DENIED',
  'RECOVERY_VERIFIED',
  'RECOVERY_DENIED',
];

export function shortHex(hex: string, lead = 6, tail = 4): string {
  if (!hex || hex.length <= lead + tail + 2) return hex || '—';
  return `${hex.slice(0, lead + 2)}…${hex.slice(-tail)}`;
}

function getField(obj: any, key: string): any {
  if (obj instanceof Map) return obj.get(key);
  return obj?.[key];
}

export function isLocalRpcBlockedInBrowser(rpcUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  const isLocalRpc = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(rpcUrl);
  return window.location.protocol === 'https:' && isLocalRpc;
}

export async function fetchLiveStudioNetState(
  genlayerRpcUrl: string,
  oracleAddress: string,
  outboxAddress: string
): Promise<StudioNetLiveState | null> {
  if (!oracleAddress || oracleAddress === ethers.ZeroAddress) return null;
  try {
    const glClient = createClient({
      chain: {
        ...studionet,
        rpcUrls: { default: { http: [genlayerRpcUrl] } },
      },
    });

    const [cfgRaw, idsRaw, outboxCountRaw] = await Promise.all([
      glClient.readContract({
        address: oracleAddress as `0x${string}`,
        functionName: 'get_config',
        args: [],
      }),
      glClient.readContract({
        address: oracleAddress as `0x${string}`,
        functionName: 'get_petition_ids',
        args: [],
      }),
      glClient.readContract({
        address: outboxAddress as `0x${string}`,
        functionName: 'get_message_count',
        args: [],
      }),
    ]);

    const ids: number[] = Array.isArray(idsRaw) ? idsRaw.map((x: any) => Number(x)) : [];
    const petitionsById: Record<number, StudioNetPetitionLive> = {};

    const fetched = await Promise.all(
      ids.map(async (pid) => {
        const p = await glClient.readContract({
          address: oracleAddress as `0x${string}`,
          functionName: 'get_petition',
          args: [pid],
        });
        return { pid, p };
      })
    );

    for (const { pid, p } of fetched) {
      petitionsById[pid] = {
        petitionId: pid,
        status: String(getField(p, 'status') || ''),
        verdictLabel: String(getField(p, 'verdict_label') || ''),
        sliceSha256: String(getField(p, 'slice_sha256') || ''),
        verbatimQuote: String(getField(p, 'verbatim_quote') || ''),
        outboundDispatched: Boolean(getField(p, 'outbound_dispatched')),
      };
    }

    return {
      reachable: true,
      configLocked: Boolean(getField(cfgRaw, 'config_locked')),
      petitionCount: Number(getField(cfgRaw, 'petition_count') ?? ids.length),
      outboxMessageCount: Number(outboxCountRaw ?? 0),
      petitionsById,
    };
  } catch {
    return null;
  }
}

export async function fetchLiveEvmState(
  rpcUrl: string,
  chainId: number,
  vaultAddress: string
): Promise<{ vaults: VaultRecord[]; petitions: PetitionRecord[] } | null> {
  if (!rpcUrl || !vaultAddress || vaultAddress === ethers.ZeroAddress) return null;
  if (isLocalRpcBlockedInBrowser(rpcUrl)) return null;

  try {
    const probe = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: AbortSignal.timeout(3500),
    });
    if (!probe.ok) return null;
  } catch {
    return null;
  }

  const staticNet = ethers.Network.from(chainId);
  const provider = new ethers.JsonRpcProvider(rpcUrl, staticNet, {
    staticNetwork: staticNet,
    cacheTimeout: -1,
  });

  try {
    const code = await provider.getCode(vaultAddress);
    if (code === '0x') return null;

    const contract = new ethers.Contract(vaultAddress, PORTCULLIS_VAULT_ABI, provider);
    const vCount = Number(await contract.getVaultCount());
    const pCount = Number(await contract.getPetitionCount());

    const vaults: VaultRecord[] = [];
    for (let i = 1; i <= vCount; i++) {
      const v = await contract.getVault(i);
      vaults.push({
        id: Number(v.id),
        custodian: v.custodian,
        name: v.name,
        dependencyTarget: v.dependencyTarget,
        mandateText: v.mandateText,
        mandateHash: v.mandateHash,
        status: VAULT_STATUS_MAP[Number(v.status)] || 'VETTING',
        totalDepositedEth: ethers.formatEther(v.totalDeposited),
        watcherBountyEth: ethers.formatEther(v.watcherBountyPool),
        minWatcherBondEth: ethers.formatEther(v.minWatcherBond),
        activeTripPetitionId: Number(v.activeTripPetitionId),
        lastEvidenceDigest: v.lastEvidenceDigest,
        lastVerdictQuote: v.lastVerdictQuote,
        lastBridgeMessageId: v.lastBridgeMessageId,
        createdAt: Number(v.createdAt),
      });
    }

    const petitions: PetitionRecord[] = [];
    for (let i = 1; i <= pCount; i++) {
      const p = await contract.getPetition(i);
      const pStatus = PETITION_STATUS_MAP[Number(p.status)] || 'PENDING';
      petitions.push({
        id: Number(p.id),
        vaultId: Number(p.vaultId),
        kind: PETITION_KIND_MAP[Number(p.kind)] || 'RULE_VET',
        status: pStatus,
        petitioner: p.petitioner,
        bondEth: ethers.formatEther(p.bondAmount),
        createdAt: Number(p.createdAt),
        deadline: Number(p.deadline),
        evidenceUrl: p.evidenceUrl,
        anchorHint: p.anchorHint,
        outboundMessageId: p.outboundMessageId,
        verdictMessageId: p.verdictMessageId,
        verdictLabel: pStatus === 'EXPIRED' ? 'EXPIRED' : VERDICT_LABEL_MAP[Number(p.verdict)] || 'PENDING',
        evidenceDigest: p.evidenceDigest,
        quote: p.quote,
      });
    }

    return { vaults, petitions };
  } catch {
    return null;
  } finally {
    provider.destroy();
  }
}
