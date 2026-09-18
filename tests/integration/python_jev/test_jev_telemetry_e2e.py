# tests/integration/python_jev/test_jev_telemetry_e2e.py
#
# Cobre os 2 gaps reais restantes:
#   1) _JournalHandler.emit() → escreve JSONL estruturado em .agent/events.log
#      quando POLYREPL_JEV_JOURNAL_PATH set
#   2) Lua-mode parse-error fallback: kernel retorna JSON malformado →
#      jev_pre_router cai para input order (NÃO throw)
#
# Estes testes usam o módulo Python REAL (src/python/helpers/jev.py) sem mock.
# Como rodar: cd src/python && python3 ../../tests/integration/python_jev/test_jev_telemetry_e2e.py

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(PROJECT_ROOT / "src" / "python"))

import logging  # noqa: E402

from helpers import jev  # noqa: E402

logging.getLogger("helpers.jev").addHandler(logging.NullHandler())


class TestJournalHandlerEndToEnd(unittest.TestCase):
    """Verifica que o _JournalHandler escreve JSONL estruturado no path."""

    def setUp(self):
        self.tmpdir = tempfile.mkdtemp(prefix="jev-journal-")
        self.journal_path = str(Path(self.tmpdir) / ".agent" / "events.log")
        os.makedirs(os.path.dirname(self.journal_path), exist_ok=True)
        for h in list(jev.LOG.handlers):
            jev.LOG.removeHandler(h)
        os.environ.pop("POLYREPL_JEV_JOURNAL_PATH", None)
        os.environ["TYPESAFE_API_KEY"] = "apik_fake"

    def tearDown(self):
        import shutil
        if os.path.isdir(self.tmpdir):
            shutil.rmtree(self.tmpdir)
        os.environ.pop("TYPESAFE_API_KEY", None)

    def test_journal_handler_emits_structured_jev_call_to_events_log(self):
        os.environ["POLYREPL_JEV_JOURNAL_PATH"] = self.journal_path
        jev._install_journal_handler_once()
        jev.LOG.info(
            "jev_call uc_id=system_one latency_ms=%d input_tokens=%d cache_hit=false",
            42,
            123,
        )
        for h in jev.LOG.handlers:
            h.flush() if hasattr(h, "flush") else None

        self.assertTrue(os.path.exists(self.journal_path),
                        f"Journal file not created at {self.journal_path}")
        with open(self.journal_path, "r", encoding="utf-8") as f:
            line = f.readline().strip()
        entry = json.loads(line)
        self.assertEqual(entry.get("event"), "jev_call")
        self.assertIn("raw", entry)
        self.assertIn("ts", entry)
        self.assertIn("system_one", entry["raw"])
        self.assertIn("42", entry["raw"])
        self.assertIn("123", entry["raw"])

    def test_journal_handler_silent_when_env_var_unset(self):
        # No env var → no file should be created by system_one_safe attempts.
        try:
            jev.system_one_safe("test-state", [{"question": "q?", "options": []}])
        except Exception:
            pass
        self.assertFalse(os.path.exists(self.journal_path),
                         f"Journal file created despite no env var: {self.journal_path}")


class TestLuaModeParseErrorFallback(unittest.TestCase):
    """Lua-mode kernel returns malformed JSON → jev_pre_router MUST NOT throw.

    The RNF-27 fallback contract: malformed kernel response → return input order.
    The Lua-mode stub returns {noul: 0, ...} (wrong shape for jev_pre_router's parser).
    We invoke a Bun subprocess that runs the TS code and asserts the result.
    """

    def test_lua_mode_stub_shape_does_not_throw(self):
        """Run a Bun subprocess that calls jev_preRouter with the Lua-mode stub shape."""
        ts_test_code = (
            "process.env.POLYREPL_JEV_FANOUT = '1';\n"
            "process.env.TYPESAFE_API_KEY = 'apik_fake';\n"
            "const { applyJevDispatchOptions } = await import('./src/repl/jev_runtime_hooks.ts');\n"
            "const candidates = [{ kind: 'trunk', intent: 'x', mode: 'parallel' }];\n"
            "const kernel = { execute: async () => JSON.stringify({ noul: 0, reason: 'lua-mode-no-python-kernel' }) };\n"
            "const opts = applyJevDispatchOptions({}, { kernel });\n"
            "if (!opts.preRouter) { console.error('PRE_ROUTER_NO_OPTS_PRE_ROUTER'); process.exit(2); }\n"
            "try { await opts.preRouter(candidates); }\n"
            "catch (e) { console.error('PRE_ROUTER_THREW:' + e.message); process.exit(1); }\n"
            "console.log('PRE_ROUTER_OK');"
        )

        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".ts", delete=False,
            dir=str(PROJECT_ROOT),
        ) as f:
            f.write(ts_test_code)
            tmpfile = f.name
        try:
            r = subprocess.run(
                ["bunx", "tsx", tmpfile],
                cwd=str(PROJECT_ROOT),
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertIn("PRE_ROUTER_OK", r.stdout,
                          f"Expected PRE_ROUTER_OK; stdout={r.stdout!r}, stderr={r.stderr!r}")
            self.assertNotIn("PRE_ROUTER_THREW", r.stdout)
        finally:
            os.unlink(tmpfile)


if __name__ == "__main__":
    unittest.main(verbosity=2)
