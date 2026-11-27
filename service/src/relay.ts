import { ethers } from "ethers";
import { createAccount, createClient, isSuccessful } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { Options } from "@layerzerolabs/lz-v2-utilities";
import { bytes32ToAddress, mapValue, toHexBytes, toUint8Array } from "./codec.js";

const HUB_INBOUND_ABI = [
  "function getPendingMessages() external view returns (bytes32[] messageIds, tuple(bytes32 messageId, uint32 srcEid, bytes32 srcSender, bytes32 target, bytes payload, bool relayed)[] messages)",
  "function isMessageRelayed(bytes32 messageId) external view returns (bool)",
  "function markMessageRelayed(bytes32 messageId) external",
];

const HUB_OUTBOUND_ABI = [
  "function sendMessage(bytes32 messageId, uint32 dstEid, bytes message, bytes options) external payable",
  "function quoteMessage(uint32 dstEid, bytes message, bytes options) external view returns (uint256 nativeFee, uint256 lzTokenFee)",
  "function isMessageUsed(bytes32 messageId) external view returns (bool)",
];

export interface RelayConfig {
  evmRpcUrl: string;
  genlayerRpcUrl: string;
  evmPrivateKey: string;
  genlayerPrivateKey: string;
  hubInboundInbox: string;
  hubOutboundRouter: string;
  genlayerInbox: string;
  genlayerOutbox: string;
}

export class PortcullisBridgeRelayer {
  private provider: ethers.JsonRpcProvider;
  private wallet: ethers.Wallet;
  private hubInbound: ethers.Contract;
  private hubOutbound: ethers.Contract;
  private glClient: any;
  private cfg: RelayConfig;

  constructor(cfg: RelayConfig) {
    this.cfg = cfg;
    this.provider = new ethers.JsonRpcProvider(cfg.evmRpcUrl, undefined, { cacheTimeout: -1 });
    this.wallet = new ethers.Wallet(cfg.evmPrivateKey, this.provider);
    this.hubInbound = new ethers.Contract(cfg.hubInboundInbox, HUB_INBOUND_ABI, this.wallet);
    this.hubOutbound = new ethers.Contract(cfg.hubOutboundRouter, HUB_OUTBOUND_ABI, this.wallet);

    const glAccount = createAccount(
      (cfg.genlayerPrivateKey.startsWith("0x")
        ? cfg.genlayerPrivateKey
        : `0x${cfg.genlayerPrivateKey}`) as `0x${string}`
    );
    this.glClient = createClient({
      chain: {
        ...studionet,
        rpcUrls: { default: { http: [cfg.genlayerRpcUrl] } },
      },
      account: glAccount,
    });
  }

  /** Relays all pending EVM -> GenLayer messages from HubInboundInbox to GenLayerInbox. */
  async syncEvmToGenLayer(): Promise<Array<{ messageId: string; glTxHash?: string; evmMarkTxHash?: string }>> {
    const [pendingIds, pendingMsgs] = await this.hubInbound.getPendingMessages();
    const results: Array<{ messageId: string; glTxHash?: string; evmMarkTxHash?: string }> = [];

    for (let i = 0; i < pendingIds.length; i++) {
      const msg = pendingMsgs[i];
      const messageId: string = pendingIds[i];
      const targetContract = bytes32ToAddress(msg.target);
      const payloadBytes = toUint8Array(msg.payload);

      const alreadyProcessed = await this.glClient.readContract({
        address: this.cfg.genlayerInbox as `0x${string}`,
        functionName: "is_message_processed",
        args: [messageId],
      });

      let glTxHash: string | undefined;
      if (!alreadyProcessed) {
        const writeArgs = [messageId, Number(msg.srcEid), msg.srcSender, targetContract, payloadBytes];
        const fees = await this.glClient.estimateTransactionFeesForWrite({
          address: this.cfg.genlayerInbox as `0x${string}`,
          functionName: "receive_message",
          args: writeArgs,
        });
        glTxHash = await this.glClient.writeContract({
          address: this.cfg.genlayerInbox as `0x${string}`,
          functionName: "receive_message",
          args: writeArgs,
          fees: {
            distribution: fees.distribution,
            messageAllocations: fees.messageAllocations,
            feeValue: fees.feeValue,
          },
        });
        const receipt = await this.glClient.waitForFinalization({
          hash: glTxHash,
          interval: 7000,
          retries: 60,
        });
        if (!isSuccessful(receipt)) {
          throw new Error(`GenLayerInbox.receive_message failed for ${messageId}: ${receipt.result_name}`);
        }
      }

      const markTx = await this.hubInbound.markMessageRelayed(messageId);
      await markTx.wait();
      results.push({ messageId, glTxHash, evmMarkTxHash: markTx.hash });
    }
    return results;
  }

  /** Relays all pending GenLayer -> EVM verdict messages from GenLayerOutbox to HubOutboundRouter. */
  async syncGenLayerToEvm(): Promise<Array<{ messageHash: string; evmTxHash: string }>> {
    const hashes: string[] = await this.glClient.readContract({
      address: this.cfg.genlayerOutbox as `0x${string}`,
      functionName: "get_message_hashes",
      args: [],
    });

    const results: Array<{ messageHash: string; evmTxHash: string }> = [];
    for (const hash of hashes) {
      const messageId = hash.startsWith("0x") ? hash : `0x${hash}`;
      const used: boolean = await this.hubOutbound.isMessageUsed(messageId);
      if (used) continue;

      const msgResp = await this.glClient.readContract({
        address: this.cfg.genlayerOutbox as `0x${string}`,
        functionName: "get_message",
        args: [hash],
      });
      const dstEid = Number(mapValue(msgResp, "dst_eid"));
      const encodedMessage = toHexBytes(mapValue(msgResp, "encoded_message"));
      const optionsHex = Options.newOptions().addExecutorLzReceiveOption(1_000_000, 0).toHex();
      const [nativeFee] = await this.hubOutbound.quoteMessage(dstEid, encodedMessage, optionsHex);

      const tx = await this.hubOutbound.sendMessage(messageId, dstEid, encodedMessage, optionsHex, {
        value: nativeFee,
      });
      await tx.wait();
      results.push({ messageHash: messageId, evmTxHash: tx.hash });
    }
    return results;
  }
}
