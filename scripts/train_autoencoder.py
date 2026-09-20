#!/usr/bin/env python3
"""RF-AE-OFFLINE: offline entry point that trains the learner auto-encoder ONCE.

The trained weights are written to `src/python/learning/artifacts/ae_mlp.json` and ship with the
project, so the polyrepl extension and its test suite only ever run inference.

Usage (from the repository root):
    python3 scripts/train_autoencoder.py                 # 8192 random samples, ~80 s
    python3 scripts/train_autoencoder.py --samples 16384 # more samples, proportionally slower
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "python"))

from learning import train as TR  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser(description="Train the polyrepl learner auto-encoder offline (once).")
    ap.add_argument("--samples", type=int, default=TR.DEFAULT_SAMPLES,
                    help=f"random training rows (default {TR.DEFAULT_SAMPLES})")
    ap.add_argument("--seed", type=int, default=TR.DEFAULT_SEED, help="seed of the random corpus")
    ap.add_argument("--epochs", type=int, default=None, help="override the configured epoch budget")
    ap.add_argument("--project-root", default=os.getcwd(), help="project providing the learning config")
    ap.add_argument("--out", default=None, help="artifact path override")
    args = ap.parse_args()

    payload = TR.train_offline(project_root=args.project_root, samples=args.samples, seed=args.seed,
                               epochs=args.epochs, path=args.out)
    print(json.dumps({"artifact": TR.artifact_path(args.out), "meta": payload["meta"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
