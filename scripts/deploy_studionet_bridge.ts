import {
  deployAndFinalize,
  getOrCreateActor,
  loadState,
  saveState,
  writeAndFinalize,
} from './studionet.ts';

async function main() {
  const { client, account } = getOrCreateActor('deployer');
  console.log(`Deploying Portcullis GenLayer Bridge Infrastructure as ${account.address}...`);
  const state = loadState();

  let genlayerInbox: string = state.genlayerInbox;
  let genlayerInboxTx: string = state.genlayerInboxTx;
  if (!genlayerInbox) {
    const dep = await deployAndFinalize(
      client,
      'intelligent-contracts/genlayer_inbox.py',
      [],
      'GenLayerInbox'
    );
    genlayerInbox = dep.address;
    genlayerInboxTx = dep.txHash;
    saveState({
      genlayerInbox,
      genlayerInboxTx,
      genlayerInboxSha256: dep.sha256Hex,
    });
  } else {
    console.log(`Reusing GenLayerInbox: ${genlayerInbox}`);
  }

  let genlayerOutbox: string = state.genlayerOutbox;
  let genlayerOutboxTx: string = state.genlayerOutboxTx;
  if (!genlayerOutbox) {
    const dep = await deployAndFinalize(
      client,
      'intelligent-contracts/genlayer_outbox.py',
      [],
      'GenLayerOutbox'
    );
    genlayerOutbox = dep.address;
    genlayerOutboxTx = dep.txHash;
    saveState({
      genlayerOutbox,
      genlayerOutboxTx,
      genlayerOutboxSha256: dep.sha256Hex,
    });
  } else {
    console.log(`Reusing GenLayerOutbox: ${genlayerOutbox}`);
  }

  if (!state.relayerAuthorizedTx) {
    const auth = await writeAndFinalize(
      client,
      genlayerInbox as `0x${string}`,
      'set_authorized_relayer',
      [account.address, true],
      { label: 'authorize_relayer' }
    );
    if (!auth.ok) throw new Error('set_authorized_relayer failed');
    saveState({ relayerAuthorizedTx: auth.txHash });
  }

  console.log('\nGenLayer Bridge Infrastructure Ready on StudioNet:');
  console.log('  Relayer / Deployer:', account.address);
  console.log('  GenLayerInbox:     ', genlayerInbox);
  console.log('  GenLayerOutbox:    ', genlayerOutbox);
}

main().catch((err) => {
  console.error('StudioNet bridge deploy failed:', err);
  process.exit(1);
});
