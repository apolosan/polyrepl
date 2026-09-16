"""tests/unit/python/learning_dedup.test.py -- RF-600..RF-606 (dedup + minimum similarity).

The system must NEVER keep producing new generalized behaviors for the same (or nearly the same)
pattern. A cluster that matches an existing skill — by canonical signature, by centroid similarity
above `dedup_similarity_min` or by member-set Jaccard above `dedup_member_jaccard_min` — is
REUSED (refreshed in place), never duplicated.
"""
import math, os, random, shutil, subprocess, sys, tempfile, unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C, consolidate as CO, skills as SK, store as S, telemetry as T


def corpus(root, sessions=6, per_session=12, patterns=None, tag="base"):
    """72 turns over 2 alternating capability patterns (24..36 samples each)."""
    patterns = patterns or [
        {"packs": ["df"], "libs": ["polars"], "verbs": ["read", "aggregate"],
         "classes": ["structured_parse"]},
        {"packs": ["sh"], "libs": ["subprocess"], "verbs": ["run"], "classes": ["shell"]},
    ]
    C.ensure(root)
    path = C.jsonl_path(root)
    for s in range(sessions):
        for i in range(per_session):
            pat = patterns[i % len(patterns)]
            T.append(path, {"ts": "2026-09-%02dT00:%02d:00Z" % (10 + s, i), "session": "%s-s%d" % (tag, s),
                            "turn_index": i, "code_hash": "%s-%d-%d-%d" % (tag, s, i, len(patterns)),
                            "status": "ok", "duration_ms": 10, "script_bytes": 100 + i,
                            "packs": pat["packs"], "libs": pat["libs"], "verbs": pat["verbs"],
                            "classes": pat["classes"]})
    return path


def unit_vec(vec):
    norm = math.sqrt(sum(x * x for x in vec)) or 1.0
    return [x / norm for x in vec]


class TestCoverageMatcher(unittest.TestCase):
    """The minimum similaraty criterion itself: pure rules, exhaustive boundaries."""

    def setUp(self):
        self.cfg = {"dedup_similarity_min": 0.85, "dedup_member_jaccard_min": 0.5}
        self.existing = [{
            "slug": "df_read_aggregate_deadbeef", "signature": '["df"]|["read","aggregate"]',
            "centroid": unit_vec([1.0, 0.0, 0.0]), "members": [1, 2, 3, 4, 5, 6, 7, 8],
            "promoted": 1,
        }]

    def _cand(self, centroid, members, signature='["df"]|["read"]', packs=("df",)):
        return {"slug": "candidate", "signature": signature, "centroid": unit_vec(centroid),
                "members": list(members), "packs": list(packs)}

    def test_RF_602_identical_centroid_is_covered(self):
        m = SK.coverage_match(self._cand([1.0, 0.0, 0.0], [11, 12]), self.existing, self.cfg)
        self.assertIsNotNone(m)
        self.assertEqual(m["reason"], "centroid")
        self.assertGreaterEqual(m["similarity"], 0.85)

    def test_RF_602_threshold_boundary_and_below(self):
        at = SK.coverage_match(self._cand([1.0, math.tan(math.acos(0.85)), 0.0], [11, 12]), self.existing, self.cfg)
        self.assertIsNotNone(at, "exactly at the threshold must be covered")
        below = SK.coverage_match(self._cand([1.0, 0.8, 0.0], [11, 12]), self.existing, self.cfg)
        self.assertIsNone(below, "clearly below the threshold must NOT be covered")

    def test_RF_602_member_overlap_covers_even_with_a_different_centroid(self):
        m = SK.coverage_match(self._cand([0.0, 1.0, 0.0], [1, 2, 3, 4, 5, 6, 60, 61]), self.existing, self.cfg)
        self.assertIsNotNone(m)
        self.assertEqual(m["reason"], "members")

    def test_RF_602_low_overlap_and_low_similarity_are_not_covered(self):
        self.assertIsNone(SK.coverage_match(self._cand([0.0, 1.0, 0.0], [90, 91, 92]), self.existing, self.cfg))

    def test_RF_602_disjoint_capability_families_are_never_covered(self):
        """A shared task class must not merge different capability families."""
        cand = self._cand([1.0, 0.0, 0.0], [1, 2, 3, 4, 5, 6, 7, 8], signature='["pdf"]|["extract"]')
        self.assertIsNone(SK.coverage_match(cand, self.existing, self.cfg),
                          "pdf must not be covered by an existing df skill, even at cosine 1.0")
        same_family = self._cand([1.0, 0.0, 0.0], [11, 12], signature='["df,duck"]|["read"]')
        self.assertIsNotNone(SK.coverage_match(same_family, self.existing, self.cfg),
                             "a shared pack keeps the candidate covered")

    def test_RF_601_exact_signature_is_covered_before_any_geometry(self):
        m = SK.coverage_match(self._cand([0.0, 1.0, 0.0], [90], signature='["df"]|["read","aggregate"]'),
                              self.existing, self.cfg)
        self.assertIsNotNone(m)
        self.assertEqual(m["reason"], "signature")


class TestNoUnnecessaryGeneralization(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="dedup-")
        corpus(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _skills(self):
        return S.Store(self.root)

    def test_RF_600_repeated_runs_never_duplicate_the_artifact(self):
        first = CO.consolidate(self.root)          # 1st: no candidates (no stability yet)
        second = CO.consolidate(self.root)         # 2nd: candidates -> artifacts created
        third = CO.consolidate(self.root)          # 3rd: must REUSE
        created = second["skills_created"]
        self.assertGreaterEqual(created, 1, second)
        self.assertEqual(third["skills_created"], 0, third)
        self.assertGreaterEqual(third["skills_reused"], created, third)
        st = self._skills()
        try:
            rows = st.skill_rows()
            self.assertEqual(len(rows), created, "no duplicate artifacts across runs")
            self.assertTrue(all(int(r["support_runs"]) >= 2 for r in rows), rows)
        finally:
            st.close()

    def test_RF_601_drift_with_extra_verb_reuses_instead_of_creating(self):
        CO.consolidate(self.root); CO.consolidate(self.root)
        st = self._skills(); before = len(st.skill_rows()); st.close()
        # drift: the same behavior now also carries a third verb -> slug would change
        path = C.jsonl_path(self.root)
        for s in range(6):
            T.append(path, {"ts": "2026-09-%02dT01:00:00Z" % (10 + s), "session": "s%d" % s, "turn_index": 90 + s,
                            "code_hash": "drift-%d" % s, "status": "ok", "duration_ms": 10, "script_bytes": 120,
                            "packs": ["df"], "libs": ["polars"], "verbs": ["read", "aggregate", "write"],
                            "classes": ["structured_parse", "file_write"]})
        report = CO.consolidate(self.root)
        st = self._skills()
        try:
            after = len(st.skill_rows())
        finally:
            st.close()
        self.assertEqual(after, before, "a drifted-but-similar behavior must not create a new artifact")
        self.assertEqual(report["skills_created"], 0, report)

    def test_RF_603_a_genuinely_different_behavior_does_create_its_own_artifact(self):
        CO.consolidate(self.root); CO.consolidate(self.root)
        st = self._skills(); before = len(st.skill_rows()); st.close()
        corpus(self.root, sessions=6, per_session=8, tag="pdf", patterns=[
            {"packs": ["pdf"], "libs": ["pdfplumber"], "verbs": ["extract"], "classes": ["structured_parse"]}])
        CO.consolidate(self.root); report = CO.consolidate(self.root)
        st = self._skills()
        try:
            after = len(st.skill_rows())
        finally:
            st.close()
        self.assertGreater(after, before, "a genuinely new behavior must be generalized")

    def test_RF_605_proactive_surface_is_persisted_and_not_repeated(self):
        CO.consolidate(self.root); CO.consolidate(self.root)
        st = self._skills()
        try:
            eligible = [c for c in st.covered_signatures()] if hasattr(st, "covered_signatures") else []
            self.assertTrue(hasattr(st, "mark_surfaced") and hasattr(st, "is_surfaced"),
                            "persisted surface state is required")
            sig = "df|read,aggregate"
            self.assertFalse(st.is_surfaced(sig))
            st.mark_surfaced(sig)
            self.assertTrue(st.is_surfaced(sig), "must survive a new process/instance")
        finally:
            st.close()
        st2 = self._skills()
        try:
            self.assertTrue(st2.is_surfaced("df|read,aggregate"))
        finally:
            st2.close()

    def test_RF_606_demoted_behavior_can_be_proposed_again_but_never_duplicated(self):
        CO.consolidate(self.root); CO.consolidate(self.root)
        st = self._skills()
        try:
            rows = st.skill_rows()
            slug = rows[0]["slug"]
            st.close(); st = None
            SK.record_run(self.root, slug, ok=False, error="boom")
            SK.record_run(self.root, slug, ok=False, error="boom")
            self.assertTrue(SK.is_demoted(self.root, slug))
            store = S.Store(self.root)
            skills = [dict(r) for r in store.skill_rows()]
            store.close()
            match = SK.coverage_match(
                {"slug": "cand", "signature": skills[0]["signature"] or "", "centroid": [],
                 "members": [], "packs": []}, skills, C.ensure(self.root))
            self.assertIsNone(match, "a demoted skill must not suppress the proposal")
            report = CO.consolidate(self.root)
            self.assertEqual(report["skills_created"], 0, "but it must never duplicate the file")
        finally:
            if st is not None:
                st.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
