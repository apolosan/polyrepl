"""tests/unit/python/advisor-subllm.test.py -- Sub-LLM hook (RF-302 + P-06)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from advisor import advise_with_subllm
from intent import Intent


class _FakeBackend:
    def __init__(self, response):
        self.response = response
        self.calls = 0
    def query(self, prompt):
        self.calls += 1
        return self.response


class TestSubLLMHook(unittest.TestCase):
    def test_P_06_flag_off_no_subcall(self):
        backend = _FakeBackend("extra risks: SLOW_LOOP")
        a = advise_with_subllm("for i in range(10): pass", Intent.STREAMING_LONG, backend=backend, subllm_enabled=False)
        self.assertEqual(backend.calls, 0)

    def test_P_06_flag_on_one_subcall(self):
        backend = _FakeBackend("EXTRA_RISK: HEAVY_LOOP")
        # Use a code that triggers KNOWN_HEAVY_CALL in the base advisor so that
        # `a.risk_flags` is non-empty even before the sub-LLM contribution.
        a = advise_with_subllm(
            "import pandas as pd\npd.read_csv('big.csv')",
            Intent.SYNC_IO, backend=backend, subllm_enabled=True,
        )
        self.assertEqual(backend.calls, 1)
        # At least KNOWN_HEAVY_CALL (base) + HEAVY_LOOP (sub-LLM) = 2
        self.assertGreaterEqual(len(a.risk_flags), 2)
        self.assertIn("HEAVY_LOOP", a.risk_flags)

    def test_P_06_backend_failure_uses_base_advice(self):
        class _BrokenBackend:
            def query(self, prompt):
                raise RuntimeError("sub-LLM unavailable")
        # Use code that triggers RUNTIME_INFINITE_LOOP_RISK in the base advisor
        # (while True with no break) so the test is meaningful regardless of
        # whether the sub-LLM hook contributes anything.
        code = "while True:\n    pass"
        a = advise_with_subllm(code, Intent.SYNC_COMPUTE, backend=_BrokenBackend(), subllm_enabled=True)
        # Should not raise; returns base advice with the AST-detected risk
        self.assertIn("RUNTIME_INFINITE_LOOP_RISK", a.risk_flags)


if __name__ == "__main__":
    unittest.main(verbosity=2)
