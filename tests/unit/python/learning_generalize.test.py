"""tests/unit/python/learning_generalize.test.py -- RF-572/573 (R5 of the v2 plan)."""
import os, sys, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import generalize as gen  # noqa: E402

THREE_STAGE = {"id": 1, "stages": [{"verb": "read"}, {"verb": "aggregate"}, {"verb": "write"}], "size": 8, "sessions": 3}
TWO_STAGE = {"id": 2, "stages": [{"verb": "read"}, {"verb": "write"}], "size": 8, "sessions": 3}


class TestKindSelection(unittest.TestCase):
    def test_RF_572_langgraph_only_for_three_or_more_stages(self):
        self.assertEqual(gen.choose_kind(THREE_STAGE, has_langgraph=True), "langgraph")
        self.assertEqual(gen.choose_kind(TWO_STAGE, has_langgraph=True), "script")
        self.assertEqual(gen.choose_kind(THREE_STAGE, has_langgraph=False), "function")

    def test_RF_572_emitted_workflow_imports_cleanly_when_langgraph_is_available(self):
        code = gen.emit_langgraph(THREE_STAGE)
        self.assertIn("StateGraph", code)
        self.assertIn("def build_workflow", code)
        ns = {}
        exec(compile(code, "<workflow>", "exec"), ns)   # importability/executability contract
        self.assertIn("build_workflow", ns)
        self.assertIn("nodes", gen.emit_langgraph.__doc__ or "")


class TestProactiveSurface(unittest.TestCase):
    def test_RF_573_line_is_single_and_mentions_the_top_candidate(self):
        line = gen.proactive_line([
            {"id": 1, "label": "csv → groupby → xlsx", "size": 7, "sessions": 3, "intra_sim": 0.9, "stability": 0.8},
            {"id": 2, "label": "scrape → pdf", "size": 5, "sessions": 3, "intra_sim": 0.8, "stability": 0.7},
        ])
        self.assertIsNotNone(line)
        self.assertEqual(len(line.splitlines()), 1)
        self.assertIn("csv", line)
        self.assertLessEqual(len(line.encode("utf-8")), 120, "budget guard (RNF-520)")

    def test_RF_573_no_candidates_means_no_section(self):
        self.assertIsNone(gen.proactive_line([]))

    def test_RF_573_rate_limit_surfaces_once_per_session_and_never_twice_for_a_cluster(self):
        state = gen.SurfaceState()
        c = {"id": 1, "label": "x", "size": 9, "sessions": 3, "intra_sim": 0.9, "stability": 0.9}
        self.assertTrue(state.should_surface(c, session="s1"))
        self.assertFalse(state.should_surface(c, session="s1"), "once per session")
        self.assertFalse(state.should_surface(c, session="s2"), "never again for the same cluster")
        c2 = {"id": 2, "label": "y", "size": 9, "sessions": 3, "intra_sim": 0.9, "stability": 0.9}
        self.assertFalse(state.should_surface(c2, session="s1"), "one line per session at most")


if __name__ == "__main__":
    unittest.main(verbosity=2)
