"""Status persistence battery - RF-2001 / RF-2006 (fixes 1).

Bug: `recommend._finish` never wrote `k_max` into `v3_status.json`, so the TS card
rendered `status.k_max ?? 0` and always showed `k_max 0` even when X-Means had
searched up to ceil(sqrt(n)). These tests pin the persisted field and its
relationship to the cluster count actually found.
"""
import json
import math
import random
import sys

sys.path.insert(0, "/home/einar/Documentos/polyrepl")
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src")

from src.python.learning import keras_xmeans as kx
from src.python.learning import pairs as pv
from src.python.learning import recommend as rc
from src.python.learning import universes as uni
from src.python.learning.store import Store

LATENT_DIM = 48
ENV_TEXT = "Ambiente de verificacao de persistencia do status v3."
ACTIONS = [("O agente leu o arquivo store.py com read_file e imprimiu o schema. MARK1", 7.0),
           ("O agente gravou out.txt com write_file. MARK2", 9.0),
           ("O agente rodou a suite de pytest. MARK3", 5.0),
           ("Leitura de context.ts via fs.read_file. MARK4", 4.0),
           ("Escrita em notes.md via write_file. MARK5", 6.0),
           ("Diagnostico de recommendations.json. MARK6", 3.0)]


def _vec(seed, dim=LATENT_DIM):
    rnd = random.Random(seed)
    v = [rnd.uniform(-1.0, 1.0) for _ in range(dim)]
    norm = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / norm for x in v]


def _seed(root):
    store = Store(root)
    try:
        env_latent = _vec(1)
        env_id = uni.write(store, "environment", ENV_TEXT, env_latent)
        for i, (text, score) in enumerate(ACTIONS):
            aid = uni.write(store, "action", text, _vec(100 + i))
            pv.append_pair(store, env_id=env_id, action_id=aid, score=score, freq=1)
    finally:
        store.close()
    return env_latent


def _status(root, env_latent):
    rc.recommend(root, env_latent=env_latent, min_samples=5, top_k=5)
    with open(rc.status_path(root), encoding="utf-8") as fh:
        return json.load(fh)


def test_t_status_01_finish_persists_k_max(tmp_path):
    root = str(tmp_path / "proj"); (tmp_path / "proj").mkdir()
    env_latent = _seed(root)
    st = _status(root, env_latent)
    assert "k_max" in st, "k_max must be persisted so the card stops rendering 0"
    assert int(st["k_max"]) > 0, st


def test_t_status_02_k_max_is_the_search_cap_for_usable_latents(tmp_path):
    root = str(tmp_path / "proj"); (tmp_path / "proj").mkdir()
    env_latent = _seed(root)
    st = _status(root, env_latent)
    usable = len(uni.load_env_universe(root))
    assert int(st["k_max"]) == kx.k_max_for(usable), (st["k_max"], kx.k_max_for(usable))


def test_t_status_03_k_max_is_never_below_the_clusters_found(tmp_path):
    root = str(tmp_path / "proj"); (tmp_path / "proj").mkdir()
    env_latent = _seed(root)
    st = _status(root, env_latent)
    assert int(st["k_max"]) >= int(st.get("clusters", 0)), st


def test_t_status_04_counters_match_the_live_universes(tmp_path):
    root = str(tmp_path / "proj"); (tmp_path / "proj").mkdir()
    env_latent = _seed(root)
    st = _status(root, env_latent)
    assert int(st["env_universe_size"]) == len(uni.load_env_universe(root))
    assert int(st["pair_count"]) == len(pv.load_pairs(root))
