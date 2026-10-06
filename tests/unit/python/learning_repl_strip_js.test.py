"""
RF-2012 / RF-DENY (JS surface parity): the Python mirror of the situation sanitiser must
strip the JS runtime spans too, so ENVIRONMENT_UNIVERSE / ACTION_UNIVERSE narratives stay
operational on every surface.

The mirror already removes "REPL Python"/"REPL lua"/ipykernel/kernel versions; the JS
surface was missing, which is why JSREPL narratives kept "REPL de JavaScript" / "JSREPL".
"""
import os
import sys
import unittest

_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path:
    sys.path.insert(0, _PY)

from learning.envcapture import sanitize_for_domains  # noqa: E402

JS_SPANS = [
    "REPL de JavaScript",
    "REPL em JavaScript",
    "REPL ativo de JavaScript",
    "REPL JavaScript",
    "REPL js",
    "JavaScript REPL",
    "JS REPL",
    "JSREPL",
    "Node.js",
    "node 24.16.0",
    "bridge.mjs",
]


class ReplStripJsParity(unittest.TestCase):
    def test_RF_2012_JS1_removes_each_js_runtime_span(self):
        for span in JS_SPANS:
            out = sanitize_for_domains("O usuario quer corrigir o parser; " + span + " esta ativo agora")
            low = out.lower()
            self.assertNotIn("jsrepl", low, span)
            self.assertNotIn("repl de javascript", low, span)
            self.assertNotIn("repl em javascript", low, span)
            self.assertNotIn("repl javascript", low, span)
            self.assertNotIn("repl js", low, span)
            self.assertNotIn("javascript repl", low, span)
            self.assertNotIn("node.js", low, span)
            self.assertNotIn("node 24", low, span)
            self.assertNotIn("bridge.mjs", low, span)
            self.assertIn("corrigir o parser", out, span)

    def test_RF_2012_JS2_only_runtime_collapses_to_empty(self):
        self.assertEqual(sanitize_for_domains("JSREPL REPL de JavaScript node 24.16.0 bridge.mjs"), "")

    def test_RF_2012_JS3_preserves_operational_content(self):
        narrative = (
            "A copia de trabalho tem dois arquivos modificados; o build falha por dependencia "
            "ausente; a proxima acao e corrigir o parser antes de rodar a suite."
        )
        self.assertEqual(sanitize_for_domains(narrative), narrative)

    def test_RF_2012_JS4_python_and_lua_spans_still_removed(self):
        self.assertEqual(sanitize_for_domains("REPL Python kernel 5.5.1 ipykernel numpy 2.5.1 REPL lua"), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
