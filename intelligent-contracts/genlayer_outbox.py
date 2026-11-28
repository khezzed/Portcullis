# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

"""GenLayerOutbox (GenVM v0.4): stores GenLayer-originated canonical v1 bridge envelopes."""

from dataclasses import dataclass
from typing import Any

import genlayer as gl
from genlayer.storage import DynArray, TreeMap
from genlayer.types import Address, u16, u32, u256

BRIDGE_ENVELOPE_VERSION = 1
GENLAYER_SOURCE_EID = 61998


@gl.storage.allow
@dataclass
class OutboxMessage:
    dst_eid: u256
    target: bytes
    payload: bytes
    encoded_message: bytes


class GenLayerOutbox(gl.contract.Contract):
    messages: TreeMap[str, OutboxMessage]
    message_order: DynArray[str]
    message_nonce: u256

    def __init__(self):
        self.message_nonce = u256(0)

    @gl.public.write
    def send_message(self, dst_eid: int, target: bytes, payload: bytes) -> str:
        """Queue a message for a destination EVM chain using the canonical BridgeCodec v1 envelope."""
        target_32 = self._require_bytes32(target, "target")
        nonce = int(self.message_nonce) + 1
        self.message_nonce = u256(nonce)

        sender_32 = self._address_to_bytes32(gl.message.sender_address)
        hasher = gl.Keccak256()
        hasher.update(GENLAYER_SOURCE_EID.to_bytes(4, "big"))
        hasher.update(self._address_to_bytes32(gl.message.contract_address))
        hasher.update(sender_32)
        hasher.update(target_32)
        hasher.update(payload)
        hasher.update(nonce.to_bytes(32, "big"))
        message_id = hasher.digest()
        message_hash = message_id.hex()

        encoded_message = self._encode_bridge_message(
            message_id,
            GENLAYER_SOURCE_EID,
            sender_32,
            target_32,
            payload,
        )

        self.messages[message_hash] = OutboxMessage(
            dst_eid=u256(dst_eid),
            target=target_32,
            payload=payload,
            encoded_message=encoded_message,
        )
        self.message_order.append(message_hash)
        return message_hash

    @gl.public.view
    def get_message(self, message_hash: str) -> dict[str, Any]:
        msg = self.messages[message_hash]
        return {
            "dst_eid": int(msg.dst_eid),
            "target": msg.target,
            "payload": msg.payload,
            "encoded_message": msg.encoded_message,
        }

    @gl.public.view
    def get_message_hashes(self) -> list[str]:
        return [h for h in self.message_order]

    @gl.public.view
    def get_message_hashes_page(self, offset: int, limit: int) -> list[str]:
        total = len(self.message_order)
        if offset < 0 or limit <= 0 or offset >= total:
            return []
        end = min(total, offset + limit)
        return [self.message_order[i] for i in range(offset, end)]

    @gl.public.view
    def get_message_count(self) -> int:
        return int(self.message_nonce)

    def _encode_bridge_message(
        self,
        message_id: bytes,
        src_eid: int,
        src_sender: bytes,
        target: bytes,
        payload: bytes,
    ) -> bytes:
        abi = [
            u16,
            gl.evm.bytes32,
            u32,
            gl.evm.bytes32,
            gl.evm.bytes32,
            bytes,
        ]
        encoder = gl.evm.MethodEncoder("", abi, bool)
        encoded_call = encoder.encode_call(
            [
                u16(BRIDGE_ENVELOPE_VERSION),
                gl.evm.bytes32(message_id),
                u32(src_eid),
                gl.evm.bytes32(src_sender),
                gl.evm.bytes32(target),
                payload,
            ]
        )
        return encoded_call[4:]

    def _address_to_bytes32(self, address: Address) -> bytes:
        return b"\x00" * 12 + address.as_bytes

    def _require_bytes32(self, value: bytes, name: str) -> bytes:
        raw = bytes(value)
        if len(raw) != 32:
            raise gl.vm.UserError(f"[EXPECTED] {name} must be 32 bytes")
        return raw
