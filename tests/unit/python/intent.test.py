"""tests/unit/python/intent.test.py -- Intent classifier (RF-300 + RNF-31 + RNF-32).

Run: python tests/unit/python/intent.test.py
Or:   uv run pytest tests/unit/python/intent.test.py

See docs/EXECUCAO_INTELIGENTE_PYREPL_PLANO.md (Section 6 Step 2 + Section 11.2).
"""
import os
import sys
import unittest

# Add src/python to sys.path so `from intent import ...` resolves without
# requiring a package install. The import is intentionally lazy so the RED
# phase fails with ImportError (test-not-found) rather than silently passing.
_PY_SRC = os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python")
if _PY_SRC not in sys.path:
    sys.path.insert(0, os.path.abspath(_PY_SRC))

from intent import classify, Intent  # noqa: E402


class TestIntentDefaults(unittest.TestCase):
    """RNF-31 (determinism) + RNF-32 (fail-fast graceful default = SYNC_COMPUTE)."""

    def test_RNF_31_empty_string_returns_sync_compute(self):
        self.assertEqual(classify(""), Intent.SYNC_COMPUTE)

    def test_RNF_31_whitespace_only_returns_sync_compute(self):
        self.assertEqual(classify("   \n\t  "), Intent.SYNC_COMPUTE)

    def test_RNF_32_syntax_error_returns_sync_compute_graceful(self):
        # Bracket mismatch is unrecoverable -> default OFF
        self.assertEqual(classify("def foo(:"), Intent.SYNC_COMPUTE)

    def test_RNF_32_top_level_await_without_async_returns_sync_compute(self):
        # `await foo()` at module level is a SyntaxError pre-3.10; classify must
        # not raise. Either way, the default is SYNC_COMPUTE.
        result = classify("await bar()")
        self.assertIn(result, {Intent.SYNC_COMPUTE, Intent.ASYNC_CONCURRENT})


class TestIntentImportOnly(unittest.TestCase):
    """RF-300: a bare import statement with no other work."""

    def test_RF_300_top_level_import_returns_import_only(self):
        self.assertEqual(classify("import os"), Intent.IMPORT_ONLY)

    def test_RF_300_from_import_returns_import_only(self):
        self.assertEqual(classify("from pathlib import Path"), Intent.IMPORT_ONLY)

    def test_RF_300_multiple_imports_returns_import_only(self):
        self.assertEqual(
            classify("import os\nimport sys\nimport json"),
            Intent.IMPORT_ONLY,
        )


class TestIntentAsyncConcurrent(unittest.TestCase):
    """RF-300: async def or generator yields."""

    def test_RF_300_async_def_returns_async_concurrent(self):
        self.assertEqual(classify("async def foo(): pass"), Intent.ASYNC_CONCURRENT)

    def test_RF_300_async_def_with_await_returns_async_concurrent(self):
        self.assertEqual(
            classify("async def foo(): await bar()"),
            Intent.ASYNC_CONCURRENT,
        )

    def test_RF_300_async_generator_returns_async_concurrent(self):
        self.assertEqual(
            classify("async def foo():\n    for i in range(10):\n        yield i"),
            Intent.ASYNC_CONCURRENT,
        )


class TestIntentSyncIO(unittest.TestCase):
    """RF-300: file I/O, network I/O."""

    def test_RF_300_open_call_returns_sync_io(self):
        self.assertEqual(classify("f = open('/tmp/x')"), Intent.SYNC_IO)

    def test_RF_300_with_open_returns_sync_io(self):
        self.assertEqual(
            classify("with open('/tmp/x') as f:\n    data = f.read()"),
            Intent.SYNC_IO,
        )

    def test_RF_300_requests_get_returns_sync_io(self):
        self.assertEqual(
            classify("import requests\nrequests.get('http://x')"),
            Intent.SYNC_IO,
        )


class TestIntentStreamingLong(unittest.TestCase):
    """RF-300: blocking wait, sleep, loop with output."""

    def test_RF_300_time_sleep_returns_streaming_long(self):
        self.assertEqual(
            classify("import time\ntime.sleep(60)"),
            Intent.STREAMING_LONG,
        )

    def test_RF_300_for_loop_with_print_returns_streaming_long(self):
        self.assertEqual(
            classify("for i in range(10):\n    print(i)"),
            Intent.STREAMING_LONG,
        )


class TestIntentInteractiveQuery(unittest.TestCase):
    """RF-300: input() blocks the REPL on stdin."""

    def test_RF_300_input_call_returns_interactive_query(self):
        self.assertEqual(
            classify("name = input('Name: ')"),
            Intent.INTERACTIVE_QUERY,
        )


class TestIntentMultiStep(unittest.TestCase):
    """RF-300: function or class definition is structured work."""

    def test_RF_300_function_def_returns_multi_step(self):
        self.assertEqual(classify("def foo(): return 1"), Intent.MULTI_STEP)

    def test_RF_300_class_def_returns_multi_step(self):
        self.assertEqual(classify("class Foo: pass"), Intent.MULTI_STEP)


class TestIntentSideEffectOnly(unittest.TestCase):
    """RF-300: print() with no other work is a side effect."""

    def test_RF_300_print_only_returns_side_effect_only(self):
        self.assertEqual(classify("print('hello')"), Intent.SIDE_EFFECT_ONLY)


class TestIntentInvariants(unittest.TestCase):
    """RNF-31: deterministic; every Intent is reachable."""

    def test_RNF_31_determinism_same_input_same_output(self):
        code = "import os\nx = 1\nprint(x)"
        r1 = classify(code)
        r2 = classify(code)
        r3 = classify(code)
        self.assertEqual(r1, r2)
        self.assertEqual(r2, r3)

    def test_RF_300_every_intent_value_is_reachable(self):
        # Each value must be reachable by at least one canonical input
        cases = {
            Intent.SYNC_COMPUTE: "",
            Intent.IMPORT_ONLY: "import os",
            Intent.ASYNC_CONCURRENT: "async def f(): pass",
            Intent.SYNC_IO: "f = open('/tmp/x')",
            Intent.STREAMING_LONG: "import time; time.sleep(60)",
            Intent.INTERACTIVE_QUERY: "input('x')",
            Intent.MULTI_STEP: "def f(): pass",
            Intent.SIDE_EFFECT_ONLY: "print('x')",
        }
        for expected, code in cases.items():
            actual = classify(code)
            self.assertEqual(
                actual, expected,
                f"classify({code!r}) expected {expected}, got {actual}",
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
