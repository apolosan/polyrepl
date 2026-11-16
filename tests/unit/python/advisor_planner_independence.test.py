"""tests/unit/python/advisor_planner_independence.test.py

RF-301 / RF-302 / RNF-31 / RNF-32 regression net: the advisor's verdict never depends
on the retired JEV planner gate. With `POLYREPL_JEV_PLANNER=1` the advice must be byte-identical to
the default path and carry no prompt-aware suggestions; the sub-LLM hook keeps its contract.
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from advisor import Advice, advise, advise_with_subllm  # noqa: E402
from intent import Intent  # noqa: E402

SAMPLES = [
    ("np.array([1, 2, 3])", Intent.SYNC_COMPUTE),
    ("import numpy as np\nnp.array([1])", Intent.SYNC_COMPUTE),
    ("while True:\n    pass", Intent.STREAMING_LONG),
    ("import pandas as pd\npd.read_csv('x.csv')", Intent.SIDE_EFFECT_ONLY),
    ("def f(:\n", Intent.SYNC_COMPUTE),
    ("", Intent.SYNC_COMPUTE),
]


class _Backend:
    def __init__(self, reply):
        self.reply, self.prompts = reply, []

    def query(self, prompt):
        self.prompts.append(prompt)
        return self.reply


class TestPlannerGateIsInert(unittest.TestCase):
    def setUp(self):
        self._saved = os.environ.get("POLYREPL_JEV_PLANNER")

    def tearDown(self):
        if self._saved is None:
            os.environ.pop("POLYREPL_JEV_PLANNER", None)
        else:
            os.environ["POLYREPL_JEV_PLANNER"] = self._saved

    def _both(self, code, intent):
        os.environ.pop("POLYREPL_JEV_PLANNER", None)
        off = advise(code, intent)
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        on = advise(code, intent)
        return off, on

    def test_RF_301_planner_flag_on_yields_the_same_advice_as_the_default_path(self):
        for code, intent in SAMPLES:
            off, on = self._both(code, intent)
            self.assertEqual(on, off, code)
            self.assertEqual(on.prompt_aware_helpers, [], code)

    def test_RNF_31_advice_is_deterministic_across_repeated_calls(self):
        for code, intent in SAMPLES:
            self.assertEqual(advise(code, intent), advise(code, intent), code)

    def test_RNF_32_syntax_errors_degrade_to_advisor_unavailable_never_raise(self):
        self.assertEqual(advise("def f(:\n", Intent.SYNC_COMPUTE).risk_flags, ["ADVISOR_UNAVAILABLE"])

    def test_RF_302_subllm_extra_risks_are_appended_once_and_preserve_the_base_advice(self):
        os.environ["POLYREPL_JEV_PLANNER"] = "1"
        backend = _Backend("EXTRA_RISK: NET_IO; EXTRA_RISK: NET_IO EXTRA_RISK: DISK_IO")
        code = "while True:\n    pass"
        base = advise(code, Intent.STREAMING_LONG)
        got = advise_with_subllm(code, Intent.STREAMING_LONG, backend=backend, subllm_enabled=True)
        self.assertEqual(got.risk_flags, base.risk_flags + ["NET_IO", "DISK_IO"])
        self.assertEqual(got.missing_imports, base.missing_imports)
        self.assertEqual(got.prompt_aware_helpers, [])
        self.assertIn(code, backend.prompts[0])

    def test_RF_302_disabled_subllm_never_queries_the_backend(self):
        backend = _Backend("EXTRA_RISK: X")
        got = advise_with_subllm("x = 1", Intent.SYNC_COMPUTE, backend=backend, subllm_enabled=False)
        self.assertEqual(backend.prompts, [])
        self.assertIsInstance(got, Advice)


if __name__ == "__main__":
    unittest.main(verbosity=2)
