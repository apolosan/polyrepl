import os, sys, json, time, unittest
_PY = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "python"))
if _PY not in sys.path: sys.path.insert(0, _PY)

from learning import envcapture as ec  # RF-2002 / RF-2003 / RF-2012 / RNF-2003


class TestSituationCapture(unittest.TestCase):
    """AMENDED under Restriction 15 exception (d) — explicit user instruction (2026-09-26): the
    environment MUST be interpreted by an RLM/sub-LLM into NATURAL LANGUAGE like [CONTEXT], and MUST
    NOT be read from the pre-existing [ENV]/[AMBIENTE] section. The interpretive section is named
    [SITUATION]/[SITUACAO] because [ENVIRONMENT] is already taken by that runtime section."""

    def test_RF_2003_prompt_carries_the_situation_mission_and_bounds(self):
        p = ec.build_prompt(context_general="the agent is editing the learning module",
                            turn_meta={"lang": "python", "turn": 12}, locale="en-us")
        self.assertIn("SITUATION", p)
        self.assertIn(str(ec.CAPTURE_CAP), p)
        self.assertIn("python", p)
        self.assertIn("natural language", p)

    def test_RF_2003_prompt_is_locale_aware(self):
        en = ec.build_prompt(None, {"lang": "python"}, locale="en-us")
        pt = ec.build_prompt(None, {"lang": "python"}, locale="pt-br")
        self.assertNotEqual(en, pt)
        self.assertIn("Portuguese", pt)

    def test_RF_2003_prompt_may_carry_the_env_body_as_context_only(self):
        p = ec.build_prompt(None, {"lang": "python", "env_body": "lang=python py=3.13.2"}, locale="en-us")
        self.assertIn("lang=python py=3.13.2", p)

    def test_RF_2012_section_label_never_collides_with_the_existing_env_section(self):
        self.assertEqual(ec.SECTION, "SITUATION")
        for taken in ("ENVIRONMENT", "ENV", "AMBIENTE", "CONTEXT"):
            self.assertNotEqual(ec.SECTION, taken)

    def test_RF_2012_environment_universe_is_not_fed_by_the_env_body(self):
        self.assertFalse(hasattr(ec, "from_env_body"),
                         "the ENV body must NOT feed the ENVIRONMENT_UNIVERSE (user instruction)")

    def test_RNF_2003_normalize_caps_at_2000_chars_and_trims(self):
        self.assertEqual(len(ec.normalize_capture("x" * 5000)), ec.CAPTURE_CAP)
        self.assertEqual(ec.normalize_capture("  hi  "), "hi")
        self.assertEqual(ec.normalize_capture(None), "")

    def test_RF_2003_normalize_strips_fences_and_control_chars(self):
        out = ec.normalize_capture("```text\nquiet repo\x00\n```")
        self.assertNotIn("```", out)
        self.assertNotIn("\x00", out)
        self.assertIn("quiet repo", out)

    def test_RF_2003_empty_capture_carries_a_reason(self):
        e = ec.empty_capture("sub-llm-timeout")
        self.assertEqual(e["text"], "")
        self.assertEqual(e["degraded"], "sub-llm-timeout")
        self.assertFalse(e["ok"])
        self.assertEqual(e["section"], "SITUATION")

    def test_RF_2012_capture_record_shape_is_stable(self):
        rec = ec.build_record("quiet repository with a green suite", {"lang": "python", "turn": 3}, locale="en-us")
        for key in ("text", "locale", "lang", "ts", "ok", "section"):
            self.assertIn(key, rec)
        self.assertEqual(rec["section"], "SITUATION")


if __name__ == "__main__":
    unittest.main(verbosity=2)
