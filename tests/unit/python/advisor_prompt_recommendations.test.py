"""tests/unit/python/advisor_prompt_recommendations.test.py -- I.1 wire-up (Plan §6 Passo 3.3).

Contracts pinned here:
  * `prompt_recommendations` is opt-in (POLYREPL_JEV_PLANNER=1), ordered, and
    degrades to [] instead of raising                                   (RNF-32)
  * `advise()` without a prompt is byte-for-byte the old behaviour       (RNF-31)
  * planner output lands in `prompt_aware_helpers`, NEVER mixed into the
    rule-based `suggested_helpers` (so a caller can tell who suggested what)

Runs on the STDLIB alone:  python3 tests/unit/python/advisor_prompt_recommendations.test.py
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
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "src" / "python"))

from advisor import Advice, advise, prompt_recommendations  # noqa: E402
from helpers import jev, credentials_store  # noqa: E402

_MOCK = ROOT / "tests" / "fixtures" / "typesafe-mock.py"
CATALOG = [
    {"name": "df.read_csv", "doc": "Load a CSV file into a dataframe"},
    {"name": "stats.summarize", "doc": "Summarize a numeric column distribution"},
    {"name": "fs.read_file", "doc": "Read a text file from disk"},
]
PROMPT = "read the csv file and summarize the dataframe distribution"
INTENT = SimpleNamespace(name="analytics")


def _choice(name: str, confidence: float = 0.9) -> dict:
    return {"type": "choice", "choice": name, "confidence": confidence,
            "probabilities": {name: confidence, "none": round(1 - confidence, 4)}}


class _MockJev(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.mkdtemp(prefix="advisor-planner-test-")
        cls.script = Path(cls._tmp) / "advisor_script.json"
        cls.port = 17000 + (os.getpid() % 1000)
        cls._start([{"answers": {}, "model": "jev-1.13.0-mock",
                     "request_id": "mock", "usage": {"input_tokens": 1, "output_tokens": 1}}])

    @classmethod
    def _start(cls, responses: list) -> None:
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
        self._saved = {k: os.environ.get(k) for k in
                       ("TYPESAFE_API_KEY", "POLYREPL_JEV_BASE_URL", "POLYREPL_JEV_PLANNER")}
        self._saved_get_key = credentials_store.get_key
        credentials_store.get_key = lambda: None
        os.environ["POLYREPL_JEV_BASE_URL"] = f"http://127.0.0.1:{self.port}"
        jev.clear_cache()

    def tearDown(self) -> None:
        credentials_store.get_key = self._saved_get_key
        jev.clear_cache()
        for key, value in self._saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def _script(self, answers: dict) -> None:
        self.__class__._start([{"answers": answers, "model": "jev-1.13.0-mock",
                                "request_id": "mock_advisor", "usage": {"input_tokens": 9, "output_tokens": 3}}])
        jev.clear_cache()


class TestFlagSemantics(_MockJev):
    def test_T1_planner_off_returns_nothing_without_touching_the_network(self):
        os.environ.pop("POLYREPL_JEV_PLANNER", None)
        os.environ.pop("TYPESAFE_API_KEY", None)
        self.assertEqual(prompt_recommendations(PROMPT, CATALOG), [])

    def test_T2_empty_or_non_string_prompt_is_ignored(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        self.assertEqual(prompt_recommendations("", CATALOG), [])
        self.assertEqual(prompt_recommendations("   ", CATALOG), [])
        self.assertEqual(prompt_recommendations(None, CATALOG), [])

    def test_T3_no_candidates_means_no_jev_call(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ.pop("TYPESAFE_API_KEY", None)
        self.assertEqual(prompt_recommendations("zzzz qqqq", CATALOG), [])

    def test_T4_missing_key_degrades_instead_of_raising(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ.pop("TYPESAFE_API_KEY", None)
        self.assertEqual(prompt_recommendations(PROMPT, CATALOG), [])


class TestPlanningPath(_MockJev):
    def test_T5_returns_the_planner_order(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("stats.summarize"),
                      "step_3": _choice("none")})

        self.assertEqual(prompt_recommendations(PROMPT, CATALOG), ["df.read_csv", "stats.summarize"])

    def test_T6_unknown_names_never_reach_the_caller(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("df.not_a_real_helper")})

        names = prompt_recommendations(PROMPT, CATALOG)

        self.assertEqual(names, ["df.read_csv"])
        self.assertNotIn("df.not_a_real_helper", names)

    def test_T7_context_is_forwarded_to_the_planner(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"
        self._script({"step_1": _choice("df.read_csv")})
        context = {"typesafe_jev_passo31_design": {"intent": "planner"}}

        self.assertEqual(prompt_recommendations(PROMPT, CATALOG, context=context), ["df.read_csv"])


class TestAdviseIntegration(_MockJev):
    CODE = "import pandas as pd\ndf = pd.read_csv('x.csv')\nprint(df.head())"

    def test_T8_advise_without_a_prompt_is_unchanged(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"

        advice = advise(self.CODE, INTENT)

        self.assertEqual(advice.prompt_aware_helpers, [])
        self.assertEqual(advice.suggested_helpers, [])
        self.assertEqual(advice.risk_flags, ["KNOWN_HEAVY_CALL"])

    def test_T9_advise_with_a_prompt_attaches_the_plan_separately(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"
        self._script({"step_1": _choice("df.read_csv"), "step_2": _choice("stats.summarize")})

        advice = advise(self.CODE, INTENT, prompt=PROMPT, planner_catalog=CATALOG)

        self.assertEqual(advice.prompt_aware_helpers, ["df.read_csv", "stats.summarize"])
        self.assertEqual(advice.suggested_helpers, [], "rule-based list must stay untouched")

    def test_T10_advise_with_a_prompt_and_the_flag_off_stays_deterministic(self):
        os.environ.pop("POLYREPL_JEV_PLANNER", None)
        first = advise(self.CODE, INTENT, prompt=PROMPT)
        second = advise(self.CODE, INTENT, prompt=PROMPT)
        self.assertEqual(first, second)
        self.assertEqual(first.prompt_aware_helpers, [])

    def test_T11_planner_failure_never_breaks_the_advisor(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"
        # No scripted answers at all: the planner must degrade, not raise.
        self._script({})

        advice = advise(self.CODE, INTENT, prompt=PROMPT)

        self.assertIsInstance(advice, Advice)
        self.assertEqual(advice.prompt_aware_helpers, [])
        self.assertEqual(advice.risk_flags, ["KNOWN_HEAVY_CALL"])

    def test_T12_a_broken_catalog_degrades_silently(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        os.environ["TYPESAFE_API_KEY"] = "apik_advisor_test"

        # catalog=None forces the live-framework lookup; a hostile module cannot
        # turn that into an exception escaping the advisor.
        self.assertEqual(prompt_recommendations(PROMPT, None), [])

    def test_T13_the_new_field_defaults_to_empty_for_positional_construction(self):
        legacy = Advice(["a"], ["B"], ["c"])
        self.assertEqual(legacy.prompt_aware_helpers, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
