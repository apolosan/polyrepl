"""tests/unit/python/helpers_libhub_shim.test.py -- RF-507 (R2 of the v2 plan).

The library layer must be reachable from the FIRST turn as `helpers.libhub.*`; today it
requires an explicit `import libhub` and is therefore invisible to exploration (H11).
"""
import os
import sys
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
for _p in (_PY, os.path.join(_PY, "helpers")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import framework  # noqa: E402


class TestLibhubFacade(unittest.TestCase):
    def test_RF_507_libhub_is_a_first_class_pack(self):
        self.assertIn("libhub", framework.helpers.list("libhub") and ["libhub"] or [])
        names = framework.helpers.list("libhub")
        for fn in ("catalog", "status", "policy"):
            self.assertIn(fn, names, f"libhub.{fn} must be reachable as a helper")

    def test_RF_507_status_is_callable_without_importing_libhub_manually(self):
        st = framework.helpers.libhub.status("polars")
        self.assertIsInstance(st, dict)
        self.assertIn("available", st)

    def test_RF_507_policy_is_discoverable_through_help(self):
        text = framework.helpers.help("libhub.policy")
        self.assertIn("libhub.policy", text)
        self.assertNotIn("(no docstring)", text)

    def test_RF_507_catalog_lists_the_curated_inventory(self):
        entries = framework.helpers.libhub.catalog()
        self.assertGreaterEqual(len(entries), 20)
        self.assertTrue(all("tier" in e for e in entries))


if __name__ == "__main__":
    unittest.main(verbosity=2)
