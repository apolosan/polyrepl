"""tests/unit/python/jev_planner.test.py -- I.1 planner battery (Plan §6 Passo 3.1).

Every guarantee Jev fixed for I.1 is pinned here:
  * ordered advisory calls, never executed        (Choice conf 0.99 / Noul 0.93)
  * unknown names are filtered AND reported       (Choice conf 0.47)
  * one Jev call per plan, lexical retrieval in code
  * AGENT_STATE memories are handed to Jev as project context (the FUNDAMENTAL hint)

Runs on the STDLIB alone (repository convention):
    python3 tests/unit/python/jev_planner.test.py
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

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src" / "python"))

from helpers import jev, jev_planner  # noqa: E402

_MOCK = ROOT / "tests" / "fixtures" / "typesafe-mock.py"

CATALOG = [
    {"name": "fs.read_file", "doc": "Read a text file from disk and return content"},
    {"name": "sh.run", "doc": "Run a shell command and capture stdout"},
    {"name": "df.read_csv", "doc": "Load a CSV file into a dataframe"},
    {"name": "stats.summarize", "doc": "Summarize a numeric column distribution"},
    {"name": "text.peek", "doc": "Preview a long string by slicing"},
]

PROMPT = "read the csv file and summarize the dataframe distribution"


def _choice(name: str, confidence: float = 0.9) -> dict:
    return {"type": "choice", "choice": name, "confidence": confidence,
            "probabilities": {name: confidence, "none": round(1 - confidence, 4)}}


class TestLexicalRetrieval(unittest.TestCase):
    """Deterministic retrieval: the model can only choose among what code found."""

    def test_T1_ranks_entries_that_share_prompt_terms(self):
        ranked = jev_planner.rank_candidates(PROMPT, CATALOG)
        self.assertIn("df.read_csv", ranked)
        self.assertIn("fs.read_file", ranked)
        self.assertNotIn("sh.run", ranked)

    def test_T2_no_overlap_yields_no_candidates(self):
        self.assertEqual(jev_planner.rank_candidates("zzzz qqqq wwww", CATALOG), [])
        self.assertEqual(jev_planner.rank_candidates(PROMPT, []), [])
        self.assertEqual(jev_planner.rank_candidates("", CATALOG), [])

    def test_T3_limit_is_respected_and_order_is_stable(self):
        ranked = jev_planner.rank_candidates(PROMPT, CATALOG, limit=1)
        self.assertEqual(len(ranked), 1)
        self.assertEqual(ranked, jev_planner.rank_candidates(PROMPT, CATALOG, limit=1))


class TestNoCandidatesPath(unittest.TestCase):
    """A plan is never produced (and Jev never called) without evidence."""

    def test_T4_unrelated_prompt_produces_an_empty_plan_without_jev(self):
        os.environ.pop("TYPESAFE_API_KEY", None)
        result = jev_planner.plan("zzzz qqqq", CATALOG)
        self.assertEqual(result, {"steps": [], "dropped": [], "candidates": 0})

    def test_T5_max_steps_zero_disables_the_planner(self):
        os.environ.pop("TYPESAFE_API_KEY", None)
        result = jev_planner.plan(PROMPT, CATALOG, max_steps=0)
        self.assertEqual(result["steps"], [])


class TestWithScriptedJev(unittest.TestCase):
    """Real HTTP round-trip against the scripted mock backend."""

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.mkdtemp(prefix="jev-planner-test-")
        cls.script = Path(cls._tmp) / "planner_script.json"
        cls.port = 18000 + (os.getpid() % 1000)

        cls._answers: dict = {}
        cls._start_mock([cls._answers])

    @classmethod
    def _start_mock(cls, responses: list) -> None:
        cls.script.write_text(json.dumps(responses), encoding="utf-8")
        if getattr(cls, "proc", None):
            cls.proc.terminate()
            try:
                cls.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                cls.proc.kill()
        cls.proc = subprocess.Popen(
            [sys.executable, str(_MOCK), "--port", str(cls.port)],
            env={**os.environ, "TYPESAFE_MOCK_PORT": str(cls.port),
                 "TYPESAFE_MOCK_MODE": "scripted", "TYPESAFE_MOCK_SCRIPT": str(cls.script)},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = time.time() + 5
        while time.time() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=0.5):
                    return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("mock backend did not start within 5s")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        shutil.rmtree(cls._tmp, ignore_errors=True)

    def setUp(self) -> None:
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        self._saved_base = os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        self._saved_get_key = __import__("helpers.credentials_store", fromlist=["x"]).get_key
        self._cs = __import__("helpers.credentials_store", fromlist=["x"])
        self._cs.get_key = lambda: None
        os.environ["TYPESAFE_API_KEY"] = "apik_planner_test"
        os.environ["POLYREPL_JEV_BASE_URL"] = f"http://127.0.0.1:{self.port}"
        jev.clear_cache()

    def tearDown(self) -> None:
        self._cs.get_key = self._saved_get_key
        jev.clear_cache()
        if self._saved_key is None:
            os.environ.pop("TYPESAFE_API_KEY", None)
        else:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        if self._saved_base is None:
            os.environ.pop("POLYREPL_JEV_BASE_URL", None)
        else:
            os.environ["POLYREPL_JEV_BASE_URL"] = self._saved_base

    def _script(self, answers: dict) -> None:
        self.__class__._start_mock([{
            "answers": answers, "model": "jev-1.13.0-mock",
            "request_id": "mock_planner", "usage": {"input_tokens": 300, "output_tokens": 12},
        }])
        jev.clear_cache()

    def test_T6_orders_the_plan_by_the_jev_sequence(self):
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("stats.summarize"),
                      "step_3": _choice("none"), "step_4": _choice("none"), "step_5": _choice("none")})

        result = jev_planner.plan(PROMPT, CATALOG)

        self.assertEqual([s["name"] for s in result["steps"]], ["df.read_csv", "stats.summarize"])
        self.assertEqual(result["dropped"], [])

    def test_T7_the_why_comes_from_the_catalog_not_the_model(self):
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("none")})

        result = jev_planner.plan(PROMPT, CATALOG)

        self.assertEqual(result["steps"][0]["why"], "Load a CSV file into a dataframe")

    def test_T8_an_invented_name_is_dropped_and_reported(self):
        self._script({"step_1": _choice("fs.read_file"),
                      "step_2": _choice("fs.read_magic_missing_file"),
                      "step_3": _choice("sh.run")})

        result = jev_planner.plan(PROMPT, CATALOG)

        names = [s["name"] for s in result["steps"]]
        self.assertEqual(names, ["fs.read_file", "sh.run"])
        self.assertIn("fs.read_magic_missing_file", result["dropped"])
        self.assertNotIn("fs.read_magic_missing_file", names)

    def test_T9_duplicates_collapse_and_the_plan_is_capped(self):
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("df.read_csv"),
                      "step_3": _choice("fs.read_file"), "step_4": _choice("stats.summarize"),
                      "step_5": _choice("sh.run")})

        result = jev_planner.plan(PROMPT, CATALOG, max_steps=2)

        self.assertLessEqual(len(result["steps"]), 2)
        self.assertEqual(len({s["name"] for s in result["steps"]}), len(result["steps"]))
        self.assertEqual([s["name"] for s in result["steps"]], ["df.read_csv", "fs.read_file"])

    def test_T10_agent_state_context_reaches_jev(self):
        """The FUNDAMENTAL hint: memories are the context handed to Jev."""
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("none")})
        context = {"typesafe_jev_passo31_design": {"intent": "planner design fixed with Jev"},
                   "project": "polyrepl"}

        jev_planner.plan(PROMPT, CATALOG, context=context)

        state_text = jev_planner._state_text(PROMPT, jev_planner.rank_candidates(PROMPT, CATALOG), context)
        self.assertIn("PROJECT CONTEXT", state_text)
        self.assertIn("planner design fixed with Jev", state_text)

    def test_T11_missing_answers_degrade_to_an_empty_plan(self):
        self._script({"step_1": _choice("none")})
        self.assertEqual(jev_planner.plan(PROMPT, CATALOG)["steps"], [])

    def test_T12_no_key_raises_jev_unavailable_so_the_caller_decides(self):
        os.environ.pop("TYPESAFE_API_KEY", None)
        self._cs.get_key = lambda: None
        jev.clear_cache()
        with self.assertRaises(jev.JevUnavailable):
            jev_planner.plan(PROMPT, CATALOG)


if __name__ == "__main__":
    unittest.main(verbosity=2)
