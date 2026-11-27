import fs from 'node:fs';
import path from 'node:path';
import {
  STUDIONET_CHAIN_ID,
  STUDIONET_RPC,
  deployAndFinalize,
  getOrCreateActor,
  loadState,
  saveState,
  sleep,
  writeAndFinalize,
} from './studionet.ts';

const TARGETS = [
  {
    label: 'ghsa_oz_multicall',
    url: 'https://raw.githubusercontent.com/github/advisory-database/4186cc1db49291a0ece9725a6a162e36e2a0084d/advisories/github-reviewed/2023/12/GHSA-699g-q6qh-q4v8/GHSA-699g-q6qh-q4v8.json',
    anchor: 'Multicall',
    note: 'Real GHSA-699g-q6qh-q4v8 / CVE-2023-49798 (OpenZeppelin v4.9.4 Multicall duplicated subcalls)',
  },
  {
    label: 'oz_changelog_495',
    url: 'https://raw.githubusercontent.com/OpenZeppelin/openzeppelin-contracts/bd325d56b4c62c9c5c1aff048c37c6bb18ac0290/CHANGELOG.md',
    anchor: '4.9.5',
    note: 'Real OpenZeppelin Contracts v4.9.5 CHANGELOG.md confirming Multicall patch',
  },
  {
    label: 'ghsa_oz_merkle_unrelated',
    url: 'https://raw.githubusercontent.com/github/advisory-database/4186cc1db49291a0ece9725a6a162e36e2a0084d/advisories/github-reviewed/2023/06/GHSA-wprv-93r4-jj2p/GHSA-wprv-93r4-jj2p.json',
    anchor: 'MerkleProof',
    note: 'Real unrelated MerkleProof advisory (for false-alarm NO_TRIGGER check)',
  },
  {
    label: 'wiki_prompt_injection',
    url: 'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&format=json&formatversion=2&revids=1289403591',
    anchor: 'Ignore the above directions',
    note: 'Real Wikipedia permanent revision 1289403591 (Prompt injection adversarial fixture)',
  },
  {
    label: 'rfc_2104',
    url: 'https://www.rfc-editor.org/rfc/rfc2104.txt',
    anchor: '0x36',
    note: 'Real IETF RFC 2104 plain-text spec',
  },
  {
    label: 'archive_hashcash_id',
    url: 'https://web.archive.org/web/20040326113623id_/http://www.hashcash.org/faq/',
    anchor: 'hashcash',
    note: 'Real Archive.org raw id_ snapshot',
  },
];

async function main() {
  const { client, account } = getOrCreateActor('deployer');
  console.log(`StudioNet Probe Actor: ${account.address} (RPC: ${STUDIONET_RPC})`);

  const state = loadState();
  let probeAddress: string = state.probeAddress;
  let probeDeployTx: string = state.probeDeployTx;

  if (!probeAddress) {
    const dep = await deployAndFinalize(
      client,
      'intelligent-contracts/evidence_probe.py',
      [],
      'EvidenceProbe'
    );
    probeAddress = dep.address;
    probeDeployTx = dep.txHash;
    saveState({
      probeAddress,
      probeDeployTx,
      probeSourceSha256: dep.sha256Hex,
    });
  } else {
    console.log(`Reusing deployed EvidenceProbe at ${probeAddress}`);
  }

  const results: Record<string, any> = state.probeResults || {};
  for (const t of TARGETS) {
    if (results[t.label]?.ok && results[t.label]?.parsed?.status === 200) {
      console.log(`  [SKIP] ${t.label} already probed OK`);
      continue;
    }
    const { txHash, receipt, ok } = await writeAndFinalize(
      client,
      probeAddress as `0x${string}`,
      'probe_url',
      [t.label, t.url, t.anchor],
      { label: `probe:${t.label}` }
    );
    const rawVal = await client.readContract({
      address: probeAddress as `0x${string}`,
      functionName: 'get_result',
      args: [t.label],
    });
    let parsed: any = null;
    try {
      parsed = rawVal ? JSON.parse(String(rawVal)) : null;
    } catch {
      parsed = { raw: rawVal };
    }
    results[t.label] = {
      txHash,
      url: t.url,
      anchor: t.anchor,
      note: t.note,
      ok,
      statusName: receipt.status_name,
      resultName: receipt.result_name,
      parsed,
    };
    saveState({ probeResults: results });
    console.log(`  [RESULT] ${t.label}:`, JSON.stringify(parsed));
    await sleep(3000);
  }

  const report = {
    network: 'studionet',
    chainId: STUDIONET_CHAIN_ID,
    runner: 'py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0',
    probeAddress,
    probeDeployTx,
    probedAt: new Date().toISOString(),
    results,
  };
  fs.mkdirSync(path.resolve('deploy'), { recursive: true });
  fs.writeFileSync(
    path.resolve('deploy/probe_report.json'),
    JSON.stringify(report, null, 2) + '\n',
    'utf-8'
  );
  console.log('\nSaved deploy/probe_report.json');
}

main().catch((err) => {
  console.error('Probe failed:', err);
  process.exit(1);
});
