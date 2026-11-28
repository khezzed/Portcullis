import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ethers } from 'ethers';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  Lock,
  Unlock,
  Plus,
  RefreshCw,
  Wallet,
  ExternalLink,
  ArrowDownToLine,
  ArrowUpFromLine,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { INITIAL_DEPLOYMENT } from './data/snapshot';
import {
  PORTCULLIS_VAULT_ABI,
  fetchLiveEvmState,
  fetchLiveStudioNetState,
  isLocalRpcBlockedInBrowser,
  shortHex,
} from './lib/contracts';
import type { PetitionRecord, StudioNetLiveState, VaultRecord } from './types';

declare global {
  interface Window {
    ethereum?: any;
  }
}

export function App() {
  const [vaults, setVaults] = useState<VaultRecord[]>(INITIAL_DEPLOYMENT.vaults);
  const [petitions, setPetitions] = useState<PetitionRecord[]>(INITIAL_DEPLOYMENT.petitions);
  const [selectedVaultId, setSelectedVaultId] = useState<number>(
    INITIAL_DEPLOYMENT.vaults[1]?.id ?? INITIAL_DEPLOYMENT.vaults[0]?.id ?? 1
  );
  const [syncing, setSyncing] = useState(false);
  const [evmLive, setEvmLive] = useState(false);
  const [studioLive, setStudioLive] = useState<StudioNetLiveState | null>(null);
  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [claimableEth, setClaimableEth] = useState<string>('0');
  const [userDepositEth, setUserDepositEth] = useState<string>('0');

  const [depositInput, setDepositInput] = useState('0.0005');
  const [withdrawInput, setWithdrawInput] = useState('0.0001');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showPetitionModal, setShowPetitionModal] = useState<'TRIP' | 'RECOVERY' | null>(null);
  const [showAuditModal, setShowAuditModal] = useState(false);

  // Register vault form
  const [regName, setRegName] = useState('');
  const [regDep, setRegDep] = useState('@openzeppelin/contracts@4.9.4 (Multicall)');
  const [regMandate, setRegMandate] = useState(
    'Trip circuit breaker if an immutable third-party security advisory discloses duplicated execution or unauthorized asset transfer in the monitored package.'
  );
  const [regBond, setRegBond] = useState('0.0001');

  // Petition form
  const [petUrl, setPetUrl] = useState('');
  const [petAnchor, setPetAnchor] = useState('');
  const [petBond, setPetBond] = useState('0.0001');

  const activeVault = useMemo(
    () => vaults.find((v) => v.id === selectedVaultId) || vaults[0] || null,
    [vaults, selectedVaultId]
  );

  const activePetitions = useMemo(
    () => (activeVault ? petitions.filter((p) => p.vaultId === activeVault.id) : []),
    [petitions, activeVault]
  );

  const syncChains = useCallback(async () => {
    setSyncing(true);
    try {
      const [liveStudio, liveEvm] = await Promise.all([
        fetchLiveStudioNetState(
          INITIAL_DEPLOYMENT.genlayerRpcUrl,
          INITIAL_DEPLOYMENT.contracts.portcullisOracle,
          INITIAL_DEPLOYMENT.contracts.genlayerOutbox
        ),
        fetchLiveEvmState(
          INITIAL_DEPLOYMENT.evmRpcUrl,
          INITIAL_DEPLOYMENT.evmChainId,
          INITIAL_DEPLOYMENT.contracts.portcullisVault
        ),
      ]);

      if (liveStudio) {
        setStudioLive(liveStudio);
      }

      const txLinkByPetitionId = new Map(
        INITIAL_DEPLOYMENT.petitions.map((p) => [
          p.id,
          {
            evmTxHash: p.evmTxHash,
            glInboxTxHash: p.glInboxTxHash,
            glTxHash: p.glTxHash,
            glOutboxChildTxHash: p.glOutboxChildTxHash,
            deliveryTxHash: p.deliveryTxHash,
          },
        ])
      );

      if (liveEvm && liveEvm.vaults.length > 0) {
        setEvmLive(true);
        setVaults(liveEvm.vaults);
        setPetitions(
          liveEvm.petitions.map((p) => {
            const links = txLinkByPetitionId.get(p.id);
            const glRec = liveStudio?.petitionsById[p.id];
            return {
              ...p,
              ...links,
              quote: p.quote || glRec?.verbatimQuote || '',
            };
          })
        );
      } else {
        setEvmLive(false);
        if (liveStudio) {
          setPetitions((prev) =>
            prev.map((p) => {
              const glRec = liveStudio.petitionsById[p.id];
              if (!glRec) return p;
              return {
                ...p,
                quote: p.quote || glRec.verbatimQuote || '',
              };
            })
          );
        }
      }

      if (
        walletAddr &&
        activeVault &&
        liveEvm &&
        !isLocalRpcBlockedInBrowser(INITIAL_DEPLOYMENT.evmRpcUrl) &&
        INITIAL_DEPLOYMENT.contracts.portcullisVault !== ethers.ZeroAddress
      ) {
        const staticNet = ethers.Network.from(INITIAL_DEPLOYMENT.evmChainId);
        const provider = new ethers.JsonRpcProvider(INITIAL_DEPLOYMENT.evmRpcUrl, staticNet, {
          staticNetwork: staticNet,
          cacheTimeout: -1,
        });
        try {
          const c = new ethers.Contract(
            INITIAL_DEPLOYMENT.contracts.portcullisVault,
            PORTCULLIS_VAULT_ABI,
            provider
          );
          const [cb, ud] = await Promise.all([
            c.claimableBalances(walletAddr),
            c.userDeposits(activeVault.id, walletAddr),
          ]);
          setClaimableEth(ethers.formatEther(cb));
          setUserDepositEth(ethers.formatEther(ud));
        } finally {
          provider.destroy();
        }
      }
    } finally {
      setSyncing(false);
    }
  }, [walletAddr, activeVault]);

  useEffect(() => {
    syncChains();
  }, [syncChains]);

  const connectWallet = async () => {
    if (!window.ethereum) {
      setNotice({ tone: 'err', text: 'MetaMask / EIP-1193 wallet not detected in this browser.' });
      return;
    }
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      const accounts = await provider.send('eth_requestAccounts', []);
      setWalletAddr(accounts[0]);
      setNotice({ tone: 'ok', text: `Connected wallet ${shortHex(accounts[0])}` });
    } catch (e: any) {
      setNotice({ tone: 'err', text: e?.message || 'Wallet connection rejected.' });
    }
  };

  const getWriteContract = async () => {
    if (!window.ethereum) throw new Error('Install MetaMask to sign EVM transactions.');
    const provider = new ethers.BrowserProvider(window.ethereum);
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== INITIAL_DEPLOYMENT.evmChainId) {
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: `0x${INITIAL_DEPLOYMENT.evmChainId.toString(16)}` }],
      });
    }
    const signer = await provider.getSigner();
    return new ethers.Contract(
      INITIAL_DEPLOYMENT.contracts.portcullisVault,
      PORTCULLIS_VAULT_ABI,
      signer
    );
  };

  const runTx = async (label: string, fn: (c: ethers.Contract) => Promise<any>) => {
    setBusy(true);
    setNotice(null);
    try {
      const c = await getWriteContract();
      const tx = await fn(c);
      setNotice({ tone: 'ok', text: `${label} submitted (${shortHex(tx.hash)}). Waiting for confirmation…` });
      await tx.wait();
      setNotice({ tone: 'ok', text: `${label} confirmed on ${INITIAL_DEPLOYMENT.evmNetwork}.` });
      await syncChains();
    } catch (e: any) {
      const msg = e?.shortMessage || e?.reason || e?.message || String(e);
      setNotice({ tone: 'err', text: `${label} reverted/failed: ${msg}` });
    } finally {
      setBusy(false);
    }
  };

  const totalTvl = useMemo(
    () => vaults.reduce((acc, v) => acc + Number(v.totalDepositedEth || 0), 0),
    [vaults]
  );
  const armedCount = useMemo(
    () => vaults.filter((v) => v.status === 'ARMED' || v.status === 'RECOVERED').length,
    [vaults]
  );
  const pausedCount = useMemo(
    () => vaults.filter((v) => v.status === 'PAUSED_INCIDENT').length,
    [vaults]
  );
  const bridgedVerdictsCount = useMemo(
    () =>
      studioLive?.outboxMessageCount ??
      petitions.filter((p) => p.status === 'RESOLVED_POSITIVE' || p.status === 'RESOLVED_NEGATIVE').length,
    [studioLive, petitions]
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Shield size={20} />
          </div>
          <div>
            <div className="brand-title">PORTCULLIS</div>
            <div className="brand-sub">Cross-Chain Protocol Circuit Breaker</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="chain-pill">
            <span className={`dot ${evmLive ? '' : 'muted-dot'}`} />
            {INITIAL_DEPLOYMENT.evmNetwork} ({INITIAL_DEPLOYMENT.evmChainId}) · {evmLive ? 'Live' : 'Proof Snapshot'}
          </span>
          <span className="chain-pill">
            <span className={`dot ${studioLive?.reachable ? '' : 'amber'}`} />
            GenLayer StudioNet (61999) · {studioLive?.reachable ? `Live (${studioLive.outboxMessageCount} verdicts)` : 'Connecting'}
          </span>
          <button className="btn" onClick={syncChains} disabled={syncing}>
            <RefreshCw size={15} /> {syncing ? 'Syncing…' : 'Sync'}
          </button>
          <button className="btn btn-primary" onClick={() => setShowRegisterModal(true)}>
            <Plus size={15} /> Protect Vault
          </button>
          <button className="btn" onClick={connectWallet}>
            <Wallet size={15} /> {walletAddr ? shortHex(walletAddr) : 'Connect Wallet'}
          </button>
        </div>
      </header>

      {notice && <div className={`toast ${notice.tone}`}>{notice.text}</div>}

      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Protected Custody TVL</div>
          <div className="kpi-value">{totalTvl.toFixed(4)} ETH</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Armed / Recovered Vaults</div>
          <div className="kpi-value" style={{ color: 'var(--emerald)' }}>
            {armedCount}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Circuit Breakers Engaged</div>
          <div className="kpi-value" style={{ color: pausedCount > 0 ? 'var(--crimson)' : 'var(--text-primary)' }}>
            {pausedCount}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Finalized StudioNet Verdicts</div>
          <div className="kpi-value">{bridgedVerdictsCount}</div>
        </div>
      </section>

      <main className="main-grid">
        <aside className="panel">
          <div className="panel-header">
            <div className="panel-title">Protected Vaults ({vaults.length})</div>
          </div>
          <div className="vault-list">
            {vaults.map((v) => (
              <button
                key={v.id}
                className={`vault-item ${activeVault?.id === v.id ? 'active' : ''}`}
                onClick={() => setSelectedVaultId(v.id)}
              >
                <div className="vault-item-top">
                  <span className="vault-name">{v.name}</span>
                  <span className={`status-badge status-${v.status}`}>{v.status.replace('_', ' ')}</span>
                </div>
                <div className="vault-dep">{v.dependencyTarget}</div>
                <div className="vault-metrics">
                  <span>TVL {Number(v.totalDepositedEth).toFixed(4)} ETH</span>
                  <span>Bounty {Number(v.watcherBountyEth).toFixed(4)} ETH</span>
                </div>
              </button>
            ))}
            {vaults.length === 0 && (
              <div className="muted">No vaults registered yet. Click &ldquo;Protect Vault&rdquo; to deploy a Watch Mandate.</div>
            )}
          </div>
        </aside>

        <section className="panel">
          {!activeVault ? (
            <div className="muted">Select a protected vault to inspect custody controls and cross-chain circuit-breaker telemetry.</div>
          ) : (
            <>
              <div className="panel-header">
                <div>
                  <h1 style={{ fontSize: '1.35rem', marginBottom: 4 }}>{activeVault.name}</h1>
                  <div className="mono muted">
                    Dependency: <strong style={{ color: 'var(--text-primary)' }}>{activeVault.dependencyTarget}</strong> · Custodian{' '}
                    {shortHex(activeVault.custodian)}
                  </div>
                </div>
                <span className={`status-badge status-${activeVault.status}`}>
                  {activeVault.status === 'PAUSED_INCIDENT' ? <Lock size={12} /> : <ShieldCheck size={12} />}
                  {activeVault.status.replace('_', ' ')}
                </span>
              </div>

              <div className="mandate-box">
                <div className="mandate-label">Frozen Watch Mandate (RuleGate Verified)</div>
                <div className="mandate-text">{activeVault.mandateText}</div>
              </div>

              {activeVault.status === 'PAUSED_INCIDENT' && (
                <div className="lock-banner">
                  <div className="lock-banner-title">
                    <ShieldAlert size={18} /> EVM Withdrawals Frozen by GenLayer Consensus Verdict
                  </div>
                  <div className="muted" style={{ color: '#fecaca' }}>
                    <code>PortcullisVault.withdraw()</code> deterministically reverts with{' '}
                    <code>VaultPausedByGenLayerVerdict</code> until a patched release is verified across the bridge.
                  </div>
                  {activeVault.lastVerdictQuote && (
                    <div className="quote-box">“{activeVault.lastVerdictQuote}”</div>
                  )}
                </div>
              )}

              <div className="custody-grid">
                <div className="action-card">
                  <h3>
                    <ArrowDownToLine size={16} color="var(--emerald)" /> Deposit &amp; Withdraw Custody
                  </h3>
                  <div className="muted mono" style={{ fontSize: '0.76rem', marginBottom: 12 }}>
                    Vault TVL: {activeVault.totalDepositedEth} ETH · Your Balance: {userDepositEth} ETH
                  </div>
                  <div className="split-fields">
                    <div className="field">
                      <label>Deposit (ETH)</label>
                      <input
                        className="input"
                        value={depositInput}
                        onChange={(e) => setDepositInput(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Withdraw (ETH)</label>
                      <input
                        className="input"
                        value={withdrawInput}
                        onChange={(e) => setWithdrawInput(e.target.value)}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-emerald"
                      disabled={busy || (activeVault.status !== 'ARMED' && activeVault.status !== 'RECOVERED')}
                      onClick={() =>
                        runTx('Deposit ETH', (c) =>
                          c.deposit(activeVault.id, { value: ethers.parseEther(depositInput) })
                        )
                      }
                    >
                      Deposit ETH
                    </button>
                    <button
                      className={`btn ${activeVault.status === 'PAUSED_INCIDENT' ? 'btn-danger' : ''}`}
                      disabled={busy}
                      onClick={() =>
                        runTx('Withdraw ETH', (c) =>
                          c.withdraw(activeVault.id, ethers.parseEther(withdrawInput))
                        )
                      }
                    >
                      <ArrowUpFromLine size={14} />
                      {activeVault.status === 'PAUSED_INCIDENT' ? 'Test Blocked Withdraw' : 'Withdraw ETH'}
                    </button>
                  </div>
                </div>

                <div className="action-card">
                  <h3>
                    {activeVault.status === 'PAUSED_INCIDENT' ? (
                      <>
                        <Unlock size={16} color="var(--emerald)" /> Recovery &amp; Unpause Gate
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={16} color="var(--amber)" /> Circuit-Breaker Controls
                      </>
                    )}
                  </h3>
                  <div className="muted mono" style={{ fontSize: '0.76rem', marginBottom: 12 }}>
                    Watcher Bounty Pool: {activeVault.watcherBountyEth} ETH · Min Bond: {activeVault.minWatcherBondEth} ETH
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {(activeVault.status === 'ARMED' || activeVault.status === 'RECOVERED') && (
                      <button
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={() => {
                          setPetUrl('');
                          setPetAnchor('Multicall');
                          setPetBond(activeVault.minWatcherBondEth || '0.0001');
                          setShowPetitionModal('TRIP');
                        }}
                      >
                        <ShieldAlert size={15} /> Trigger Circuit Breaker
                      </button>
                    )}
                    {activeVault.status === 'PAUSED_INCIDENT' && (
                      <button
                        className="btn btn-emerald"
                        disabled={busy}
                        onClick={() => {
                          setPetUrl('');
                          setPetAnchor('4.9.5');
                          setPetBond(activeVault.minWatcherBondEth || '0.0001');
                          setShowPetitionModal('RECOVERY');
                        }}
                      >
                        <CheckCircle2 size={15} /> Verify Patch &amp; Unpause
                      </button>
                    )}
                    {Number(claimableEth) > 0 && (
                      <button
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => runTx('Claim Payout', (c) => c.claimPayout())}
                      >
                        Claim {Number(claimableEth).toFixed(5)} ETH
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="panel-header" style={{ marginTop: 6 }}>
                <div className="panel-title">Cross-Chain Adjudication &amp; Bridge Pipeline</div>
                <span className="mono muted" style={{ fontSize: '0.74rem' }}>
                  Canonical BridgeCodec v1 · Finality-Gated
                </span>
              </div>

              {activePetitions.map((p) => {
                const expired = p.status === 'EXPIRED';
                const bridgedResolved = p.status === 'RESOLVED_POSITIVE' || p.status === 'RESOLVED_NEGATIVE';
                const glRecord = studioLive?.petitionsById[p.id];
                const glExplorer = INITIAL_DEPLOYMENT.genlayerExplorer;
                const evmExplorer = INITIAL_DEPLOYMENT.evmExplorer;
                return (
                  <div key={p.id} className="petition-card">
                    <div className="petition-head">
                      <div>
                        <strong className="mono">
                          #{p.id} · {p.kind.replace('_', ' ')}
                        </strong>{' '}
                        <span className="muted mono" style={{ fontSize: '0.75rem' }}>
                          by {shortHex(p.petitioner)} · Bond {p.bondEth} ETH
                        </span>
                      </div>
                      <span
                        className={`status-badge ${
                          p.status === 'RESOLVED_POSITIVE'
                            ? 'status-ARMED'
                            : p.status === 'RESOLVED_NEGATIVE'
                            ? 'status-PAUSED_INCIDENT'
                            : p.status === 'EXPIRED'
                            ? 'status-REJECTED_RULE'
                            : 'status-VETTING'
                        }`}
                      >
                        {p.verdictLabel}
                      </span>
                    </div>

                    {p.evidenceUrl && (
                      <div className="mono" style={{ fontSize: '0.74rem', marginTop: 8, wordBreak: 'break-all' }}>
                        Source:{' '}
                        <a href={p.evidenceUrl} target="_blank" rel="noreferrer">
                          {p.evidenceUrl} <ExternalLink size={11} style={{ display: 'inline' }} />
                        </a>
                      </div>
                    )}

                    {p.quote && <div className="quote-box">“{p.quote}”</div>}

                    <div className="hop-pipeline">
                      <div className="hop-node done">
                        <div className="hop-step">HOP 1 · EVM</div>
                        <div className="hop-name">EvmOutbox</div>
                        {p.evmTxHash && evmExplorer ? (
                          <a className="hop-link" href={`${evmExplorer}/tx/${p.evmTxHash}`} target="_blank" rel="noreferrer">
                            {shortHex(p.evmTxHash, 4, 4)}
                          </a>
                        ) : p.evmTxHash ? (
                          <span className="hop-hash">{shortHex(p.evmTxHash, 4, 4)}</span>
                        ) : null}
                      </div>
                      <div className="hop-node done">
                        <div className="hop-step">HOP 2 · HUB</div>
                        <div className="hop-name">HubInbox</div>
                        {p.glInboxTxHash && (
                          <a className="hop-link" href={`${glExplorer}/transactions/${p.glInboxTxHash}`} target="_blank" rel="noreferrer">
                            GL {shortHex(p.glInboxTxHash, 4, 4)}
                          </a>
                        )}
                      </div>
                      <div className={`hop-node ${expired ? 'expired' : bridgedResolved ? 'done' : ''}`}>
                        <div className="hop-step">HOP 3 · GENLAYER</div>
                        <div className="hop-name">{expired ? 'Timed Out' : 'Oracle + Appeal'}</div>
                        {p.glTxHash ? (
                          <a className="hop-link" href={`${glExplorer}/transactions/${p.glTxHash}`} target="_blank" rel="noreferrer">
                            {shortHex(p.glTxHash, 4, 4)} ↗
                          </a>
                        ) : glRecord ? (
                          <span className="hop-hash">{glRecord.verdictLabel}</span>
                        ) : null}
                      </div>
                      <div className={`hop-node ${expired ? 'expired' : bridgedResolved ? 'done' : ''}`}>
                        <div className="hop-step">HOP 4 · FINALIZED</div>
                        <div className="hop-name">{expired ? 'Not Emitted' : 'GL Outbox'}</div>
                        {p.glOutboxChildTxHash && (
                          <a className="hop-link" href={`${glExplorer}/transactions/${p.glOutboxChildTxHash}`} target="_blank" rel="noreferrer">
                            {shortHex(p.glOutboxChildTxHash, 4, 4)} ↗
                          </a>
                        )}
                      </div>
                      <div className={`hop-node ${expired ? 'expired' : bridgedResolved ? 'done' : ''}`}>
                        <div className="hop-step">HOP 5 · EVM</div>
                        <div className="hop-name">{expired ? 'Bond Refunded' : 'Vault Gate'}</div>
                        {p.deliveryTxHash && evmExplorer ? (
                          <a className="hop-link" href={`${evmExplorer}/tx/${p.deliveryTxHash}`} target="_blank" rel="noreferrer">
                            {shortHex(p.deliveryTxHash, 4, 4)}
                          </a>
                        ) : p.deliveryTxHash ? (
                          <span className="hop-hash">{shortHex(p.deliveryTxHash, 4, 4)}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </section>
      </main>

      <footer className="footer">
        <div>Portcullis · Cross-Chain EVM &lt;-&gt; GenLayer Circuit Breaker</div>
        <div style={{ display: 'flex', gap: 16 }}>
          <a href="https://github.com/khezzed/Portcullis" target="_blank" rel="noreferrer">
            GitHub Repo
          </a>
          <button
            className="btn"
            style={{ padding: '4px 10px', fontSize: '0.74rem' }}
            onClick={() => setShowAuditModal(true)}
          >
            Protocol Contracts &amp; Proof
          </button>
        </div>
      </footer>

      {showRegisterModal && (
        <div className="modal-backdrop" onClick={() => setShowRegisterModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <div className="panel-title">Protect a New EVM Vault</div>
              <button className="btn" onClick={() => setShowRegisterModal(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="field">
              <label>Vault Name</label>
              <input className="input" value={regName} onChange={(e) => setRegName(e.target.value)} placeholder="Treasury Multicall Vault" />
            </div>
            <div className="field">
              <label>Monitored Dependency / Package Target</label>
              <input className="input" value={regDep} onChange={(e) => setRegDep(e.target.value)} />
            </div>
            <div className="field">
              <label>Objective Watch Mandate (Vetted by GenLayer RuleGate)</label>
              <textarea className="textarea" value={regMandate} onChange={(e) => setRegMandate(e.target.value)} />
            </div>
            <div className="field">
              <label>Setup &amp; Min Watcher Bond (ETH)</label>
              <input className="input" value={regBond} onChange={(e) => setRegBond(e.target.value)} />
            </div>
            <button
              className="btn btn-primary"
              disabled={busy || !regName}
              onClick={async () => {
                await runTx('Register Vault Mandate', (c) =>
                  c.registerVault(
                    regName,
                    regDep,
                    regMandate,
                    ethers.parseEther(regBond),
                    3600,
                    '0x',
                    { value: ethers.parseEther(regBond) }
                  )
                );
                setShowRegisterModal(false);
              }}
            >
              Register &amp; Bridge to RuleGate
            </button>
          </div>
        </div>
      )}

      {showPetitionModal && activeVault && (
        <div className="modal-backdrop" onClick={() => setShowPetitionModal(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <div className="panel-title">
                {showPetitionModal === 'TRIP'
                  ? 'Trigger Cross-Chain Circuit Breaker'
                  : 'Submit Verified Patch to Unpause Vault'}
              </div>
              <button className="btn" onClick={() => setShowPetitionModal(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="field">
              <label>Immutable Third-Party Evidence URL (Pinned GitHub SHA / RFC / Wikipedia revid / Archive.org id_)</label>
              <input
                className="input"
                value={petUrl}
                onChange={(e) => setPetUrl(e.target.value)}
                placeholder="https://raw.githubusercontent.com/github/advisory-database/<40-hex-sha>/..."
              />
            </div>
            <div className="field">
              <label>Anchor Keyword Hint</label>
              <input className="input" value={petAnchor} onChange={(e) => setPetAnchor(e.target.value)} />
            </div>
            <div className="field">
              <label>Watcher / Custodian Bond (ETH)</label>
              <input className="input" value={petBond} onChange={(e) => setPetBond(e.target.value)} />
            </div>
            <button
              className={`btn ${showPetitionModal === 'TRIP' ? 'btn-danger' : 'btn-emerald'}`}
              disabled={busy || !petUrl}
              onClick={async () => {
                if (showPetitionModal === 'TRIP') {
                  await runTx('Submit Trip Petition', (c) =>
                    c.submitTripPetition(activeVault.id, petUrl, petAnchor, 3600, '0x', {
                      value: ethers.parseEther(petBond),
                    })
                  );
                } else {
                  await runTx('Submit Recovery Petition', (c) =>
                    c.submitRecoveryPetition(activeVault.id, petUrl, petAnchor, 3600, '0x', {
                      value: ethers.parseEther(petBond),
                    })
                  );
                }
                setShowPetitionModal(null);
              }}
            >
              Submit &amp; Bridge to GenLayer
            </button>
          </div>
        </div>
      )}

      {showAuditModal && (
        <div className="modal-backdrop" onClick={() => setShowAuditModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <div className="panel-title">Deployed Protocol Contracts</div>
              <button className="btn" onClick={() => setShowAuditModal(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="mono" style={{ fontSize: '0.76rem', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <strong>PortcullisVault ({INITIAL_DEPLOYMENT.evmNetwork}):</strong>{' '}
                {INITIAL_DEPLOYMENT.evmExplorer ? (
                  <a href={`${INITIAL_DEPLOYMENT.evmExplorer}/address/${INITIAL_DEPLOYMENT.contracts.portcullisVault}`} target="_blank" rel="noreferrer">
                    {INITIAL_DEPLOYMENT.contracts.portcullisVault}
                  </a>
                ) : (
                  <span>{INITIAL_DEPLOYMENT.contracts.portcullisVault}</span>
                )}
              </div>
              <div>
                <strong>EvmChainOutbox:</strong> {INITIAL_DEPLOYMENT.contracts.evmChainOutbox}
              </div>
              <div>
                <strong>HubInboundInbox:</strong> {INITIAL_DEPLOYMENT.contracts.hubInboundInbox}
              </div>
              <div>
                <strong>HubOutboundRouter:</strong> {INITIAL_DEPLOYMENT.contracts.hubOutboundRouter}
              </div>
              <hr style={{ border: 'none', borderTop: '1px solid var(--border-hairline)' }} />
              <div>
                <strong>PortcullisOracle (StudioNet):</strong>{' '}
                <a href={`${INITIAL_DEPLOYMENT.genlayerExplorer}/address/${INITIAL_DEPLOYMENT.contracts.portcullisOracle}`} target="_blank" rel="noreferrer">
                  {INITIAL_DEPLOYMENT.contracts.portcullisOracle}
                </a>
                {studioLive?.configLocked ? ' · Config Locked' : ''}
              </div>
              <div>
                <strong>GenLayerInbox (StudioNet):</strong>{' '}
                <a href={`${INITIAL_DEPLOYMENT.genlayerExplorer}/address/${INITIAL_DEPLOYMENT.contracts.genlayerInbox}`} target="_blank" rel="noreferrer">
                  {INITIAL_DEPLOYMENT.contracts.genlayerInbox}
                </a>
              </div>
              <div>
                <strong>GenLayerOutbox (StudioNet):</strong>{' '}
                <a href={`${INITIAL_DEPLOYMENT.genlayerExplorer}/address/${INITIAL_DEPLOYMENT.contracts.genlayerOutbox}`} target="_blank" rel="noreferrer">
                  {INITIAL_DEPLOYMENT.contracts.genlayerOutbox}
                </a>
              </div>
              <div>
                <strong>EvidenceProbe (StudioNet):</strong>{' '}
                <a href={`${INITIAL_DEPLOYMENT.genlayerExplorer}/address/${INITIAL_DEPLOYMENT.contracts.evidenceProbe}`} target="_blank" rel="noreferrer">
                  {INITIAL_DEPLOYMENT.contracts.evidenceProbe}
                </a>
              </div>
              <div className="muted">
                Live StudioNet reads query <code>https://studio.genlayer.com/api</code> directly. Full finalized
                transaction manifest and 4/4 source-hash parity checks are published in <code>deploy/proof.json</code>{' '}
                and verifiable via <code>npm run verify:proof</code>.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
