"""T-pair-01..04: pairs.py dual-write (SQL + JSONL) + cutover counter.

Status: RED — implementation not yet written per docs/REDESIGN_NEW_UNSUPERVISED_LEARNING.md Passo 3.
"""
import os, sys, json, tempfile, shutil, unittest
from unittest.mock import patch
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning.store import Store
from learning import pairs as p


class TestPairsDualWrite(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-pairs-")
        # ensure clean state per test
        for fn in os.listdir(self.root):
            os.remove(os.path.join(self.root, fn))
        self.st = Store(self.root)

    def tearDown(self):
        self.st.close(); shutil.rmtree(self.root, ignore_errors=True)

    def test_pair_01_dual_write_produces_jsonl_and_sql(self):
        """T-pair-01: append_pair writes BOTH pairs.jsonl line AND SQL row."""
        env_id = 1
        action_id = 2
        score = 0.75
        p.append_pair(self.st, env_id=env_id, action_id=action_id, score=score, freq=1)
        # JSONL line must exist
        jsonl_path = os.path.join(self.root, "pairs.jsonl")
        self.assertTrue(os.path.exists(jsonl_path), "pairs.jsonl not written")
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 1)
        rec = json.loads(lines[0])
        self.assertEqual(rec["env_id"], env_id)
        self.assertEqual(rec["action_id"], action_id)
        self.assertAlmostEqual(rec["score"], score)
        # SQL row must also exist (we assume a pairs SQL table or pair_index equivalent)
        row = self.st.conn.execute(
            "SELECT env_id, action_id, score FROM pairs WHERE env_id=? AND action_id=?",
            (env_id, action_id),
        ).fetchone()
        self.assertIsNotNone(row, "SQL row missing for pair")
        self.assertEqual(row[0], env_id)
        self.assertEqual(row[1], action_id)
        self.assertAlmostEqual(row[2], score)

    def test_pair_02_cutover_counter_increments(self):
        """T-pair-02: each successful SQL write increments the cutover counter."""
        for i in range(5):
            p.append_pair(self.st, env_id=i, action_id=i+10, score=0.5, freq=1)
        counter = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'sql_write_success_count'"
        ).fetchone()
        self.assertIsNotNone(counter, "meta row for sql_write_success_count missing")
        self.assertEqual(int(counter[0]), 5)

    def test_pair_03_cutover_does_not_trigger_before_threshold(self):
        """T-pair-03: cutover (drop JSONL) does NOT happen before 100 consecutive successful SQL writes."""
        for i in range(99):
            p.append_pair(self.st, env_id=i, action_id=i+10, score=0.5, freq=1)
        # After 99 writes, JSONL must still be authoritative (still exists, still has lines)
        jsonl_path = os.path.join(self.root, "pairs.jsonl")
        self.assertTrue(os.path.exists(jsonl_path))
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 99)
        # And cutover marker must not be set
        cutover = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'pairs_cutover_done'"
        ).fetchone()
        self.assertIsNone(cutover, "cutover should not be set before 100 writes")

    def test_pair_04_rollback_to_jsonl_only(self):
        """T-pair-04: when feature flag off, append_pair writes only JSONL."""
        # Simulate flag off via direct call to a writer that respects the flag
        p.set_dual_write_enabled(False)
        try:
            p.append_pair(self.st, env_id=1, action_id=2, score=0.3, freq=1)
            jsonl_path = os.path.join(self.root, "pairs.jsonl")
            self.assertTrue(os.path.exists(jsonl_path))
            # SQL row must NOT be inserted when flag is off
            row = self.st.conn.execute(
                "SELECT 1 FROM pairs WHERE env_id=1 AND action_id=2"
            ).fetchone()
            self.assertIsNone(row, "SQL row should NOT exist when flag off")
        finally:
            p.set_dual_write_enabled(True)



    def test_pair_05_cutover_stops_jsonl_after_threshold(self):
        """T-pair-05: after 100 successful SQL writes, pairs_cutover_done=1 and JSONL stops getting new lines.

        This is CRIT-2 of REDESIGN_NEW_UNSUPERVISED_LEARNING.md: the cutover must be real, not just a marker.
        """
        jsonl_path = os.path.join(self.root, "pairs.jsonl")
        # 100 successful writes — counter increments, cutover marker is set
        for i in range(100):
            p.append_pair(self.st, env_id=i, action_id=i + 1000, score=0.5, freq=1)
        # After 100 writes: marker is set
        marker = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'pairs_cutover_done'"
        ).fetchone()
        self.assertIsNotNone(marker, "cutover marker should be set after 100 writes")
        self.assertEqual(marker[0], "1")
        # JSONL has exactly 100 lines
        with open(jsonl_path) as fh:
            lines = [ln for ln in fh if ln.strip()]
        self.assertEqual(len(lines), 100, f"expected 100 jsonl lines pre-cutover, got {len(lines)}")
        # 5 MORE writes — SQL must accept them, JSONL must NOT grow
        for i in range(100, 105):
            p.append_pair(self.st, env_id=i, action_id=i + 1000, score=0.6, freq=1)
        with open(jsonl_path) as fh:
            lines_post = [ln for ln in fh if ln.strip()]
        self.assertEqual(
            len(lines_post), 100,
            f"after cutover, JSONL must not grow: was 100, now {len(lines_post)}"
        )
        # SQL must have all 105 rows
        row_count = self.st.conn.execute("SELECT COUNT(*) FROM pairs").fetchone()[0]
        self.assertEqual(row_count, 105, f"expected 105 SQL rows, got {row_count}")



    def test_pair_06_failure_does_not_increment_counter(self):
        """T-pair-06 (M-2): a failed SQL write does NOT increment sql_write_success_count."""
        # 50 successful writes — counter=50
        for i in range(50):
            p.append_pair(self.st, env_id=i, action_id=i + 10, score=0.5, freq=1)
        # Inject failure by wrapping self.st.conn (sqlite3.Connection.execute is read-only
        # and cannot be mocked via patch.object). ConnWrapper delegates everything except execute,
        # which fails when matching the INSERT INTO pairs SQL.
        original_conn = self.st.conn
        class ConnWrapper:
            def __init__(self, real):
                self._real = real
            def execute(self, sql, *args, **kwargs):
                if "INTO pairs" in sql:
                    raise RuntimeError("simulated SQL failure on pairs insert")
                return self._real.execute(sql, *args, **kwargs)
            def __getattr__(self, name):
                return getattr(self._real, name)
            def close(self):
                return self._real.close()
        self.st.conn = ConnWrapper(original_conn)
        try:
            with self.assertRaises(RuntimeError):
                p.append_pair(self.st, env_id=999, action_id=999, score=0.5, freq=1)
        finally:
            self.st.conn = original_conn
        # Counter must be RESET to 0 on failure (consecutive-strict semantics, M-2):
        # any failure breaks the streak and we need 100 fresh successes to cutover.
        counter = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'sql_write_success_count'"
        ).fetchone()
        self.assertEqual(int(counter[0]), 0,
                         "counter must reset to 0 on SQL failure (consecutive-strict)")

    def test_pair_07_failure_resets_counter_for_consecutive_semantics(self):
        """T-pair-07 (M-2): failure resets counter to 0 (consecutive writes, not cumulative)."""
        # 50 successes — counter=50
        for i in range(50):
            p.append_pair(self.st, env_id=i, action_id=i + 10, score=0.5, freq=1)
        # Inject failure
        original_execute = self.st.conn.execute
        def fail_on_pairs_insert(sql, *args, **kwargs):
            if "INTO pairs" in sql:
                raise RuntimeError("simulated SQL failure on pairs insert")
            return original_execute(sql, *args, **kwargs)
        # Wrap conn (sqlite3.Connection.execute is read-only; cannot be patched)
        original_conn = self.st.conn
        class _ConnWrapper:
            def __init__(self, real):
                self._real = real
            def execute(self, sql, *args, **kwargs):
                if "INTO pairs" in sql:
                    raise RuntimeError("simulated SQL failure on pairs insert")
                return self._real.execute(sql, *args, **kwargs)
            def __getattr__(self, name):
                return getattr(self._real, name)
            def close(self):
                return self._real.close()
        self.st.conn = _ConnWrapper(original_conn)
        try:
            with self.assertRaises(RuntimeError):
                p.append_pair(self.st, env_id=999, action_id=999, score=0.5, freq=1)
        finally:
            self.st.conn = original_conn
        # 50 MORE successes after the failure — counter must be 50 (reset), not 100
        for i in range(50, 100):
            p.append_pair(self.st, env_id=i, action_id=i + 10, score=0.5, freq=1)
        counter = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'sql_write_success_count'"
        ).fetchone()
        self.assertEqual(int(counter[0]), 50,
                         "counter must reset on failure: 50 + (1 fail resets) + 50 = 50")
        cutover = self.st.conn.execute(
            "SELECT value FROM meta WHERE key = 'pairs_cutover_done'"
        ).fetchone()
        self.assertIsNone(cutover,
                          "cutover must NOT trigger after only 50 consecutive successes")



if __name__ == "__main__":
    unittest.main(verbosity=2)
