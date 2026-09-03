"""tests/unit/python/snapshot_scope.test.py -- Snapshot scope classifier (RF-303)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from snapshot_scope import classify_mutability, Scope  # noqa: E402


class TestClassifyMutability(unittest.TestCase):
    def test_RF_303_small_strings_are_mutable(self):
        scope = classify_mutability({"name": "alice", "count": 42})
        self.assertIn("name", scope.mutable)
        self.assertIn("count", scope.mutable)
        self.assertEqual(scope.frozen, {})

    def test_RF_303_large_strings_are_frozen(self):
        big = "x" * (70 * 1024)  # 70 KB > 64 KB threshold
        scope = classify_mutability({"big": big, "small": "hi"})
        self.assertIn("big", scope.frozen)
        self.assertIn("small", scope.mutable)

    def test_RF_303_keys_with_frozen_prefix_are_frozen(self):
        scope = classify_mutability({"_frozen_": "anything", "_frozen_big_model": "x"})
        self.assertIn("_frozen_", scope.frozen)
        self.assertIn("_frozen_big_model", scope.frozen)

    def test_RF_303_dicts_and_lists_are_mutable(self):
        scope = classify_mutability({"data": [1, 2, 3], "config": {"k": "v"}})
        self.assertIn("data", scope.mutable)
        self.assertIn("config", scope.mutable)

    def test_RF_303_empty_state_yields_empty_scope(self):
        scope = classify_mutability({})
        self.assertEqual(scope.mutable, {})
        self.assertEqual(scope.frozen, {})

    def test_RF_303_determinism(self):
        state = {"a": "x" * 70000, "b": "small", "c": [1, 2, 3]}
        s1 = classify_mutability(state)
        s2 = classify_mutability(state)
        self.assertEqual(s1.mutable.keys(), s2.mutable.keys())
        self.assertEqual(s1.frozen.keys(), s2.frozen.keys())


if __name__ == "__main__":
    unittest.main(verbosity=2)
