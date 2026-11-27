import test from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import {
  BRIDGE_ENVELOPE_VERSION,
  GENLAYER_SOURCE_EID,
  addressToBytes32,
  bytes32ToAddress,
  decodeBridgeEnvelope,
  encodeBridgeEnvelope,
} from "../src/codec.js";

test("BridgeCodec v1 round-trips canonical envelope identically to Solidity", () => {
  const messageId = ethers.keccak256(ethers.toUtf8Bytes("portcullis-test"));
  const sender = "0x1111111111111111111111111111111111111111";
  const target = "0x2222222222222222222222222222222222222222";
  const payload = ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint256", "uint8", "bytes32", "string"],
    [7, 3, ethers.ZeroHash, "will execute each subcall twice"]
  );

  const encoded = encodeBridgeEnvelope({
    version: BRIDGE_ENVELOPE_VERSION,
    messageId,
    srcEid: GENLAYER_SOURCE_EID,
    srcSender: addressToBytes32(sender),
    target: addressToBytes32(target),
    payload,
  });

  const decoded = decodeBridgeEnvelope(encoded);
  assert.equal(decoded.version, 1);
  assert.equal(decoded.messageId, messageId);
  assert.equal(decoded.srcEid, GENLAYER_SOURCE_EID);
  assert.equal(bytes32ToAddress(decoded.srcSender), ethers.getAddress(sender));
  assert.equal(bytes32ToAddress(decoded.target), ethers.getAddress(target));
  assert.equal(decoded.payload, payload);
});
