"""tests/unit/python/helpers_jev_audit.test.py -- battery for helpers/jev_audit.py.

References:
  - Plan:  docs/TYPESAFE_USE_CASES_DEV_PLAN.md (UC batching optimization)
  - Skill: typesafe-ai (Score primitive, Façade composition patterns)
  - Module under test: src/python/helpers/jev_audit.py

Battery (T1-T12):
  T1.  import_ok                          -- module exposes audit_uc_group
  T2.  group_min_two_ucs                 -- 1 UC raises ValueError
  T3.  group_max_eight_ucs               -- 9 UCs raises ValueError
  T4.  missing_description_raises        -- UC without description raises ValueError
  T5.  empty_evidence_raises             -- UC with empty evidence raises ValueError
  T6.  nominal_two_ucs_one_call           -- 2 UCs -> 2 results in single round-trip
  T7.  result_preserves_input_order       -- output keys match input order
  T8.  question_naming_convention         -- names are <uc_id>__impl / <uc_id>__work
  T9.  result_score_in_range             -- scores in [0, 3]
  T10. cache_hit_on_identical_payload    -- 2nd call returns equal result (cache hit)
  T11. jev_unavailable_returns_unavailable_dict -- missing key -> all UCs unavailable
  T12. circuit_open_propagates_to_all_ucs -- circuit open -> all UCs unavailable

Runs on the STDLIB alone (project convention):
    python3 tests/unit/python/helpers_jev_audit.test.py
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src" / "python"))

from helpers import credentials_store, jev  # noqa: E402
from helpers import jev_audit  # noqa: E402 -- target under test


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


_MOCK = ROOT / "tests" / "fixtures" / "typesafe-mock.py"


def _make_uc(uc_id: str, desc: str = "Test UC with sufficient description text.") -> dict:
    return {
        uc_id: {
            "description": desc,
            "evidence": {
                "prod_files": [{"path": f"src/{uc_id.replace('.', '_')}.ts", "exists": True}],
                "test_files": [{"path": f"tests/unit/{uc_id.replace('.', '_')}.test.ts", "exists": True}],
            },
        }
    }


class _MockBase(unittest.TestCase):
    """Spins up the mock backend and isolates cache/circuit/credentials."""

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        self._saved_base = os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        self._saved_get_key = credentials_store.get_key
        credentials_store.get_key = lambda: None
        jev.clear_cache()
        self._port = _free_port()
        self._mock_url = f"http://127.0.0.1:{self._port}"
        self._proc = subprocess.Popen(
            [sys.executable, str(_MOCK), "--port", str(self._port)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env={**os.environ, "TYPESAFE_MOCK_MODE": "golden"},
        )
        # Mock listens within ~100ms; bounded wait.
        for _ in range(30):
            time.sleep(0.05)
            try:
                with socket.create_connection(("127.0.0.1", self._port), timeout=0.1):
                    break
            except OSError:
                continue
        else:
            self.fail(f"mock backend did not start on port {self._port}")
        os.environ["POLYREPL_JEV_BASE_URL"] = self._mock_url
        os.environ["TYPESAFE_API_KEY"] = "apik_test_aaaa"

    def tearDown(self) -> None:
        try:
            self._proc.terminate()
            self._proc.wait(timeout=2)
        except (subprocess.TimeoutExpired, OSError):
            try:
                self._proc.kill()
            except OSError:
                pass
        credentials_store.get_key = self._saved_get_key
        if self._saved_key is not None:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        if self._saved_base is not None:
            os.environ["POLYREPL_JEV_BASE_URL"] = self._saved_base
        else:
            os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        jev.clear_cache()


class _NoMockBase(unittest.TestCase):
    """For unavailable-path tests: no mock, no key."""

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
        else:
            os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        jev.clear_cache()


class T1_ImportAndAPI(_MockBase):
    def test_T1_import_ok(self):
        self.assertTrue(hasattr(jev_audit, "audit_uc_group"))
        self.assertTrue(callable(jev_audit.audit_uc_group))


class T2_5_InputValidation(_MockBase):
    def test_T2_group_min_two_ucs(self):
        ucs = _make_uc("F.1")
        with self.assertRaisesRegex(ValueError, r"at least 2 UCs"):
            jev_audit.audit_uc_group("RLM tier", ucs)

    def test_T3_group_max_eight_ucs(self):
        ucs = {}
        for i in range(9):
            ucs.update(_make_uc(f"F.{i}"))
        with self.assertRaisesRegex(ValueError, r"at most 8 UCs"):
            jev_audit.audit_uc_group("RLM tier", ucs)

    def test_T4_missing_description_raises(self):
        ucs = _make_uc("F.1")
        ucs["F.1"].pop("description")
        with self.assertRaisesRegex(ValueError, r"description"):
            jev_audit.audit_uc_group("RLM tier", ucs)

    def test_T5_empty_evidence_raises(self):
        ucs = _make_uc("F.1")
        ucs["F.1"]["evidence"]["prod_files"] = []
        ucs["F.1"]["evidence"]["test_files"] = []
        with self.assertRaisesRegex(ValueError, r"non-empty evidence"):
            jev_audit.audit_uc_group("RLM tier", ucs)


class T6_9_NominalDispatch(_MockBase):
    def test_T6_nominal_two_ucs_one_call(self):
        ucs = {}
        ucs.update(_make_uc("F.1"))
        ucs.update(_make_uc("F.2"))
        result = jev_audit.audit_uc_group("RLM tier", ucs)
        self.assertEqual(set(result.keys()), {"F.1", "F.2"})
        for r in result.values():
            self.assertIn("impl_score", r)
            self.assertIn("work_score", r)
            self.assertNotIn("unavailable", r)

    def test_T7_result_preserves_input_order(self):
        ucs = {}
        for uc_id in ["B.5", "B.3", "I.1"]:
            ucs.update(_make_uc(uc_id))
        result = jev_audit.audit_uc_group("Reflection loop", ucs)
        self.assertEqual(list(result.keys()), ["B.5", "B.3", "I.1"])

    def test_T8_question_naming_convention(self):
        captured = {}
        original = jev.system_one_safe

        def spy(state, questions):
            captured["state"] = state
            captured["questions"] = list(questions.keys())
            return original(state=state, questions=questions)

        jev.system_one_safe = spy
        try:
            ucs = {}
            ucs.update(_make_uc("F.1"))
            ucs.update(_make_uc("F.2"))
            jev_audit.audit_uc_group("RLM tier", ucs)
        finally:
            jev.system_one_safe = original
        self.assertEqual(
            set(captured["questions"]),
            {"F.1__impl", "F.1__work", "F.2__impl", "F.2__work"},
        )
        self.assertEqual(captured["state"]["group"], "RLM tier")
        self.assertEqual(captured["state"]["version"], "1")
        self.assertIn("F.1", captured["state"]["ucs"])

    def test_T9_result_score_in_range(self):
        ucs = {}
        ucs.update(_make_uc("F.1"))
        ucs.update(_make_uc("F.2"))
        result = jev_audit.audit_uc_group("RLM tier", ucs)
        for r in result.values():
            self.assertGreaterEqual(r["impl_score"], 0.0)
            self.assertLessEqual(r["impl_score"], 3.0)
            self.assertGreaterEqual(r["work_score"], 0.0)
            self.assertLessEqual(r["work_score"], 3.0)


class T10_CacheHit(_MockBase):
    def test_T10_cache_hit_on_identical_payload(self):
        ucs = {}
        ucs.update(_make_uc("F.1"))
        ucs.update(_make_uc("F.2"))
        first = jev_audit.audit_uc_group("RLM tier", ucs)
        second = jev_audit.audit_uc_group("RLM tier", ucs)
        # Identical inputs yield equal results (cache hit semantics).
        for uc_id in ucs.keys():
            self.assertEqual(first[uc_id], second[uc_id])


class T11_JevUnavailableOnMissingKey(_NoMockBase):
    def test_T11_jev_unavailable_returns_unavailable_dict(self):
        # No key, no mock -> JevUnavailable. All UCs must be marked.
        ucs = {}
        ucs.update(_make_uc("F.1"))
        ucs.update(_make_uc("F.2"))
        result = jev_audit.audit_uc_group("RLM tier", ucs)
        self.assertEqual(set(result.keys()), {"F.1", "F.2"})
        for r in result.values():
            self.assertTrue(r.get("unavailable"))
            self.assertEqual(r.get("reason"), "missing_key")


class T12_CircuitOpenPropagates(_MockBase):
    def test_T12_circuit_open_propagates_to_all_ucs(self):
        # Reset circuit to ensure clean baseline (private API but necessary for test isolation).
        if hasattr(jev, "_reset_circuit"):
            jev._reset_circuit()
        # Trip the circuit by pointing at a closed port (connection refused).
        os.environ["POLYREPL_JEV_BASE_URL"] = "http://127.0.0.1:1"  # port 1: closed
        # Make 3 calls to trip the breaker (helpers.jev opens after _CIRCUIT_FAILS consecutive failures).
        for _ in range(4):
            try:
                jev.system_one_safe(state={"trip": _}, questions={"q": object()})
            except jev.JevUnavailable:
                pass
        # Now the circuit should be open.
        state = jev.circuit_state()
        self.assertTrue(state.get("open"), f"circuit not open: {state}")
        # Audit call must return all UCs as unavailable with reason circuit_open.
        ucs = {}
        ucs.update(_make_uc("F.1"))
        ucs.update(_make_uc("F.2"))
        # Restore mock URL so the request reaches a server (or stay at closed port to keep circuit open).
        # We keep the closed port — circuit_open check happens BEFORE the HTTP attempt.
        result = jev_audit.audit_uc_group("RLM tier", ucs)
        for r in result.values():
            self.assertTrue(r.get("unavailable"))
            self.assertEqual(r.get("reason"), "circuit_open")


if __name__ == "__main__":
    unittest.main()
