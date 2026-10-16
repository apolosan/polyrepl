"""tests/unit/python/helpers_canonical_parity.test.py -- canonical cross-REPL helpers.

RF-HELPER-PARITY: the 13 helpers declared in src/repl/helper-catalog.ts must be
registered in the Python framework AND behave (hashes, UUID, JSON, PATH probe).
Also covers RF-HELPER-AVAIL: a pack whose optional dependency is missing stays
registered and raises a clear RuntimeError instead of vanishing.

Run: python3 tests/unit/python/helpers_canonical_parity.test.py
"""
import os
import re
import sys
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
for _p in (_PY, os.path.join(_PY, "helpers")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import framework  # noqa: E402


class TestCanonicalCatalog(unittest.TestCase):
    REQUIRED = [
        "fs.read_file", "fs.write_file", "fs.ls",
        "json.encode", "json.decode", "json.pretty",
        "path.join", "path.basename", "path.dirname",
        "sh.run", "sh.has",
        "crypto.sha256", "crypto.random_uuid",
    ]

    def test_canonical_helpers_are_all_registered(self):
        registered = set(framework.list_helpers())
        missing = [name for name in self.REQUIRED if name not in registered]
        self.assertEqual(missing, [], f"canonical helpers missing from the registry: {missing}")

    def test_every_registered_helper_declares_a_contract_and_a_help_payload(self):
        for name in framework.list_helpers():
            self.assertIn(framework.contracts().get(name), ("tuple", "bool", "value"), name)
            self.assertNotIn("(no docstring)", framework.help(name), name)


class TestCanonicalBehaviour(unittest.TestCase):
    def test_crypto_helpers(self):
        self.assertEqual(
            framework.helpers.crypto.sha256("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        )
        uuid = framework.helpers.crypto.random_uuid()
        self.assertIsNotNone(
            re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", uuid),
            uuid,
        )
        self.assertEqual(len(bytes(framework.helpers.crypto.random_bytes(8))), 8)

    def test_json_pretty_round_trips(self):
        pretty, err = framework.helpers.json.pretty('{"a": [1, 2]}')
        self.assertIsNone(err)
        self.assertIn("\n", pretty)
        self.assertEqual(framework.helpers.json.decode(pretty), ({"a": [1, 2]}, None))

    def test_sh_has_detects_the_current_interpreter(self):
        self.assertTrue(framework.helpers.sh.has("python3"))
        self.assertFalse(framework.helpers.sh.has("definitely-not-a-real-binary-xyz"))

    def test_path_pack_exposes_the_pathlib_surface(self):
        for name in ("exists", "is_file", "is_dir", "parent", "name", "suffix", "glob", "read_text", "write_text", "Path"):
            self.assertTrue(hasattr(framework.helpers.path, name), name)


class TestDegradedPacks(unittest.TestCase):
    def test_missing_dependency_pack_is_registered_with_a_clear_error(self):
        # polars is OPTIONAL; when it is importable the real pack is used instead.
        try:
            import polars  # noqa: F401
            self.skipTest("polars is installed; degraded path not reachable")
        except ImportError:
            pass
        self.assertIn("df.read_csv", framework.list_helpers())
        with self.assertRaises(RuntimeError) as ctx:
            framework.helpers.df.read_csv("/tmp/does-not-exist.csv")
        self.assertIn("df.read_csv unavailable", str(ctx.exception))


if __name__ == "__main__":
    unittest.main(verbosity=2)
