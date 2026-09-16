
# RF-730..RF-733 (S14): the library MANIFEST — the agent's map of what it can import.
#
# Today the agent discovers `scipy`/`sklearn`/`torch` are missing by CRASHING on an import. The probe
# answers the question ahead of time with `importlib.util.find_spec` (no import, microseconds) plus
# `importlib.metadata.version`, and stores the answer in `.agent/libs.json` with the same discipline as
# the learning card: atomic, tiny, ASCII, private — and ADVISORY (re-probed each boot, because the kernel
# interpreter can live in a uv content-addressed environment).
import json, os, shutil, stat, sys, tempfile, time, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C, libs as L  # noqa: E402


class TestLibsProbe(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="libs-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-730: the probe answers with the interpreter identity and both halves of the inventory.
    def test_RF_730_probe_reports_present_and_absent_without_importing(self):
        manifest = L.probe(self.root)
        self.assertEqual(manifest["v"], L.MANIFEST_VERSION)
        self.assertIn("ts", manifest)
        self.assertEqual(manifest["interpreter"], sys.executable)
        self.assertTrue(manifest["python"].startswith(str(sys.version_info[0])))
        names = {row["name"] for row in manifest["present"]}
        self.assertIn("numpy", names, "numpy IS installed in this kernel — the probe must see it")
        self.assertNotIn("numpy", set(manifest["absent"]))
        for heavy in ("scipy", "sklearn", "torch", "tensorflow", "keras"):
            self.assertIn(heavy, L.CANONICAL_LIBS, "the heavy-library question must be answerable")
        for row in manifest["present"]:
            self.assertEqual(set(row), {"name", "version"})
        for name in manifest["absent"]:
            self.assertIn(name, L.CANONICAL_LIBS)

    # RF-731: the manifest is tiny, ASCII, private and atomic — and a corrupt file reads as absent.
    def test_RF_731_manifest_is_small_private_and_recoverable(self):
        path = L.write_manifest(self.root)
        raw = open(path, "rb").read()
        self.assertLessEqual(len(raw), L.MAX_MANIFEST_BYTES)
        raw.decode("ascii")
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600, oct(stat.S_IMODE(os.stat(path).st_mode)))
        self.assertEqual([f for f in os.listdir(os.path.dirname(path)) if f.endswith(".tmp")], [])
        self.assertEqual(L.read_manifest(self.root)["interpreter"], sys.executable)
        with open(path, "w", encoding="ascii") as fh:
            fh.write("{ not json")
        self.assertIsNone(L.read_manifest(self.root))

    # RF-732: the probe is cheap and refreshed only when stale (no churn in a versioned repository).
    def test_RF_732_probe_is_stale_aware_and_cheap(self):
        start = time.monotonic()
        L.probe(self.root)
        elapsed = time.monotonic() - start
        self.assertLess(elapsed, 2.0, f"probe took {elapsed:.2f}s — it must not import anything")
        path = L.write_manifest(self.root)
        before = os.stat(path).st_mtime_ns
        L.probe_if_stale(self.root, max_age_s=3600)
        self.assertEqual(os.stat(path).st_mtime_ns, before, "a fresh manifest must not be rewritten")
        L.probe_if_stale(self.root, max_age_s=0)
        self.assertGreater(os.stat(path).st_mtime_ns, before, "a stale manifest must be refreshed")

    # RF-733: the manifest is ADVISORY — it records where the answer came from, so a missing wheel after
    # an environment rebuild is explainable instead of mysterious.
    def test_RF_733_manifest_records_its_own_provenance(self):
        manifest = L.read_manifest(self.root) or L.probe(self.root)
        self.assertIn("interpreter", manifest)
        self.assertIn("python", manifest)
        self.assertIn("ts", manifest)
        self.assertNotIn("session", json.dumps(manifest))       # no raw session identifiers
        self.assertNotIn("print(", json.dumps(manifest))        # no script text


if __name__ == "__main__":
    unittest.main(verbosity=2)
