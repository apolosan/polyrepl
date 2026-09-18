"""tests/unit/python/helpers_libs_guide.test.py -- RF-1011..RF-1013 (agent library orientation).

Requirement (user, 2026-09-16): after `/polyrepl libraries install`, EVERY polyrepl turn must leave the
agent knowing which library to use, for which purpose, in which way and at maximum efficiency. This
battery pins the machine-readable half of that orientation: `helpers.libs` -- roles, per-library cards,
availability probe and a deterministic task router."""

import os
import sys
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
for _p in (_PY, os.path.join(_PY, "helpers")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import framework  # noqa: E402

LIBS = framework.helpers.libs
CORE = ("numpy", "scipy", "pandas", "scikit-learn", "torch", "sympy", "numba", "langgraph",
        "keras", "tensorflow", "matplotlib")


class LibsGuideTest(unittest.TestCase):
    # RF-1011: the pack is discoverable exactly like every other helper pack.
    def test_RF_911_the_pack_is_reachable_as_helpers_libs(self):
        names = framework.helpers.list("libs")
        for fn in ("roles", "guide", "available", "route"):
            self.assertIn(fn, names, f"helpers.libs.{fn} must be discoverable")
        self.assertNotIn("(no docstring)", framework.helpers.help("libs.guide"))

    def test_RF_912_roles_cover_the_eleven_named_libraries(self):
        roles = LIBS.roles()
        for name in CORE:
            self.assertIn(name, roles, f"{name} must carry an orientation role")
            self.assertTrue(8 <= len(roles[name]) <= 48, f"{name} role must stay terse: {roles[name]!r}")

    def test_RF_912_every_core_library_has_a_bounded_ascii_card(self):
        for name in CORE:
            card = LIBS.guide(name)
            self.assertIsInstance(card, dict, name)
            for key in ("name", "role", "use_when", "avoid_when", "api", "helper", "see_also"):
                self.assertIn(key, card, f"{name} card misses {key}")
            card["name"].encode("ascii")
            self.assertLessEqual(len(str(card)), 900, f"{name} card must stay token-cheap")
            self.assertTrue(card["use_when"], name)
            self.assertTrue(card["avoid_when"], name)

    def test_RF_912_an_unknown_library_yields_no_card(self):
        self.assertIsNone(LIBS.guide("definitely-not-a-library"))

    def test_RF_912_cards_point_at_the_helper_alternative_when_one_exists(self):
        self.assertIn("helpers.df", str(LIBS.guide("pandas")["helper"]) + str(LIBS.guide("pandas")))
        self.assertIn("helpers.duck", str(LIBS.guide("pandas")))
        self.assertIn("helpers.stats", str(LIBS.guide("scipy")))

    # RF-1013: availability is probed cheaply and truthfully.
    def test_RF_913_available_reports_what_this_interpreter_can_import(self):
        present = LIBS.available()
        self.assertIsInstance(present, list)
        self.assertIn("numpy", present, "numpy IS importable in this kernel")
        for name in present:
            self.assertIn(name, CORE)
        self.assertLessEqual(len(present), len(CORE))

    # RF-1013: the router is a deterministic decision table -- no model call, no guessing.
    def test_RF_913_route_maps_a_task_to_the_right_library(self):
        cases = {
            "join two csv tables and group by region": "pandas",
            "fit a gradient boosting classifier on tabular data": "scikit-learn",
            "train a neural network on gpu with autograd": "torch",
            "solve an ordinary differential equation": "scipy",
            "derive and simplify a symbolic integral": "sympy",
            "speed up a triple nested loop over arrays": "numba",
            "plot a publication quality figure": "matplotlib",
            "build a durable agent graph with checkpoints": "langgraph",
            "fast vectorized array math": "numpy",
        }
        for task, expected in cases.items():
            self.assertEqual(LIBS.route(task)[:1], [expected], task)

    def test_RF_913_route_returns_nothing_when_no_library_is_implied(self):
        self.assertEqual(LIBS.route("rename this variable"), [])
        self.assertEqual(LIBS.route(""), [])

    def test_RF_913_route_is_deterministic_and_capped(self):
        first = LIBS.route("pandas dataframe groupby with a scipy optimization on torch model")
        second = LIBS.route("pandas dataframe groupby with a scipy optimization on torch model")
        self.assertEqual(first, second)
        self.assertLessEqual(len(first), 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
