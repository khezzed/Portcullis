# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

"""GenLayerInbox (GenVM v0.4): receives relayed EVM->GenLayer bridge messages and dispatches to target ICs."""

from dataclasses import dataclass

import genlayer as gl
from genlayer.storage import TreeMap
from genlayer.types import Address, u256


@gl.storage.allow
@dataclass
class ReceivedMessage:
    source_eid: u256
    source_sender: str
    target_contract: str
    message_id: str
    payload: bytes


class GenLayerInbox(gl.contract.Contract):
    owner: Address
    authorized_relayers: TreeMap[str, bool]
    received_messages: TreeMap[str, bool]
    message_store: TreeMap[str, ReceivedMessage]

    def __init__(self):
        self.owner = gl.message.sender_address

    @gl.public.write
    def transfer_ownership(self, new_owner: str) -> None:
        self._only_owner()
        self.owner = Address(new_owner)

    @gl.public.write
    def set_authorized_relayer(self, relayer_address: str, authorized: bool) -> None:
        self._only_owner()
        self.authorized_relayers[relayer_address.lower()] = authorized

    @gl.public.write
    def receive_message(
        self,
        message_id: str,
        source_eid: int,
        source_sender: str,
        target_contract: str,
        payload: bytes,
    ) -> None:
        caller = str(gl.message.sender_address).lower()
        if not self.authorized_relayers.get(caller, False):
            raise gl.vm.UserError(f"[EXPECTED] Unauthorized relayer: {caller}")

        if self.received_messages.get(message_id, False):
            raise gl.vm.UserError(f"[EXPECTED] Message already received: {message_id}")

        self.received_messages[message_id] = True
        self.message_store[message_id] = ReceivedMessage(
            source_eid=u256(source_eid),
            source_sender=source_sender,
            target_contract=target_contract,
            message_id=message_id,
            payload=payload,
        )

        target = gl.contract.get_at(Address(target_contract))
        target.emit().process_bridge_message(
            message_id,
            source_eid,
            source_sender,
            payload,
        )

    @gl.public.view
    def is_message_processed(self, message_id: str) -> bool:
        return self.received_messages.get(message_id, False)

    @gl.public.view
    def get_message(self, message_id: str) -> dict:
        msg = self.message_store.get(message_id)
        if msg is None:
            return {}
        return {
            "source_eid": int(msg.source_eid),
            "source_sender": msg.source_sender,
            "target_contract": msg.target_contract,
            "message_id": msg.message_id,
            "payload": msg.payload,
        }

    @gl.public.view
    def is_relayer_authorized(self, relayer: str) -> bool:
        return self.authorized_relayers.get(relayer.lower(), False)

    @gl.public.view
    def get_owner(self) -> str:
        return str(self.owner)

    def _only_owner(self) -> None:
        if gl.message.sender_address != self.owner:
            raise gl.vm.UserError("[EXPECTED] Only owner can perform this action")
