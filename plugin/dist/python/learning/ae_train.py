"""RF-AE-KERAS-*: the ONE, COMPLETE, VERIFIABLE offline training of the v3 Keras auto-encoder.

WHY THIS MODULE EXISTS (user instruction 2026-09-26): training an auto-encoder is slow and
CPU-hungry, so it must happen EXACTLY ONCE per project — offline, explicitly, with provenance —
and the runtime must only ever run INFERENCE. Before this module the runtime bootstrapped the
model on first use (`encode_with_bootstrap(allow_train=True)`), which (a) trained inside a polyrepl
turn, (b) could never finish inside the host's synchronous budget and therefore (c) retrained, and
was killed, on EVERY turn.

CONTRACT
  * `train_once()` is the only training path; it is idempotent (refuses to retrain a healthy
    artifact unless `force=True`), atomic, self-describing and POST-SAVE VERIFIED.
  * The training corpus is the project's real turns (telemetry -> embed fingerprints) padded with
    the seeded synthetic bootstrap vectors.
  * CLI: `python3 -m learning.ae_train --project-root <root> [--epochs N] [--samples N] [--seed N]
    [--in-dim N] [--hidden-dim N] [--latent-dim N] [--force] [--json]` — one JSON line, exit
    0 for ok/already_trained and 1 otherwise; it never raises.

This module is a LEAF: the runtime pipeline never imports it (RNF-AE-KERAS-COUPLING).
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone

from . import config as CFG
from . import embed as EM
from . import journal as JN
from . import keras_ae as KA
from . import telemetry as TLM

DEFAULT_EPOCHS = 25
DEFAULT_SAMPLES = 96
VERIFY_TOL = 1e-5
PROBE_VALUE = 0.25
VAL_FRACTION = 0.2
METRIC_ROWS = 8


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _to_int(value, default=None):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _keras_version() -> str:
    try:
        import keras  # noqa: PLC0415 - already imported by kkeras at this point

        return str(getattr(keras, "__version__", "unknown"))
    except Exception:
        return "unknown"


def corpus_vectors(project_root, limit, in_dim):
    """(vectors, n) — the most recent `limit` turn fingerprints, as 1024-dim records (RF-AE-KERAS-CORPUS)."""
    rows = TLM.read_all(CFG.jsonl_path(project_root))
    limit = max(0, int(limit or 0))
    selected = rows[-limit:] if limit else []
    out = []
    for rec in selected:
        try:
            vec = [float(x) for x in EM.embed(rec, project_root)]
        except Exception:
            continue
        if len(vec) != in_dim:
            vec = (vec + [0.0] * in_dim)[:in_dim]
        out.append(vec)
    return out, len(out)


def _write_sidecar(path: str, provenance: dict) -> None:
    """RF-AE-KERAS-ATOMIC: sidecar replaced atomically, 0600, never partially readable."""
    tmp = path + ".json.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(provenance, fh, indent=2, sort_keys=True)
        os.replace(tmp, path + ".json")
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
    try:
        os.chmod(path + ".json", 0o600)
    except OSError:
        pass


def _finish(out: dict, started: float, journal: bool = False) -> dict:
    out["ms"] = round((time.perf_counter() - started) * 1000.0, 1)
    if journal:
        try:
            JN.append_event(out.get("root") or ".", "ae_trained", outcome=str(out.get("status")),
                            epochs="%s" % ((out.get("provenance") or {}).get("epochs")),
                            samples="%s" % ((out.get("provenance") or {}).get("samples")),
                            corpus=str((out.get("provenance") or {}).get("corpus")),
                            ms="%d" % int(out["ms"]))
        except Exception:
            pass
    out.pop("root", None)
    return out


def train_once(project_root, *, epochs=None, samples=None, seed=None, force=False,
               in_dim=None, hidden_dim=None, latent_dim=None, val_fraction=VAL_FRACTION) -> dict:
    """Train the v3 auto-encoder ONCE. Never raises; every outcome is machine-readable."""
    started = time.perf_counter()
    root = os.path.abspath(project_root or os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd())
    out = {"ok": False, "status": "failed", "verified": False, "reason": None, "path": None,
           "provenance": None, "ms": 0.0, "root": root}
    try:
        cfg = CFG.read(root)
        in_dim = _to_int(in_dim, None) or int(cfg.get("embed_dim", KA.IN_DIM))
        latent_dim = _to_int(latent_dim, None) or int(cfg.get("latent_dim", KA.LATENT_DIM))
        hidden_dim = _to_int(hidden_dim, None) or int(cfg.get("ae_hidden_dim", KA.HIDDEN_DIM))
        epochs = max(1, _to_int(epochs, None) or int(cfg.get("ae_epochs", DEFAULT_EPOCHS)))
        samples = max(1, _to_int(samples, None) or DEFAULT_SAMPLES)
        seed = _to_int(seed, None)
        seed = 0 if seed is None else int(seed)
        path = KA.artifact_path(root)
        out["path"] = path

        # (1) IDEMPOTENCE (RF-AE-KERAS-IDEMPOTENT): a healthy artifact of the requested architecture
        #     is reused; retraining requires an explicit force.
        if not force:
            sidecar = KA.read_provenance(root)
            ae, _info = KA.load_for_inference(root)
            same_arch = all(_to_int(sidecar.get(key), -1) == want for key, want in
                            (("in_dim", in_dim), ("latent_dim", latent_dim), ("hidden_dim", hidden_dim)))
            if ae is not None and same_arch:
                out.update({"ok": True, "status": "already_trained", "verified": True,
                            "provenance": sidecar, "reason": None})
                return _finish(out, started)

        # (2) Keras is the mandatory backbone (RF-2011); its absence is a degradation, not a crash.
        if KA.kkeras.load_keras() is None:
            out["reason"] = "keras_unavailable"
            return _finish(out, started, journal=False)

        # (3) corpus: real turns first, seeded synthetic padding to reach `samples`.
        corpus, n_corpus = corpus_vectors(root, samples, in_dim)
        rows = list(corpus)
        if len(rows) < samples:
            rows.extend(KA.bootstrap_vectors(n=samples - len(rows), in_dim=in_dim, seed=seed))
        corpus_label = ("synthetic" if n_corpus == 0 else
                        ("corpus" if n_corpus >= samples else "corpus+synthetic"))

        n_val = 0
        if len(rows) >= 2 and float(val_fraction) > 0:
            n_val = max(1, int(len(rows) * float(val_fraction)))
            if len(rows) - n_val < 1:
                n_val = 0
        train_rows = rows[:len(rows) - n_val] if n_val else rows
        val_rows = rows[len(rows) - n_val:] if n_val else []

        ae = KA.KerasAE(in_dim=in_dim, latent_dim=latent_dim, hidden_dim=hidden_dim,
                        seed=seed, epochs=epochs)
        hist = ae.train(train_rows)
        if hist.get("degraded"):
            out["reason"] = str(hist["degraded"])
            return _finish(out, started, journal=False)

        # (4) atomic persistence. The sidecar is written BEFORE the verification reload: it is what
        #     tells the loader the architecture of the file it just received (RF-AE-KERAS-VERIFY).
        ae.save_atomic(path)

        provenance = {
            "schema": KA.SCHEMA_VERSION,
            "in_dim": in_dim, "latent_dim": latent_dim, "hidden_dim": hidden_dim,
            "seed": seed, "epochs": epochs, "lr": ae.lr,
            "n_train": len(train_rows), "n_val": len(val_rows), "samples": len(rows),
            "val_mse": KA.reconstruction_mse(ae, val_rows[:METRIC_ROWS]) if val_rows else None,
            "recon_mse": KA.reconstruction_mse(ae, (val_rows or train_rows)[:METRIC_ROWS]),
            "train_loss": hist.get("loss"),
            "corpus": corpus_label, "n_corpus": n_corpus,
            "trained_at": _now_iso(), "keras": _keras_version(),
            "backend": KA.kkeras.backend_name(), "fingerprint": KA.fingerprint(path),
        }
        _write_sidecar(path, provenance)

        # (5) POST-SAVE VERIFICATION: reload the PAIR and require the same latent (RF-AE-KERAS-VERIFY).
        probe = [PROBE_VALUE] * in_dim
        in_memory = ae.encode(probe)
        reloaded = KA._reload_for_verification(path)
        verified = False
        if reloaded is not None:
            try:
                again = reloaded.encode(probe)
                verified = (len(again) == len(in_memory)
                            and all(abs(a - b) <= VERIFY_TOL for a, b in zip(in_memory, again)))
            except Exception:
                verified = False
        out.update({"verified": bool(verified), "provenance": provenance,
                    "ok": bool(verified), "status": "ok" if verified else "failed",
                    "reason": None if verified else "post_save_verification_failed"})
        return _finish(out, started, journal=True)
    except Exception as exc:                                   # pragma: no cover - defensive
        out["reason"] = "%s: %s" % (type(exc).__name__, str(exc)[:120])
        return _finish(out, started, journal=False)


# ============================================================================
# CLI (RF-AE-KERAS-CLI): ONE process invocation, ONE JSON line, never raises.
# ============================================================================
_INT_FLAGS = ("epochs", "samples", "seed", "in_dim", "hidden_dim", "latent_dim")
_ARG_NAMES = {"--epochs": "epochs", "--samples": "samples", "--seed": "seed",
              "--in-dim": "in_dim", "--hidden-dim": "hidden_dim", "--latent-dim": "latent_dim",
              "--project-root": "project_root"}


def _argv(argv):
    opts = {"project_root": None, "force": False, "json": False}
    index = 0
    while index < len(argv):
        token = argv[index]
        if token == "--force":
            opts["force"] = True
        elif token == "--json":
            opts["json"] = True
        elif token in _ARG_NAMES and index + 1 < len(argv):
            index += 1
            opts[_ARG_NAMES[token]] = argv[index]
        index += 1
    return opts


def main(argv=None) -> int:
    opts = _argv(list(sys.argv[1:] if argv is None else argv))
    root = opts.get("project_root") or os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd()
    kwargs = {name: _to_int(opts.get(name), None) for name in _INT_FLAGS}
    try:
        result = train_once(root, force=bool(opts.get("force")), **kwargs)
    except Exception as exc:                                   # pragma: no cover - defensive
        result = {"ok": False, "status": "failed", "verified": False,
                  "reason": "%s: %s" % (type(exc).__name__, str(exc)[:120]), "path": None,
                  "provenance": None, "ms": 0.0}
    payload = {"ok": bool(result.get("ok")), "status": result.get("status"),
               "verified": bool(result.get("verified")), "reason": result.get("reason"),
               "path": result.get("path"), "ms": result.get("ms"),
               "provenance": result.get("provenance")}
    sys.stdout.write(json.dumps(payload, sort_keys=True) + "\n")
    return 0 if result.get("status") in ("ok", "already_trained") else 1


if __name__ == "__main__":                                     # pragma: no cover
    raise SystemExit(main())
