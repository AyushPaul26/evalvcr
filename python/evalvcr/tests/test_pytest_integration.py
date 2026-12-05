# python/evalvcr/tests/test_pytest_integration.py
# language: Python >= 3.10 | real pytest11 fixture + marker end-to-end integration test

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parents[1] / "src"


class TestRealPytestPluginIntegration(unittest.TestCase):
    def test_pytest_plugin_records_and_replays_strictly(self) -> None:
        try:
            import pytest  # noqa: F401
        except ImportError:
            self.skipTest("pytest is not installed in this Python interpreter")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cassette_dir = tmp_path / "cassettes"
            sample_test = tmp_path / "test_sample_evalvcr.py"
            sample_test.write_text(
                "\n".join(
                    [
                        "import pytest",
                        "from evalvcr import CassetteVCR, exact_match",
                        "",
                        "@pytest.mark.evalvcr(cassette='sample-chat')",
                        "def test_chat_roundtrip(evalvcr_cassette: CassetteVCR) -> None:",
                        "    res = evalvcr_cassette.interact(",
                        "        kind='llm.chat',",
                        "        provider='anthropic',",
                        "        request={'method': 'POST', 'target': '/v1/messages', 'body': {'prompt': 'ping'}},",
                        "        execute=lambda: {'response': {'status': 200, 'sdk': {'text': 'pong'}}},",
                        "    )",
                        "    score = exact_match()({'output': res['response']['sdk']['text'], 'expected': 'pong'})",
                        "    assert score['score'] == 1.0",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            env = dict(os.environ)
            env["PYTHONPATH"] = str(SRC_DIR)
            env["PYTHONIOENCODING"] = "utf-8"

            # 1. Record cassette via real pytest -p evalvcr.pytest_plugin
            rec = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "pytest",
                    "-q",
                    "-p",
                    "evalvcr.pytest_plugin",
                    "--evalvcr-mode=record",
                    f"--evalvcr-cassette-dir={cassette_dir}",
                    str(sample_test),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                env=env,
            )
            self.assertEqual(rec.returncode, 0, msg=f"record failed:\n{rec.stdout}\n{rec.stderr}")
            self.assertTrue((cassette_dir / "sample-chat.evalvcr.json").exists())

            # 2. Replay strictly via real pytest
            rep = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "pytest",
                    "-q",
                    "-p",
                    "evalvcr.pytest_plugin",
                    "--evalvcr-mode=strict",
                    f"--evalvcr-cassette-dir={cassette_dir}",
                    str(sample_test),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                env=env,
            )
            self.assertEqual(rep.returncode, 0, msg=f"strict replay failed:\n{rep.stdout}\n{rep.stderr}")


if __name__ == "__main__":
    unittest.main()
