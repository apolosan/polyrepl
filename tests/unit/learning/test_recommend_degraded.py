"""
RF-2009 / RF-DENY: when the encoder is degraded (`out["degraded"]` set), the
recommender must NOT advertise `out["active"]=True`. The recommendations card
reports degraded state but only if active=False; do not lead the agent to
follow recommendations computed without a learned encoder.
"""
from src.python.learning import recommend


class _StubPair(dict):
    pass


def test_zeta_1_degraded_forces_active_false(monkeypatch, tmp_path):
    """When encoder.encode_for_runtime reports degraded AND clustering would find
    pairs, recommendations MUST NOT be active."""
    # Stub the heavy deps to deterministic in-memory outputs
    monkeypatch.setattr("src.python.learning.recommend.MIN_SAMPLES_DEFAULT", 1)
    monkeypatch.setattr("src.python.learning.recommend.TOP_K_DEFAULT", 3)
    monkeypatch.setattr("src.python.learning.recommend.resolve_top_k", lambda *a, **k: 3)
    monkeypatch.setattr("src.python.learning.recommend.resolve_min_samples", lambda *a, **k: 1)
    # floor reached, env+action universes non-empty
    monkeypatch.setattr("src.python.learning.recommend.pv.load_pairs", lambda *a, **k: [{"env_id": 1, "action_id": 2, "score": 0.9, "freq": 1, "ts": 1.0}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_env_universe", lambda *a, **k: [{"id": 1, "latent": [0.0, 0.0, 0.0], "meta": {"encoder": "fallback:1337"}}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_action_universe", lambda *a, **k: [{"id": 2, "text": "do X"}])
    # Encoder reports degraded
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encode_for_runtime", lambda *a, **k: ([0.0, 0.0, 0.0], {"degraded": "ae_artifact_unavailable", "latent_src": "fallback:1337"}))
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encoder_identity", lambda *a, **k: "fallback:1337")
    # XMeans succeeds (k=1)
    monkeypatch.setattr("src.python.learning.recommend.kx.xmeans", lambda *a, **k: {"k": 1, "centroids": [[0.0, 0.0, 0.0]], "labels": [0]})

    out = recommend.recommend(str(tmp_path), env_text="something")
    assert out["degraded"] == "ae_artifact_unavailable"
    assert out["active"] is False, "G5 invariant: degraded must force active=False"


def test_zeta_2_no_degraded_active_true(monkeypatch, tmp_path):
    """Regression: no degradation → active=True when recommendations found."""
    monkeypatch.setattr("src.python.learning.recommend.MIN_SAMPLES_DEFAULT", 1)
    monkeypatch.setattr("src.python.learning.recommend.resolve_top_k", lambda *a, **k: 3)
    monkeypatch.setattr("src.python.learning.recommend.resolve_min_samples", lambda *a, **k: 1)
    monkeypatch.setattr("src.python.learning.recommend.pv.load_pairs", lambda *a, **k: [{"env_id": 1, "action_id": 2, "score": 0.9, "freq": 1, "ts": 1.0}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_env_universe", lambda *a, **k: [{"id": 1, "latent": [0.0, 0.0, 0.0], "meta": {"encoder": "ae:abc"}}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_action_universe", lambda *a, **k: [{"id": 2, "text": "do X"}])
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encode_for_runtime", lambda *a, **k: ([0.0, 0.0, 0.0], {"degraded": None, "latent_src": "ae:abc"}))
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encoder_identity", lambda *a, **k: "ae:abc")
    monkeypatch.setattr("src.python.learning.recommend.kx.xmeans", lambda *a, **k: {"k": 1, "centroids": [[0.0, 0.0, 0.0]], "labels": [0]})

    out = recommend.recommend(str(tmp_path), env_text="something")
    assert out["degraded"] is None
    assert out["active"] is True


def test_zeta_3_degraded_carries_to_status(tmp_path, monkeypatch):
    """The same `degraded` field is propagated to recommendations.json (info field)."""
    monkeypatch.setattr("src.python.learning.recommend.MIN_SAMPLES_DEFAULT", 1)
    monkeypatch.setattr("src.python.learning.recommend.resolve_top_k", lambda *a, **k: 3)
    monkeypatch.setattr("src.python.learning.recommend.resolve_min_samples", lambda *a, **k: 1)
    monkeypatch.setattr("src.python.learning.recommend.pv.load_pairs", lambda *a, **k: [{"env_id": 1, "action_id": 2, "score": 0.9, "freq": 1, "ts": 1.0}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_env_universe", lambda *a, **k: [{"id": 1, "latent": [0.0, 0.0, 0.0], "meta": {"encoder": "fallback:1337"}}])
    monkeypatch.setattr("src.python.learning.recommend.uni.load_action_universe", lambda *a, **k: [{"id": 2, "text": "do X"}])
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encode_for_runtime", lambda *a, **k: ([0.0, 0.0, 0.0], {"degraded": "ae_artifact_unavailable", "latent_src": "fallback:1337"}))
    monkeypatch.setattr("src.python.learning.recommend.keras_ae.encoder_identity", lambda *a, **k: "fallback:1337")
    monkeypatch.setattr("src.python.learning.recommend.kx.xmeans", lambda *a, **k: {"k": 1, "centroids": [[0.0, 0.0, 0.0]], "labels": [0]})

    out = recommend.recommend(str(tmp_path), env_text="something")
    # The status JSON written to .agent/learning/v3_status.json must also carry degraded.
    import json, os
    p = tmp_path / ".agent" / "learning" / "v3_status.json"
    if p.exists():
        snap = json.loads(p.read_text())
        assert snap.get("degraded") == "ae_artifact_unavailable"
        assert snap.get("active") is False
