"""tests/unit/python/jev_ranker.test.py -- battery for jev_ranker.rank().

References: Plan §6 Passo 1.1 (F.1), audit F.1.

Battery (5 tests, every assertion preserved):
  T1. empty_candidates_returns_empty
  T2. fewer_than_top_n_returns_all
  T3. top_n_picks_highest_scored   (scripted scores 2.0 / 0.0 / 1.0 -> [c0, c2])
  T4. returns_original_dicts_not_copies
  T5. unavailable_jev_propagates   (no key -> JevUnavailable)

Runs on the STDLIB alone (repository convention: `python3 <file>`):
    python3 tests/unit/python/jev_ranker.test.py
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

# Repo convention (see tests/unit/python/preamble.test.py): the runner invokes
# `python3 <file>`, so the package root must be on sys.path.
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src" / "python"))

from helpers import jev, jev_ranker, credentials_store  # noqa: E402

_MOCK = ROOT / "tests" / "fixtures" / "typesafe-mock.py"

# Deterministic scripted verdicts: scores 2.0 / 0.0 / 1.0 -> [c0, c2, c1].
_SCRIPT_RESPONSE = {
    "answers": {
        "score_0": {"type": "score", "score": 2.0, "confidence": 0.9,
                    "legend": {0: "0 = unlikely", 1: "1 = may", 2: "2 = very likely"},
                    "probabilities": {0: 0.05, 1: 0.05, 2: 0.9}},
        "score_1": {"type": "score", "score": 0.0, "confidence": 0.9,
                    "legend": {0: "0 = unlikely", 1: "1 = may", 2: "2 = very likely"},
                    "probabilities": {0: 0.9, 1: 0.05, 2: 0.05}},
        "score_2": {"type": "score", "score": 1.0, "confidence": 0.9,
                    "legend": {0: "0 = unlikely", 1: "1 = may", 2: "2 = very likely"},
                    "probabilities": {0: 0.05, 1: 0.9, 2: 0.05}},
    },
    "model": "jev-1.13.0-mock",
    "request_id": "mock_scripted_1",
    "usage": {"input_tokens": 200, "output_tokens": 30},
}


class _Base(unittest.TestCase):
    """Isolate credentials + restore the patched get_key after every test."""

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        self._saved_get_key = credentials_store.get_key
        jev.clear_cache()

    def tearDown(self) -> None:
        credentials_store.get_key = self._saved_get_key
        if self._saved_key is not None:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        jev.clear_cache()


class TestRankNoBackend(_Base):
    """Cases that must never touch the network."""

    def test_T1_empty_candidates_returns_empty(self) -> None:
        credentials_store.get_key = lambda: None
        self.assertEqual(jev_ranker.rank([], top_n=2), [])

    def test_T2_fewer_than_top_n_returns_all(self) -> None:
        credentials_store.get_key = lambda: None
        cs = [{"intent": "a"}, {"intent": "b"}]
        self.assertEqual(jev_ranker.rank(cs, top_n=5), cs)


class TestRankWithScriptedJev(_Base):
    """Real HTTP round-trip against tests/fixtures/typesafe-mock.py."""

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.mkdtemp(prefix="jev-ranker-test-")
        script = Path(cls._tmp) / "jev_ranker_script.json"
        script.write_text(json.dumps([_SCRIPT_RESPONSE]), encoding="utf-8")

        cls.port = 20000 + (os.getpid() % 1000)
        env = {**os.environ,
               "TYPESAFE_MOCK_PORT": str(cls.port),
               "TYPESAFE_MOCK_SCRIPT": str(script),
               "TYPESAFE_MOCK_MODE": "scripted"}
        cls.proc = subprocess.Popen(
            [sys.executable, str(_MOCK), "--port", str(cls.port)],
            env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = time.time() + 5
        while time.time() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=0.5):
                    break
            except OSError:
                time.sleep(0.1)
        os.environ["POLYREPL_JEV_BASE_URL"] = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls) -> None:
        os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        shutil.rmtree(cls._tmp, ignore_errors=True)

    def setUp(self) -> None:
        super().setUp()
        os.environ["TYPESAFE_API_KEY"] = "apik_test"
        credentials_store.get_key = lambda: "apik_test"

    def test_T3_top_n_picks_highest_scored(self) -> None:
        """Scripted scores [2.0, 0.0, 1.0] -> top-2 == [c0, c2] (NOT c1)."""
        candidates = [
            {"intent": "fix the bug"},
            {"intent": "write tests"},
            {"intent": "deploy"},
        ]
        result = jev_ranker.rank(candidates, top_n=2)
        self.assertEqual(
            [c["intent"] for c in result], ["fix the bug", "deploy"],
            f"expected ['fix the bug', 'deploy'], got {[c['intent'] for c in result]}",
        )

    def test_T4_returns_original_dicts_not_copies(self) -> None:
        """rank() returns the ORIGINAL dict references (no copy)."""
        c0 = {"intent": "a", "id": 0}
        c1 = {"intent": "b", "id": 1}
        c2 = {"intent": "c", "id": 2}
        result = jev_ranker.rank([c0, c1, c2], top_n=2)
        self.assertTrue(result[0] is c0 or result[0] is c2)
        self.assertTrue(all(c in (c0, c1, c2) for c in result))

    def test_T5_unavailable_jev_propagates(self) -> None:
        """Without an API key, rank() raises JevUnavailable (caller decides fallback)."""
        os.environ.pop("TYPESAFE_API_KEY", None)
        credentials_store.get_key = lambda: None
        jev.clear_cache()
        with self.assertRaises(jev.JevUnavailable):
            jev_ranker.rank([{"intent": "x"}] * 5, top_n=2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
