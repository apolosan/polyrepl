import os, sys, json, math, time, random, tempfile, shutil, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import textvec as tv  # RF-2001/RF-2002/RNF-2004


class TestTextVec(unittest.TestCase):
    def test_RF_2001_dimension_and_l2_norm_contract(self):
        v = tv.embed_text("agent reads the plan and writes a patch")
        self.assertEqual(len(v), tv.EMBED_DIM)
        self.assertAlmostEqual(math.sqrt(sum(x * x for x in v)), 1.0, places=5)

    def test_RF_2001_deterministic_across_calls_and_processes(self):
        t = "run the test suite for the learning module"
        self.assertEqual(tv.embed_text(t), tv.embed_text(t))
        self.assertEqual(tv.embed_text(t, project_root="/tmp/none"), tv.embed_text(t))

    def test_RF_2001_same_topic_is_closer_than_cross_topic(self):
        a = tv.embed_text("edit the parser and run vitest for the envelope section")
        b = tv.embed_text("edit the parser tests and run vitest in the envelope module")
        c = tv.embed_text("train a keras autoencoder and save the h5 artifact")
        self.assertGreater(tv.cosine(a, b), tv.cosine(a, c))

    def test_RF_2002_env_uses_locale_lang_and_text_tokens(self):
        base = {"text": "quiet repository with a dirty working copy", "locale": "en-us", "lang": "python"}
        v1 = tv.embed_env(dict(base))
        v2 = tv.embed_env(dict(base, locale="pt-br"))
        v3 = tv.embed_env(dict(base, lang="lua"))
        self.assertEqual(len(v1), tv.EMBED_DIM)
        self.assertNotEqual(v1, v2, "locale must be part of the environment fingerprint")
        self.assertNotEqual(v1, v3, "active language must be part of the environment fingerprint")

    def test_RF_2002_empty_text_never_crashes_and_stays_normalized(self):
        for text in ("", "   ", "\n\t"):
            v = tv.embed_env({"text": text, "locale": "en-us", "lang": "python"})
            self.assertEqual(len(v), tv.EMBED_DIM)
            self.assertAlmostEqual(math.sqrt(sum(x * x for x in v)), 1.0, places=5)

    def test_RF_2002_unicode_and_long_text_are_bounded(self):
        v = tv.embed_text("日本語のテキスト com acentuação çãõ " * 400)
        self.assertEqual(len(v), tv.EMBED_DIM)

    def test_RNF_2004_embedding_never_carries_raw_text(self):
        v = tv.embed_text("SECRET_TOKEN_ZZZ should not leak")
        self.assertNotIn("SECRET_TOKEN_ZZZ", repr(v))


if __name__ == "__main__":
    unittest.main(verbosity=2)
