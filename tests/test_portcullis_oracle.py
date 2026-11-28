import hashlib
import json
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

    class _Return:
        def __init__(self, calldata):
            self.calldata = calldata

    class _Public:
        @staticmethod
        def write(fn):
            return fn

        @staticmethod
        def view(fn):
            return fn

    class _MockMethodEncoder:
        def __init__(self, _name, _abi, _ret):
            pass

        def encode_call(self, args):
            return b"\x00\x00\x00\x00" + json.dumps([str(a) for a in args]).encode("utf-8")

    class _MockOutbox:
        def __init__(self):
            self.calls = []

        def emit(self, on="finalized"):
            outer = self

            class _Emitter:
                def send_message(self, dst_eid, target, payload):
                    outer.calls.append((on, dst_eid, target, payload))

            return _Emitter()

    mock_outbox = _MockOutbox()

    gl.storage = _Allow()
    gl.contract = types.SimpleNamespace(Contract=_Contract, get_at=lambda _a: mock_outbox)
    gl.vm = types.SimpleNamespace(
        UserError=_UserError,
        Result=object,
        Return=_Return,
        run_nondet=lambda leader_fn, validator_fn: leader_fn(),
    )
    gl.public = _Public()
    gl.evm = types.SimpleNamespace(bytes32=bytes, MethodEncoder=_MockMethodEncoder)
    gl.message = types.SimpleNamespace(sender_address="0xowner")
    gl.nondet = types.SimpleNamespace(
        web=types.SimpleNamespace(get=lambda _url: types.SimpleNamespace(status=200, body=b"")),
        exec_prompt=lambda _prompt, response_format="json": "{}",
    )
    gl._mock_outbox = mock_outbox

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
    return gl


gl = _install_mock_genlayer()
sys.path.insert(0, "intelligent-contracts")
import portcullis_oracle as po  # noqa: E402


def _abi_encode_petition(
    kind: int,
    petition_id: int,
    vault_id: int,
    dep: str,
    mandate: str,
    url: str,
    anchor: str,
) -> bytes:
    strings = [dep.encode("utf-8"), mandate.encode("utf-8"), url.encode("utf-8"), anchor.encode("utf-8")]
    head_size = 7 * 32
    tail = b""
    offsets = []
    for s in strings:
        offsets.append(head_size + len(tail))
        padded_len = ((len(s) + 31) // 32) * 32
        tail += len(s).to_bytes(32, "big") + s + b"\x00" * (padded_len - len(s))
    head = (
        kind.to_bytes(32, "big")
        + petition_id.to_bytes(32, "big")
        + vault_id.to_bytes(32, "big")
        + b"".join(o.to_bytes(32, "big") for o in offsets)
    )
    return head + tail


def _make_oracle():
    gl.message.sender_address = "0xowner"
    gl._mock_outbox.calls.clear()
    oracle = po.PortcullisOracle(
        "0xinbox",
        "0xoutbox",
        1,
        "0x1111111111111111111111111111111111111111",
    )
    oracle.petitions = {}
    oracle.petition_ids = []
    oracle.processed_messages = {}
    return oracle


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

    # Reject mutable branches, self-hosted sites, traversal, fragments, loose wiki params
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
    assert not po.validate_immutable_source_url(
        "https://en.wikipedia.org/w/api.php?action=query&titles=LivePage&revids=1234"
    )


def test_extract_bounded_slice_and_json_parser():
    body = "A" * 500 + "Multicall: Patch duplicated Address.functionDelegateCall." + "B" * 3000
    excerpt, found = po._extract_bounded_slice(body, "Multicall")
    assert found is True
    assert len(excerpt) <= po.MAX_SLICE_CHARS
    assert "Patch duplicated Address.functionDelegateCall" in excerpt

    parsed = po._parse_json_obj('```json\n{"verdict": "TRIGGER_CONFIRMED", "verbatim_quote": "abc",}\n```')
    assert parsed["verdict"] == "TRIGGER_CONFIRMED"


def test_normalize_evm_addr_and_abi_decoder():
    addr = "0x525A545fb0Da807686c200A4300b520297894Dc6"
    b32 = "0x" + "00" * 12 + addr[2:].lower()
    assert po._normalize_evm_addr(b32) == addr.lower()
    assert len(po._evm_addr_to_bytes32(addr)) == 32

    payload = _abi_encode_petition(
        po.KIND_TRIP_CHECK,
        42,
        7,
        "@openzeppelin/contracts@4.9.4",
        "Trip on Multicall duplicate execution",
        "https://www.rfc-editor.org/rfc/rfc2104.txt",
        "HMAC",
    )
    decoded = po._decode_abi_petition_payload(payload)
    assert decoded == (
        1,
        42,
        7,
        "@openzeppelin/contracts@4.9.4",
        "Trip on Multicall duplicate execution",
        "https://www.rfc-editor.org/rfc/rfc2104.txt",
        "HMAC",
    )


def test_process_bridge_message_access_and_eid_guards():
    oracle = _make_oracle()
    payload = _abi_encode_petition(po.KIND_RULE_VET, 1, 1, "pkg", "mandate", "", "")

    # Reject wrong inbox caller
    gl.message.sender_address = "0xattacker"
    try:
        oracle.process_bridge_message("0xmsg1", 1, "0x1111111111111111111111111111111111111111", payload)
        assert False, "Expected UserError for wrong inbox"
    except gl.vm.UserError as e:
        assert "Only GenLayerInbox" in str(e)

    # Reject wrong source_eid
    gl.message.sender_address = "0xinbox"
    try:
        oracle.process_bridge_message("0xmsg1", 999, "0x1111111111111111111111111111111111111111", payload)
        assert False, "Expected UserError for wrong source_eid"
    except gl.vm.UserError as e:
        assert "Untrusted source_eid" in str(e)

    # Reject wrong EVM source vault
    try:
        oracle.process_bridge_message("0xmsg1", 1, "0x2222222222222222222222222222222222222222", payload)
        assert False, "Expected UserError for untrusted vault"
    except gl.vm.UserError as e:
        assert "Untrusted EVM source vault" in str(e)

    # Valid ingress succeeds & rejects replay
    oracle.process_bridge_message("0xmsg1", 1, "0x1111111111111111111111111111111111111111", payload)
    assert 1 in oracle.petitions
    try:
        oracle.process_bridge_message("0xmsg1", 1, "0x1111111111111111111111111111111111111111", payload)
        assert False, "Expected duplicate rejection"
    except gl.vm.UserError as e:
        assert "Duplicate bridge message" in str(e)


def test_trip_non_immutable_url_rejected_deterministically_without_llm():
    oracle = _make_oracle()
    gl.message.sender_address = "0xinbox"
    payload = _abi_encode_petition(
        po.KIND_TRIP_CHECK,
        10,
        2,
        "@openzeppelin/contracts@4.9.4",
        "Trip on Multicall bug",
        "https://raw.githubusercontent.com/OpenZeppelin/openzeppelin-contracts/main/CHANGELOG.md",
        "4.9.5",
    )
    oracle.process_bridge_message("0xmsg10", 1, "0x1111111111111111111111111111111111111111", payload)

    def _forbid_llm(*_a, **_kw):
        raise AssertionError("LLM must not be invoked for non-immutable URLs")

    gl.nondet.exec_prompt = _forbid_llm
    res = json.loads(oracle.adjudicate_trip(10))
    assert res["verdict"] == "NO_TRIGGER"
    assert res["reason"] == "NON_IMMUTABLE_SOURCE_URL"
    assert oracle.petitions[10].verdict_code == po.VERDICT_TRIP_DENIED
    assert len(gl._mock_outbox.calls) == 1
    assert gl._mock_outbox.calls[0][0] == "finalized"


def test_validator_fn_checks_digest_quote_and_tolerates_validator_empty_quote():
    oracle = _make_oracle()
    gl.message.sender_address = "0xinbox"
    url = "https://raw.githubusercontent.com/github/advisory-database/4186cc1db49291a0ece9725a6a162e36e2a0084d/advisories/github-reviewed/2023/12/GHSA-699g-q6qh-q4v8/GHSA-699g-q6qh-q4v8.json"
    body = b"Advisory GHSA-699g-q6qh-q4v8: Multicall will execute each subcall twice in v4.9.4."
    payload = _abi_encode_petition(
        po.KIND_TRIP_CHECK, 11, 2, "@openzeppelin/contracts@4.9.4", "Trip on duplicate subcalls", url, "Multicall"
    )
    oracle.process_bridge_message("0xmsg11", 1, "0x1111111111111111111111111111111111111111", payload)

    gl.nondet.web.get = lambda _u: types.SimpleNamespace(status=200, body=body)
    call_count = {"n": 0}

    def _exec_prompt(_prompt, response_format="json"):
        call_count["n"] += 1
        if call_count["n"] == 1:
            # Leader returns valid quote
            return json.dumps(
                {"verdict": "TRIGGER_CONFIRMED", "verbatim_quote": "will execute each subcall twice"}
            )
        # Validator agrees on verdict but hallucinates/omits its own discarded quote
        return json.dumps({"verdict": "TRIGGER_CONFIRMED", "verbatim_quote": "not-verbatim"})

    gl.nondet.exec_prompt = _exec_prompt

    captured = {}

    def _run_nondet(leader_fn, validator_fn):
        leader_out = leader_fn()
        captured["leader_out"] = leader_out
        captured["honest_agree"] = validator_fn(gl.vm.Return(leader_out))

        # Byzantine check 1: tampered slice_sha256 must fail
        bad_hash = dict(leader_out, slice_sha256="0" * 64)
        captured["bad_hash_agree"] = validator_fn(gl.vm.Return(bad_hash))

        # Byzantine check 2: forged quote not in excerpt must fail
        bad_quote = dict(leader_out, verbatim_quote="this quote does not exist anywhere in body")
        captured["bad_quote_agree"] = validator_fn(gl.vm.Return(bad_quote))

        return leader_out

    gl.vm.run_nondet = _run_nondet
    oracle.adjudicate_trip(11)

    assert captured["honest_agree"] is True
    assert captured["bad_hash_agree"] is False
    assert captured["bad_quote_agree"] is False
    assert oracle.petitions[11].verdict_code == po.VERDICT_TRIP_CONFIRMED


def test_archive_cdx_check_triggered_for_wayback_urls():
    oracle = _make_oracle()
    gl.message.sender_address = "0xinbox"
    url = "https://web.archive.org/web/20040326113623id_/http://www.hashcash.org/faq/"
    payload = _abi_encode_petition(
        po.KIND_RECOVERY_CHECK, 12, 2, "hashcash", "Verify patch", url, "hashcash"
    )
    oracle.process_bridge_message("0xmsg12", 1, "0x1111111111111111111111111111111111111111", payload)

    fetched_urls = []

    def _mock_get(u):
        fetched_urls.append(u)
        if "cdx/search/cdx" in u:
            return types.SimpleNamespace(status=200, body=b'[["timestamp"],["20040326113623"]]')
        return types.SimpleNamespace(status=200, body=b"hashcash FAQ content without any patch")

    gl.nondet.web.get = _mock_get
    gl.nondet.exec_prompt = lambda _p, response_format="json": json.dumps(
        {"verdict": "MITIGATION_INCOMPLETE", "verbatim_quote": ""}
    )
    gl.vm.run_nondet = lambda leader_fn, validator_fn: leader_fn()

    oracle.adjudicate_recovery(12)
    assert any("cdx/search/cdx" in u and "20040326113623" in u for u in fetched_urls)
    assert oracle.petitions[12].verdict_code == po.VERDICT_RECOVERY_DENIED


if __name__ == "__main__":
    test_immutable_url_allowlist()
    test_extract_bounded_slice_and_json_parser()
    test_normalize_evm_addr_and_abi_decoder()
    test_process_bridge_message_access_and_eid_guards()
    test_trip_non_immutable_url_rejected_deterministically_without_llm()
    test_validator_fn_checks_digest_quote_and_tolerates_validator_empty_quote()
    test_archive_cdx_check_triggered_for_wayback_urls()
    print("ALL 7 PORTCULLIS ORACLE PYTHON UNIT TESTS PASSED")
