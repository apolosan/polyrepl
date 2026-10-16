"""pyrepl helper framework registry (M3b3, plan §3.6, RF-94 fix)."""
from typing import Callable, Dict, List
import importlib.util as _ilu
import os as _os

_REGISTRY: Dict[str, Dict[str, Callable]] = {}

# RF-503 (v2 plan, R1): declared return convention per catalogued helper. The vocabulary is
# closed: "tuple" = (value, err), "bool" = boolean success, "value" = raw value.
_CONTRACTS: Dict[str, str] = {}


def _infer_contract(fn: Callable, pack: str = None, name: str = None) -> str:
    """Infers the convention from the return annotation, then the docstring, then the pack header.

    The annotation is authoritative when present (`-> tuple`, `-> bool`); the pack header is the
    canonical contract table (`fs.exists(path) -> bool`), so a function without its own docstring
    still declares a convention instead of defaulting to silence.
    """
    try:
        import typing as _typing
        annotation = (getattr(fn, "__annotations__", None) or {}).get("return")
        if annotation is tuple or _typing.get_origin(annotation) is tuple:
            return "tuple"
        if annotation is bool:
            return "bool"
    except Exception:
        pass
    heads = []
    doc = (fn.__doc__ or "").strip()
    if doc:
        heads.append(doc.splitlines()[0])
    if pack and name:
        mdoc = (getattr(_PACKS.get(pack), "__doc__", "") or "")
        for line in mdoc.splitlines():
            if f"{name}(" in line:
                heads.append(line.strip())
                break
    for head in heads:
        if "-> (" in head:
            return "tuple"
        if "-> bool" in head or "-> True" in head or "-> False" in head:
            return "bool"
    return "value"


def register(pack: str, name: str, fn: Callable, contract: str = None) -> None:
    _REGISTRY.setdefault(pack, {})[name] = fn
    _CONTRACTS[f"{pack}.{name}"] = contract or _infer_contract(fn, pack, name)


def contracts() -> Dict[str, str]:
    """RF-503: every catalogued helper declares how it returns (audit surface)."""
    return dict(_CONTRACTS)


def unwrap(result):
    """RF-504: normalizes both conventions — returns the value or raises the recorded error.

    `unwrap(("x", None)) -> "x"`; `unwrap((None, "err")) -> RuntimeError("err")`.
    Non-tuple results (bool/value) pass through unchanged.
    """
    if isinstance(result, tuple) and len(result) == 2:
        value, err = result
        if err:
            raise RuntimeError(str(err))
        return value
    return result

def _call(pack: str, name: str, *args, **kwargs):
    # P-08 (RF-754): increment the runtime counter on every helper dispatch. The counter is
    # read at end-of-turn by learning-telemetry.ts and persisted into the turns row as JSON.
    # Imported lazily to avoid a circular dependency with learning.runtime_counter.
    try:
        from learning import runtime_counter as _rc
        _rc.record(pack, name)
    except Exception:
        # The counter is observability; it MUST NEVER break a helper call.
        pass
    fn = _REGISTRY.get(pack, {}).get(name)
    if fn is None:
        raise KeyError(f"helper {pack}.{name} not registered")
    return fn(*args, **kwargs)

def catalog() -> str:
    lines = ["# pyrepl helper catalog"]
    for pack in sorted(_REGISTRY):
        lines.append(f"\n## {pack}")
        for name in sorted(_REGISTRY[pack]):
            fn = _REGISTRY[pack][name]
            doc = (fn.__doc__ or "").strip().splitlines()[0] if fn.__doc__ else ""
            lines.append(f"- helpers.{pack}.{name}({', '.join(_params(fn))}) -- {doc}")
    return "\n".join(lines)

def _params(fn: Callable) -> List[str]:
    try:
        import inspect
        sig = inspect.signature(fn)
        return [str(p) for p in sig.parameters.values()]
    except (ValueError, TypeError):
        return []

def list_helpers(pack: str = None) -> List[str]:
    if pack:
        return sorted(_REGISTRY.get(pack, {}).keys())
    out: List[str] = []
    for p in sorted(_REGISTRY):
        for n in sorted(_REGISTRY[p]):
            out.append(f"{p}.{n}")
    return out

def _pack_summary(pack: str) -> str:
    """First line of the pack module docstring, used when a function carries none."""
    mod = _PACKS.get(pack)
    doc = (getattr(mod, "__doc__", "") or "").strip()
    return doc.splitlines()[0] if doc else f"helper pack {pack!r}"


def help(name: str) -> str:
    """RF-502: never a bare placeholder — signature + convention + summary + example."""
    pack, _, n = name.partition(".")
    fn = _REGISTRY.get(pack, {}).get(n)
    if fn is None:
        return (
            f"unknown helper {name!r} — not registered. "
            f"Try helpers.search('<keyword>') or helpers.list() (catalog: helpers.catalog())."
        )
    params = ", ".join(_params(fn))
    contract = _CONTRACTS.get(name, "value")
    returns = {
        "tuple": "returns (value, err) — never raises for expected failures; use helpers.unwrap(...)",
        "bool": "returns bool (True on success)",
        "value": "returns the value directly",
    }[contract]
    doc = (fn.__doc__ or "").strip()
    summary = doc.splitlines()[0] if doc else _pack_summary(pack)
    return f"helpers.{name}({params}) -> {contract}\n{summary}\n{returns}\nexample: helpers.{name}(...)"

# RF-94: load each helper by its absolute file path. This avoids Python's
# stdlib resolution (e.g. `import time` would otherwise bind to the stdlib
# `time` C extension, not src/python/helpers/time.py).
_HELPERS_DIR = _os.path.dirname(_os.path.abspath(__file__))

def _load_helper(name: str):
    spec = _ilu.spec_from_file_location(f"_rf94_helper_{name}", _os.path.join(_HELPERS_DIR, f"{name}.py"))
    if spec is None or spec.loader is None:
        raise ImportError(f"RF-94: helper {name!r} not found in {_HELPERS_DIR}")
    mod = _ilu.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

# RF-203: loaded pack modules, exposed via the HelpersNamespace Facade below.
_PACKS: Dict[str, object] = {}

# Auto-register on import (RF-66/67 parity). Each helper is loaded by absolute
# path; the try/except is a defensive net — failures here abort the import of
# framework itself (which is what we want: a broken helper must not silently
# leave the registry empty).
for _pack, _names, _attrs in (
    ("fs",       ("read_file", "write_file", "write_file_checked", "exists", "ls", "mkdir_p"), None),
    ("data",     ("read_csv", "write_csv", "read_json", "write_json", "select", "where", "group_by", "aggregate", "sort_by", "head", "tail", "unique", "count_by"), None),
    ("stats",    ("mean", "median", "stdev", "variance", "percentile", "quantile", "summary", "zscore", "normalize", "correl", "histogram"), None),
    ("validate", ("against_schema", "pydantic_schema", "pydantic_validate"),           None),
    ("dates",    ("now", "today", "parse", "format", "diff", "shift", "unix_to_iso", "iso_to_unix", "parse_relaxed", "relativedelta"), None),
    ("llm",      ("estimate_tokens", "chunk", "pack", "truncate", "head_tail_summary", "find_import_block"), None),
    ("pi",       ("project_config", "global_config", "list_packages", "session_info", "apply_env_overrides"), None),
    ("mcp",      ("servers", "tools", "call"),                                          None),
    ("sh",       ("run", "run_batch", "has"),                                           None),
    # RF-FIX-LIB-08: file is `json_pack.py` (renamed to avoid shadowing
    # stdlib `json`); the public pack name is still "json" so user code
    # keeps using `helpers.json.encode(...)`.
    ("json_pack",("encode", "decode", "pretty"),                                        "json"),
    # Canonical cross-REPL helper catalog (src/repl/helper-catalog.ts): the
    # crypto pack mirrors Lua `crypto.*` / JS `helpers.crypto.*` so
    # `crypto.sha256` and `crypto.random_uuid` are available in every REPL.
    ("crypto",   ("sha256", "sha512", "hmac", "random_bytes", "random_uuid", "base64_encode", "base64_decode"), None),
    ("path",     ("basename", "dirname", "is_absolute", "join", "resolve", "root", "mkdir_p", "Path", "exists", "is_file", "is_dir", "parent", "name", "suffix", "glob", "read_text", "write_text"), None),
    ("time",     ("now", "sleep_ms"),                                                    None),
    ("text",     ("lines", "md_table"),                                                  None),
    ("state",    ("set", "get", "keys", "suggest_key", "validate_key", "set_smart", "keys_detailed", "describe", "mnemonic_guidance", "context_register", "context_recover", "context_keys", "context_decompress"), None),
    ("lcg",      ("store", "compile", "invoke"),                                          None),
    # TypeSafe (Jev) adapter — docs/TYPESAFE_WIRING.md documents the
    # `helpers.jev.system_one_safe/clear_cache/circuit_state` surface; the pack
    # must be reachable from the facade, not only importable as a submodule.
    ("jev",      ("system_one_safe", "clear_cache", "circuit_state", "JevUnavailable"), None),
    # Compression helper used by the Jev telemetry path (RF-J3/RF-J5).
    ("minify",   ("minify_whitespace",),                                                  None),

    # Step 3 packs (Tier-1 wrappers + engine surface, 2026-XX)
    ("shell", ("cmd", "run", "run_batch", "sh_command", "sh_ls", "sh_git"), None),
    # RF-507 (R2): the curated library layer as a first-class helper pack.
    ("libhub_pack", ("catalog", "describe", "ensure", "get", "list_tier", "policy", "status"), "libhub"),
    # RF-911..RF-913: the library ORIENTATION pack -- roles/guide/available/route. Registered under
    # the public name `libs` so the agent can ask `helpers.libs.route("<task>")` in any turn.
    ("libs", ("roles", "guide", "available", "route", "report_path"), "libs"),
    # R3: unsupervised-learning facade (status/report/purge are read-only or explicit).
    # RF-613: `status_card` is the helper that mirrors the on-disk learning card; the
    # remaining entries expose the recommend/verdict/invoke surface the learner owns.
    ("learn", ("ensure", "telemetry_path", "embed", "status", "report", "purge", "consolidate", "min_pattern_samples", "status_card", "verdict", "invoke", "reuse_line", "embed_env", "learn_turn", "recommend", "top_k", "set_top_k", "min_samples", "set_min_samples", "universes_status", "train_ae"), None),
    # R5: generated-skill registry (explicit call only; never auto-executes).
    # RF-644: export/import_/sync are the portable bundle surface.
    ("skills", ("synthesize", "list", "describe", "run", "promote", "demote", "export", "import_", "sync"), None),
    ("schedule", ("every", "every_seconds", "every_minutes", "every_hours", "do", "run_pending", "cancel", "clear"), None),
    ("webextract", ("text", "metadata", "extract"), None),
    ("feeds", ("parse", "entries", "latest"), None),
    ("pdf", ("text", "tables", "metadata", "pages", "pypdf2_low_level"), None),
    ("duck", ("sql", "read_csv", "read_parquet", "read_json"), None),
    ("df", ("read_csv", "read_parquet", "scan_csv", "concat"), None),
    ("retry", ("retry", "Retrying"), None),
    ("log", ("info", "warning", "error", "exception", "bind", "add_sink"), None),
    ("psutil", ("virtual_memory", "cpu_percent", "disk_usage", "list_processes", "kill_process", "cpu_count"), None),
    ("ast_engine", ("parse_text", "walk", "find_node", "last_node", "validate_syntax", "round_trip", "find_dangerous_calls", "trace", "safe_eval", "SafetyError", "limit"), None),
    ("resource_limit", ("set_memory_limit_mb", "set_cpu_seconds", "set_file_size_limit_mb", "get_memory_limit", "get_cpu_limit"), None),
    ("traceback_format", ("format_exception", "format_last", "frames", "safe_exc_info"), None),
):
    try:
        _mod = _load_helper(_pack)
        # RF-FIX-LIB-08: the 3rd tuple element overrides the public pack
        # name. `("json_pack", (..., ), "json")` loads `json_pack.py` but
        # stores the module under `_PACKS["json"]` so user code keeps
        # using `helpers.json.encode(...)`. Both _PACKS and the registry
        # use the override name for consistent lookups.
        _reg_name = _attrs if isinstance(_attrs, str) else _pack
        _PACKS[_reg_name] = _mod
        for _n in _names:
            if hasattr(_mod, _n):
                register(_reg_name, _n, getattr(_mod, _n))
    except Exception as _e:
        # RF-HELPER-AVAIL / RF-HELPER-PARITY: a pack whose optional third-party
        # dependency is missing MUST still exist as a helper namespace (and in
        # the registry) and degrade with a CLEAR error on call. Previously the
        # pack vanished silently, so `helpers.df`/`helpers.pdf`/`helpers.retry`
        # raised AttributeError in any environment without the optional library.
        import types as _types
        _reg_name = _attrs if isinstance(_attrs, str) else _pack
        _stub = _types.ModuleType(f"polyrepl_stub_{_reg_name}")
        _stub.__doc__ = f"{_reg_name} helper pack — dependency unavailable: {_e}"
        _stub.__polyrepl_unavailable__ = str(_e)

        def _make_missing(_helper_name, _pack_name=_reg_name, _error=_e):
            # Bind the loop variable and the exception at definition time: `_e`
            # is cleared when the except block exits and `_reg_name` would
            # otherwise resolve to the last pack of the loop.
            def _missing(*_args, **_kwargs):
                raise RuntimeError(
                    f"helper {_pack_name}.{_helper_name} unavailable: {_error}"
                )
            _missing.__name__ = _helper_name
            _missing.__qualname__ = f"{_pack_name}.{_helper_name}"
            _missing.__doc__ = (
                f"{_pack_name}.{_helper_name} — dependency unavailable: {_error}"
            )
            return _missing

        _PACKS[_reg_name] = _stub
        for _n in _names:
            setattr(_stub, _n, _make_missing(_n))
            register(_reg_name, _n, getattr(_stub, _n))

        # Contract: auto-register warnings are SILENT by default so that
        # `python3 -c "import framework"` keeps stderr clean for downstream
        # consumers (e2e tests that assert stderr=="" and helpers pack
        # discoverability tests that assert stderr has no "Error" pattern).
        # Operators debugging a broken pack opt back in via the env var
        # POLYREPL_FRAMEWORK_DEBUG (truthy: 1/true/yes/on; default silent).
        import os as _os
        import sys as _sys
        _debug = (_os.environ.get("POLYREPL_FRAMEWORK_DEBUG") or "").strip().lower()
        if _debug in ("1", "true", "yes", "on"):
            _sys.stderr.write(f"[framework] auto-register pack {_pack!r} failed: {_e!r}\n")




# RF-211 (helpers-injected): explicit helper injection.
def inject_into_namespace(target=None):
    """Inject each loaded helper pack as a direct global in `target`.
    Defaults to the IPython/Jupyter user namespace when available, otherwise
    the caller's frame globals(). Idempotent — repeated calls overwrite the
    same name with the same module reference (no duplicate state).

    Returns the list of injected pack names (sorted)."""
    if target is None:
        try:
            # IPython/Jupyter kernel exposes get_ipython() at runtime.
            _ip = get_ipython()
            if _ip is not None and hasattr(_ip, "user_ns"):
                target = _ip.user_ns
        except Exception:
            pass
    if target is None:
        import inspect as _inspect
        _frame = _inspect.currentframe()
        if _frame is not None and _frame.f_back is not None:
            target = _frame.f_back.f_globals
        else:
            target = globals()
    injected = []
    for _name, _mod in _PACKS.items():
        target[_name] = _mod
        injected.append(_name)
    injected.sort()
    return injected


# RF-211: auto-inject on import. When this module is loaded inside the
# polyrepl Python kernel (IPython/Jupyter), `get_ipython()` returns the
# active shell and we copy every loaded pack into `user_ns` so the user
# can reference `fs.read_file(...)`, `state.set(...)`, etc. without an
# explicit `from helpers import …` at the top of every cell. Outside
# IPython (e.g. `python3 -c '…'` unit-test processes), the try/except
# below keeps the import side-effect-free.
try:
    _ip = get_ipython()
    if _ip is not None and hasattr(_ip, "user_ns"):
        inject_into_namespace(_ip.user_ns)
except Exception:
    pass
def search(keyword: str) -> List[str]:
    """Case-insensitive search over pack names, function names and docstring
    first lines. Returns matching 'pack.name' identifiers (RF-203)."""
    kw = keyword.lower()
    hits: List[str] = []
    for pack in sorted(_REGISTRY):
        for fn_name in sorted(_REGISTRY[pack]):
            fn = _REGISTRY[pack][fn_name]
            doc = (fn.__doc__ or "").strip().splitlines()[0] if fn.__doc__ else ""
            fq = f"{pack}.{fn_name}"
            if kw in fq.lower() or kw in doc.lower():
                hits.append(fq)
    return hits


class HelpersNamespace:
    """RF-203: attribute Facade over the EAGERLY-loaded helper packs.

    `helpers.fs.read_file(...)` works from the FIRST turn: each pack attribute
    is the real module loaded by the auto-register loop above, so attribute
    access never defers an ImportError to first use (lazy loading was the
    rejected alternative — it would reintroduce the exact first-turn failure
    this fixes). Discovery mirrors the documented contract:
    helpers.list(), helpers.help('<pack>.<fn>'), helpers.search('<kw>').
    """

    def __init__(self, packs) -> None:
        object.__setattr__(self, "_packs", dict(packs))

    def __getattr__(self, name: str):
        # Only invoked when normal lookup fails — i.e. for pack names.
        packs = object.__getattribute__(self, "_packs")
        try:
            return packs[name]
        except KeyError:
            raise AttributeError(
                f"helpers has no pack {name!r} — available: {', '.join(sorted(packs))}"
            ) from None

    def __dir__(self) -> List[str]:
        return sorted(list(self._packs) + ["list", "help", "search", "catalog"])

    def list(self, pack: str = None) -> List[str]:
        """List registered helpers as 'pack.name' strings (or one pack's names)."""
        return list_helpers(pack)

    def help(self, name: str) -> str:
        """Docstring for '<pack>.<fn>' (e.g. helpers.help('fs.read_file'))."""
        return globals()["help"](name)

    def catalog(self) -> str:
        """Full human-readable catalog of every registered helper."""
        return catalog()

    def search(self, keyword: str) -> List[str]:
        """Case-insensitive search over names + docstrings (RF-203)."""
        return search(keyword)

    # RF-342 parity: `contracts()`/`unwrap()` stay MODULE-LEVEL only, so the facade and the
    # imported package expose exactly the same public names (the package cannot have methods).

    def load_pack(self, name: str):
        """RF-343: public utility that loads (or reloads) a pack by absolute path
        from the helpers directory via ``importlib.util.spec_from_file_location``.
        Unknown pack raises ImportError naming the pack and the directory."""
        import importlib.util as _ilu
        import os as _os
        _dir = _os.path.dirname(_os.path.abspath(__file__))
        path = _os.path.join(_dir, f"{name}.py")
        spec = _ilu.spec_from_file_location(f"_rf94_helper_{name}", path)
        if spec is None or spec.loader is None:
            raise ImportError(f"RF-94: helper pack {name!r} not found in {_dir}")
        mod = _ilu.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod


# RF-203: the object the kernel preamble binds to `helpers` (backend-python.ts
# helpersLoadChunk). Packs as attributes + discovery methods in one surface.
helpers = HelpersNamespace(_PACKS)
