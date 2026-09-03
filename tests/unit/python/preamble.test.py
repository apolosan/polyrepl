"""tests/unit/python/preamble.test.py -- Dynamic preamble (RF-304)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from preamble import compose  # noqa: E402


class TestPreambleFresh(unittest.TestCase):
    def test_RF_304_first_session_contains_all_helpers(self):
        code = compose(session_id="first", observed_imports=set())
        self.assertIn("import helpers", code)
        self.assertIn("framework", code)


class TestPreamblePruning(unittest.TestCase):
    def test_RF_304_second_session_keeps_observed_helpers(self):
        code = compose(session_id="s2", observed_imports={"fs", "sh"})
        self.assertIn("fs", code)
        self.assertIn("sh", code)

    def test_RF_304_empty_observed_returns_full_preamble(self):
        code = compose(session_id="s3", observed_imports=set())
        self.assertIn("import helpers", code)


class TestPreambleSafety(unittest.TestCase):
    def test_RF_304_empty_session_id_uses_default(self):
        try:
            code = compose(session_id="", observed_imports={"fs"})
            self.assertIsInstance(code, str)
            self.assertGreater(len(code), 0)
        except Exception as e:
            self.fail(f"compose raised: {e}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
