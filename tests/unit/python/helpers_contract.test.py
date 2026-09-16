"""tests/unit/python/helpers_contract.test.py -- RF-502/503/504 (R1 of the v2 plan).

Run: python3 tests/unit/python/helpers_contract.test.py
Covers: docstring/help payload for every catalogued helper, declared return contracts,
write_file_checked + unwrap (P-05: non-breaking), and the historical bool truthiness contract.
"""
import os
import sys
import tempfile
import unittest

_PY_SRC = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python", "helpers"))
if _PY_SRC not in sys.path:
    sys.path.insert(0, _PY_SRC)

import framework  # noqa: E402


class TestHelpContracts(unittest.TestCase):
    """RF-502: every catalogued function exposes a usable contract through helpers.help()."""

    def test_RF_502_help_never_returns_the_bare_no_docstring_placeholder(self):
        names = framework.list_helpers()
        self.assertGreater(len(names), 100, "catalog must expose the full fleet")
        offenders = [n for n in names if "(no docstring)" in framework.help(n)]
        self.assertEqual(offenders, [], f"help() must synthesize a contract; offenders={offenders[:5]}")

    def test_RF_502_help_payload_carries_name_signature_and_convention(self):
        text = framework.help("fs.read_file")
        self.assertIn("fs.read_file", text)
        self.assertIn("->", text)
        self.assertIn("value", text)

    def test_RF_502_unknown_helper_name_is_reported_not_silently_empty(self):
        text = framework.help("fs.does_not_exist")
        self.assertNotEqual(text.strip(), "")
        self.assertTrue("unknown" in text.lower() or "not found" in text.lower())


class TestDeclaredContracts(unittest.TestCase):
    """RF-503: declared return conventions cover the whole catalog."""

    def test_RF_503_contracts_cover_every_catalogued_function(self):
        names = set(framework.list_helpers())
        declared = set(framework.contracts().keys())
        self.assertEqual(names - declared, set(), "every function declares a contract")

    def test_RF_503_contracts_are_from_the_closed_vocabulary(self):
        bad = {n: c for n, c in framework.contracts().items() if c not in ("tuple", "bool", "value")}
        self.assertEqual(bad, {})

    def test_RF_503_spot_check_declared_contracts_match_runtime_behaviour(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "f.txt")
            value, err = framework.helpers.fs.read_file(p)
            self.assertIsNone(value)
            self.assertIsInstance(err, str)
            self.assertTrue(framework.helpers.fs.write_file(p, "hello"))
            self.assertEqual(framework.contracts()["fs.write_file"], "bool")
            self.assertEqual(framework.contracts()["fs.read_file"], "tuple")
            self.assertEqual(framework.contracts()["fs.exists"], "bool")


class TestWriteFileCheckedAndUnwrap(unittest.TestCase):
    """RF-504 (P-05): checked variant + unwrap, without changing write_file semantics."""

    def test_RF_504_write_file_checked_reports_success_and_failure(self):
        with tempfile.TemporaryDirectory() as d:
            ok, err = framework.helpers.fs.write_file_checked(os.path.join(d, "a.txt"), "x")
            self.assertIs(ok, True)
            self.assertIsNone(err)
            blocker = os.path.join(d, "blocker")
            with open(blocker, "w", encoding="utf-8") as bh:
                bh.write("not a directory")
            ok2, err2 = framework.helpers.fs.write_file_checked(os.path.join(blocker, "b.txt"), "x")
            self.assertIs(ok2, False)
            self.assertIsInstance(err2, str)

    def test_RF_504_unwrap_returns_value_or_raises_the_original_error(self):
        self.assertEqual(framework.unwrap(("x", None)), "x")
        with self.assertRaises(RuntimeError) as ctx:
            framework.unwrap((None, "boom"))
        self.assertIn("boom", str(ctx.exception))
        self.assertEqual(framework.unwrap(True), True)

    def test_RF_504_P05_write_file_keeps_returning_bool(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIs(framework.helpers.fs.write_file(os.path.join(d, "b.txt"), "y"), True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
