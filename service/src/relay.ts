import { ethers } from "ethers";
import { createAccount, createClient, isSuccessful } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { Options } from "@layerzerolabs/lz-v2-utilities";
import { bytes32ToAddress, mapValue, toHexBytes, toUint8Array } from "./codec.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let fetchPatched = false;
function ensureBrowserUserAgent() {
  if (fetchPatched || typeof globalThis.fetch !== "function") return;
  const origFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: any, init: any = {}) => {
    const url = typeof input === "string" ? input : input?.url || "";
    if (url.includes("studio.genlayer.com")) {
      const headers = new Headers(init.headers || {});
      if (!headers.has("User-Agent")) headers.set("User-Agent", BROWSER_UA);
      return origFetch(input, { ...init, headers });
    }
    return origFetch(input, init);
  };
  fetchPatched = true;
}

async function withStudioRetry<T>(fn: () => Promise<T>, label: string, maxAttempts = 5): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || err);
      const transient = /429|-32429|-32603|Internal database error|InternalRpcError|502|503|504|timeout|ECONNRESET|fetch failed|Unexpected token|UnknownRpcError|DOCTYPE/i.test(
        msg
      );
      if (!transient || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
  throw lastErr;
}

const HUB_INBOUND_ABI = [
  "function getMessageCount() external view returns (uint256)",
  "function getPendingMessagesPage(uint256 offset, uint256 limit) external view returns (bytes32[] pendingIds, tuple(bytes32 messageId, uint32 srcEid, bytes32 srcSender, bytes32 target, bytes payload, bool relayed)[] pendingMessages, uint256 nextOffset)",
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
  pageSize?: number;
}

export class PortcullisBridgeRelayer {
  private provider: ethers.JsonRpcProvider;
  private wallet: ethers.Wallet;
  private hubInbound: ethers.Contract;
  private hubOutbound: ethers.Contract;
  private glClient: any;
  private cfg: RelayConfig;
  private pageSize: number;
  private outboxCursor = 0;

  constructor(cfg: RelayConfig) {
    ensureBrowserUserAgent();
    this.cfg = cfg;
    this.pageSize = cfg.pageSize ?? 50;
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

  /** Relays all pending EVM -> GenLayer messages from HubInboundInbox to GenLayerInbox using paginated reads. */
  async syncEvmToGenLayer(): Promise<
    Array<{ messageId: string; glTxHash?: string; glChildTxHashes?: string[]; evmMarkTxHash?: string }>
  > {
    const total = Number(await this.hubInbound.getMessageCount());
    const results: Array<{
      messageId: string;
      glTxHash?: string;
      glChildTxHashes?: string[];
      evmMarkTxHash?: string;
    }> = [];

    let offset = 0;
    while (offset < total) {
      const [pendingIds, pendingMsgs, nextOffset] = await this.hubInbound.getPendingMessagesPage(
        offset,
        this.pageSize
      );
      offset = Number(nextOffset);

      for (let i = 0; i < pendingIds.length; i++) {
        const msg = pendingMsgs[i];
        const messageId: string = pendingIds[i];
        const targetContract = bytes32ToAddress(msg.target);
        const payloadBytes = toUint8Array(msg.payload);

        const alreadyProcessed = await withStudioRetry(
          () =>
            this.glClient.readContract({
              address: this.cfg.genlayerInbox as `0x${string}`,
              functionName: "is_message_processed",
              args: [messageId],
            }),
          "is_message_processed"
        );

        let glTxHash: string | undefined;
        const glChildTxHashes: string[] = [];

        if (!alreadyProcessed) {
          const writeArgs = [messageId, Number(msg.srcEid), msg.srcSender, targetContract, payloadBytes];
          const fees: any = await withStudioRetry(
            () =>
              this.glClient.estimateTransactionFeesForWrite({
                address: this.cfg.genlayerInbox as `0x${string}`,
                functionName: "receive_message",
                args: writeArgs,
              }),
            "estimate_receive_message"
          );
          glTxHash = await withStudioRetry(
            () =>
              this.glClient.writeContract({
                address: this.cfg.genlayerInbox as `0x${string}`,
                functionName: "receive_message",
                args: writeArgs,
                fees: {
                  distribution: fees.distribution,
                  messageAllocations: fees.messageAllocations,
                  feeValue: fees.feeValue,
                },
              }),
            "write_receive_message"
          );
          const receipt: any = await withStudioRetry(
            () =>
              this.glClient.waitForFinalization({
                hash: glTxHash,
                interval: 7500,
                retries: 60,
              }),
            "wait_receive_message"
          );
          if (!isSuccessful(receipt)) {
            throw new Error(`GenLayerInbox.receive_message failed for ${messageId}: ${receipt.result_name}`);
          }

          // Wait for emitted child tx(s) (e.g. PortcullisOracle.process_bridge_message) to finalize before marking relayed
          const children: string[] =
            (await withStudioRetry(
              () => this.glClient.getTriggeredTransactionIds({ hash: glTxHash as `0x${string}` }),
              "get_inbox_children"
            )) || [];
          for (const ch of children) {
            const chRec: any = await withStudioRetry(
              () =>
                this.glClient.waitForFinalization({
                  hash: ch,
                  interval: 7500,
                  retries: 60,
                }),
              "wait_inbox_child"
            );
            if (!isSuccessful(chRec)) {
              throw new Error(`GenLayerInbox child tx ${ch} failed for ${messageId}: ${chRec.result_name}`);
            }
            glChildTxHashes.push(ch);
          }
        }

        const markTx = await this.hubInbound.markMessageRelayed(messageId);
        await markTx.wait();
        results.push({ messageId, glTxHash, glChildTxHashes, evmMarkTxHash: markTx.hash });
      }
      if (offset === 0) break;
    }
    return results;
  }

  /** Relays all pending GenLayer -> EVM verdict messages from GenLayerOutbox to HubOutboundRouter using cursor pagination. */
  async syncGenLayerToEvm(): Promise<Array<{ messageHash: string; evmTxHash: string }>> {
    const total = Number(
      await withStudioRetry(
        () =>
          this.glClient.readContract({
            address: this.cfg.genlayerOutbox as `0x${string}`,
            functionName: "get_message_count",
            args: [],
          }),
        "outbox_count"
      )
    );

    const results: Array<{ messageHash: string; evmTxHash: string }> = [];
    let offset = this.outboxCursor;

    while (offset < total) {
      const page: string[] = await withStudioRetry(
        () =>
          this.glClient.readContract({
            address: this.cfg.genlayerOutbox as `0x${string}`,
            functionName: "get_message_hashes_page",
            args: [offset, this.pageSize],
          }),
        "outbox_page"
      );
      if (!page || page.length === 0) break;

      for (const hash of page) {
        const messageId = hash.startsWith("0x") ? hash : `0x${hash}`;
        const used: boolean = await this.hubOutbound.isMessageUsed(messageId);
        if (used) continue;

        const msgResp = await withStudioRetry(
          () =>
            this.glClient.readContract({
              address: this.cfg.genlayerOutbox as `0x${string}`,
              functionName: "get_message",
              args: [hash],
            }),
          "outbox_get_message"
        );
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
      offset += page.length;
    }

    this.outboxCursor = offset;
    return results;
  }

  destroy() {
    this.provider.destroy();
  }
}
