import dotenv from "dotenv";
import { PortcullisBridgeRelayer } from "./relay.js";

dotenv.config();

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

async function main() {
  const once = process.argv.includes("--once");
  const relayer = new PortcullisBridgeRelayer({
    evmRpcUrl: process.env.EVM_RPC_URL || "https://sepolia.base.org",
    genlayerRpcUrl: process.env.GENLAYER_RPC_URL || "https://studio.genlayer.com/api",
    evmPrivateKey: req("EVM_PRIVATE_KEY"),
    genlayerPrivateKey: process.env.GENLAYER_PRIVATE_KEY || req("EVM_PRIVATE_KEY"),
    hubInboundInbox: req("HUB_INBOUND_INBOX_ADDRESS"),
    hubOutboundRouter: req("HUB_OUTBOUND_ROUTER_ADDRESS"),
    genlayerInbox: req("GENLAYER_INBOX_ADDRESS"),
    genlayerOutbox: req("GENLAYER_OUTBOX_ADDRESS"),
  });

  let running = false;
  const cycle = async () => {
    if (running) return;
    running = true;
    try {
      const inRes = await relayer.syncEvmToGenLayer();
      const outRes = await relayer.syncGenLayerToEvm();
      console.log(
        `[Portcullis Relay] EVM->GL relayed=${inRes.length}, GL->EVM relayed=${outRes.length}`
      );
    } catch (err) {
      console.error("[Portcullis Relay] Cycle error:", err);
      if (once) throw err;
    } finally {
      running = false;
    }
  };

  await cycle();
  if (once) {
    relayer.destroy();
  } else {
    setInterval(cycle, Number(process.env.RELAY_INTERVAL_MS || "30000"));
  }
}

main().catch((err) => {
  console.error("[Portcullis Relay] Fatal:", err);
  process.exit(1);
});
