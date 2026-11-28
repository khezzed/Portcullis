export type VaultStatus =
  | 'VETTING'
  | 'ARMED'
  | 'REJECTED_RULE'
  | 'PAUSED_INCIDENT'
  | 'RECOVERED';

export type PetitionKind = 'RULE_VET' | 'TRIP_CHECK' | 'RECOVERY_CHECK';
export type PetitionStatus = 'PENDING' | 'RESOLVED_POSITIVE' | 'RESOLVED_NEGATIVE' | 'EXPIRED';

export interface VaultRecord {
  id: number;
  custodian: string;
  name: string;
  dependencyTarget: string;
  mandateText: string;
  mandateHash: string;
  status: VaultStatus;
  totalDepositedEth: string;
  watcherBountyEth: string;
  minWatcherBondEth: string;
  activeTripPetitionId: number;
  lastEvidenceDigest: string;
  lastVerdictQuote: string;
  lastBridgeMessageId: string;
  createdAt: number;
}

export interface PetitionRecord {
  id: number;
  vaultId: number;
  kind: PetitionKind;
  status: PetitionStatus;
  petitioner: string;
  bondEth: string;
  createdAt: number;
  deadline: number;
  evidenceUrl: string;
  anchorHint: string;
  outboundMessageId: string;
  verdictMessageId: string;
  verdictLabel: string;
  evidenceDigest: string;
  quote: string;
  evmTxHash?: string;
  glInboxTxHash?: string;
  glTxHash?: string;
  glOutboxChildTxHash?: string;
  deliveryTxHash?: string;
}

export interface StudioNetPetitionLive {
  petitionId: number;
  status: string;
  verdictLabel: string;
  sliceSha256: string;
  verbatimQuote: string;
  outboundDispatched: boolean;
}

export interface StudioNetLiveState {
  reachable: boolean;
  configLocked: boolean;
  petitionCount: number;
  outboxMessageCount: number;
  petitionsById: Record<number, StudioNetPetitionLive>;
}

export interface DeploymentConfig {
  evmNetwork: string;
  evmChainId: number;
  evmRpcUrl: string;
  evmExplorer: string;
  genlayerRpcUrl: string;
  genlayerExplorer: string;
  contracts: {
    portcullisVault: string;
    evmChainOutbox: string;
    hubInboundInbox: string;
    hubOutboundRouter: string;
    genlayerInbox: string;
    genlayerOutbox: string;
    portcullisOracle: string;
    evidenceProbe: string;
  };
  vaults: VaultRecord[];
  petitions: PetitionRecord[];
}
