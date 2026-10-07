"""RF-2024 / RF-2025 / RNF-2016 battery: the [RECOMMENDED_ACTIONS] count contract.

User requirement (verbatim): "Certifique de que, no k-NN, valores diferentes de k tambem exibam
as respectivas quantidades de acoes sugeridas. k minimo de 1 e maximo de 7".

Problem under test (live defect): `recommend()` selected intent buckets without checking that the
bucket action still resolves to a narrative, so a pair whose `action_id` had vanished from the
action universe produced an empty `text`; the renderer dropped that item and [RECOMMENDED_ACTIONS]
displayed k-1 items with a letter gap ("b)", "c)").

Layer under test is real: `recommend.recommend` over a real Store, real universes/pairs rows and the
real k-NN / X-Means ranker. Only the latent vectors are fixtures (dynamic data, I-5).
"""
import json
import os
import sys

import pytest

sys.path.insert(0, "/home/einar/Documentos/polyrepl")
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src")

from src.python.learning import pairs as pv
from src.python.learning import recommend as rc
from src.python.learning import universes as uni
from src.python.learning.store import Store

LATENT_DIM = 48

# Nine narratives naming nine DIFFERENT files: `intent_signature` folds them into nine distinct
# buckets ("read_file:<basename>"), the precondition for asking for k up to 7.
ACTIONS = [
    ("O agente leu o arquivo alpha.py com read_file.", 9.0),
    ("O agente leu o arquivo beta.ts com read_file.", 8.5),
    ("O agente leu o arquivo gamma.json com read_file.", 8.0),
    ("O agente leu o arquivo delta.md com read_file.", 7.5),
    ("O agente leu o arquivo epsilon.log com read_file.", 7.0),
    ("O agente leu o arquivo zeta.toml com read_file.", 6.5),
    ("O agente leu o arquivo eta.yaml com read_file.", 6.0),
    ("O agente leu o arquivo theta.txt com read_file.", 5.5),
    ("O agente leu o arquivo iota.sh com read_file.", 5.0),
]
ENV_TEXT = "Ambiente de verificacao do contrato de contagem das acoes recomendadas."
K_SWEEP = [1, 2, 3, 4, 5, 6, 7]
GHOST_ACTION_ID = 987654321012345678


def _vec(seed, dim=LATENT_DIM):
    """Deterministic unit-ish fixture vector (no numpy dependency)."""
    raw = [float(((seed * 37 + i * 11) % 97) - 48) for i in range(dim)]
    norm = sum(x * x for x in raw) ** 0.5 or 1.0
    return [x / norm for x in raw]


def _state(root, **knobs):
    os.makedirs(os.path.join(root, ".agent"), exist_ok=True)
    with open(os.path.join(root, ".agent", "polyrepl-state.json"), "w", encoding="utf-8") as fh:
        json.dump(knobs, fh)


def _seed(root, actions=ACTIONS, envs=3):
    """Real Store rows: `envs` environments sharing one latent, each action paired with each env."""
    store = Store(root)
    env_ids, action_ids = [], []
    try:
        for e in range(envs):
            env_ids.append(uni.write(store, "environment", ENV_TEXT + " #%d" % e, _vec(1)))
        for i, (text, score) in enumerate(actions):
            action_id = uni.write(store, "action", text, _vec(100 + i))
            action_ids.append(action_id)
            for env_id in env_ids:
                pv.append_pair(store, env_id=env_id, action_id=action_id, score=score, freq=1)
    finally:
        store.close()
    return env_ids, action_ids


def _recommend(root, k, mode=None):
    if mode is not None:
        _state(root, **{rc.STATE_MODE: mode})
    return rc.recommend(root, env_latent=_vec(1), min_samples=5, top_k=k)


class TestTopKRange:
    """RF-2024: the knob range is [1, 7] and k is honoured verbatim inside it."""

    def test_RF_2024_top_k_range_is_one_to_seven(self):
        assert rc.TOP_K_MIN == 1
        assert rc.TOP_K_MAX == 7
        for k in K_SWEEP:
            assert rc.resolve_top_k(k) == k

    def test_RF_2024_out_of_range_values_clamp_to_the_new_ceiling(self):
        assert rc.resolve_top_k(0) == 1
        assert rc.resolve_top_k(-3) == 1
        assert rc.resolve_top_k(8) == 7
        assert rc.resolve_top_k(99) == 7
        assert rc.resolve_top_k(None) == 3
        assert rc.resolve_top_k("abc") == 3


class TestKnnCount:
    """RF-2024: k-NN shows exactly k suggestions for every k in [1, 7]."""

    @pytest.mark.parametrize("k", K_SWEEP)
    def test_RF_2024_knn_returns_exactly_k_recommendations(self, tmp_path, k):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        out = _recommend(root, k, mode="knn")
        assert out["mode"] == "knn"
        assert out["active"] is True, out.get("reason")
        assert out["top_k"] == k
        assert len(out["recommendations"]) == k
        assert [r["rank"] for r in out["recommendations"]] == list(range(1, k + 1))
        assert all(str(r["text"]).strip() for r in out["recommendations"])

    def test_RF_2024_knn_never_repeats_an_action_across_slots(self, tmp_path):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        out = _recommend(root, 7, mode="knn")
        ids = [r["action_id"] for r in out["recommendations"]]
        assert len(ids) == len(set(ids)) == 7

    def test_RNF_2016_repeated_calls_keep_count_and_selection(self, tmp_path):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        first = _recommend(root, 7, mode="knn")
        second = _recommend(root, 7, mode="knn")
        assert [r["action_id"] for r in first["recommendations"]] == [r["action_id"] for r in second["recommendations"]]


class TestXmeansCount:
    """RF-2024 applies to the X-Means ranker too (one count contract, two rankers)."""

    @pytest.mark.parametrize("k", [1, 4, 7])
    def test_RF_2024_xmeans_returns_exactly_k_recommendations(self, tmp_path, k):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        out = _recommend(root, k)
        assert out["mode"] == "xmeans"
        assert out["active"] is True, out.get("reason")
        assert len(out["recommendations"]) == k


class TestRecommendableBuckets:
    """RF-2025: a bucket without a resolvable narrative never occupies a slot."""

    def test_RF_2025_pair_without_action_row_never_occupies_a_slot(self, tmp_path):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        env_ids, action_ids = _seed(root)
        store = Store(root)
        try:
            for _ in range(4):
                pv.append_pair(store, env_id=env_ids[0], action_id=GHOST_ACTION_ID, score=99.0, freq=1)
        finally:
            store.close()
        out = _recommend(root, 7, mode="knn")
        assert out["active"] is True, out.get("reason")
        assert len(out["recommendations"]) == 7
        assert all(r["action_id"] in action_ids for r in out["recommendations"])
        assert all(str(r["text"]).strip() for r in out["recommendations"])

    def test_RF_2025_ghost_pair_does_not_steal_the_top_slot(self, tmp_path):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        env_ids, _ = _seed(root)
        store = Store(root)
        try:
            pv.append_pair(store, env_id=env_ids[0], action_id=GHOST_ACTION_ID, score=99.0, freq=1)
        finally:
            store.close()
        out = _recommend(root, 1, mode="knn")
        assert len(out["recommendations"]) == 1
        assert out["recommendations"][0]["action_id"] != GHOST_ACTION_ID


class TestPersistedPayload:
    """RF-2024/RNF-2016: the read model carries exactly k lines with contiguous ranks."""

    def test_RF_2024_payload_lines_are_exactly_k_with_contiguous_ranks(self, tmp_path):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        out = _recommend(root, 7, mode="knn")
        rc._write_recommendations(root, out)
        with open(rc.recommendations_path(root), encoding="utf-8") as fh:
            payload = json.load(fh)
        lines = payload["lines"]
        assert payload["top_k"] == 7
        assert len(lines) == 7
        assert [ln["rank"] for ln in lines] == list(range(1, 8))
        assert all(str(ln.get("text") or "").strip() for ln in lines)

    @pytest.mark.parametrize("k", [2, 5])
    def test_RF_2024_payload_line_count_tracks_k(self, tmp_path, k):
        root = str(tmp_path / "proj")
        os.makedirs(root)
        _seed(root)
        out = _recommend(root, k, mode="knn")
        rc._write_recommendations(root, out)
        with open(rc.recommendations_path(root), encoding="utf-8") as fh:
            payload = json.load(fh)
        assert len(payload["lines"]) == k
