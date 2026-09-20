"""tests/unit/python/learning_auto_invocation.test.py

RF-AUTO-INVOCATION (2026-09-20, plan Phase 5 / requirement R3): the generalized behavior must be
USED automatically when the context matches — created automatically, promoted automatically,
invoked automatically. Today `helpers.skills.run()` is a manual call that nothing ever makes, so a
promoted artifact sits in a directory forever.

WHAT "INVOCATION" MEANS HERE (the D-G1 decision, recorded in the plan): the artifact that
`synthesize()` emits is a deterministic SHELL — `run()` echoes its parameters and performs no work
(measured: `return " ".join(parts)`). Executing that automatically would be "automatic wrongness":
confident no-ops. So invocation is a two-arm decision:

  * `surface` — the matching skill is put in front of the agent with its slug and parameters
    (safe, immediate, and what makes reuse actually happen);
  * `execute` — reserved for a skill that DECLARES itself executable (`EXECUTABLE = True`, the O-1
    template expansion) AND has proven equivalence with the observed behavior. No such skill exists
    today, so the pipeline must never take this arm by accident.

Battery (I1-I14):
  I1. a matching script yields a `surface` decision naming the promoted skill
  I2. a NON-matching script yields no decision (no false positive)
  I3. nothing promoted => no decision, whatever the script looks like
  I4. `auto_invoke=false` disables the whole path without touching promotion
  I5. a demoted skill is never auto-invoked (the breaker is honored)
  I6. the decision is AUDITABLE: an event and a run row carry the slug and the arm
  I7. `execute` is NEVER chosen for a skill that does not declare EXECUTABLE
  I8. a skill that DOES declare EXECUTABLE can be selected for execution
  I9. single effect: a decision is either surface or execute, never both
  I10. the matcher is exact-signature first, so a near-miss never invokes the wrong skill
  I11. the decision is bounded (slug/params truncated) — it feeds the envelope
  I12. the matcher is pure: it never mutates the skills it inspects
  I13. the pipeline reports what it invoked, so the operator sees the action
  I14. a matching-but-superseded skill is not invoked (supersession wins)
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
from learning import invoke as IV            # noqa: E402
from learning import journal as J            # noqa: E402
from learning import skills as SK            # noqa: E402


def _record(pack="df", verb="read", lib="polars", cls="structured_parse"):
    return {"ts": "2026-09-20T00:00:00Z", "session": "s0", "turn_index": 0,
            "code_hash": f"h-{pack}-{verb}", "status": "ok", "duration_ms": 10,
            "script_bytes": 100, "packs": [pack], "libs": [lib], "verbs": [verb], "classes": [cls]}


def _skill(slug="read_abc", signature="df|read", **over):
    row = {"slug": slug, "signature": signature, "promoted": 1, "demoted": False,
           "superseded_by": None, "centroid": [1.0, 0.0], "members": [1, 2, 3],
           "docstring": "read a table", "path": "/tmp/x.py", "params": ["rows", "out"]}
    row.update(over)
    return row


class TestMatcherDecides(unittest.TestCase):
    """I1/I2/I3/I10/I12: the matcher is exact, pure and silent when it should be."""

    CFG = {"dedup_similarity_min": 0.85, "dedup_member_jaccard_min": 0.5, "auto_invoke": True}

    def test_I1_a_matching_script_surfaces_the_promoted_skill(self):
        decision = IV.plan(_record(), [_skill()], self.CFG)
        self.assertEqual(decision["action"], "surface", decision)
        self.assertEqual(decision["slug"], "read_abc")
        self.assertEqual(decision["reason"], "signature", "an exact signature is the strongest evidence")

    def test_I2_a_non_matching_script_gets_no_decision(self):
        decision = IV.plan(_record(pack="sh", verb="run", lib="subprocess", cls="shell"),
                           [_skill(signature="df|read", centroid=[0.0, 1.0])], self.CFG)
        self.assertEqual(decision["action"], "none", f"no false positive allowed: {decision}")
        self.assertEqual(decision["reason"], "no_match")

    def test_I3_nothing_promoted_means_nothing_invoked(self):
        decision = IV.plan(_record(), [], self.CFG)
        self.assertEqual(decision["action"], "none")
        self.assertEqual(decision["reason"], "no_promoted")
        # ...and a promoted-but-unrelated set behaves the same
        decision2 = IV.plan(_record(), [_skill(signature="zz|other", centroid=[0.0, 1.0])], self.CFG)
        self.assertEqual(decision2["action"], "none")

    def test_I10_a_disjoint_capability_family_never_matches(self):
        # The same rule `coverage_match` uses: disjoint packs are DIFFERENT behaviors, no matter how
        # close the latent codes are. The matcher must inherit that veto.
        decision = IV.plan(_record(pack="fs", verb="read", lib="builtin", cls="file"),
                           [_skill(signature="sh|run", centroid=[1.0, 0.0])], self.CFG)
        self.assertEqual(decision["action"], "none", f"disjoint families must not merge: {decision}")

    def test_I10_the_family_veto_holds_even_when_the_centroids_are_IDENTICAL(self):
        # The veto must not be a side effect of a low cosine: with the SAME centroid, only the
        # disjoint-pack rule can refuse the match. Measured: removing the veto left this battery
        # fully green, i.e. the rule was uncovered until this case existed.
        decision = IV.plan(_record(pack="fs", verb="read", lib="builtin", cls="file"),
                           [_skill(signature="sh|run", centroid=[1.0, 0.0])],
                           dict(self.CFG, dedup_similarity_min=0.0))
        self.assertEqual(decision["action"], "none",
                         f"identical centroids must still not merge disjoint families: {decision}")
        self.assertEqual(decision["reason"], "no_match")

    def test_I12_the_matcher_never_mutates_what_it_inspects(self):
        rows = [_skill()]
        before = json.dumps(rows, sort_keys=True)
        IV.plan(_record(), rows, self.CFG)
        self.assertEqual(json.dumps(rows, sort_keys=True), before, "the matcher is read-only")


class TestGuardrails(unittest.TestCase):
    """I4/I5/I7/I8/I9/I14: every switch and every refusal."""

    CFG = {"dedup_similarity_min": 0.85, "dedup_member_jaccard_min": 0.5, "auto_invoke": True}

    def test_I4_the_kill_switch_disables_the_path(self):
        cfg = dict(self.CFG, auto_invoke=False)
        decision = IV.plan(_record(), [_skill()], cfg)
        self.assertEqual(decision["action"], "none")
        self.assertEqual(decision["reason"], "disabled")

    def test_I5_a_demoted_skill_is_never_auto_invoked(self):
        decision = IV.plan(_record(), [_skill(demoted=True)], self.CFG)
        self.assertEqual(decision["action"], "none",
                         f"the breaker must be honored: {decision}")

    def test_I14_a_superseded_skill_is_not_invoked(self):
        decision = IV.plan(_record(), [_skill(superseded_by="newer_slug")], self.CFG)
        self.assertEqual(decision["action"], "none", f"supersession wins: {decision}")

    def test_I7_execute_is_never_chosen_for_a_non_executable_skill(self):
        # The template emits an echo, not the behavior: executing it would be a confident no-op.
        decision = IV.plan(_record(), [_skill(executable=False)], self.CFG)
        self.assertEqual(decision["action"], "surface",
                         f"a non-executable skill may only be surfaced: {decision}")
        self.assertNotEqual(decision["action"], "execute")

    def test_I8_an_executable_skill_may_be_selected_for_execution(self):
        decision = IV.plan(_record(), [_skill(executable=True, equivalence_ok=True)], self.CFG)
        self.assertEqual(decision["action"], "execute", decision)

    def test_I7_an_executable_skill_without_proven_equivalence_is_only_surfaced(self):
        decision = IV.plan(_record(), [_skill(executable=True, equivalence_ok=False)], self.CFG)
        self.assertEqual(decision["action"], "surface",
                         "execution requires PROVEN equivalence with the observed behavior")

    def test_I9_the_decision_is_exactly_one_arm(self):
        for skill in (_skill(), _skill(executable=True, equivalence_ok=True)):
            decision = IV.plan(_record(), [skill], self.CFG)
            self.assertIn(decision["action"], ("surface", "execute"))
            self.assertNotIn("also", decision)


class TestAuditability(unittest.TestCase):
    """I6/I11/I13: the automatic action is visible, bounded and reported."""

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="auto-invoke-")
        C.ensure(self.root)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_I6_the_decision_is_recorded_with_its_evidence(self):
        decision = IV.plan(_record(), [_skill()], {"auto_invoke": True})
        IV.record(self.root, decision, _record())
        path = J.journal_path(self.root)
        events = [json.loads(l) for l in open(path, encoding="ascii").read().splitlines() if l.strip()]
        invoked = [e for e in events if e.get("event") == "invoke"]
        self.assertTrue(invoked, f"an automatic invocation must be auditable: {events}")
        self.assertEqual(invoked[0].get("outcome"), "surface")

    def test_I6_a_no_match_is_not_recorded_as_an_invocation(self):
        decision = IV.plan(_record(), [], {"auto_invoke": True})
        IV.record(self.root, decision, _record())
        path = J.journal_path(self.root)
        if os.path.exists(path):
            events = [json.loads(l) for l in open(path, encoding="ascii").read().splitlines() if l.strip()]
            self.assertFalse([e for e in events if e.get("event") == "invoke"],
                             "doing nothing is not an invocation")

    def test_I11_the_decision_is_bounded_for_the_envelope(self):
        decision = IV.plan(_record(), [_skill(slug="s" * 300)], {"auto_invoke": True})
        self.assertLessEqual(len(str(decision.get("slug") or "")), 64,
                             "the decision feeds the envelope: it must be bounded")
        self.assertTrue(json.dumps(decision).isascii(), "ASCII only: it crosses a JSONL boundary")

    def test_I13_the_pipeline_reports_what_it_invoked(self):
        decision = IV.plan(_record(), [_skill()], {"auto_invoke": True})
        report = IV.report_line(decision)
        self.assertIn("read_abc", report, f"the operator must see the reuse: {report}")
        self.assertIn("surface", report)
        # a non-decision reports nothing at all
        self.assertEqual(IV.report_line(IV.plan(_record(), [], {"auto_invoke": True})), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
