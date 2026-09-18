"""src/python/helpers/jev.py — Adapter over typesafe_sdk with circuit-breaker + cache.

Public API (façade):
  - system_one(state, questions)              → raw SDK response OR raises SDK exception
  - system_one_safe(state, questions)          → response OR raises JevUnavailable (catch-all)
  - JevUnavailable                            → subclass of RuntimeError; never exposes SDK internals
  - clear_cache()                             → reset cache (for tests + manual invalidation)
  - circuit_state()                           → diagnostic dict { failures, open_until, open }

Design patterns (D6):
  - Adapter   : wrap typesafe_sdk with our config + circuit-breaker + cache
  - Decorator : (planned for Passo 0.3) redact state before send
  - Memento   : (planned for Passo 0.3+0.4) load env + credential-store at boot

Security posture:
  - API key resolved first from env, then from helpers.credentials_store.
  - All SDK errors are caught and re-raised as JevUnavailable (no SDK type leaks).
  - Circuit-breaker opens after 3 consecutive failures; reopens in 30s.
  - Cache bounded at _CACHE_MAX entries (FIFO eviction).

References:
  - Plan:  docs/TYPESAFE_USE_CASES_DEV_PLAN.md §6 Passo 0.2
  - Audit: docs/TYPESAFE_USE_CASES_AUDIT_V1.md
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from typing import Any, Optional

LOG = logging.getLogger("helpers.jev")
JOURNAL_PATH_ENV = "POLYREPL_JEV_JOURNAL_PATH"


def _install_journal_handler_once() -> None:
    """Passo 4.2 (Plan §6): pipe structured jev_call records into .agent/events.log.

    Idempotent. Only installs the handler if POLYREPL_JEV_JOURNAL_PATH is set and no
    journal handler is attached yet. Never raises (telemetry must never break the call).
    """
    import os as _os
    journal_path = _os.environ.get(JOURNAL_PATH_ENV)
    if not journal_path:
        # Auto-detect: use the first existing .agent/events.log up the cwd tree
        cwd = _os.environ.get("POLYREPL_PROJECT_ROOT") or _os.getcwd()
        for _ in range(5):  # walk up at most 5 levels
            candidate = _os.path.join(cwd, ".agent", "events.log")
            if _os.path.exists(candidate):
                journal_path = candidate
                break
            parent = _os.path.dirname(cwd)
            if parent == cwd:
                break
            cwd = parent
        if not journal_path:
            return  # silent — telemetry is best-effort
    for h in LOG.handlers:
        if getattr(h, "_jev_journal", False):
            return  # already installed
    try:
        from logging import Handler

        class _JournalHandler(Handler):
            def __init__(self, path: str):
                super().__init__()
                self._path = path
                self._jev_journal = True

            def emit(self, record):
                try:
                    msg = self.format(record)
                    # Parse the jev_call log message: "jev_call uc_id=system_one latency_ms=N input_tokens=N cache_hit=false"
                    entry = {"event": "jev_call", "ts": _os.environ.get("POLYREPL_JEV_TS") or "", "raw": msg}
                    import json as _json
                    with open(self._path, "a", encoding="utf-8") as f:
                        f.write(_json.dumps(entry, ensure_ascii=False) + "\n")
                except Exception:
                    pass  # telemetry must never break the call

        LOG.addHandler(_JournalHandler(journal_path))
        LOG.setLevel(logging.INFO)
    except Exception:
        pass  # install failure is silent — telemetry is best-effort

# Configuration via env vars
API_KEY_ENV = "TYPESAFE_API_KEY"
BASE_URL_ENV = "POLYREPL_JEV_BASE_URL"
DEFAULT_BASE_URL = "https://api.typesafe.ai"

# Cache: dict sha256-prefix → response
_cache: "dict[str, Any]" = {}
_CACHE_MAX = 256

# Circuit-breaker state
_failure_streak: int = 0
_circuit_open_until: float = 0.0
CB_THRESHOLD = 3        # failures in a row before opening
CB_COOLDOWN = 30.0      # seconds to keep circuit open

# Pin (Passo 0.5): typesafe-sdk >=0.6.0,<0.7 — breaking change in 0.6.0 was Score.criteria as ordered list
EXPECTED_SDK_VERSION_RANGE = ">=0.6.0,<0.7"

# Passo 4.2: per-call latency timing (monotonic, immune to wall-clock jumps).
import time as _time_mod
_t0 = 0.0


def _estimate_tokens(payload: Any) -> int:
    """Cheap token estimator (1 token ≈ 4 chars of payload). Adequate for telemetry."""
    try:
        s = payload if isinstance(payload, str) else str(payload)
        return max(1, len(s) // 4)
    except Exception:
        return 0


class JevUnavailable(RuntimeError):
    """Raised when Jev cannot be called: missing key, circuit open, timeout, etc.

    Callers (e.g. helpers/jev_redact in Passo 0.3 + reflection.ts in Fase 2) catch
    this and fall back to heuristic / degraded behavior. The SDK's own exception
    types are NEVER propagated (info-leak protection).
    """


def _cred_key() -> Optional[str]:
    """Resolve the API key: env first, then helpers.credentials_store."""
    v = os.environ.get(API_KEY_ENV)
    if v:
        return v
    try:
        from helpers import credentials_store as _cs
        return _cs.get_key()
    except Exception:
        return None


def _cache_key(state: Any, questions: Any) -> str:
    """Stable hash of (state, questions) — first 16 hex chars of sha256."""
    payload = json.dumps({"s": state, "q": questions}, sort_keys=True, default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _circuit_open() -> bool:
    return time.time() < _circuit_open_until


def _trip_circuit() -> None:
    """Increment failure streak; open circuit if threshold reached."""
    global _failure_streak, _circuit_open_until
    _failure_streak += 1
    if _failure_streak >= CB_THRESHOLD:
        _circuit_open_until = time.time() + CB_COOLDOWN
        LOG.warning(
            "circuit-breaker OPEN for %.0fs after %d consecutive failures",
            CB_COOLDOWN, _failure_streak,
        )


def _reset_circuit() -> None:
    global _failure_streak, _circuit_open_until
    _failure_streak = 0
    _circuit_open_until = 0.0


def _evict_cache_if_full() -> None:
    """Evict oldest entry (FIFO) when cache is at capacity."""
    if len(_cache) >= _CACHE_MAX:
        try:
            oldest = next(iter(_cache))
            del _cache[oldest]
        except StopIteration:
            pass


def system_one_safe(state: Any, questions: Any) -> Any:
    # Passo 4.2: latency start — referenced by the telemetry emit just before return.
    global _t0
    _t0 = _time_mod.monotonic()
    """Call Jev safely. Returns response on success; raises JevUnavailable otherwise.

    Flow:
      1. If circuit-breaker open → JevUnavailable("circuit-breaker open")
      2. If API key missing (env + cred store) → JevUnavailable("missing TYPESAFE_API_KEY")
      3. If (state, questions) in cache → return cached response
      4. Lazy-import typesafe_sdk; construct client with current base_url
      5. Call client.system_one(state, questions)
      6. On success: cache + reset circuit-breaker + return
      7. On failure: trip circuit-breaker (5xx) → JevUnavailable
    """
    if _circuit_open():
        raise JevUnavailable("circuit-breaker open")

    key = _cred_key()
    if not key:
        raise JevUnavailable(f"missing {API_KEY_ENV}")

    ckey = _cache_key(state, questions)
    if ckey in _cache:
        LOG.debug("jev cache hit: %s", ckey)
        return _cache[ckey]

    # Lazy import: avoid hard dep on typesafe_sdk (lets tests run without it)
    try:
        from typesafe_sdk import (
            TypeSafeClient,
            TypeSafeAPIError,
            TypeSafeAPIConnectionError,
            TypeSafeAPITimeoutError,
        )
    except ImportError as e:
        raise JevUnavailable(f"typesafe_sdk not installed: {e}")

    base_url = os.environ.get(BASE_URL_ENV, DEFAULT_BASE_URL)

    # Passo 0.4 (Plan + audit F-G02): redact PII / credentials from state before send.
    # Fail-closed: redact_state raises RedactionError → wrapped as JevUnavailable.
    try:
        from helpers import jev_redact as _redact
        state = _redact.redact_state(state)
    except ImportError:
        pass  # redact module missing — degraded mode (no redaction), still fail-open at SDK
    except Exception as e:
        raise JevUnavailable(f"redaction failed: {e}") from e

    try:
        client = TypeSafeClient(api_key=key, base_url=base_url)
        resp = client.system_one(state=state, questions=questions)
    except (TypeSafeAPIConnectionError, TypeSafeAPITimeoutError) as e:
        _trip_circuit()
        raise JevUnavailable(f"call failed: {type(e).__name__}: {e}") from e
    except TypeSafeAPIError as e:
        # 5xx → trip circuit; 4xx → don't trip (user error, transient config issue)
        status = getattr(e, "status", 0)
        if isinstance(status, int) and 500 <= status < 600:
            _trip_circuit()
        raise JevUnavailable(f"api error (status={status}): {e}") from e
    except Exception as e:  # noqa: BLE001 — fail-closed catch-all
        _trip_circuit()
        raise JevUnavailable(f"unexpected error: {type(e).__name__}: {e}") from e

    _reset_circuit()
    _evict_cache_if_full()
    _cache[ckey] = resp

    # Passo 4.2 (Plan §6): one structured telemetry emit per Jev call. METADATA ONLY —
    # never log the state body (per `src/rlm/redact.ts` posture for sub-LLM output).
    try:
        latency_ms = int((_time_mod.monotonic() - _t0) * 1000)
        input_tokens = _estimate_tokens(state) + _estimate_tokens(questions)
        LOG.info(
            "jev_call uc_id=system_one latency_ms=%d input_tokens=%d cache_hit=false",
            latency_ms,
            input_tokens,
        )
    except Exception:
        pass  # telemetry must never break the call

    return resp


def clear_cache() -> None:
    """Reset in-memory cache (test helper)."""
    _cache.clear()
    _reset_circuit()


def circuit_state() -> dict:
    """Diagnostic snapshot of circuit-breaker state (for journal.ts telemetry)."""
    return {
        "failures": _failure_streak,
        "open_until": _circuit_open_until,
        "open": _circuit_open(),
        "cache_size": len(_cache),
    }

# ---------------------------------------------------------------------------
# Lazy re-export of typesafe_sdk primitives (PEP 562 module __getattr__).
#
# Consumers (helpers/jev_ranker.py and future helpers/jev_*) write `jev.Score(...)`,
# `jev.Choice(...)`, `jev.Noul(...)` without importing typesafe_sdk directly. The
# hard dependency stays lazy: when the SDK is absent, only attribute access fails.
#
# Added for Plan Passo 1.1 (F.1 pre-router) after the AttributeError
# "module 'helpers.jev' has no attribute 'Score'" during verification.
# ---------------------------------------------------------------------------
_SDK_REEXPORTS = frozenset({
    # Question primitives
    "Score", "Choice", "Noul", "Question", "Questions",
    # Answer types
    "ScoreAnswer", "ChoiceAnswer", "NoulAnswer", "SystemOneResponse",
    "NoulCriteria", "Usage", "JSONValue", "JSONContent", "constants",
    # Client + models
    "TypeSafeClient", "AsyncTypeSafeClient",
    "Models", "AsyncModels", "ScoreModel", "ChoiceModel", "NoulModel",
    "QuestionModel", "ModelMetadata", "ListModelsResponse", "RetryPolicy",
    # Errors
    "TypeSafeError", "TypeSafeAPIError", "TypeSafeAPIConnectionError",
    "TypeSafeAPITimeoutError", "TypeSafeAuthenticationError",
    "TypeSafeRateLimitError", "TypeSafeBadRequestError", "TypeSafeNotFoundError",
    "TypeSafePermissionDeniedError", "TypeSafeInternalServerError",
    "TypeSafeUnprocessableEntityError", "TypeSafeAPIResponseValidationError",
})


def __getattr__(name: str) -> Any:
    """PEP 562 hook: resolve SDK primitive/error names lazily from typesafe_sdk."""
    if name in _SDK_REEXPORTS:
        try:
            import typesafe_sdk
        except ImportError as e:  # pragma: no cover - depends on environment
            raise AttributeError(f"typesafe_sdk not installed: {e}") from e
        try:
            return getattr(typesafe_sdk, name)
        except AttributeError as e:
            raise AttributeError(f"typesafe_sdk has no attribute {name!r}") from e
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
