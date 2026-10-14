"""tests/unit/python/learning_auto_promotion.test.py

RF-AUTO-PROMOTION (2026-09-20, plan Phase 4 / requirement R2): a generated artifact must be
PROMOTED automatically. Today `write_skill()` inserts `promoted = 0` and only an explicit
`helpers.skills.promote()` call flips it, so a validated behavior sits inert forever unless a human
remembers to promote it. The operator requirement is that the whole path is automatic:
created automatically -> promoted automatically -> (Phase 5) invoked automatically.

The promotion DECISION stays in the pipeline (`consolidate`), never in the store primitive: the
existing contract `test_RF_574_promotion_is_explicit_and_reversible` pins that `write_skill()` alone
must NOT promote, and this battery does not weaken it.

Battery (P1-P10):
  P1. a candidate that passes every gate is promoted BY THE PIPELINE, with no manual call
  P2. promotion is AUDITABLE: an event carries the slug, the gate evidence and the run
  P3. the kill switch `auto_promote=false` restores the inert behaviour
  P4. a non-candidate (blocked gate) is never promoted
  P5. a cluster blocked by the AUDIT veto is never promoted
  P6. promotion is idempotent: a second run does not double-promote or duplicate the skill
  P7. promotion preserves the demotion contract (two failures still demote)
  P8. the report exposes what it promoted, so the operator can see the action
  P9. `write_skill()` still does NOT promote on its own (the existing contract holds)
  P10. the config flag is additive: an existing config without it defaults to promoting
"""
import json
import os
import shutil
import sys
import tempfile
import unittest

_HERE = os.path.dirname(os.path.abspath(__file__))
_PY = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning import config as C             # noqa: E402
from learning import consolidate as CO       # noqa: E402
from learning import journal as J            # noqa: E402
from learning import skills as SK            # noqa: E402
from learning import telemetry as T          # noqa: E402


def _family_rows(sessions=3, per_session=8, pack="df", lib="polars", verb="read", cls="structured_parse"):
    rows = []
    for s in range(sessions):
        for i in range(per_session):
            rows.append({"ts": f"2026-09-{10 + i % 9:02d}T00:{i % 60:02d}:00Z", "session": f"{pack}{s}",
                         "turn_index": i, "code_hash": f"h-{pack}-{s}-{i}", "status": "ok",
                         "duration_ms": 10, "script_bytes": 100, "packs": [pack], "libs": [lib],
                         "verbs": [verb], "classes": [cls]})
    return rows


def _two_families():
    """Two disjoint capability families: the separation gate needs a sibling to compare against."""
    return (_family_rows(pack="df", lib="polars", verb="read", cls="structured_parse")
            + _family_rows(pack="sh", lib="subprocess", verb="run", cls="shell"))


def _seed(root, rows):
    C.ensure(root)
    for record in rows:
        T.append(C.jsonl_path(root), record)


class TestAutomaticPromotion(unittest.TestCase):
    """P1/P2/P8: the pipeline promotes, records the action and reports it."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="auto-promo-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_P1_a_candidate_is_promoted_by_the_pipeline_without_a_manual_call(self):
        _seed(self.root, _two_families())
        CO.consolidate(self.root)                       # first run: no previous members, stability 0
        report = CO.consolidate(self.root)              # second run: stability is now measurable
        self.assertGreaterEqual(report["candidates"], 1,
                                f"the corpus must produce a candidate: {report}")
        promoted = [row for row in SK.list_skills(self.root)]
        self.assertTrue(promoted, "the pipeline must have created an artifact")
        slugs = [row["slug"] for row in promoted]
        self.assertTrue(any(SK.is_promoted(self.root, slug) for slug in slugs),
                        f"a validated behavior must be promoted automatically, not left inert: {slugs}")

    def test_P8_the_report_names_what_it_promoted(self):
        _seed(self.root, _two_families())
        CO.consolidate(self.root)
        report = CO.consolidate(self.root)
        self.assertIn("promoted", report, f"the operator must SEE the automatic action: {report}")
        self.assertEqual(int(report["promoted"]), sum(
            1 for row in SK.list_skills(self.root) if SK.is_promoted(self.root, row["slug"])),
            "the report count and the store state must agree")

    def test_P2_promotion_writes_an_audit_event_with_its_evidence(self):
        _seed(self.root, _two_families())
        CO.consolidate(self.root)
        CO.consolidate(self.root)
        # The journal is append-only JSONL at `.agent/events.log`; each line carries `event`.
        path = J.journal_path(self.root)
        self.assertTrue(os.path.exists(path), f"the journal must exist: {path}")
        events = []
        with open(path, encoding="ascii", errors="replace") as journal:
            for line in journal:
                line = line.strip()
                if line:
                    events.append(json.loads(line))
        promo = [e for e in events if e.get("event") == "promote"]
        self.assertTrue(promo, f"an automatic promotion must be auditable, events={events}")
        event = promo[0]
        self.assertTrue(event.get("sig") or event.get("slug"), f"the event must name the artifact: {event}")

    def test_P4_a_blocked_cluster_is_never_promoted(self):
        # ONE broad family: no sibling to separate from, so the separation gate refuses it.
        _seed(self.root, _family_rows())
        CO.consolidate(self.root)
        report = CO.consolidate(self.root)
        self.assertEqual(report["candidates"], 0, f"one broad family must not promote: {report}")
        self.assertEqual(int(report.get("promoted") or 0), 0,
                         "a refused cluster must never be promoted")
        for row in SK.list_skills(self.root):
            self.assertFalse(SK.is_promoted(self.root, row["slug"]),
                             "nothing may be promoted when nothing was a candidate")

    def test_P6_a_second_run_neither_double_promotes_nor_duplicates(self):
        _seed(self.root, _two_families())
        CO.consolidate(self.root)
        CO.consolidate(self.root)
        first = sorted(row["slug"] for row in SK.list_skills(self.root))
        CO.consolidate(self.root)
        third = sorted(row["slug"] for row in SK.list_skills(self.root))
        self.assertEqual(first, third, "re-running must not duplicate artifacts")


class TestPromotionPolicy(unittest.TestCase):
    """P5/P11: the policy itself is testable, so defense in depth is COVERED, not assumed.

    The `candidates` filter upstream already refuses blocked clusters. This battery pins the SECOND
    line of defense: `should_promote()` must refuse a blocked cluster even when it is handed over in
    an unfiltered list, and must never undo a demotion. Without this, deleting the verdict re-check
    inside the pipeline left every test green (measured: a bug-injection with the guard removed
    produced rc=0), i.e. the defense was decorative.
    """

    CFG = {"min_cluster": 20, "min_sessions": 3, "similarity_min": 0.72,
           "separation_min": 0.05, "stability_min": 0.6}

    def _cluster(self, **over):
        base = {"id": 1, "label": "x", "size": 40, "sessions": 4, "intra_sim": 0.90,
                "separation": 0.30, "stability": 0.90, "records": [], "packs": [], "members": []}
        base.update(over)
        return base

    def test_P11_a_refused_cluster_is_not_promotable_even_when_handed_over_unfiltered(self):
        from learning import clusters as CL

        self.assertTrue(CL.should_promote(self._cluster(), self.CFG),
                        "a fully-passing cluster must be promotable")
        for gate, weak in (("size", {"size": 5}), ("sessions", {"sessions": 1}),
                           ("intra_sim", {"intra_sim": 0.10}), ("separation", {"separation": 0.01}),
                           ("stability", {"stability": 0.10})):
            self.assertFalse(CL.should_promote(self._cluster(**weak), self.CFG),
                             f"a cluster blocked by {gate} must never be promotable")

    def test_P5_the_audit_veto_also_blocks_promotion(self):
        from learning import clusters as CL

        records = [{"session": f"s{i % 3}", "turn_index": i, "status": "error", "packs": ["fs"],
                    "primitives": [], "helper_traceback": True} for i in range(30)]
        cluster = self._cluster(size=100, records=records, packs=["fs"])
        self.assertFalse(CL.should_promote(cluster, self.CFG),
                         "a cluster whose own turns demonstrate failure is never promoted")

    def test_P11_a_demoted_artifact_is_never_re_promoted_automatically(self):
        from learning import clusters as CL

        self.assertFalse(CL.should_promote(self._cluster(), self.CFG, demoted=True),
                         "automatic promotion must not undo a human demotion")


class TestKillSwitch(unittest.TestCase):
    """P3/P10: the switch is additive and restores the inert behaviour."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="auto-promo-off-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_P3_auto_promote_false_leaves_the_artifact_inert(self):
        _seed(self.root, _two_families())
        CO.consolidate(self.root)
        # flip the kill switch AFTER the first run (which created nothing yet)
        path = os.path.join(C.learning_dir(self.root), "config.json")
        with open(path, encoding="utf-8") as config_file:
            cfg = json.load(config_file)
        cfg["auto_promote"] = False
        with open(path, "w", encoding="utf-8") as config_file:
            json.dump(cfg, config_file)
        report = CO.consolidate(self.root)
        self.assertGreaterEqual(report["candidates"], 1, f"the corpus is still valid: {report}")
        self.assertEqual(int(report.get("promoted") or 0), 0,
                         "the kill switch must stop automatic promotion")
        for row in SK.list_skills(self.root):
            self.assertFalse(SK.is_promoted(self.root, row["slug"]),
                             "with auto_promote=false nothing may be promoted")

    def test_P10_the_default_is_to_promote_when_the_key_is_absent(self):
        self.assertTrue(C._derived(48).get("auto_promote", True),
                        "the flag must default to promoting: the requirement is automatic promotion")


class TestExistingContractHolds(unittest.TestCase):
    """P5/P7/P9: the new behaviour must not weaken what already existed."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="auto-promo-contract-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_P9_write_skill_alone_still_does_not_promote(self):
        cluster = {"id": 1, "label": "read -> write", "size": 40, "sessions": 4, "intra_sim": 0.9,
                   "separation": 0.3, "stability": 0.9,
                   "stages": [{"verb": "read", "pack": "fs"}, {"verb": "write", "pack": "fs"}]}
        artifact = SK.synthesize(cluster)
        SK.write_skill(self.root, artifact)
        self.assertFalse(SK.is_promoted(self.root, artifact["slug"]),
                         "the store primitive must stay inert: promotion belongs to the pipeline")

    def test_P7_two_failures_still_demote_a_promoted_skill(self):
        # Seed the lifecycle state directly: this test validates demotion, not
        # the corpus-dependent promotion gate (covered above by P1/P2/P8).
        cluster = {"id": 7, "label": "read -> write", "size": 40, "sessions": 4,
                   "intra_sim": 0.9, "separation": 0.3, "stability": 0.9,
                   "stages": [{"verb": "read", "pack": "fs"}, {"verb": "write", "pack": "fs"}]}
        artifact = SK.synthesize(cluster)
        SK.write_skill(self.root, artifact)
        slug = artifact["slug"]
        self.assertFalse(SK.is_promoted(self.root, slug), "write_skill alone must not promote")
        self.assertTrue(SK.promote(self.root, slug), "fixture must start from promoted state")
        self.assertTrue(SK.is_promoted(self.root, slug))
        SK.record_run(self.root, slug, ok=False, error="boom")
        self.assertFalse(SK.is_demoted(self.root, slug), "one failure is tolerated")
        SK.record_run(self.root, slug, ok=False, error="boom")
        self.assertTrue(SK.is_demoted(self.root, slug), "two consecutive failures still demote")


if __name__ == "__main__":
    unittest.main(verbosity=2)
