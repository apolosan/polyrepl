import os, sys, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import runtime_counter as RC  # P-08 (RF-754/755): runtime counter as primary metric


class TestRuntimeCounter(unittest.TestCase):
    """RF-754/755 + RNF-740: helpers.* calls are counted, snapshot is per-process."""

    def setUp(self):
        RC.reset()

    def tearDown(self):
        RC.reset()

    # RF-754 (nominal): zero calls ⇒ empty counter snapshot.
    def test_RF_754_no_calls_returns_empty_dict(self):
        self.assertEqual(RC.snapshot(), {})

    # RF-754 (variant): a single record() call increments the named pack.
    def test_RF_754_single_record_increments_named_pack(self):
        RC.record("fs", "read_file")
        snap = RC.snapshot()
        self.assertEqual(snap, {"fs": {"read_file": 1}})

    # RF-754 (variant): repeated calls aggregate.
    def test_RF_754_repeated_calls_aggregate(self):
        for _ in range(3):
            RC.record("fs", "read_file")
        for _ in range(2):
            RC.record("fs", "write_file")
        snap = RC.snapshot()
        self.assertEqual(snap["fs"], {"read_file": 3, "write_file": 2})

    # RF-754 (variant): different packs tracked separately.
    def test_RF_754_different_packs_tracked_separately(self):
        RC.record("fs", "read_file")
        RC.record("sh", "run")
        snap = RC.snapshot()
        self.assertIn("fs", snap)
        self.assertIn("sh", snap)
        self.assertEqual(snap["fs"]["read_file"], 1)
        self.assertEqual(snap["sh"]["run"], 1)

    # RF-755: reset() clears the counter, snapshot becomes empty.
    def test_RF_755_reset_clears_counter(self):
        RC.record("fs", "read_file")
        RC.record("sh", "run")
        RC.reset()
        self.assertEqual(RC.snapshot(), {})

    # RF-755: snapshot is a copy, not a live reference (no mutation leakage).
    def test_RF_755_snapshot_is_immutable_copy(self):
        RC.record("fs", "read_file")
        snap = RC.snapshot()
        # Mutating the snapshot dict should not affect future snapshots.
        snap["fs"]["read_file"] = 999
        snap2 = RC.snapshot()
        self.assertEqual(snap2["fs"]["read_file"], 1)

    # RF-754 (robustness): record() with empty/None strings is a no-op, not a crash.
    def test_RF_754_record_with_empty_pack_is_noop(self):
        RC.record("", "read_file")
        RC.record("fs", "")
        RC.record(None, None)
        self.assertEqual(RC.snapshot(), {})

    # RNF-740 (performance): 1000 record() calls complete in < 50 ms.
    def test_RNF_740_thousand_records_under_50ms(self):
        import time
        t0 = time.perf_counter()
        for i in range(1000):
            RC.record("fs", f"op_{i % 4}")
        elapsed_ms = (time.perf_counter() - t0) * 1000
        self.assertLess(elapsed_ms, 50, f"took {elapsed_ms:.1f} ms")


if __name__ == "__main__":
    unittest.main(verbosity=2)
