"""RF-2011 / RNF-2006: Keras bootstrap for the v3 learner.

The host runtime ships torch (2.8.x) but NOT tensorflow, so Keras 3 must be pinned to the torch
backend BEFORE the first `import keras` — otherwise keras tries to infer a backend and raises
`ModuleNotFoundError: No module named 'tensorflow'` from `keras/src/tree/optree_impl.py`.

Every failure here is a DEGRADATION, never an exception: the learner reports
`degraded: keras_unavailable` and the polyrepl tool keeps working (RNF-2006).
"""
import os

DEFAULT_BACKEND = "torch"

_cache = {"tried": False, "module": None, "error": None}


def ensure_backend() -> None:
    """Pin KERAS_BACKEND before keras is imported (idempotent, never overrides an explicit value)."""
    os.environ.setdefault("KERAS_BACKEND", DEFAULT_BACKEND)


def load_keras():
    """Return the keras module, or None when unavailable. Never raises."""
    if not _cache["tried"]:
        ensure_backend()
        try:
            import keras  # noqa: PLC0415  (import must happen after ensure_backend)
            _cache["module"] = keras
        except Exception as exc:  # pragma: no cover - degraded environment
            _cache["module"] = None
            _cache["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            _cache["tried"] = True
    return _cache["module"]


def available() -> bool:
    return load_keras() is not None


def backend_name():
    """Resolved backend name (e.g. 'torch'), or None when keras is unavailable."""
    keras = load_keras()
    if keras is None:
        return None
    try:
        return str(keras.backend.backend())
    except Exception:
        return os.environ.get("KERAS_BACKEND") or DEFAULT_BACKEND


def degraded_reason():
    """None when healthy, else a short machine-readable reason (RNF-2006)."""
    if available():
        return None
    return _cache["error"] or "keras_unavailable"


def reset_cache_for_tests() -> None:
    _cache.update({"tried": False, "module": None, "error": None})
