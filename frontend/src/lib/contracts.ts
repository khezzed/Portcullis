import { ethers } from 'ethers';
import type { PetitionKind, PetitionRecord, PetitionStatus, VaultRecord, VaultStatus } from '../types';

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

export async function fetchLiveEvmState(
  rpcUrl: string,
  vaultAddress: string
): Promise<{ vaults: VaultRecord[]; petitions: PetitionRecord[] } | null> {
  if (!vaultAddress || vaultAddress === ethers.ZeroAddress) return null;
  const provider = new ethers.JsonRpcProvider(rpcUrl);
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
    petitions.push({
      id: Number(p.id),
      vaultId: Number(p.vaultId),
      kind: PETITION_KIND_MAP[Number(p.kind)] || 'RULE_VET',
      status: PETITION_STATUS_MAP[Number(p.status)] || 'PENDING',
      petitioner: p.petitioner,
      bondEth: ethers.formatEther(p.bondAmount),
      createdAt: Number(p.createdAt),
      deadline: Number(p.deadline),
      evidenceUrl: p.evidenceUrl,
      anchorHint: p.anchorHint,
      outboundMessageId: p.outboundMessageId,
      verdictMessageId: p.verdictMessageId,
      verdictLabel: VERDICT_LABEL_MAP[Number(p.verdict)] || 'PENDING',
      evidenceDigest: p.evidenceDigest,
      quote: p.quote,
    });
  }

  return { vaults, petitions };
}
