"""
RF-2012 / RF-DENY: envcapture.sanitize_for_domains strips REPL runtime info from
[SITUATION] captures so the ACTION_UNIVERSE / ENVIRONMENT_UNIVERSE store
domain narratives, not runtime state.

Status: RED - envcapture.sanitize_for_domains() does not exist yet.
Pin the contract; implementation follows in G1.
"""
from src.python.learning.envcapture import (
    normalize_capture, build_prompt, sanitize_for_domains,
)


def test_repl_strip_s1_removes_ipykernel():
    out = sanitize_for_domains("User wants the function; ipykernel 7.3 is the backend")
    assert "ipykernel" not in out.lower()
    assert "User wants the function" in out


def test_repl_strip_s2_removes_lib_versions():
    out = sanitize_for_domains("Goal: refactor CSV parsing. Versions: numpy 2.5.1, pandas 2.3")
    assert "numpy 2.5.1" not in out.lower()
    assert "pandas 2.3" not in out.lower()
    assert "refactor CSV parsing" in out


def test_repl_strip_s3_removes_repl_python_kernel():
    out = sanitize_for_domains("The active REPL Python kernel 5.5.1 is ready")
    assert "REPL Python" not in out
    assert "kernel 5.5.1" not in out


def test_repl_strip_s4_preserves_domain():
    out = sanitize_for_domains("User asked X; repo file Y is blocking Z")
    assert "User asked X" in out
    assert "repo file Y" in out
    assert "blocking Z" in out


def test_repl_strip_s5_cap_enforced():
    long = "domain content " * 500
    out = sanitize_for_domains(long)
    assert len(out) <= 2000


def test_repl_strip_s6_empty():
    assert sanitize_for_domains("") == ""
    assert sanitize_for_domains("REPL Python kernel 7.3 ipykernel numpy 2.5.1") == ""


def test_repl_strip_s7_prompt_does_not_invite_tooling():
    """The sub-LLM prompt MUST NOT invite the agent to narrate runtime state."""
    p = build_prompt(context_general="", turn_meta={"lang": "python", "turn": 1}, locale="en-us")
    assert "tooling and runtime" not in p
    assert "REPL language" not in p
