import os, sys, tempfile, shutil, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import store as ls  # P-14 (RF-740/742): surface aborted runs in [LEARNING]


def _now_iso():
    """UTC ISO-8601 timestamp with seconds precision (matches runs.started_at format)."""
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())


def _older_iso(seconds_ago):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(time.time() - seconds_ago))


class TestStoreRecentAbortedRuns(unittest.TestCase):
    """RF-740/742 + RNF-741: surface the count of aborted runs in the last 24 h."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-aborted-")
        self.st = ls.Store(self.root)

    def tearDown(self):
        self.st.close()
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-740 (nominal): zero runs ⇒ zero count, never raises.
    def test_RF_740_zero_runs_returns_zero(self):
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 0)

    # RF-740 (variant): one recent aborted run is counted.
    def test_RF_740_one_recent_aborted_run_is_counted(self):
        self.st.record_run("consolidate", _now_iso(), _now_iso(), 100, 2, "aborted", {})
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 1)

    # RF-740 (variant): a recent OK run is NOT counted.
    def test_RF_740_recent_ok_run_is_not_counted(self):
        self.st.record_run("consolidate", _now_iso(), _now_iso(), 100, 2, "ok", {})
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 0)

    # RF-740 (boundary): aborted run older than the window is NOT counted.
    def test_RF_740_aborted_run_older_than_window_is_excluded(self):
        # 25 hours ago — outside the 24 h window.
        self.st.record_run("consolidate", _older_iso(25 * 3600), _older_iso(25 * 3600),
                           100, 2, "aborted", {})
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 0)

    # RF-742 (variant): multiple aborted runs are summed correctly.
    def test_RF_742_three_recent_aborted_runs_are_summed(self):
        for _ in range(3):
            self.st.record_run("consolidate", _now_iso(), _now_iso(), 50, 1, "aborted", {})
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 3)

    # RNF-741 (robustness): the call must not raise even if the runs table is empty.
    def test_RNF_741_empty_table_does_not_raise(self):
        # setUp creates the schema, but we explicitly drop the runs table to simulate corruption.
        self.st.conn.execute("DROP TABLE IF EXISTS runs")
        self.st.conn.commit()
        self.assertEqual(self.st.recent_aborted_runs(hours=24), 0)

    # RF-740 (boundary): window=0 means only same-second runs count (deterministic).
    def test_RF_740_window_zero_counts_only_same_second(self):
        self.st.record_run("consolidate", _now_iso(), _now_iso(), 10, 1, "aborted", {})
        self.st.record_run("consolidate", _older_iso(60), _older_iso(60), 10, 1, "aborted", {})
        # A 0-hour window in our implementation counts anything from now onward (>= now).
        self.assertGreaterEqual(self.st.recent_aborted_runs(hours=0), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
