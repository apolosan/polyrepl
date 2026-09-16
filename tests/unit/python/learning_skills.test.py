"""tests/unit/python/learning_skills.test.py -- RF-570/571/574 (R5 of the v2 plan)."""
import ast, os, sys, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import skills as sk  # noqa: E402

CLUSTER = {
    "id": 7, "size": 9, "sessions": 3, "intra_sim": 0.91, "stability": 0.8,
    "label": "csv groupby write",
    "stages": [
        {"verb": "read", "pack": "df", "lib": "polars", "artifact": "table"},
        {"verb": "aggregate", "pack": "df", "lib": "polars", "artifact": "table"},
        {"verb": "write", "pack": "fs", "lib": None, "artifact": "csv"},
    ],
}


class TestSynthesis(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-skill-")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_570_synthesized_code_is_valid_ast_without_dangerous_calls_or_absolute_paths(self):
        art = sk.synthesize(CLUSTER)
        tree = ast.parse(art["code"])                      # valid AST or SyntaxError
        self.assertTrue(art["docstring"].strip(), "docstring is what list()/describe() read")
        self.assertNotIn("/home/", art["code"])
        self.assertNotIn("/tmp/", art["code"])
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                self.assertNotIn(node.func.id, sk.DANGEROUS_CALLS, f"dangerous call {node.func.id}")
            if isinstance(node, ast.Attribute):
                self.assertNotIn(node.attr, sk.DANGEROUS_CALLS)

    def test_RF_570_synthesis_is_deterministic_and_namespaced_under_the_store(self):
        a, b = sk.synthesize(CLUSTER), sk.synthesize(CLUSTER)
        self.assertEqual(a["slug"], b["slug"])
        self.assertEqual(a["code"], b["code"])
        path = sk.write_skill(self.root, a)
        self.assertTrue(path.startswith(os.path.join(self.root, ".agent", "learning", "skills")))
        self.assertTrue(os.path.isfile(path))

    def test_RF_571_skill_runs_from_parameters_only_and_is_discoverable(self):
        art = sk.synthesize(CLUSTER)
        sk.write_skill(self.root, art)
        listed = sk.list_skills(self.root)
        self.assertEqual([s["slug"] for s in listed], [art["slug"]])
        described = sk.describe(self.root, art["slug"])
        self.assertIn("docstring", described)
        out = sk.run(self.root, art["slug"], {"rows": 3, "out": "result.csv"})
        self.assertTrue(out["ok"], out)
        self.assertIn("rows=3", out["result"])
        self.assertFalse(sk.run(self.root, art["slug"], {})["ok"], "missing params must fail, not guess")


class TestLifecycle(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="learn-skill2-")
        self.art = sk.synthesize(CLUSTER)
        sk.write_skill(self.root, self.art)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def test_RF_574_two_consecutive_failures_demote_and_success_resets(self):
        slug = self.art["slug"]
        self.assertTrue(sk.promote(self.root, slug))
        sk.record_run(self.root, slug, ok=False, error="boom")
        self.assertFalse(sk.is_demoted(self.root, slug), "one failure is tolerated")
        sk.record_run(self.root, slug, ok=False, error="boom")
        self.assertTrue(sk.is_demoted(self.root, slug), "two consecutive failures demote")
        sk.record_run(self.root, slug, ok=True)
        self.assertFalse(sk.is_demoted(self.root, slug), "success resets the counter")

    def test_RF_574_promotion_is_explicit_and_reversible(self):
        slug = self.art["slug"]
        self.assertFalse(sk.is_promoted(self.root, slug))
        self.assertTrue(sk.promote(self.root, slug))
        self.assertTrue(sk.is_promoted(self.root, slug))
        self.assertTrue(sk.demote(self.root, slug))
        self.assertFalse(sk.is_promoted(self.root, slug))


if __name__ == "__main__":
    unittest.main(verbosity=2)
