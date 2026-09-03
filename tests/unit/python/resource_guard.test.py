"""tests/unit/python/resource_guard.test.py -- Resource guard (RF-306)."""
import os, sys, unittest
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))
from resource_guard import compute, ResourceBudget  # noqa: E402
from intent import Intent  # noqa: E402


class TestResourceBudgetDefaults(unittest.TestCase):
    def test_RF_306_short_code_short_timeout(self):
        b = compute("x = 1", Intent.SYNC_COMPUTE)
        self.assertIsInstance(b, ResourceBudget)
        self.assertLessEqual(b.timeout_s, 30.0)
        self.assertGreaterEqual(b.timeout_s, 1.0)

    def test_RF_306_empty_code_minimum_timeout(self):
        b = compute("", Intent.SYNC_COMPUTE)
        self.assertGreaterEqual(b.timeout_s, 1.0)

    def test_RF_306_long_code_longer_timeout(self):
        # 500 lines of simple code -> longer budget
        long_code = "\n".join([f"x{i} = {i}" for i in range(500)])
        b = compute(long_code, Intent.SYNC_COMPUTE)
        self.assertGreaterEqual(b.timeout_s, 5.0)


class TestResourceBudgetHeavyCalls(unittest.TestCase):
    def test_RF_306_pd_read_csv_raises_memory_budget(self):
        b = compute("import pandas as pd\npd.read_csv('big.csv')", Intent.SYNC_IO)
        self.assertGreaterEqual(b.mem_mb, 512)

    def test_RF_306_torch_load_raises_memory_budget(self):
        b = compute("import torch\ntorch.load('m.pt')", Intent.SYNC_IO)
        self.assertGreaterEqual(b.mem_mb, 1024)


class TestResourceBudgetIntents(unittest.TestCase):
    def test_RF_306_streaming_long_longer_timeout(self):
        b = compute("for i in range(10000): print(i)", Intent.STREAMING_LONG)
        self.assertGreaterEqual(b.timeout_s, 60.0)

    def test_RF_306_async_concurrent_longer_timeout(self):
        b = compute("async def f(): await asyncio.sleep(60)", Intent.ASYNC_CONCURRENT)
        self.assertGreaterEqual(b.timeout_s, 30.0)

    def test_RF_306_import_only_short_timeout(self):
        b = compute("import os", Intent.IMPORT_ONLY)
        self.assertLessEqual(b.timeout_s, 10.0)


class TestResourceBudgetInvariants(unittest.TestCase):
    def test_RF_306_max_iter_is_none_for_non_loop_code(self):
        b = compute("x = 1\ny = 2", Intent.SYNC_COMPUTE)
        self.assertIsNone(b.max_iter)

    def test_RF_306_max_iter_set_for_for_loop(self):
        b = compute("for i in range(1000000): pass", Intent.STREAMING_LONG)
        # Heuristic: detect range(N) and set max_iter
        self.assertIsNotNone(b.max_iter)

    def test_RF_306_deterministic(self):
        code = "for i in range(10): print(i)"
        b1 = compute(code, Intent.STREAMING_LONG)
        b2 = compute(code, Intent.STREAMING_LONG)
        self.assertEqual(b1.timeout_s, b2.timeout_s)
        self.assertEqual(b1.mem_mb, b2.mem_mb)
        self.assertEqual(b1.max_iter, b2.max_iter)

    def test_RF_306_empty_code_does_not_raise(self):
        try:
            b = compute("", Intent.SYNC_COMPUTE)
            self.assertIsInstance(b, ResourceBudget)
        except Exception as e:
            self.fail(f"compute raised: {e}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
