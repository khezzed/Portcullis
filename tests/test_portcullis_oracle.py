import hashlib
import json
import re
import sys
import types


def _install_mock_genlayer():
    gl = types.ModuleType("genlayer")
    gl_storage = types.ModuleType("genlayer.storage")
    gl_types = types.ModuleType("genlayer.types")

    class _Allow:
        @staticmethod
        def allow(cls):
            return cls

    class _Contract:
        pass

    class _UserError(Exception):
        def __init__(self, data):
            super().__init__(data)
            self.data = data

    class _Public:
        @staticmethod
        def write(fn):
            return fn

        @staticmethod
        def view(fn):
            return fn

    gl.storage = _Allow()
    gl.contract = types.SimpleNamespace(Contract=_Contract, get_at=lambda a: a)
    gl.vm = types.SimpleNamespace(UserError=_UserError, Result=object, Return=object, run_nondet=lambda a, b: a())
    gl.public = _Public()
    gl.evm = types.SimpleNamespace(bytes32=bytes, MethodEncoder=object)
    gl.message = types.SimpleNamespace(sender_address=None)

    class _Subscriptable:
        def __class_getitem__(cls, item):
            return cls

    gl_storage.DynArray = _Subscriptable
    gl_storage.TreeMap = _Subscriptable
    gl_types.Address = str
    gl_types.u8 = int
    gl_types.u256 = int

    sys.modules["genlayer"] = gl
    sys.modules["genlayer.storage"] = gl_storage
    sys.modules["genlayer.types"] = gl_types


_install_mock_genlayer()
sys.path.insert(0, "intelligent-contracts")
import portcullis_oracle as po  # noqa: E402


def test_immutable_url_allowlist():
    assert po.validate_immutable_source_url(
        "https://raw.githubusercontent.com/github/advisory-database/4186cc1db49291a0ece9725a6a162e36e2a0084d/advisories/github-reviewed/2023/12/GHSA-699g-q6qh-q4v8/GHSA-699g-q6qh-q4v8.json"
    )
    assert po.validate_immutable_source_url("https://www.rfc-editor.org/rfc/rfc2104.txt")
    assert po.validate_immutable_source_url(
        "https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&format=json&formatversion=2&revids=1289403591"
    )
    assert po.validate_immutable_source_url(
        "https://web.archive.org/web/20040326113623id_/http://www.hashcash.org/faq/"
    )

    # Reject mutable branches, self-hosted sites, traversal, fragments
    assert not po.validate_immutable_source_url(
        "https://raw.githubusercontent.com/OpenZeppelin/openzeppelin-contracts/main/CHANGELOG.md"
    )
    assert not po.validate_immutable_source_url("https://evil.example.com/fake-cve.json")
    assert not po.validate_immutable_source_url(
        "https://web.archive.org/web/20040326113623/http://www.hashcash.org/faq/"
    )
    assert not po.validate_immutable_source_url(
        "https://raw.githubusercontent.com/a/b/4186cc1db49291a0ece9725a6a162e36e2a0084d/../secret"
    )


def test_extract_bounded_slice_and_json_parser():
    body = "A" * 500 + "Multicall: Patch duplicated Address.functionDelegateCall." + "B" * 3000
    excerpt, found = po._extract_bounded_slice(body, "Multicall")
    assert found is True
    assert len(excerpt) <= po.MAX_SLICE_CHARS
    assert "Patch duplicated Address.functionDelegateCall" in excerpt

    parsed = po._parse_json_obj('```json\n{"verdict": "TRIGGER_CONFIRMED", "verbatim_quote": "abc",}\n```')
    assert parsed["verdict"] == "TRIGGER_CONFIRMED"


def test_normalize_evm_addr():
    addr = "0x525A545fb0Da807686c200A4300b520297894Dc6"
    b32 = "0x" + "00" * 12 + addr[2:].lower()
    assert po._normalize_evm_addr(b32) == addr.lower()
    assert len(po._evm_addr_to_bytes32(addr)) == 32


if __name__ == "__main__":
    test_immutable_url_allowlist()
    test_extract_bounded_slice_and_json_parser()
    test_normalize_evm_addr()
    print("ALL PORTCULLIS ORACLE PYTHON UNIT TESTS PASSED")
