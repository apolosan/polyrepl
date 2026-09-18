"""tests/unit/python/credentials_store.test.py -- battery for credentials_store.

References:
  - Plan:  docs/TYPESAFE_USE_CASES_DEV_PLAN.md §6 Passo 0.0c
  - Audit: docs/TYPESAFE_USE_CASES_AUDIT_V1.md (F-A01, F-F02)

Battery (11 tests, every assertion preserved):
  T1. write_0600_perms                      -- file mode == 0o600 after set_key
  T1b. clear_sets_absent                    -- clear() removes the file
  C1. parent_dir_created_if_missing         -- mkdir -p ~/.config/polyrepl on set_key
  T2. read_back                             -- write then read returns same key
  T3. missing_file_returns_None             -- read with no file returns None (no exception)
  T3b. has_key_false_without_file           -- has_key() is False when no file
  T4. invalid_json_returns_None             -- corrupt JSON returns None + warns (no exception)
  T5. clear_is_idempotent                   -- second clear() must not raise
  T6. env_wins_over_file                    -- env var beats the stored file
  T6b. setdefault_does_not_overwrite_env    -- load_into_env never clobbers the env
  PH. get_key_refuses_when_mode_too_open    -- 0o644 file is refused (fail-closed)

Runs on the STDLIB alone (the repository convention: `python3 <file>`), because
this environment has no pytest:
    python3 tests/unit/python/credentials_store.test.py
"""
from __future__ import annotations

import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from pathlib import Path

# Repo convention (see tests/unit/python/preamble.test.py): the runner invokes
# `python3 <file>`, so the package root must be added to sys.path explicitly.
sys.path.insert(0, os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")))

from helpers import credentials_store as cs  # noqa: E402


class _IsolatedHome(unittest.TestCase):
    """Base: redirect HOME to a temp dir and clear TYPESAFE_API_KEY."""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="credstore-test-")
        self.home = Path(self._tmp) / "home"
        self.home.mkdir()
        self._saved_home = os.environ.get("HOME")
        self._saved_key = os.environ.pop("TYPESAFE_API_KEY", None)
        os.environ["HOME"] = str(self.home)

    def tearDown(self) -> None:
        if self._saved_home is None:
            os.environ.pop("HOME", None)
        else:
            os.environ["HOME"] = self._saved_home
        if self._saved_key is not None:
            os.environ["TYPESAFE_API_KEY"] = self._saved_key
        shutil.rmtree(self._tmp, ignore_errors=True)

    @property
    def cred_path(self) -> Path:
        return self.home / ".config" / "polyrepl" / "credentials.json"


class TestPermissions(_IsolatedHome):
    def test_T1_write_sets_file_mode_0600(self) -> None:
        """After set_key, the file's permission bits must be exactly 0o600."""
        cs.set_key("apik_" + "a" * 40)
        path = self.cred_path
        self.assertTrue(path.exists(), "credentials file must exist after set_key")
        mode = stat.S_IMODE(path.stat().st_mode)
        self.assertEqual(mode, 0o600,
                         f"file mode must be 0600 (owner RW only); got {oct(mode)}")

    def test_T1_clear_sets_absent(self) -> None:
        """After clear(), the file must not exist."""
        cs.set_key("apik_" + "a" * 40)
        cs.clear()
        self.assertFalse(self.cred_path.exists(),
                         "credentials file must be absent after clear()")

    def test_C1_parent_dir_created_if_missing(self) -> None:
        """mkdir -p ~/.config/polyrepl must run on first set_key."""
        target_dir = self.home / ".config" / "polyrepl"
        self.assertFalse(target_dir.exists(), "precondition: dir absent")
        cs.set_key("apik_" + "a" * 40)
        self.assertTrue(target_dir.is_dir(), "parent dir must be created by set_key")


class TestReadBack(_IsolatedHome):
    def test_T2_set_then_get_returns_same_value(self) -> None:
        """set_key('apik_xyz') -> get_key() must return 'apik_xyz' (no env var)."""
        value = "apik_" + "b" * 40
        cs.set_key(value)
        self.assertEqual(cs.get_key(), value)

    def test_T3_get_key_when_no_file_returns_none(self) -> None:
        """get_key() with no file on disk must return None, never raise."""
        self.assertIsNone(cs.get_key())

    def test_T3_has_key_when_no_file_returns_false(self) -> None:
        """has_key() must return False when no file exists."""
        self.assertIs(cs.has_key(), False)

    def test_T4_get_key_with_corrupt_json_returns_none(self) -> None:
        """get_key() with malformed JSON must return None + log a warning, never raise."""
        path = self.cred_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{ this is not json", encoding="utf-8")
        # Isolate the variable under test: the JSON branch must be reached, so the
        # file needs the sanctioned 0o600 mode (the 0o644 refusal is its own test).
        path.chmod(0o600)
        with self.assertLogs("helpers.credentials_store", level="WARNING") as captured:
            result = cs.get_key()
        self.assertIsNone(result, "corrupt JSON must yield None")
        self.assertTrue(
            any("invalid json" in r.getMessage().lower() or "corrupt" in r.getMessage().lower()
                for r in captured.records),
            "corrupt JSON must produce a WARNING log",
        )


class TestEnvWins(_IsolatedHome):
    def test_T5_clear_is_idempotent(self) -> None:
        """Calling clear() twice must not raise (idempotent)."""
        cs.set_key("apik_" + "c" * 40)
        cs.clear()
        cs.clear()  # must not raise
        self.assertIsNone(cs.get_key())

    def test_T6_get_key_env_wins_over_file(self) -> None:
        """When TYPESAFE_API_KEY is set in env, get_key() returns env value, NOT file."""
        env_key = "apik_" + "x" * 40
        os.environ["TYPESAFE_API_KEY"] = env_key
        cs.set_key("apik_from_file" + "d" * 30)
        result = cs.get_key()
        self.assertEqual(result, env_key, "env must win over file")
        self.assertNotEqual(result, "apik_from_file" + "d" * 30)

    def test_T6_setdefault_does_not_overwrite_env(self) -> None:
        """load_into_env() (setdefault-style) must NOT overwrite an existing env var."""
        env_key = "apik_" + "x" * 40
        os.environ["TYPESAFE_API_KEY"] = env_key
        cs.set_key("apik_from_file" + "e" * 30)
        cs.load_into_env()
        self.assertEqual(os.environ["TYPESAFE_API_KEY"], env_key,
                         "setdefault must not overwrite pre-existing env var")


class TestPermissionHardening(_IsolatedHome):
    def test_get_key_refuses_when_mode_too_open(self) -> None:
        """If file mode has any 'group' or 'other' bit set, refuse to read (security)."""
        path = self.cred_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"TYPESAFE_API_KEY": "apik_should_be_refused"}),
                        encoding="utf-8")
        path.chmod(0o644)  # too open: group+other can read
        with self.assertRaises(PermissionError):
            cs.get_key()


if __name__ == "__main__":
    unittest.main(verbosity=2)
