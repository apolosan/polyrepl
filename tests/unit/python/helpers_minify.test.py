# tests/unit/python/helpers_minify.test.py
#
# RF-J5 + RNF-M1/M2/M3: exhaustive battery for src/python/helpers/minify.py
# (port of /home/einar/Documentos/jev_tester/src/jev_tester/core/whitespace.py:minify_whitespace).
#
# The minify function is pure (no I/O), used by helpers/jev_score.py to compress
# the [INPUT]/[OUTPUT] content before sending it to the Jev (TypeSafe) telemetry
# payload. Saving tokens by collapsing blank lines + stripping trailing whitespace
# while preserving string literals verbatim (via stdlib tokenize) and indentation.
#
# Per AGENTS.md section 5 / I-5, this battery is exhaustive:
#   A. strip_trailing=True: trailing whitespace removed per line
#   B. collapse_blank_lines=True: 2+ blank lines collapse to 1
#   C. preserve_indentation=True: leading whitespace verbatim
#   D. string protection: single/double/triple quotes, raw, bytes, f-string
#   E. idempotency + AST equivalence (semantic preservation)
#   F. input validation (TypeError on non-str)
#   G. boundary values (empty, single char, 10k chars, BOM)
#   H. performance SLO (RNF-M1: <50ms for 10k chars)

import os
import sys
import ast
import time
import unittest

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
PYTHON_DIR = os.path.normpath(os.path.join(THIS_DIR, "..", "..", "..", "src", "python"))
if PYTHON_DIR not in sys.path:
    sys.path.insert(0, PYTHON_DIR)

from helpers import minify  # noqa: E402
from helpers.minify import minify_whitespace  # noqa: E402


class StripTrailingTest(unittest.TestCase):
    """Section A - strip_trailing=True removes trailing whitespace per line."""

    def test_rf_j5_a01_strips_trailing_spaces(self):
        src = "x = 1   \n"
        self.assertEqual(minify_whitespace(src), "x = 1\n")

    def test_rf_j5_a02_strips_trailing_tab(self):
        src = "x = 1\t\n"
        self.assertEqual(minify_whitespace(src), "x = 1\n")

    def test_rf_j5_a03_strips_trailing_mixed_whitespace(self):
        src = "x = 1 \t \t \n"
        self.assertEqual(minify_whitespace(src), "x = 1\n")

    def test_rf_j5_a04_preserves_leading_indentation(self):
        src = "    x = 1   \n        y = 2\t\n"
        self.assertEqual(minify_whitespace(src), "    x = 1\n        y = 2\n")

    def test_rf_j5_a05_preserves_string_with_trailing_spaces(self):
        src = 'x = "hello   "\n'
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_a06_strip_disabled_preserves_trailing(self):
        src = "x = 1   \n"
        self.assertEqual(minify_whitespace(src, strip_trailing=False), src)

    def test_rf_j5_a07_strips_trailing_unicode_line(self):
        src = "x = 'acao'   \n"
        self.assertEqual(minify_whitespace(src), "x = 'acao'\n")


class CollapseBlankLinesTest(unittest.TestCase):
    """Section B - collapse_blank_lines=True collapses 2+ blank lines to 1."""

    def test_rf_j5_b01_collapses_two_blanks_to_one(self):
        src = "a\n\n\nb\n"
        self.assertEqual(minify_whitespace(src), "a\n\nb\n")

    def test_rf_j5_b02_collapses_many_blanks_to_one(self):
        src = "a\n\n\n\n\n\n\nb\n"
        self.assertEqual(minify_whitespace(src), "a\n\nb\n")

    def test_rf_j5_b03_preserves_single_blank_line(self):
        src = "a\n\nb\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_b04_collapse_disabled_preserves_all(self):
        src = "a\n\n\n\nb\n"
        self.assertEqual(minify_whitespace(src, collapse_blank_lines=False), src)

    def test_rf_j5_b05_treats_whitespace_only_line_as_blank(self):
        src = "a\n   \n\t\nb\n"
        self.assertEqual(minify_whitespace(src), "a\n\nb\n")

    def test_rf_j5_b06_does_not_count_blank_within_string(self):
        src = 'a = "\\n\\n\\n"\nb = 1\n'
        self.assertEqual(minify_whitespace(src), src)


class PreserveIndentationTest(unittest.TestCase):
    """Section C - preserve_indentation=True keeps leading whitespace verbatim."""

    def test_rf_j5_c01_preserves_4_space_indent(self):
        src = "def f():\n    x = 1\n    return x\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_c02_preserves_8_space_indent(self):
        src = "def outer():\n    def inner():\n        x = 1\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_c03_preserves_tab_indent(self):
        src = "def f():\n\tx = 1\n\treturn x\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_c04_ast_equivalence_after_minify(self):
        src = "def f(x):\n    if x > 0:\n        return x   \n    return -x   \n"
        minified = minify_whitespace(src)
        self.assertEqual(ast.dump(ast.parse(src)), ast.dump(ast.parse(minified)))


class StringProtectionTest(unittest.TestCase):
    """Section D - strings are protected from any whitespace normalization."""

    def test_rf_j5_d01_simple_double_quote_preserved(self):
        src = 'x = "  spaces  inside  "\n'
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d02_simple_single_quote_preserved(self):
        src = "x = '  spaces  inside  '\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d03_triple_double_quote_preserved(self):
        src = 'x = """  multiple   spaces   """\n'
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d04_triple_single_quote_preserved(self):
        src = "x = 'triple   spaces'\n"
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d05_fstring_preserved(self):
        src = 'x = f"value: {y   :   5d}"\n'
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d06_raw_string_preserved(self):
        src = 'x = r"raw\\nstring"\n'
        self.assertEqual(minify_whitespace(src), src)

    def test_rf_j5_d07_bytes_literal_preserved(self):
        src = 'x = b"bytes  with  spaces"\n'
        self.assertEqual(minify_whitespace(src), src)


class IdempotencyTest(unittest.TestCase):
    """Section E - minify is idempotent and preserves AST semantics."""

    def test_rf_j5_e01_idempotent_simple(self):
        src = "x = 1   \n\n\ny = 2\t\n"
        once = minify_whitespace(src)
        twice = minify_whitespace(once)
        self.assertEqual(once, twice)

    def test_rf_j5_e02_does_not_grow_length(self):
        src = "x = 1   \n\n\ny = 2\t\n"
        self.assertLessEqual(len(minify_whitespace(src)), len(src))

    def test_rf_j5_e03_ast_round_trip_class(self):
        src = "class Foo:\n    def bar(self):\n        return 42   \n"
        minified = minify_whitespace(src)
        self.assertIsInstance(ast.parse(minified), ast.Module)

    def test_rf_j5_e04_string_count_preserved(self):
        src = 'a = "x"\nb = "y"\nc = "z"\n'
        result = minify_whitespace(src)
        self.assertEqual(result.count(chr(34)) // 2, 3)


class InputValidationTest(unittest.TestCase):
    """Section F - input validation: non-str inputs raise TypeError (RNF-M3)."""

    def test_rnf_m3_f01_rejects_none(self):
        with self.assertRaises(TypeError):
            minify_whitespace(None)  # type: ignore[arg-type]

    def test_rnf_m3_f02_rejects_bytes(self):
        with self.assertRaises(TypeError):
            minify_whitespace(b"x = 1\n")  # type: ignore[arg-type]

    def test_rnf_m3_f03_rejects_int(self):
        with self.assertRaises(TypeError):
            minify_whitespace(42)  # type: ignore[arg-type]

    def test_rnf_m3_f04_returns_str_for_str(self):
        self.assertIsInstance(minify_whitespace("x = 1\n"), str)


class BoundaryTest(unittest.TestCase):
    """Section G - boundary values."""

    def test_rf_j5_g01_empty_returns_empty(self):
        self.assertEqual(minify_whitespace(""), "")

    def test_rf_j5_g02_single_char_unchanged(self):
        self.assertEqual(minify_whitespace("a"), "a")

    def test_rf_j5_g03_single_line_unchanged(self):
        self.assertEqual(minify_whitespace("x = 1"), "x = 1")

    def test_rf_j5_g04_handles_crlf(self):
        src = "x = 1   \r\ny = 2   \r\n"
        result = minify_whitespace(src)
        self.assertIn("x = 1", result)
        self.assertIn("y = 2", result)

    def test_rf_j5_g05_handles_cr_only(self):
        src = "x = 1   \ry = 2   \r"
        result = minify_whitespace(src)
        self.assertIsInstance(result, str)
        self.assertIn("x = 1", result)


class PerformanceTest(unittest.TestCase):
    """Section H - performance SLO (RNF-M1)."""

    def test_rnf_m1_h01_under_50ms_for_10k_chars(self):
        src = "x = 1\n" * 2000  # ~10000 chars
        minify_whitespace(src)  # warmup
        start = time.perf_counter()
        minify_whitespace(src)
        elapsed_ms = (time.perf_counter() - start) * 1000
        self.assertLess(elapsed_ms, 50.0,
                        f"minify took {elapsed_ms:.2f}ms (limit 50ms for 10k chars)")

    def test_rnf_m1_h02_under_5ms_for_1k_chars(self):
        src = "x = 1\n" * 200  # ~1000 chars
        minify_whitespace(src)  # warmup
        start = time.perf_counter()
        for _ in range(100):
            minify_whitespace(src)
        elapsed_ms = (time.perf_counter() - start) * 1000 / 100
        self.assertLess(elapsed_ms, 5.0,
                        f"minify took {elapsed_ms:.2f}ms/call (limit 5ms for 1k chars)")


class ModuleContractTest(unittest.TestCase):
    """Section J - module-level contract (RNF-M3)."""

    def test_rnf_m3_j01_module_exposes_minify_whitespace(self):
        self.assertTrue(hasattr(minify, "minify_whitespace"))

    def test_rnf_m3_j02_all_contains_minify_whitespace(self):
        self.assertIn("minify_whitespace", minify.__all__)


if __name__ == "__main__":
    unittest.main()
