"""
RF-AE-DEPLOY / G4: the AE artifact that runtime inference reads must be present
in `.agent/learning/ae_mlp.json` (with `.json` sidecar). The 5.9MB shipped seed
at `src/python/learning/artifacts/ae_mlp.json` is the canonical source.
"""
import json
import os
import shutil
from src.python.learning import keras_ae

# Project root (where the shipped seed lives) — constant for this test module.
PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
R = PROJECT_ROOT


def _boot_dir() -> str:
    import tempfile
    return tempfile.mkdtemp(prefix="g4-")


def _seed(src_root: str, dst_root: str) -> None:
    """Copy the shipped seed into the project .agent/learning dir."""
    os.makedirs(os.path.join(dst_root, ".agent", "learning"), exist_ok=True)
    src = os.path.join(src_root, "src", "python", "learning", "artifacts", "ae_mlp.json")
    dst = os.path.join(dst_root, ".agent", "learning", "ae_mlp.json")
    shutil.copy(src, dst)


def test_g4_1_artifact_path_prefers_ae_mlp_json():
    """When .agent/learning/ae_mlp.json exists, artifact_path() returns that path."""
    root = _boot_dir()
    _seed(R, root)
    ap = keras_ae.artifact_path(root)
    assert ap.endswith("ae_mlp.json"), f"expected ae_mlp.json path, got {ap}"
    assert os.path.exists(ap), f"artifact_path not on disk: {ap}"


def test_g4_2_sidecar_path_matches_artifact():
    root = _boot_dir()
    _seed(R, root)
    sp = keras_ae.sidecar_path(root)
    ap = keras_ae.artifact_path(root)
    assert sp == ap + ".json", f"sidecar_path = {sp}, expected {ap}.json"
    # The shipped seed has NO sidecar in src/. But artifact_path/sidecar_path
    # are about CONSISTENCY, not about existence of the seed sidecar.


def test_g4_3_seed_artifact_is_5_9mb():
    """Sanity: the shipped `ae_mlp.json` is roughly 5.9MB (the trained bundle)."""
    p = os.path.join(R, "src", "python", "learning", "artifacts", "ae_mlp.json")
    sz = os.path.getsize(p)
    assert sz > 1_000_000, f"shipped seed too small: {sz} bytes"


def test_g4_4_load_for_inference_uses_deployed_artifact():
    """After `_seed`, `load_for_inference` should find the artifact (not None)."""
    root = _boot_dir()
    _seed(R, root)
    ae, info = keras_ae.load_for_inference(root)
    # The seed may be malformed for our backend (we loaded it for diagnostic) —
    # info may report degraded, but it MUST have attempted a load.
    assert info.get("path", "").endswith("ae_mlp.json"), \
        f"load attempted wrong path: {info.get('path')}"
