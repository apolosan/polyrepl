"""Intent-grouping battery — RF-2004 / RF-2007 / RF-2008 (change (A)).

Problem: sub-LLM action narratives are regenerated every turn, so the raw
`action_id` is unique per turn and the ranker can never report `freq > 1`.
Fix under test: group the ranker key by a stable intent signature.

Layer under test is real: `recommend.recommend` runs over a real Store, real
`universes.write` / `pairs.append_pair` rows and real X-Means. Latent vectors
are generated fixtures (dynamic data, I-5); the encoder itself is covered by
`tests/unit/learning/test_ae_artifact_deployed.py`.
"""
import math
import random
import sys

sys.path.insert(0, "/home/einar/Documentos/polyrepl")
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src")

from src.python.learning import pairs as pv
from src.python.learning import recommend as rc
from src.python.learning import universes as uni
from src.python.learning.store import Store

LATENT_DIM = 48

READ_A = "O agente leu o arquivo store.py com read_file e imprimiu o schema. MARC7"
READ_B = "O agente abriu store.py pelo fs.read_file e listou as tabelas. MARK4"
READ_C = "Leitura de store.py via fs.read_file, mostrando as colunas. MARK6"
WRITE_A = "O agente gravou o arquivo out.txt com write_file. MARC9"
WRITE_B = "Escrita em out.txt via write_file, conteudo novo. MARK5"
TEST_A = "O agente rodou a suite de pytest e reportou resultados."

ACTIONS = [(READ_A, 7.0), (READ_B, 4.0), (READ_C, 6.0),
           (WRITE_A, 9.0), (WRITE_B, 5.0), (TEST_A, 3.0)]
ENV_TEXT = "Ambiente de verificacao pos-implantacao do learner v3."


def _sig(text):
    """Import seam: `learning.intent` does not exist before change (A) — RED via ImportError."""
    from src.python.learning import intent
    return intent.intent_signature(text)


def _vec(seed, dim=LATENT_DIM):
    rnd = random.Random(seed)
    v = [rnd.uniform(-1.0, 1.0) for _ in range(dim)]
    norm = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / norm for x in v]


def _project(tmp_path, bodies_enabled=False):
    root = tmp_path / ("proj_sql" if bodies_enabled else "proj_jsonl")
    root.mkdir()
    if bodies_enabled:
        (root / ".agent").mkdir()
        (root / ".agent" / "polyrepl-state.json").write_text(
            '{"__polyrepl_bodies_enabled__": true}', encoding="utf-8")
    return str(root)


def _seed(root, env_text, actions):
    """Write env + pairs through the real store path. Returns (env_latent, action_ids)."""
    store = Store(root)
    try:
        env_latent = _vec(1)
        env_id = uni.write(store, "environment", env_text, env_latent)
        ids = []
        for i, (text, score) in enumerate(actions):
            action_id = uni.write(store, "action", text, _vec(100 + i))
            pv.append_pair(store, env_id=env_id, action_id=action_id, score=score, freq=1)
            ids.append(action_id)
    finally:
        store.close()
    return env_latent, ids


def _recommend(root, env_latent):
    return rc.recommend(root, env_latent=env_latent, min_samples=5, top_k=5)


def _index(recs):
    """Bucket rendered recommendations by the file target their narrative names."""
    out = {}
    for r in recs:
        text = r["text"]
        if "store.py" in text:
            out["store"] = r
        elif "out.txt" in text:
            out["out"] = r
        else:
            out["test"] = r
    return out


# ---- A. pure intent signature (RF-2004) -------------------------------------

def test_t_intent_01_same_target_and_verb_share_one_bucket():
    assert _sig(READ_A) == _sig(READ_B) == _sig(READ_C)


def test_t_intent_02_distinct_intents_yield_distinct_buckets():
    assert len({_sig(READ_A), _sig(WRITE_A), _sig(TEST_A)}) == 3


def test_t_intent_03_signature_is_deterministic_and_hashable():
    first = _sig(READ_A)
    assert isinstance(first, str) and first
    assert first == _sig(READ_A)
    assert len({first, _sig(READ_A)}) == 1


def test_t_intent_04_none_empty_and_numeric_inputs_never_raise():
    for raw in (None, "", "   ", 123, b"bytes"):
        sig = _sig(raw)
        assert isinstance(sig, str) and sig.strip(), f"empty signature for {raw!r}"


def test_t_intent_05_ptbr_accents_do_not_split_a_bucket():
    accented = _sig("O agente abriu o arquivo store.py \u2014 verifica\u00e7\u00e3o \u00e7\u00e3o")
    plain = _sig("O agente abriu o arquivo store.py - verificacao cao")
    assert accented == plain


def test_t_intent_06_unmatched_texts_stay_distinct_no_false_merge():
    assert _sig("xyzzy plugh aaaa") != _sig("xyzzy plugh bbbb"), (
        "fallback must not collapse unrelated narratives")


# ---- B. ranking grouping inside recommend() (RF-2007 / RF-2008) -------------

def _seeded(tmp_path, bodies_enabled=False):
    root = _project(tmp_path, bodies_enabled)
    env_latent, ids = _seed(root, ENV_TEXT, ACTIONS)
    return root, env_latent, ids


def test_t_intent_07_same_intent_pairs_merge_into_one_recommendation(tmp_path):
    root, env_latent, _ids = _seeded(tmp_path)
    out = _recommend(root, env_latent)
    assert out["active"] is True, out
    idx = _index(out["recommendations"])
    assert set(idx) == {"store", "out", "test"}, out["recommendations"]
    assert idx["store"]["freq"] == 3, f"read intents must merge: {out['recommendations']}"


def test_t_intent_08_distinct_intents_remain_separate_and_rank_by_score(tmp_path):
    root, env_latent, _ids = _seeded(tmp_path)
    out = _recommend(root, env_latent)
    recs = out["recommendations"]
    assert len(recs) == 3, recs
    assert [r["score"] for r in recs] == [9.0, 7.0, 3.0]
    # 3 buckets survive the split; merge counts are out=2 (WRITE_A+B), store=3 (READ_A..C), test=1.
    assert [r["freq"] for r in recs] == [2, 3, 1]


def test_t_intent_09_representative_narrative_is_the_best_scoring_one(tmp_path):
    root, env_latent, ids = _seeded(tmp_path)
    out = _recommend(root, env_latent)
    idx = _index(out["recommendations"])
    assert idx["store"]["text"] == READ_A
    assert "MARK4" not in idx["store"]["text"]
    assert "MARK6" not in idx["store"]["text"]
    assert idx["store"]["action_id"] == ids[0]
    assert idx["out"]["action_id"] == ids[3]


def test_t_intent_10_group_score_is_max_observed_never_summed_or_averaged(tmp_path):
    root, env_latent, _ids = _seeded(tmp_path)
    out = _recommend(root, env_latent)
    idx = _index(out["recommendations"])
    assert idx["store"]["score"] == 7.0
    assert idx["out"]["score"] == 9.0


def test_t_intent_11_sql_authoritative_mode_groups_identically(tmp_path):
    root, env_latent, _ids = _seeded(tmp_path, bodies_enabled=True)
    out = _recommend(root, env_latent)
    assert out["active"] is True, out
    idx = _index(out["recommendations"])
    assert set(idx) == {"store", "out", "test"}, out["recommendations"]
    assert idx["store"]["freq"] == 3
    assert idx["store"]["score"] == 7.0
