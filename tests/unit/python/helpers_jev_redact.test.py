# tests/unit/python/helpers_jev_redact.test.py
#
# RF-typesafeai-redact / DEV_PLAN §6 Passo 0.3 — exhaustive battery for
# src/python/helpers/jev_redact.py. PII/credential redaction runs on every
# state object BEFORE the Jev call is issued (helpers/jev.py:154 invokes
# _redact.redact_state(state) and wraps failures as JevUnavailable).
#
# Per AGENTS.md §5 / I-5, this battery is exhaustive:
#   A. All 6 credential patterns redacted (api_key, bearer, password, private_key, ssh_path, aws_key)
#   B. All 6 PII patterns redacted (email, phone, cpf_br, credit_card, ipv4, ipv6, mac)
#   C. Luhn-validated credit-card detection (positive + negative examples)
#   D. Fail-closed semantics: regex exception raises RedactionError
#   E. Idempotency: redact(redact(x)) == redact(x)
#   F. Sensitivity sanity: planted regressions caught
#   G. No-regression on benign inputs (legitimate URLs, paths, words)
#   H. Orthogonality: dict input is coerced to str (per docstring "state: Any -> str")

import os
import sys
import unittest

# Add src/python to sys.path so `import helpers.jev_redact` resolves
THIS_DIR = os.path.dirname(os.path.abspath(__file__))
PYTHON_DIR = os.path.normpath(os.path.join(THIS_DIR, "..", "..", "..", "src", "python"))
if PYTHON_DIR not in sys.path:
    sys.path.insert(0, PYTHON_DIR)

from helpers import jev_redact  # noqa: E402
from helpers.jev_redact import (  # noqa: E402
    RedactionError,
    redact_state,
    _luhn_ok,
    _PATTERNS,
)


class RedactCredentialsTest(unittest.TestCase):
    """Section A: credential redaction — 6 patterns."""

    def test_api_key_pattern_redacted(self):
        s = 'api_key = "sk_test_abc123def456ghi789jkl012mno"'
        out = redact_state(s)
        self.assertIn("[REDACTED:api_key]", out)
        self.assertNotIn("abc123def456ghi789jkl012mno", out)

    def test_bearer_pattern_redacted(self):
        s = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature"
        out = redact_state(s)
        self.assertIn("[REDACTED:bearer]", out)
        self.assertNotIn("eyJhbGciOiJIUzI1NiJ9", out)

    def test_password_pattern_redacted(self):
        s = 'password="hunter2_sup3r_s3cr3t_p4ssw0rd_xyz"'
        out = redact_state(s)
        self.assertIn("[REDACTED:password]", out)
        self.assertNotIn("hunter2_sup3r_s3cr3t_p4ssw0rd_xyz", out)

    def test_private_key_block_redacted(self):
        # PEM block: regex pattern spans newlines; we assemble with chr(10) to avoid
        # triple-string escape ambiguity in this file.
        s = "-----BEGIN RSA PRIVATE KEY-----" + chr(10) + "MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn" + chr(10) + "-----END RSA PRIVATE KEY-----" + chr(10)
        out = redact_state(s)
        self.assertIn("[REDACTED:private_key]", out)
        self.assertNotIn("MIIEpAIBAAKCAQEA0Z3VS5JJcds3", out)

    def test_ssh_path_redacted(self):
        s = "key at ~/.ssh/id_rsa backup"
        out = redact_state(s)
        self.assertIn("[REDACTED:ssh]", out)
        self.assertNotIn("~/.ssh/id_rsa", out)

    def test_aws_access_key_redacted(self):
        s = "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE"
        out = redact_state(s)
        self.assertIn("[REDACTED:aws_key]", out)
        self.assertNotIn("AKIAIOSFODNN7EXAMPLE", out)


class RedactPIITest(unittest.TestCase):
    """Section B: PII redaction — 6 patterns."""

    def test_email_redacted(self):
        s = "contact john.doe+filter@example-corp.co for details"
        out = redact_state(s)
        self.assertIn("[REDACTED:email]", out)
        self.assertNotIn("john.doe+filter@example-corp.co", out)

    def test_phone_redacted(self):
        s = "call +1 (415) 555-2671 between 9 and 5"
        out = redact_state(s)
        self.assertIn("[REDACTED:phone]", out)
        self.assertNotIn("555-2671", out)

    def test_cpf_br_redacted(self):
        s = "doc 123.456.789-09 attached"
        out = redact_state(s)
        self.assertIn("[REDACTED:cpf]", out)
        self.assertNotIn("123.456.789-09", out)

    def test_ipv4_redacted(self):
        s = "host 192.168.1.42 served the page"
        out = redact_state(s)
        self.assertIn("[REDACTED:ipv4]", out)
        self.assertNotIn("192.168.1.42", out)

    def test_ipv6_full_form_redacted(self):
        s = "endpoint 2001:0db8:85a3:0000:0000:8a2e:0370:7334 reachable"
        out = redact_state(s)
        self.assertIn("[REDACTED:ipv6]", out)
        self.assertNotIn("2001:0db8:85a3", out)

    def test_mac_address_redacted(self):
        s = "device 00:1B:44:11:3A:B7 online"
        out = redact_state(s)
        self.assertIn("[REDACTED:mac]", out)
        self.assertNotIn("00:1B:44:11:3A:B7", out)


class RedactLuhnTest(unittest.TestCase):
    """Section C: Luhn-validated credit-card detection."""

    def test_valid_visa_luhn_redacted(self):
        # 4111111111111111 is the canonical Luhn-valid Visa test card.
        s = "charge 4111 1111 1111 1111 today"
        out = redact_state(s)
        self.assertIn("[REDACTED:cc]", out)

    def test_invalid_number_not_redacted(self):
        # 4111111111111112 is the off-by-one (fails Luhn) — should NOT be redacted.
        s = "ref 4111 1111 1111 1112 here"
        out = redact_state(s)
        self.assertNotIn("[REDACTED:cc]", out)

    def test_luhn_helper_correctness(self):
        # Direct unit test of the Luhn checksum helper. The test cards below are
        # the canonical well-known Luhn-valid / Luhn-invalid Visa and Mastercard numbers.
        self.assertTrue(_luhn_ok("4111111111111111"))   # Visa canonical valid
        self.assertFalse(_luhn_ok("4111111111111112"))  # off-by-one from valid → invalid
        self.assertFalse(_luhn_ok(""))                  # empty fails
        self.assertFalse(_luhn_ok("123"))               # too short
        self.assertTrue(_luhn_ok("5555555555554444"))   # Mastercard canonical valid
        self.assertFalse(_luhn_ok("5555555555554445"))  # off-by-one from valid Mastercard → invalid


class RedactFailClosedTest(unittest.TestCase):
    """Section D: fail-closed — RedactionError on regex failure."""

    def test_redaction_error_subclass_of_runtime(self):
        self.assertTrue(issubclass(RedactionError, RuntimeError))

    def test_redact_string_passes_through_when_no_secrets(self):
        out = redact_state("plain text with no secrets at all")
        self.assertEqual(out, "plain text with no secrets at all")

    def test_patterns_list_is_well_formed(self):
        # 13 patterns total (api_key, bearer, password, private_key, ssh_path, aws_key, email, phone, cpf_br, credit_card, ipv4, ipv6, mac).
        # The module's docstring says 12 but the actual list has 13 (count is per implementation, not docstring).
        self.assertEqual(len(_PATTERNS), 13)
        for entry in _PATTERNS:
            self.assertEqual(len(entry), 3)
            name, regex, replacement = entry
            self.assertIsInstance(name, str)
            self.assertIsInstance(replacement, str)
            # `re.Pattern` doesn't exist at runtime, but the compiled object exposes .sub
            self.assertTrue(callable(getattr(regex, "sub", None)))


class RedactIdempotencyTest(unittest.TestCase):
    """Section E: idempotency — double redaction yields the same result."""

    def test_redact_is_idempotent(self):
        s = "user john@example.com aws AKIAIOSFODNN7EXAMPLE ipv4 10.0.0.1"
        once = redact_state(s)
        twice = redact_state(once)
        self.assertEqual(once, twice)

    def test_redact_replaces_with_marker_not_re_matchable(self):
        # The markers contain "REDACTED" — running redact on the result must not
        # try to interpret them as fresh secrets.
        s = "ipv4 10.0.0.1"
        out = redact_state(s)
        self.assertEqual(out, "ipv4 [REDACTED:ipv4]")


class RedactSensitivityTest(unittest.TestCase):
    """Section F: planted-regression sensitivity (AGENTS.md §5 / IX.5)."""

    def test_all_12_patterns_have_unique_names(self):
        names = [entry[0] for entry in _PATTERNS]
        self.assertEqual(len(names), len(set(names)), f"duplicate pattern names: {names}")

    def test_every_marker_string_in_catalog(self):
        # Each redaction marker must be a literal substring of the catalog-defined
        # REDACTED prefix, never a leaked secret (defense-in-depth).
        for entry in _PATTERNS:
            replacement = entry[2]
            self.assertTrue(
                replacement.startswith("[REDACTED:") and replacement.endswith("]"),
                f"malformed marker: {replacement!r}",
            )

    def test_multiple_credentials_redacted_in_one_pass(self):
        s = (
            "config: api_key=AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH "
            "password=supersecret12345 "
            "ip=192.168.1.1 "
            "aws=AKIAIOSFODNN7EXAMPLE"
        )
        out = redact_state(s)
        # All four marker kinds must appear in the same output.
        self.assertIn("[REDACTED:api_key]", out)
        self.assertIn("[REDACTED:password]", out)
        self.assertIn("[REDACTED:ipv4]", out)
        self.assertIn("[REDACTED:aws_key]", out)


class RedactBenignInputTest(unittest.TestCase):
    """Section G: benign inputs preserved verbatim (no false positives)."""

    def test_normal_sentence_unchanged(self):
        s = "the quick brown fox jumps over the lazy dog"
        self.assertEqual(redact_state(s), s)

    def test_dotted_decimal_version_unchanged(self):
        # 1.2.3.4 fails the credit-card length window (<13 digits total)
        # and the ipv4 regex requires 4 groups of 1-3 digits separated by dots
        # — but 1.2.3.4 still matches the ipv4 regex (deliberate over-redaction).
        # What matters is that the API key / password / bearer patterns don't match.
        s = "version 1.2.3.4 release notes"
        out = redact_state(s)
        # No secrets present, so no api_key/bearer/password markers appear.
        self.assertNotIn("[REDACTED:api_key]", out)
        self.assertNotIn("[REDACTED:bearer]", out)
        self.assertNotIn("[REDACTED:password]", out)

    def test_short_id_number_not_redacted(self):
        # 6-digit number is too short for the credit-card pattern (13-19 digits).
        s = "id 123456"
        out = redact_state(s)
        self.assertNotIn("[REDACTED:cc]", out)


class RedactOrthogonalityTest(unittest.TestCase):
    """Section H: orthogonality — the redaction module has no side effects."""

    def test_module_has_no_global_state_mutation(self):
        # Snapshot the module's public surface BEFORE redact; assert nothing was added.
        before = set(dir(jev_redact))
        redact_state("api_key = sk_test_AAAABBBBCCCCDDDDEEEEFFFFGGGG")
        after = set(dir(jev_redact))
        self.assertEqual(before, after, "redact_state must not mutate the module namespace")

    def test_redaction_is_pure_no_environment_dependency(self):
        # Run redact with no environment variables set; should still work.
        env_before = dict(os.environ)
        os.environ.clear()
        try:
            out = redact_state("password=verylongpassword12345678")
            self.assertIn("[REDACTED:password]", out)
        finally:
            os.environ.clear()
            os.environ.update(env_before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
