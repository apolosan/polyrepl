"""tests/unit/python/learning_separation_gate.test.py

RF-SEPARATION (2026-09-19): the promotion gate must not depend on the SCALE of the cosine cohesion.
`intra_sim >= similarity_min` is encoder-dependent — the same corpus scores 0.72 under one reducer
and 0.52 under another, so a threshold calibrated for one artifact silently blocks (or admits)
clusters under the next one. Measured on the real 389-turn corpus: intra 0.518-0.621 while
inter-centroid cosine reached 0.766 — i.e. the clusters overlapped, and lowering the absolute
threshold would have promoted overlapping clusters as if they were distinct patterns.

The gate therefore adds a SCALE-FREE separation term: a cluster is promotion-capable only when it
is TIGHTER than it is similar to any sibling cluster:

    separation = intra_sim - max(cosine(centroid, sibling_centroid))

Battery (G1-G5):
  G1. is_candidate requires the separation term (truth table, both sides of the margin)
  G2. the verdict is scale-free: shifting intra/ inter together does not change it
  G3. end-to-end: two genuinely distinct families produce candidates >= 1
  G4. end-to-end: one broad family produces candidates == 0 even with a permissive threshold
  G5. the run report exposes the separation evidence so a zero-candidate run is diagnosable
"""
import os
import shutil
import sys
import tempfile
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_PY = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import clusters as CL          # noqa: E402
from learning import config as C             # noqa: E402
from learning import consolidate as CO       # noqa: E402
from learning import telemetry as T          # noqa: E402


def _row(i, pack, lib, verb, session="s0"):
    return {"ts": f"2026-09-{10 + i % 9:02d}T00:{i % 60:02d}:00Z", "session": session, "turn_index": i,
            "code_hash": f"h{session}-{i}", "status": "ok", "duration_ms": 10 + i,
            "script_bytes": 100 + i, "packs": [pack], "libs": [lib], "verbs": [verb],
            "classes": ["structured_parse" if pack == "df" else "shell"]}


def two_families(sessions=3, per_session=10):
    """Two clearly distinct capability families, each across several sessions."""
    rows = []
    for s in range(sessions):
        for i in range(per_session):
            rows.append(_row(i, "df", "polars", "read", session=f"a{s}"))
    for s in range(sessions):
        for i in range(per_session):
            rows.append(_row(i, "sh", "subprocess", "run", session=f"b{s}"))
    return rows


def one_broad_family(sessions=4, per_session=10):
    """ONE capability family: every turn carries the same fingerprint, so the clusters the pipeline
    forms cannot separate from each other (measured on the real corpus: intra 0.518-0.621 while
    inter-centroid reached 0.766 — overlapping families must never be promoted)."""
    return [_row(i, "df", "polars", "read", session=f"m{s}")
            for s in range(sessions) for i in range(per_session)]


def _cfg(**over):
    cfg = dict(C.ensure(tempfile.mkdtemp(prefix="sep-cfg-")))
    cfg.update(over)
    return cfg


def _cluster(**over):
    base = {"size": 30, "sessions": 5, "intra_sim": 0.62, "stability": 0.9, "separation": 0.20,
            "centroid": [0.1] * 8, "records": [], "label": "x", "dim": 8, "members": []}
    base.update(over)
    return base


class SeparationTruthTable(unittest.TestCase):
    """G1/G2: the separation term decides, and it decides independently of the cosine scale."""

    def test_G1_separation_is_required_on_both_sides_of_the_margin(self):
        cfg = _cfg(separation_min=0.05)
        self.assertTrue(CL.is_candidate(_cluster(separation=0.06), cfg))
        self.assertFalse(CL.is_candidate(_cluster(separation=0.04), cfg),
                         "a cluster that overlaps its siblings must not be promotable")

    def test_G1_other_gates_still_apply(self):
        cfg = _cfg(separation_min=0.05)
        for weak in ({"size": 5}, {"sessions": 1}, {"intra_sim": 0.10}, {"stability": 0.10}):
            self.assertFalse(CL.is_candidate(_cluster(**weak), cfg), f"{weak} must block promotion")

    def test_G2_the_verdict_does_not_depend_on_the_absolute_cosine_scale(self):
        cfg = _cfg(separation_min=0.05, similarity_min=0.30)
        roomy = _cluster(intra_sim=0.92, separation=0.20)   # same structure, higher cosines
        tight = _cluster(intra_sim=0.60, separation=0.20)   # same structure, lower cosines
        self.assertEqual(CL.is_candidate(roomy, cfg), CL.is_candidate(tight, cfg))
        self.assertTrue(CL.is_candidate(tight, cfg), "a well-separated cluster must survive a low cosine scale")


class SeparationEndToEnd(unittest.TestCase):
    """G3/G4/G5: the pipeline promotes distinct families and refuses broad ones."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="sep-gate-")
        C.ensure(self.root)
        self.jsonl = C.jsonl_path(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_G3_two_distinct_families_produce_candidates(self):
        for rec in two_families():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        report = CO.consolidate(self.root)
        self.assertEqual(report["status"], "ok", report)
        self.assertEqual(report["ae"], "artifact")
        self.assertGreaterEqual(report["clusters"], 2, "two families must form at least two clusters")
        self.assertGreater(report["max_separation"], 0.0, report)
        self.assertGreaterEqual(report["candidates"], 1,
                                f"a distinct multi-session family must be promotable: {report}")

    def test_G4_one_broad_family_is_never_promoted(self):
        for rec in one_broad_family():
            T.append(self.jsonl, rec)
        CO.consolidate(self.root)
        report = CO.consolidate(self.root)
        self.assertEqual(report["status"], "ok", report)
        self.assertLessEqual(report["max_separation"], report["separation_min"] + 1e-9,
                             "a single broad family has no distinct sibling to separate from")
        self.assertEqual(report["candidates"], 0,
                         f"an overlapping cluster must never be promoted: {report}")

    def test_G5_the_report_exposes_the_separation_evidence(self):
        for rec in one_broad_family():
            T.append(self.jsonl, rec)
        report = CO.consolidate(self.root)
        self.assertIn("max_separation", report)
        self.assertIn("separation_min", report)
        self.assertIn("suppressed_by_separation", report)


if __name__ == "__main__":
    unittest.main()
