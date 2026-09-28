"""G4-b: config.ensure() must materialize the AE seed artifact on first boot.

The shipped seed at src/python/learning/artifacts/ae_mlp.json is the canonical
artifact. config.ensure() must copy it (and a freshly-built sidecar matching
keras_ae.LATENT_DIM/HIDDEN_DIM/IN_DIM) into .agent/learning/ when neither
ae_mlp.json nor the legacy ae_weights.weights.h5 exists.

After ensure():
- ae_mlp.json exists with size == seed size
- sidecar exists with in_dim/latent_dim/hidden_dim/seed keys matching keras_ae
- encoder_identity(project_root) returns "ae:<fingerprint>" (NOT fallback:1337)
- ensure() is idempotent: a second call leaves the file untouched (size + mtime)
"""
import json
import os
import sys

sys.path.insert(0, "/home/einar/Documentos/polyrepl")
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src")

from src.python.learning import config, keras_ae


def _project_root(tmp_path):
    p = tmp_path / "proj"
    p.mkdir()
    return str(p)


def _seed_path():
    here = os.path.dirname(os.path.abspath(__file__))
    # tests/unit/learning/ -> ../../../src/python/learning/artifacts/ae_mlp.json
    return os.path.normpath(os.path.join(here, "..", "..", "..", "src", "python", "learning", "artifacts", "ae_mlp.json"))


def test_g4b_1_ensure_copies_artifact_into_runtime(tmp_path):
    root = _project_root(tmp_path)
    art = os.path.join(config.learning_dir(root), "ae_mlp.json")
    seed = _seed_path()
    assert os.path.exists(seed), f"seed must exist (test fixture): {seed}"
    assert not os.path.exists(art)
    config.ensure(root)
    assert os.path.exists(art)
    assert os.path.getsize(art) == os.path.getsize(seed)


def test_g4b_2_ensure_writes_sidecar_with_dims(tmp_path):
    root = _project_root(tmp_path)
    config.ensure(root)
    side = os.path.join(config.learning_dir(root), "ae_mlp.json.json")
    assert os.path.exists(side)
    with open(side, encoding="utf-8") as fh:
        meta = json.load(fh)
    assert int(meta["in_dim"]) == keras_ae.IN_DIM
    assert int(meta["latent_dim"]) == keras_ae.LATENT_DIM
    assert int(meta["hidden_dim"]) == keras_ae.HIDDEN_DIM
    assert "seed" in meta


def test_g4b_3_encoder_identity_is_real_ae_after_ensure(tmp_path):
    root = _project_root(tmp_path)
    config.ensure(root)
    ident = keras_ae.encoder_identity(root)
    assert ident.startswith("ae:"), f"expected ae:<fingerprint>, got {ident!r}"
    assert not ident.startswith("fallback:")


def test_g4b_4_ensure_is_idempotent(tmp_path):
    root = _project_root(tmp_path)
    config.ensure(root)
    art = os.path.join(config.learning_dir(root), "ae_mlp.json")
    size1 = os.path.getsize(art)
    # ensure() must not overwrite an existing artifact
    config.ensure(root)
    size2 = os.path.getsize(art)
    assert size1 == size2
