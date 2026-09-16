"""Unsupervised learning subsystem (plan docs/IMPROVEMENTS_PLAN_UNSUPERVISED_LEARNING_02.md).

Privacy posture (P-02/P-12): only fingerprints, hashes and metrics are persisted — never raw
script text or raw prompts. Everything lives under `<project>/.agent/learning/`.
"""
from . import (  # noqa: F401
    autoencoder,
    clusters,
    config,
    consolidate,
    embed,
    generalize,
    reduce,
    skills,
    store,
    telemetry,
    xmeans,
)
from .config import MIN_PATTERN_SAMPLES  # noqa: F401
from .consolidate import consolidate as run_consolidation  # noqa: F401

__all__ = ["autoencoder", "clusters", "config", "consolidate", "embed", "generalize", "reduce",
           "skills", "store", "telemetry", "xmeans", "MIN_PATTERN_SAMPLES", "run_consolidation"]
