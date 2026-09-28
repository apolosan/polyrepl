#!/usr/bin/env python3
"""RF-2011 / RNF-2002: OFFLINE Keras auto-encoder training (never runs inside a polyrepl turn).

Usage: python3 scripts/train_autoencoder_keras.py [--project-root ROOT] [--epochs N] [--samples N]

Writes `<root>/.agent/learning/ae_weights.weights.h5` plus its shape sidecar and prints a one-line
JSON manifest (path, bytes, sha256, loss, epochs, samples, train_ms). Keras is pinned to the torch
backend by `learning.kkeras` (the host ships torch and no tensorflow).
"""
import argparse
import hashlib
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "python"))

from learning import keras_ae  # noqa: E402


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description="Offline Keras auto-encoder trainer (RF-2011).")
    ap.add_argument("--project-root", default=".")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--samples", type=int, default=192)
    opts = ap.parse_args(argv)
    root = os.path.abspath(opts.project_root)
    t0 = time.perf_counter()
    ae = keras_ae.KerasAE(seed=0, epochs=max(1, opts.epochs))
    hist = ae.train(keras_ae.bootstrap_vectors(n=max(8, opts.samples)))
    if hist.get("degraded"):
        print(json.dumps({"ok": False, "degraded": hist["degraded"]}))
        return 1
    path = ae.save(keras_ae.artifact_path(root))
    print(json.dumps({
        "ok": True, "path": path, "bytes": os.path.getsize(path), "sha256": sha256_file(path),
        "loss": hist.get("loss"), "epochs": hist.get("epochs"), "samples": hist.get("n"),
        "train_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        "in_dim": keras_ae.IN_DIM, "latent_dim": keras_ae.LATENT_DIM,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
