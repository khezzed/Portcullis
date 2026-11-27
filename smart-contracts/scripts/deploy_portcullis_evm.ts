import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";

const BASE_SEPOLIA_LZ_ENDPOINT = "0x6EDCE65403992e310A62460808c4b910D972f10f";
const BASE_SEPOLIA_EID = 40245;

function addressToBytes32(addr: string): string {
  return ethers.zeroPadValue(addr, 32);
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const bal = await ethers.provider.getBalance(deployer.address);
  console.log(`Deploying Portcullis EVM stack on ${net.name} (chainId=${net.chainId})`);
  console.log(`  Deployer: ${deployer.address}`);
  console.log(`  Balance:  ${ethers.formatEther(bal)} ETH`);

  const lzEndpoint = process.env.LZ_ENDPOINT_ADDRESS || BASE_SEPOLIA_LZ_ENDPOINT;
  const hubEid = Number(process.env.HUB_EID || BASE_SEPOLIA_EID);
  const oracleAddr = process.env.PORTCULLIS_ORACLE_ADDRESS || ethers.ZeroAddress;
  const minSetupBond = ethers.parseEther(process.env.MIN_SETUP_BOND_ETH || "0.0001");

  const HubInboundInbox = await ethers.getContractFactory("HubInboundInbox");
  const hubInbound = await HubInboundInbox.deploy(lzEndpoint, deployer.address);
  await hubInbound.waitForDeployment();
  const hubInboundAddr = await hubInbound.getAddress();
  console.log("  HubInboundInbox:  ", hubInboundAddr);

  const HubOutboundRouter = await ethers.getContractFactory("HubOutboundRouter");
  const hubOutbound = await HubOutboundRouter.deploy(lzEndpoint, deployer.address, deployer.address);
  await hubOutbound.waitForDeployment();
  const hubOutboundAddr = await hubOutbound.getAddress();
  console.log("  HubOutboundRouter:", hubOutboundAddr);

  const EvmChainOutbox = await ethers.getContractFactory("EvmChainOutbox");
  const evmOutbox = await EvmChainOutbox.deploy(
    lzEndpoint,
    deployer.address,
    hubEid,
    addressToBytes32(hubInboundAddr)
  );
  await evmOutbox.waitForDeployment();
  const evmOutboxAddr = await evmOutbox.getAddress();
  console.log("  EvmChainOutbox:   ", evmOutboxAddr);

  const tx1 = await hubInbound.setTrustedSourceEndpoint(hubEid, addressToBytes32(evmOutboxAddr));
  await tx1.wait();
  const tx2 = await hubInbound.setAuthorizedRelayer(deployer.address, true);
  await tx2.wait();

  const PortcullisVault = await ethers.getContractFactory("PortcullisVault");
  const vault = await PortcullisVault.deploy(
    evmOutboxAddr,
    hubOutboundAddr,
    oracleAddr,
    minSetupBond,
    deployer.address
  );
  await vault.waitForDeployment();
  const vaultAddr = await vault.getAddress();
  console.log("  PortcullisVault:  ", vaultAddr);

  const out = {
    network: net.name,
    chainId: Number(net.chainId),
    hubEid,
    lzEndpoint,
    deployer: deployer.address,
    hubInboundInbox: hubInboundAddr,
    hubOutboundRouter: hubOutboundAddr,
    evmChainOutbox: evmOutboxAddr,
    portcullisVault: vaultAddr,
    oracleAddress: oracleAddr,
    deployedAt: new Date().toISOString(),
  };

  const outPath = path.resolve(__dirname, "../../deploy/evm_deployment.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n", "utf-8");
  console.log(`\nSaved ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
