# python/evalvcr/tests/test_interop.py
# language: Python >= 3.10 | cross-language TS <-> Python Cassette v1 & Report v1 interop tests

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from evalvcr.cassette import (  # noqa: E402
    CassetteVCR,
    canonical_json,
    compute_fingerprint,
    validate_cassette_v1,
    validate_report_v1,
)
from evalvcr.interceptors import wrap_mcp_stdio  # noqa: E402
from evalvcr.runner import clear_registered_suites, define_eval, run_evals  # noqa: E402
from evalvcr.scorers import exact_match  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[3]
TS_SCHEMAS_JS = REPO_ROOT / "packages" / "core" / "dist" / "schemas.js"
TS_CASSETTE_JS = REPO_ROOT / "packages" / "core" / "dist" / "cassette.js"


class TestInterop(unittest.TestCase):
    def test_ts_generated_cassette_v1_replays_in_python(self) -> None:
        # Exact Cassette v1 schema with camelCase keys and MCP interaction (id=10 in TS)
        req_without_id = {
            "method": "POST",
            "target": "stdio://filesystem-mcp",
            "mcp": {
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {"name": "read_file", "arguments": {"path": "README.md"}},
                "transport": "stdio",
            },
        }
        fp = compute_fingerprint("mcp.stdio", "filesystem-mcp", req_without_id)

        ts_cassette = {
            "schemaVersion": "evalvcr.cassette.v1",
            "id": "ts-interop-1",
            "name": "mcp-interop",
            "createdAt": "2026-12-06T00:00:00.000Z",
            "updatedAt": "2026-12-06T00:00:00.000Z",
            "runtime": {
                "language": "typescript",
                "sdkVersion": "0.1.0",
                "nodeVersion": "v24.11.0",
            },
            "scrubbing": {
                "enabled": True,
                "redactedCount": 0,
                "rulesApplied": [],
            },
            "interactions": [
                {
                    "seq": 0,
                    "kind": "mcp.stdio",
                    "provider": "filesystem-mcp",
                    "fingerprint": fp,
                    "timestamp": "2026-12-06T00:00:00.000Z",
                    "durationMs": 4.5,
                    "request": req_without_id,
                    "response": {
                        "mcp": {
                            "jsonrpc": "2.0",
                            "id": 10,
                            "result": {"content": [{"type": "text", "text": "hello from TS"}]},
                        }
                    },
                }
            ],
        }

        with tempfile.TemporaryDirectory() as tmp:
            cpath = Path(tmp) / "mcp-interop.evalvcr.json"
            cpath.write_text(json.dumps(ts_cassette, indent=2), encoding="utf-8")

            with CassetteVCR("mcp-interop", cassette_path=cpath, mode="strict") as vcr:
                # Python uses a different request_id (99), fingerprint MUST still match!
                mcp_call = wrap_mcp_stdio(
                    vcr,
                    lambda _p: self.fail("live MCP handler must not run in strict replay"),
                    provider="filesystem-mcp",
                    target="stdio://filesystem-mcp",
                )
                resp = mcp_call(
                    "tools/call",
                    {"name": "read_file", "arguments": {"path": "README.md"}},
                    request_id=99,
                )
                self.assertEqual(resp["id"], 99)
                self.assertEqual(resp["result"]["content"][0]["text"], "hello from TS")

    def test_python_generated_cassette_and_report_camelcase_schema(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            clear_registered_suites()
            define_eval(
                "interop-suite",
                data=[{"name": "case-1", "input": "ping", "expected": "pong"}],
                task=lambda _inp, ctx: ctx.vcr.interact(
                    "llm.chat",
                    "openai",
                    {
                        "method": "POST",
                        "target": "https://api.openai.com/v1/chat/completions",
                        "body": {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "ping"}]},
                        "sdk": {"adapter": "openai", "model": "gpt-4o-mini", "operation": "chat.completions.create"},
                    },
                    lambda: {
                        "response": {"status": 200, "sdk": {"text": "pong"}},
                        "usage": {"inputTokens": 5, "outputTokens": 1, "totalTokens": 6, "costUsd": 0.0001},
                    },
                )["response"]["sdk"]["text"],
                scorers=[exact_match()],
                cassette_dir=tmp,
            )
            report = run_evals(mode="record", cassette_dir=tmp)
            self.assertTrue(validate_report_v1(report).valid)
            self.assertEqual(report["schemaVersion"], "evalvcr.report.v1")
            self.assertEqual(report["runtime"]["language"], "python")
            self.assertIn("suitesTotal", report["summary"])
            self.assertIn("findingsBySeverity", report["summary"])

            cassette_file = Path(tmp) / "interop-suite--case-1.evalvcr.json"
            cassette_data = json.loads(cassette_file.read_text(encoding="utf-8"))
            self.assertTrue(validate_cassette_v1(cassette_data).valid)

            # Live TS Node parity check when Node & M1 dist/schemas.js + dist/cassette.js exist
            node_bin = shutil.which("node")
            if node_bin and TS_SCHEMAS_JS.exists() and TS_CASSETTE_JS.exists():
                payload = {
                    "z": 1.0,
                    "a": -0.0,
                    "empty": "",
                    "flag": False,
                    "undef_like": None,
                    "\uffff": 1,
                    "\U00010437": 2,
                }
                req_for_fp = {
                    "method": "POST",
                    "target": "https://api.openai.com/v1/chat/completions",
                    "headers": {"Authorization": "Bearer " + "secret_value_1234567890"},
                    "body": {"model": "gpt-4o-mini", "messages": [{"role": "user", "content": "ping"}]},
                    "sdk": {"adapter": "openai", "model": "gpt-4o-mini", "operation": "chat.completions.create"},
                }
                py_canon = canonical_json(payload)
                py_fp = compute_fingerprint("llm.chat", "openai", req_for_fp)

                node_script = (
                    f"import {{ canonicalJson, computeFingerprint, validateCassetteV1, validateReportV1 }} "
                    f"from {json.dumps(TS_SCHEMAS_JS.as_uri())};"
                    f"import {{ VCREngine }} from {json.dumps(TS_CASSETTE_JS.as_uri())};"
                    f"import fs from 'node:fs';"
                    f"const tsCanon = canonicalJson({json.dumps(payload)});"
                    f"const tsFp = computeFingerprint('llm.chat', 'openai', {json.dumps(req_for_fp)});"
                    f"const cas = JSON.parse(fs.readFileSync({json.dumps(str(cassette_file))}, 'utf8'));"
                    f"const vc = validateCassetteV1(cas);"
                    f"const vr = validateReportV1({json.dumps(report)});"
                    f"const vcr = new VCREngine({{ name: 'interop', cassettePath: {json.dumps(str(cassette_file))}, mode: 'strict' }});"
                    f"const replayed = await vcr.interact({{ kind: 'llm.chat', provider: 'openai', request: {json.dumps(req_for_fp)}, execute: () => {{ throw new Error('no live'); }} }});"
                    f"vcr.verifyComplete();"
                    f"console.log(JSON.stringify({{ tsCanon, tsFp, vcValid: vc.valid, vrValid: vr.valid, replayedText: replayed.response.sdk.text }}));"
                )
                proc = subprocess.run(
                    [node_bin, "--input-type=module", "-e", node_script],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    check=True,
                )
                ts_res = json.loads(proc.stdout.strip())
                self.assertEqual(py_canon, ts_res["tsCanon"])
                self.assertEqual(py_fp, ts_res["tsFp"])
                self.assertTrue(ts_res["vcValid"])
                self.assertTrue(ts_res["vrValid"])
                self.assertEqual(ts_res["replayedText"], "pong")


if __name__ == "__main__":
    unittest.main()
