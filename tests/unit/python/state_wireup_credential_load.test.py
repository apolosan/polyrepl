"""tests/unit/python/state_wireup_credential_load.test.py -- credential-store boot wiring.

Contract after the 2026-09-08 fix (plan v2, Passo 0.0c):
  * The credential store is loaded into os.environ at KERNEL BOOT, from the
    composed preamble -- NOT as an import-time side effect of a helper pack.
  * An import-time side effect inside a pack re-enters `import helpers` while
    framework's registration loop is still running, so helpers/__init__ mirrors a
    PARTIAL _PACKS. Observable damage: 19 packs (lcg, state, df, duck, ...) are
    missing as package attributes -> RF-340/RF-342/RF-345 fail
    (tests/unit/python-helpers-import.test.ts).

Runnable with the stdlib alone: `python3 tests/unit/python/state_wireup_credential_load.test.py`.
"""
from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC_PYTHON = ROOT / "src" / "python"
HELPERS_DIR = SRC_PYTHON / "helpers"
CANONICAL_PACKS = ["data", "dates", "fs", "json", "lcg", "llm", "mcp", "path", "pi",
                   "sh", "state", "stats", "text", "time", "validate"]
KEY = "TYPESAFE_API_KEY"


def _run_py(body: str, *, home: Path, extra_env: dict | None = None) -> subprocess.CompletedProcess:
    """Run `body` in a fresh interpreter with an isolated HOME."""
    script = "\n".join([
        "import sys",
        f"sys.path.insert(0, {json.dumps(str(SRC_PYTHON))})",
        f"sys.path.insert(0, {json.dumps(str(HELPERS_DIR))})",
        body,
    ])
    env = {k: v for k, v in os.environ.items() if k != KEY}
    env["HOME"] = str(home)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    if extra_env:
        env.update(extra_env)
    return subprocess.run([sys.executable, "-c", script], capture_output=True, text=True,
                          timeout=120, cwd=str(ROOT), env=env)


def _write_credentials(home: Path, value: str) -> Path:
    path = home / ".config" / "polyrepl" / "credentials.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    # The store persists {"TYPESAFE_API_KEY": "<key>"} (see set_key); mirror that
    # exact on-disk shape instead of inventing a key name.
    path.write_text(json.dumps({"TYPESAFE_API_KEY": value}), encoding="utf-8")
    path.chmod(0o600)
    return path


class TestImportPurity(unittest.TestCase):
    """The boot must never happen as a side effect of importing a pack."""

    def test_T1_importing_state_does_not_touch_the_environment(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            _write_credentials(home, "apik_" + "a" * 40)
            r = _run_py(
                "import helpers.state as s\n"
                f"print('LEAKED=' + str({KEY!r} in __import__('os').environ))",
                home=home,
            )
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("LEAKED=False", r.stdout,
                          "importing a pack must not read the credential file into env")

    def test_T2_importing_helpers_creates_no_credentials_store_attribute(self):
        """credentials_store appears ONLY when something imports it explicitly."""
        with tempfile.TemporaryDirectory() as td:
            r = _run_py(
                "import helpers\n"
                "print('ATTR=' + str(hasattr(helpers, 'credentials_store')))",
                home=Path(td),
            )
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("ATTR=False", r.stdout)

    def test_T3_importing_helpers_exposes_every_canonical_pack(self):
        """RF-340 regression sentinel: the partial-mirror bug must not return."""
        with tempfile.TemporaryDirectory() as td:
            r = _run_py(
                "import helpers\n"
                f"print('MISSING=' + ','.join(p for p in {CANONICAL_PACKS!r} if not hasattr(helpers, p)))",
                home=Path(td),
            )
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("MISSING=\n", r.stdout + "\n",
                          f"every canonical pack must be a package attribute, got: {r.stdout.strip()}")
            self.assertNotRegex(r.stdout, r"MISSING=\w")


class TestPreambleBoot(unittest.TestCase):
    """The composed preamble is the ONE place that loads the credentials."""

    def _compose(self) -> str:
        sys.path.insert(0, str(SRC_PYTHON))
        from preamble import compose  # noqa: PLC0415
        return compose(session_id="unit", observed_imports=set())

    def test_T4_preamble_carries_the_explicit_boot_call(self):
        code = self._compose()
        self.assertIn("credentials_store", code)
        self.assertIn("load_into_env()", code)

    def test_T5_running_the_preamble_loads_the_key_into_env(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            _write_credentials(home, "apik_" + "b" * 40)
            code = self._compose()
            r = _run_py(code + "\nimport os\nprint('KEY=' + str(os.environ.get('TYPESAFE_API_KEY'))[:9])",
                        home=home)
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("KEY=apik_bbbb", r.stdout)

    def test_T6_preamble_never_overwrites_an_exported_key(self):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            _write_credentials(home, "apik_" + "c" * 40)
            code = self._compose()
            r = _run_py(code + "\nimport os\nprint('KEY=' + str(os.environ.get('TYPESAFE_API_KEY')))",
                        home=home, extra_env={KEY: "apik_env_wins"})
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("KEY=apik_env_wins", r.stdout)

    def test_T7_preamble_survives_a_leaky_credential_file(self):
        """Fail-closed read (0o644) must degrade to 'no key', never to a crash."""
        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            path = _write_credentials(home, "apik_" + "d" * 40)
            path.chmod(0o644)
            code = self._compose()
            r = _run_py(code + "\nimport os\nprint('KEY=' + str(os.environ.get('TYPESAFE_API_KEY')))",
                        home=home)
            self.assertEqual(r.returncode, 0, r.stderr[-400:])
            self.assertIn("KEY=None", r.stdout)
            path.chmod(0o600)


if __name__ == "__main__":
    unittest.main(verbosity=2)
