"""X-Means order-invariance battery - RF-2006 / RNF-2001 (item 4).

Measured on the live corpus (identical point set, only the row order changed):

    identical input x3   -> k = [5, 5, 5]      (the pass IS deterministic)
    shuffled seeds 0..3  -> k = [6, 4, 3, 5]   (span 3 -> ORDER decides the answer)

`_lloyd` seeds the first centre by INDEX (`rnd.randrange(n)`) and the k-means++
target walk visits rows in input order, so the SQL `ORDER BY turn_id` (a content
hash) reshuffles the input every turn and `k` jumps with it - which is what made
the cluster count on the card swing 3 <-> 15 between turns.

`tests/fixtures/xmeans_order_fixture.json` is a version-controlled snapshot of
that corpus (242 points, rounded to 5 decimals, 92 KB): synthetic corpora proved
too well-separated to expose the defect, so the regression needs the real
knife-edge structure. It stays fragile forever because it never grows.

`degraded is None` is asserted on purpose: if Keras were unavailable the run
degrades to k=1 and an invariance test would pass vacuously (I-6 #8).
"""
import json
import os
import random
import sys

sys.path.insert(0, "/home/einar/Documentos/polyrepl")
sys.path.insert(0, "/home/einar/Documentos/polyrepl/src")

from src.python.learning import keras_xmeans as kx

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                       "..", "..", "fixtures", "xmeans_order_fixture.json")
_RUNS = {}


def _fixture():
    with open(FIXTURE, encoding="utf-8") as fh:
        return [list(map(float, p)) for p in json.load(fh)["points"]]


def _run(pts):
    """Memoised: a full X-Means pass on the fixture costs ~3s, several tests share it."""
    key = tuple(tuple(p) for p in pts)
    if key not in _RUNS:
        _RUNS[key] = kx.xmeans([list(p) for p in key], k_max=kx.k_max_for(len(key)), seed=0)
    return _RUNS[key]


def _shuffled(pts, seed):
    out = [list(p) for p in pts]
    random.Random(seed).shuffle(out)
    return out


def _blocks(res, pts):
    """point identity -> group, so a global label permutation is irrelevant but a
    mis-assignment (labels returned in a canonical order) is caught."""
    groups = {}
    for p, lab in zip(pts, res["labels"]):
        groups.setdefault(int(lab), set()).add(tuple(p))
    return {frozenset(v) for v in groups.values()}


def test_t_xm_01_k_does_not_depend_on_the_row_order():
    pts = _fixture()
    ref = _run(pts)
    assert ref["degraded"] is None, ref["degraded"]
    for seed in (0, 1):
        got = _run(_shuffled(pts, seed))
        assert got["degraded"] is None, got["degraded"]
        assert got["k"] == ref["k"], f"seed={seed}: k={got['k']} vs base {ref['k']}"


def test_t_xm_02_the_partition_is_bound_to_points_not_to_positions():
    pts = _fixture()
    ref = _run(pts)
    shuffled = _shuffled(pts, 2)
    assert _blocks(ref, pts) == _blocks(_run(shuffled), shuffled)


def test_t_xm_03_labels_stay_aligned_with_the_caller_rows():
    """`recommend.py` zips `usable[i]` with `labels[i]`; a canonical order inside the
    algorithm must be mapped back before returning or the cluster ids shift."""
    rng = random.Random(42)
    pts, owner = [], []
    for g in range(4):
        base = [0.0] * 8
        base[0] = g * 6.0
        for _ in range(9):
            pts.append([base[j] + rng.uniform(-1.2, 1.2) for j in range(8)])
            owner.append(g)
    res = _run(pts)
    assert len(res["labels"]) == len(pts)
    per_group = {}
    for group_id, lab in zip(owner, res["labels"]):
        per_group.setdefault(group_id, set()).add(int(lab))
    assert all(len(v) == 1 for v in per_group.values()), per_group
    assert len({next(iter(v)) for v in per_group.values()}) == len(per_group), per_group


def test_t_xm_04_the_same_input_twice_returns_the_same_partition():
    pts = _fixture()
    a, b = _run(pts), _run(pts)
    assert a["k"] == b["k"] and a["labels"] == b["labels"] and a["centroids"] == b["centroids"]


def test_t_xm_05_k_stays_within_the_declared_ceiling_for_every_ordering():
    pts = _fixture()
    kcap = kx.k_max_for(len(pts))
    for seed in (0, 1):
        res = _run(_shuffled(pts, seed))
        assert 1 <= res["k"] <= kcap, (seed, res["k"], kcap)
