
# RF-610..RF-613: learning status card — the [LEARNING] envelope section's only data source.
# The card MUST exist on EVERY terminal consolidation path (ok, insufficient samples, locked),
# so the section is elucidative even before the first generalization happens. It is a file, not
# memory (the envelope renders in another process), carries no raw code/prompt text, never raises.
import os, sys, json, stat, subprocess, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import consolidate as CO, telemetry as T, config as C, store as S


def corpus(n_sessions=6, per_session=12, tag=""):
    rows = []
    for s in range(n_sessions):
        for i in range(per_session):
            pack, lib, verb = ("df", "polars", "read") if i % 2 == 0 else ("sh", "subprocess", "run")
            rows.append({"ts": f"2026-09-{10 + s:02d}T00:{i:02d}:00Z", "session": f"{tag}s{s}", "turn_index": i,
                         "code_hash": f"{tag}h{s}-{i}", "status": "ok", "duration_ms": 10 + i,
                         "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
                         "classes": ["structured_parse" if pack == "df" else "shell"]})
    return rows


def card_path(root):
    return os.path.join(C.learning_dir(root), "status.json")


def read_card(root):
    with open(card_path(root), encoding="utf-8") as fh:
        return json.load(fh)


class TestStatusCard(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-card-")
        C.ensure(self.root)
        self.jsonl = C.jsonl_path(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    # RF-610: written on the success path and readable by a DIFFERENT process (the envelope is
    # rendered by the TypeScript host, never by this kernel).
    def test_RF_610_card_written_on_success_and_readable_cross_process(self):
        for rec in corpus():
            T.append(self.jsonl, rec)
        report = CO.consolidate(self.root)
        self.assertEqual(report["status"], "ok", report)
        self.assertTrue(os.path.exists(card_path(self.root)))
        c = read_card(self.root)
        self.assertEqual(c["turns"], 72)
        self.assertEqual(c["min_samples"], 20)
        self.assertEqual(c["detection"], "open")
        self.assertEqual(c["last"]["status"], "ok")
        self.assertGreaterEqual(c["clusters"], 1)
        out = subprocess.run([sys.executable, "-c",
                              "import json,sys;print(json.load(open(sys.argv[1]))['turns'])", card_path(self.root)],
                             capture_output=True, text=True, timeout=60)
        self.assertEqual(out.stdout.strip(), "72", out.stderr)

    # RF-610 (boundary): below the non-negotiable gate the card MUST still exist and declare the
    # deficit — going silent would hide the learner from the agent on day one.
    def test_RF_610_card_written_below_gate_with_explicit_deficit(self):
        for rec in corpus(n_sessions=1, per_session=4):
            T.append(self.jsonl, rec)
        report = CO.consolidate(self.root)
        self.assertIn(report["status"], ("samples_insufficient", "ok"), report)
        c = read_card(self.root)
        self.assertEqual(c["turns"], 4)
        self.assertEqual(c["detection"], "waiting")
        self.assertEqual(c["clusters"], 0)
        self.assertEqual(c["candidates"], 0)
        self.assertEqual(c["last"]["status"], "samples_insufficient")

    # RF-610 (failure mode): empty store = first turn of a fresh project.
    def test_RF_610_card_on_empty_store_never_raises(self):
        report = CO.consolidate(self.root)
        # Contract (consolidate.py docstring): the hard gate stops the pipeline with status "ok"
        # and reason "insufficient_samples"; the CARD is what must name the deficit explicitly.
        self.assertEqual(report["status"], "ok", report)
        self.assertEqual(report["reason"], "insufficient_samples", report)
        c = read_card(self.root)
        self.assertEqual(c["turns"], 0)
        self.assertEqual(c["detection"], "waiting")

    # RF-611: schema + compactness + zero leakage (P-02/P-12: no raw script, no prompt, no paths).
    def test_RF_611_schema_compactness_and_no_raw_text(self):
        for rec in corpus():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        raw = open(card_path(self.root), "rb").read()
        self.assertLessEqual(len(raw), 900, f"card too large: {len(raw)}B")
        text = raw.decode("ascii")  # ASCII-only: no U+2028/U+2029 in anything envelope-bound
        c = json.loads(text)
        for key in ("v", "ts", "turns", "min_samples", "detection", "clusters", "candidates",
                    "skills", "last", "top", "proactive"):
            self.assertIn(key, c, key)
        self.assertIsInstance(c["skills"], dict)
        for key in ("total", "healthy", "reused", "created"):
            self.assertIn(key, c["skills"], key)
        for key in ("status", "k", "ms"):
            self.assertIn(key, c["last"], key)
        self.assertIsInstance(c["top"], list)
        self.assertIsInstance(c["proactive"], list)
        self.assertNotIn("print(", text)
        self.assertNotIn(str(self.root), text)
        self.assertNotIn("session", text)

    # RF-611 (boundary): the top list is the invocation surface — bounded in count and fields,
    # ordered by support so the most proven behavior is the one the agent sees first.
    def test_RF_611_top_skills_bounded_and_ordered_by_support(self):
        for rec in corpus():
            T.append(self.jsonl, rec)
        for _ in range(2):
            CO.consolidate(self.root)
        c = read_card(self.root)
        self.assertLessEqual(len(c["top"]), 3)
        self.assertLessEqual(len(c["proactive"]), 1)
        for sk in c["top"]:
            self.assertTrue(set(sk).issubset({"slug", "params", "support_runs", "promoted"}), sk)
            self.assertRegex(sk["slug"], r"^[a-z0-9_]+$")
            self.assertIsInstance(sk["params"], list)
        supports = [s["support_runs"] for s in c["top"]]
        self.assertEqual(supports, sorted(supports, reverse=True), supports)

    # RF-612: atomic write + private permissions (a half-written card would make the section lie;
    # a world-readable one would leak project structure).
    def test_RF_612_atomic_write_and_private_permissions(self):
        for rec in corpus():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        d = C.learning_dir(self.root)
        self.assertEqual([f for f in os.listdir(d) if f.endswith(".tmp")], [])
        mode = stat.S_IMODE(os.stat(card_path(self.root)).st_mode)
        self.assertEqual(mode, 0o600, oct(mode))
        dmode = stat.S_IMODE(os.stat(d).st_mode)
        self.assertEqual(dmode & 0o077, 0, oct(dmode))

    # RF-612 (failure mode): the card is derived data — corruption must not abort the pipeline.
    def test_RF_612_corrupt_card_is_recovered_by_next_run(self):
        for rec in corpus():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        with open(card_path(self.root), "w", encoding="utf-8") as fh:
            fh.write("{ not json")
        report = CO.consolidate(self.root)
        self.assertNotEqual(report.get("status"), "error", report)
        self.assertEqual(read_card(self.root)["turns"], 72)

    # RF-613: helpers.learn.status_card() mirrors the file and degrades to None (never raises).
    def test_RF_613_helper_mirrors_card_and_degrades_silently(self):
        from helpers import learn as HL
        self.assertIsNone(HL.status_card(self.root))
        for rec in corpus():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        self.assertEqual(HL.status_card(self.root), read_card(self.root))
        with open(card_path(self.root), "w", encoding="utf-8") as fh:
            fh.write("garbage")
        self.assertIsNone(HL.status_card(self.root))


if __name__ == "__main__":
    unittest.main(verbosity=2)
