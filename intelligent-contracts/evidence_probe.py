# v0.4.0
# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

import hashlib
import json

import genlayer as gl
from genlayer.storage import TreeMap
from genlayer.types import u256

MAX_SLICE_CHARS = 2200
PRE_CONTEXT = 300


def _extract_slice(text: str, anchor: str) -> tuple[str, bool]:
    if not anchor:
        return text[:MAX_SLICE_CHARS], False
    idx = text.find(anchor)
    if idx == -1:
        idx = text.lower().find(anchor.lower())
    if idx == -1:
        return text[:MAX_SLICE_CHARS], False
    start = max(0, idx - PRE_CONTEXT)
    return text[start : start + MAX_SLICE_CHARS], True


class EvidenceProbe(gl.contract.Contract):
    probe_count: u256
    results: TreeMap[str, str]

    def __init__(self):
        self.probe_count = u256(0)

    @gl.public.write
    def probe_url(self, label: str, url: str, anchor: str) -> str:
        def fetch_fn() -> dict:
            resp = gl.nondet.web.get(url)
            status = int(resp.status)
            body = resp.body.decode("utf-8", errors="replace") if resp.body else ""
            excerpt, found = _extract_slice(body, anchor)
            digest = hashlib.sha256(excerpt.encode("utf-8")).hexdigest()
            return {
                "label": label,
                "status": status,
                "total_len": len(body),
                "slice_len": len(excerpt),
                "anchor_found": found,
                "slice_sha256": digest,
                "preview": excerpt[:160],
            }

        def validate_fn(leader_res: gl.vm.Result) -> bool:
            if not isinstance(leader_res, gl.vm.Return):
                return False
            val = fetch_fn()
            ld = leader_res.calldata
            return (
                ld.get("status") == val.get("status")
                and ld.get("slice_sha256") == val.get("slice_sha256")
                and ld.get("anchor_found") == val.get("anchor_found")
            )

        out = gl.vm.run_nondet(fetch_fn, validate_fn)
        encoded = json.dumps(out, sort_keys=True)
        self.results[label] = encoded
        self.probe_count = u256(int(self.probe_count) + 1)
        return encoded

    @gl.public.view
    def get_result(self, label: str) -> str:
        return self.results.get(label, "")

    @gl.public.view
    def get_probe_count(self) -> int:
        return int(self.probe_count)
