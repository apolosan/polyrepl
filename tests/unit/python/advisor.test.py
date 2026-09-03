"""tests/unit/python/advisor.test.py -- Pre-execution advisor (RF-301 + RNF-32 + RNF-33)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from advisor import advise, Advice  # noqa: E402
from intent import Intent  # noqa: E402


class TestAdvisorMissingImports(unittest.TestCase):
    def test_RF_301_detects_missing_numpy_when_np_used(self):
        a = advise("np.array([1, 2, 3])", Intent.SYNC_COMPUTE)
        self.assertIn("np", a.missing_imports)

    def test_RF_301_no_missing_when_import_present(self):
        a = advise("import numpy as np\nnp.array([1])", Intent.SYNC_COMPUTE)
        self.assertNotIn("np", a.missing_imports)

    def test_RF_301_no_missing_for_builtins(self):
        a = advise("print(len([1, 2, 3]))", Intent.SIDE_EFFECT_ONLY)
        self.assertNotIn("print", a.missing_imports)
        self.assertNotIn("len", a.missing_imports)

    def test_RF_301_empty_code_no_missing(self):
        a = advise("", Intent.SYNC_COMPUTE)
        self.assertEqual(a.missing_imports, [])

    def test_RF_301_chained_attribute_uses_root_name(self):
        a = advise("pd.DataFrame({'a': [1]})", Intent.MULTI_STEP)
        self.assertIn("pd", a.missing_imports)


class TestAdvisorRiskFlags(unittest.TestCase):
    def test_RF_301_infinite_loop_risk_when_while_true_no_break(self):
        a = advise("while True:\n    pass", Intent.SYNC_COMPUTE)
        self.assertIn("RUNTIME_INFINITE_LOOP_RISK", a.risk_flags)

    def test_RF_301_no_infinite_loop_risk_when_break_present(self):
        a = advise("while x:\n    break", Intent.SYNC_COMPUTE)
        self.assertNotIn("RUNTIME_INFINITE_LOOP_RISK", a.risk_flags)

    def test_RF_301_for_range_has_implicit_end_no_risk(self):
        # range(N) terminates -- no infinite loop risk
        a = advise("for i in range(10):\n    print(i)", Intent.STREAMING_LONG)
        self.assertNotIn("RUNTIME_INFINITE_LOOP_RISK", a.risk_flags)

    def test_RF_301_known_heavy_call_pandas_read_csv(self):
        a = advise("import pandas\npd.read_csv('big.csv')", Intent.SYNC_IO)
        self.assertIn("KNOWN_HEAVY_CALL", a.risk_flags)

    def test_RF_301_known_heavy_call_torch_load(self):
        a = advise("import torch\ntorch.load('model.pt')", Intent.SYNC_IO)
        self.assertIn("KNOWN_HEAVY_CALL", a.risk_flags)

    def test_RF_301_simple_print_no_risk_flags(self):
        a = advise("print('hi')", Intent.SIDE_EFFECT_ONLY)
        self.assertEqual(a.risk_flags, [])


class TestAdvisorRobustness(unittest.TestCase):
    def test_RNF_32_syntax_error_returns_unavailable_flag(self):
        a = advise("def foo(:", Intent.SYNC_COMPUTE)
        self.assertEqual(a.risk_flags, ["ADVISOR_UNAVAILABLE"])

    def test_RNF_32_never_raises(self):
        # Even malformed code should not raise to the caller
        for bad in ["", "def foo(:", "\x00\x01\x02", "1/0"]:
            try:
                a = advise(bad, Intent.SYNC_COMPUTE)
                self.assertIsInstance(a, Advice)
            except Exception as e:
                self.fail(f"advisor raised on {bad!r}: {e}")

    def test_RNF_31_deterministic_same_input_same_output(self):
        a1 = advise("import pandas as pd\npd.read_csv('x.csv')", Intent.SYNC_IO)
        a2 = advise("import pandas as pd\npd.read_csv('x.csv')", Intent.SYNC_IO)
        self.assertEqual(a1.missing_imports, a2.missing_imports)
        self.assertEqual(a1.risk_flags, a2.risk_flags)


if __name__ == "__main__":
    unittest.main(verbosity=2)
