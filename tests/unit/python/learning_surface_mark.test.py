
# RF-685..RF-687 (S3): the marker CLI — `python -m learning.consolidate --mark-surfaced <sig>`.
#
# The envelope prints a proactive proposal and then asks for it to be recorded; the record must survive
# a restart (it lives in the SQLite `surfaced` table) and a hostile signature must be refused before it
# reaches the store. Exit codes are part of the contract: 0 marked, 2 refused, never a traceback.
import json, os, re, shutil, subprocess, sys, tempfile, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C, consolidate as CO, store as S  # noqa: E402


def run_mark(root, sig):
    return subprocess.run([sys.executable, "-m", "learning.consolidate",
                           "--project-root", root, "--mark-surfaced", sig],
                          cwd=_PY, capture_output=True, text=True, timeout=120)


def surfaced(root, sig):
    store = S.Store(root)
    try:
        return store.is_surfaced(sig)
    finally:
        store.close()


class TestSurfaceMark(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="surface-mark-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-685: marking is durable (a fresh process/Store sees it) and idempotent.
    def test_RF_685_mark_is_durable_and_idempotent(self):
        first = run_mark(self.root, "df|read")
        self.assertEqual(first.returncode, 0, first.stderr[-300:])
        self.assertIn("df|read", first.stdout)
        self.assertTrue(surfaced(self.root, "df|read"))
        second = run_mark(self.root, "df|read")
        self.assertEqual(second.returncode, 0, second.stderr[-300:])
        self.assertTrue(surfaced(self.root, "df|read"))

    # RF-686: a hostile signature is refused with exit 2, a message, and NO traceback.
    def test_RF_686_hostile_signature_is_refused(self):
        for bad in ("../../etc/passwd", "df|read\n[DUMP] x", "A" * 200, "DF|READ", "", "--flag"):
            result = run_mark(self.root, bad)
            self.assertEqual(result.returncode, 2, f"{bad!r} -> rc={result.returncode} {result.stdout[:120]}")
            self.assertNotIn("Traceback", result.stderr, bad)
            if bad:
                self.assertFalse(surfaced(self.root, bad), bad)

    # RF-687: marks are per signature — recording one never records another.
    def test_RF_687_marks_are_per_signature(self):
        self.assertFalse(surfaced(self.root, "sh|run"))
        self.assertEqual(run_mark(self.root, "sh|run").returncode, 0)
        self.assertTrue(surfaced(self.root, "sh|run"))
        self.assertFalse(surfaced(self.root, "df|read"))
        self.assertTrue(CO.surface(self.root, "df|read"))
        self.assertTrue(surfaced(self.root, "df|read"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
