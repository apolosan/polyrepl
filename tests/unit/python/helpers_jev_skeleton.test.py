"""tests/unit/python/helpers_jev_skeleton.test.py -- battery for helpers/jev.py.

References:
  - Plan:  docs/TYPESAFE_USE_CASES_DEV_PLAN.md §6 Passo 0.2
  - Audit: docs/TYPESAFE_USE_CASES_AUDIT_V1.md

Battery (8 tests; T1-T8 are the documented set):
  T1. import_ok                        -- module exposes system_one_safe + JevUnavailable + clear_cache + circuit_state
  T2. instance_reuses_across_calls     -- several sequential calls all succeed (no one-shot client)
  T3. cache_hit_on_identical_payload   -- same state+questions -> same response object
  T4. cache_miss_on_different_payload  -- different state -> different cache entry
  T5. circuit_breaker_opens_after_5xx  -- 3 consecutive failures -> circuit open, 4th call short-circuits
  T6. key_missing_raises_unavailable   -- no TYPESAFE_API_KEY -> JevUnavailable
  T7. timeout_raises_unavailable       -- unreachable host -> JevUnavailable (NOT a raw exception)
  T8. mock_backend_roundtrip           -- full cycle: POST to mock -> response parsed

Runs on the STDLIB alone (repository convention: `python3 <file>`):
    python3 tests/unit/python/helpers_jev_skeleton.test.py
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src" / "python"))

from helpers import jev, credentials_store  # noqa: E402

_MOCK = ROOT / "tests" / "fixtures" / "typesafe-mock.py"
CLOSED_PORT_URL = "http://127.0.0.1:1"  # port 1: connection refused


class _Base(unittest.TestCase):
    """Reset cache + circuit-breaker and isolate the credential lookup."""

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        self._saved_base = os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        self._saved_get_key = credentials_store.get_key
        credentials_store.get_key = lambda: None
        jev.clear_cache()

    def tearDown(self) -> None:
        credentials_store.get_key = self._saved_get_key
        if self._saved_key is not None:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        if self._saved_base is not None:
            os.environ["POLYREPL_JEV_BASE_URL"] = self._saved_base
        jev.clear_cache()

    def use_mock(self) -> None:
        os.environ["POLYREPL_JEV_BASE_URL"] = self._mock_url
        os.environ["TYPESAFE_API_KEY"] = "apik_test_aaaa"

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.mkdtemp(prefix="jev-skeleton-test-")
        cls.port = 19000 + (os.getpid() % 1000)
        cls._mock_url = f"http://127.0.0.1:{cls.port}"
        cls.proc = subprocess.Popen(
            [sys.executable, str(_MOCK), "--port", str(cls.port)],
            env={**os.environ, "TYPESAFE_MOCK_PORT": str(cls.port)},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = time.time() + 5
        while time.time() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=0.5):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("mock backend did not start within 5s")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        shutil.rmtree(cls._tmp, ignore_errors=True)


class TestImport(_Base):
    def test_T1_import_ok(self) -> None:
        self.assertTrue(hasattr(jev, "system_one_safe"))
        self.assertTrue(hasattr(jev, "JevUnavailable"))
        self.assertTrue(hasattr(jev, "clear_cache"))
        self.assertTrue(hasattr(jev, "circuit_state"))


class TestKeyMissing(_Base):
    def test_T6_key_missing_raises_unavailable(self) -> None:
        os.environ.pop("TYPESAFE_API_KEY", None)
        credentials_store.get_key = lambda: None
        with self.assertRaises(jev.JevUnavailable):
            jev.system_one_safe("state", {"q": {"type": "noul"}})


class TestCache(_Base):
    def test_T3_cache_hit_on_identical_payload(self) -> None:
        self.use_mock()
        state = "test state"
        qs = {"q": {"type": "noul", "instructions": "y"}}
        r1 = jev.system_one_safe(state, qs)
        r2 = jev.system_one_safe(state, qs)
        self.assertIs(r1, r2, "cache miss -- same payload should return same cached object")

    def test_T4_cache_miss_on_different_payload(self) -> None:
        self.use_mock()
        r1 = jev.system_one_safe("state A", {"q": {"type": "noul"}})
        r2 = jev.system_one_safe("state B", {"q": {"type": "noul"}})
        self.assertIsNot(r1, r2, "different payload should not share cache entry")

    def test_T2_instance_reuses_across_calls(self) -> None:
        """The adapter is not a one-shot client: sequential calls all succeed."""
        self.use_mock()
        first = jev.system_one_safe("state one", {"q": {"type": "noul"}})
        second = jev.system_one_safe("state two", {"q": {"type": "noul"}})
        third = jev.system_one_safe("state three", {"q": {"type": "noul"}})
        for resp in (first, second, third):
            self.assertIn("q", resp.answers)


class TestMockRoundtrip(_Base):
    def test_T8_mock_backend_roundtrip(self) -> None:
        self.use_mock()
        resp = jev.system_one_safe(
            "I was charged twice",
            {"is_urgent": {"type": "noul", "instructions": "Is this urgent?"}},
        )
        # SDK returns msgspec.Struct: answers is a dict, each value is NoulAnswer/ChoiceAnswer/ScoreAnswer
        self.assertIn("is_urgent", resp.answers)
        noul = resp.answers["is_urgent"].noul
        self.assertGreaterEqual(noul, 0.0)
        self.assertLessEqual(noul, 1.0)


class TestTimeout(_Base):
    def test_T7_timeout_raises_unavailable(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_dddd"
        os.environ["POLYREPL_JEV_BASE_URL"] = CLOSED_PORT_URL
        with self.assertRaises(jev.JevUnavailable):
            jev.system_one_safe("x", {"q": {"type": "noul"}})


class TestCircuitBreaker(_Base):
    def test_T5_circuit_breaker_opens_after_failures(self) -> None:
        os.environ["TYPESAFE_API_KEY"] = "apik_test_eeee"
        os.environ["POLYREPL_JEV_BASE_URL"] = CLOSED_PORT_URL
        for _ in range(3):
            try:
                jev.system_one_safe("x", {"q": {"type": "noul"}})
            except jev.JevUnavailable:
                pass
        with self.assertRaises(jev.JevUnavailable) as ctx:
            jev.system_one_safe("x", {"q": {"type": "noul"}})
        # Short-circuit, not a raw connection error.
        self.assertIn("circuit", str(ctx.exception).lower())
        self.assertIs(jev.circuit_state()["open"], True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
