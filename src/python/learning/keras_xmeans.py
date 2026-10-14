"""RF-2006 / RNF-2001: X-Means over the environment universe, numerically backed by Keras ops.

Contract:
  * `k_max = max(2, ceil(sqrt(n)))` (the rule of thumb mandated by the user), capped by KMAX_CAP;
  * deterministic for a given seed (k-means++ seeding from a seeded `random.Random`);
  * BIC-driven recursive splitting (Pelleg & Moore, 2000): a split is kept only when it improves
    the BIC score, so homogeneous data does not explode;
  * degenerate inputs (empty, single point, all-identical) return a valid result instead of raising.

When Keras is available, the distance matrix, assignment step and centroid update use `keras.ops`.
When it is absent, the same deterministic X-Means contract is provided by an optional NumPy
accelerator or a dependency-free CPU fallback. Clustering already-recorded vectors must not become
inactive just because the optional Keras accelerator is unavailable.
"""
import math
import random
import time

from . import kkeras

KMAX_CAP = 64
MAX_ITER = 15


def k_max_for(n: int) -> int:
    n = max(0, int(n or 0))
    if n <= 4:
        return 2
    return min(KMAX_CAP, int(math.ceil(math.sqrt(n))))


def _lloyd(X, k: int, seed: int, max_iter: int, ops):
    """k-means++ seeding + Lloyd iterations on a Keras tensor. Returns (labels:list, centroids:list)."""
    n = int(ops.shape(X)[0])
    d = int(ops.shape(X)[1])
    rnd = random.Random(seed)
    Xnp = ops.convert_to_numpy(X)
    first = rnd.randrange(n)
    centers = [Xnp[first].tolist()]
    for _ in range(1, k):
        # k-means++ : sample proportional to squared distance to the nearest center
        dists = []
        for i in range(n):
            best = min(sum((float(Xnp[i][j]) - c[j]) ** 2 for j in range(d)) for c in centers)
            dists.append(best)
        total = sum(dists)
        if total <= 0:
            centers.append(Xnp[rnd.randrange(n)].tolist())
            continue
        target = rnd.random() * total
        acc = 0.0
        pick = n - 1
        for i, dv in enumerate(dists):
            acc += dv
            if acc >= target:
                pick = i
                break
        centers.append(Xnp[pick].tolist())
    C = ops.convert_to_tensor(centers, dtype="float32")
    labels, C = _lloyd_iterate(X, C, k, max_iter, ops)
    if labels is None:
        labels = ops.zeros((n,), dtype="int32")
    labels_list = [int(v) for v in ops.convert_to_numpy(labels)]
    centroids = [[float(x) for x in row] for row in ops.convert_to_numpy(C)]
    return labels_list, centroids


def _lloyd_iterate(X, C, k: int, max_iter: int, ops):
    """Lloyd assignment/re-centroid iterations from a GIVEN centroid tensor.

    Returns (labels_tensor_or_None, centroids_tensor). Split candidates are polished through this
    helper: a split accepted on a single Lloyd pass leaves the partition locally stuck, which made
    the greedy BIC gate stop one cluster early (measured: k_true=5 -> k=4, purity 0.71).
    """
    labels = None
    for _ in range(max(1, int(max_iter))):
        Xs = ops.sum(X * X, axis=1, keepdims=True)
        Cs = ops.expand_dims(ops.sum(C * C, axis=1), 0)
        D = Xs - 2.0 * ops.matmul(X, ops.transpose(C)) + Cs
        # torch backend: one_hot/take/index_select require int64 indices
        new_labels = ops.cast(ops.argmin(D, axis=1), "int64")
        if labels is not None and bool(ops.convert_to_numpy(ops.all(ops.equal(new_labels, labels)))):
            break
        labels = new_labels
        onehot = ops.one_hot(labels, k)                                  # (n, k)
        counts = ops.sum(onehot, axis=0)                                 # (k,)
        sums = ops.matmul(ops.transpose(onehot), X)                      # (k, d)
        safe = ops.maximum(counts, 1.0)
        C = sums / ops.expand_dims(safe, 1)
    return labels, C


def _bic(ops, X, labels, centroids, k: int) -> float:
    """X-Means BIC on the Keras tensors: higher is better."""
    n = int(ops.shape(X)[0])
    d = int(ops.shape(X)[1])
    if n == 0 or k == 0:
        return float("-inf")
    C = ops.convert_to_tensor(centroids, dtype="float32")
    lab = ops.cast(ops.convert_to_tensor(labels), "int64")
    pts = ops.take(C, lab, axis=0)
    sse_per_point = ops.sum((X - pts) * (X - pts), axis=1)               # (n,)
    sse = float(ops.sum(sse_per_point))
    counts = [0] * k
    for l in labels:
        counts[l] += 1
    sigma2 = max(sse / float(n * d), 1e-12)
    ll = 0.0
    for c in counts:
        if c <= 0:
            continue
        ll += c * math.log(c / float(n)) - (c * d / 2.0) * math.log(2.0 * math.pi * sigma2) - (c - 1) / 2.0
    params = k * (d + 1)
    return ll - params / 2.0 * math.log(n)


def _restore(labels, order, n: int) -> list:
    """Map labels produced in canonical order back to the CALLER's row order.

    `recommend.py` zips `usable[i]` with `labels[i]`, so returning the canonical
    permutation would shift every cluster id onto the wrong environment row.
    """
    out = [0] * n
    for pos, orig in enumerate(order):
        out[orig] = int(labels[pos])
    return out


def _result(k, labels, centroids, hist, t0, degraded=None):
    return {"k": int(k), "labels": [int(x) for x in labels],
            "centroids": [[float(y) for y in row] for row in centroids],
            "bic_history": hist, "runtime_ms": (time.perf_counter() - t0) * 1000.0,
            "degraded": degraded}



def _distance_sq(a, b):
    return sum((float(x) - float(y)) ** 2 for x, y in zip(a, b))


def _fallback_assign(points, centroids):
    return [min(range(len(centroids)), key=lambda c: _distance_sq(point, centroids[c]))
            for point in points]


def _fallback_lloyd_iterate(points, initial_centroids, k: int, max_iter: int):
    """CPU Lloyd pass used when `keras.ops` is unavailable; returns Python lists."""
    try:
        import numpy as np
    except Exception:  # NumPy is an accelerator here, not a hard dependency.
        np = None

    if np is not None:
        X = np.asarray(points, dtype=np.float64)
        C = np.asarray(initial_centroids, dtype=np.float64)
        labels = None
        for _ in range(max(1, int(max_iter))):
            distances = np.sum((X[:, None, :] - C[None, :, :]) ** 2, axis=2)
            current = np.argmin(distances, axis=1).astype(np.int64).tolist()
            if labels is not None and current == labels:
                break
            labels = current
            counts = np.bincount(labels, minlength=k).astype(np.float64)
            sums = np.zeros((k, X.shape[1]), dtype=np.float64)
            np.add.at(sums, np.asarray(labels, dtype=np.int64), X)
            C = sums / np.maximum(counts, 1.0)[:, None]
        return [int(x) for x in (labels or [0] * len(points))], C.tolist()

    X = [list(map(float, point)) for point in points]
    C = [list(map(float, center)) for center in initial_centroids]
    labels = None
    for _ in range(max(1, int(max_iter))):
        current = _fallback_assign(X, C)
        if labels is not None and current == labels:
            break
        labels = current
        counts = [0] * k
        sums = [[0.0] * len(X[0]) for _ in range(k)]
        for point, label in zip(X, labels):
            counts[label] += 1
            for j, value in enumerate(point):
                sums[label][j] += value
        C = [[value / max(counts[i], 1) for value in sums[i]] for i in range(k)]
    return [int(x) for x in (labels or [0] * len(X))], C


def _fallback_lloyd(points, k: int, seed: int, max_iter: int):
    """K-means++ + Lloyd using CPU math when Keras is unavailable."""
    n = len(points)
    rnd = random.Random(seed)
    centers = [list(points[rnd.randrange(n)])]
    try:
        import numpy as np
    except Exception:
        np = None

    if np is not None:
        X = np.asarray(points, dtype=np.float64)
        for _ in range(1, k):
            C = np.asarray(centers, dtype=np.float64)
            dists = np.min(np.sum((X[:, None, :] - C[None, :, :]) ** 2, axis=2), axis=1).tolist()
            total = sum(dists)
            if total <= 0.0:
                centers.append(list(points[rnd.randrange(n)]))
                continue
            target = rnd.random() * total
            acc, pick = 0.0, n - 1
            for i, distance in enumerate(dists):
                acc += float(distance)
                if acc >= target:
                    pick = i
                    break
            centers.append(list(points[pick]))
    else:
        for _ in range(1, k):
            dists = [min(_distance_sq(point, center) for center in centers) for point in points]
            total = sum(dists)
            if total <= 0.0:
                centers.append(list(points[rnd.randrange(n)]))
                continue
            target = rnd.random() * total
            acc, pick = 0.0, n - 1
            for i, distance in enumerate(dists):
                acc += distance
                if acc >= target:
                    pick = i
                    break
            centers.append(list(points[pick]))
    return _fallback_lloyd_iterate(points, centers, k, max_iter)


def _fallback_bic(points, labels, centroids, k: int) -> float:
    """Same BIC objective as `_bic`, without requiring a Keras backend."""
    n = len(points)
    d = len(points[0]) if n else 0
    if not n or not d or not k:
        return float('-inf')
    try:
        import numpy as np
    except Exception:
        np = None
    if np is not None:
        X = np.asarray(points, dtype=np.float64)
        C = np.asarray(centroids, dtype=np.float64)
        L = np.asarray(labels, dtype=np.int64)
        sse = float(np.sum((X - C[L]) ** 2))
        counts = np.bincount(L, minlength=k).tolist()
    else:
        sse = sum(_distance_sq(point, centroids[label]) for point, label in zip(points, labels))
        counts = [0] * k
        for label in labels:
            counts[label] += 1
    sigma2 = max(sse / float(n * d), 1e-12)
    ll = 0.0
    for count in counts:
        if count <= 0:
            continue
        ll += count * math.log(count / float(n)) - (count * d / 2.0) * math.log(2.0 * math.pi * sigma2) - (count - 1) / 2.0
    return ll - (k * (d + 1)) / 2.0 * math.log(n)


def _xmeans_cpu(points, order, kcap, seed, max_iter, t0):
    """Deterministic CPU fallback; never marks valid vector clustering as degraded."""
    n = len(points)
    X = [list(map(float, points[i])) for i in order]
    if len({tuple(point) for point in X}) == 1 or kcap < 2:
        return _result(1, [0] * n, [X[0]], [], t0)
    try:
        labels, centroids = _fallback_lloyd(X, 2, seed, max_iter)
        k, hist, improved = 2, [], True
        while k < kcap and improved:
            improved = False
            bic_before = _fallback_bic(X, labels, centroids, k)
            candidates = []
            for ci in range(k):
                members = [i for i, label in enumerate(labels) if label == ci]
                if len(members) < 4:
                    continue
                sub = [X[i] for i in members]
                sub_labels, sub_centroids = _fallback_lloyd(sub, 2, seed + 1000 + ci, max_iter)
                if len(set(sub_labels)) < 2:
                    continue
                candidate_labels = list(labels)
                for j, member in enumerate(members):
                    candidate_labels[member] = ci if sub_labels[j] == 0 else k
                candidate_centroids = [list(center) for center in centroids]
                candidate_centroids[ci] = list(sub_centroids[0])
                candidate_centroids.append(list(sub_centroids[1]))
                bic_after = _fallback_bic(X, candidate_labels, candidate_centroids, k + 1)
                if bic_after > bic_before:
                    candidates.append((bic_after, candidate_centroids))
            for _bic_candidate, candidate_centroids in sorted(candidates, key=lambda item: -item[0]):
                polished_labels, polished_centroids = _fallback_lloyd_iterate(
                    X, candidate_centroids, k + 1, max_iter)
                bic_polished = _fallback_bic(X, polished_labels, polished_centroids, k + 1)
                if bic_polished > bic_before:
                    labels, centroids = polished_labels, polished_centroids
                    k += 1
                    hist.append({"k": k, "bic": bic_polished})
                    improved = True
                    break
        return _result(k, _restore(labels, order, n), centroids, hist, t0)
    except Exception as exc:  # Valid input should not require a backend to cluster.
        return _result(1, [0] * n, [X[0]], [], t0,
                       degraded=f"xmeans_fallback_failed: {type(exc).__name__}: {str(exc)[:120]}")


def xmeans(points, k_max: int = None, seed: int = 0, max_iter: int = MAX_ITER) -> dict:
    t0 = time.perf_counter()
    pts = [list(map(float, p)) for p in (points or [])]
    n = len(pts)
    if n == 0:
        return _result(0, [], [], [], t0)
    if n == 1:
        return _result(1, [0], [pts[0]], [], t0)
    kk = kkeras.load_keras()
    kcap = min(int(k_max or k_max_for(n)), KMAX_CAP, n)
    if len({tuple(p) for p in pts}) == 1 or kcap < 2:
        return _result(1, [0] * n, [pts[0]], [], t0)
    # RF-2006/RNF-2001 (item 4): the pass must depend on the SET of points, never on the
    # caller's row order. The SQL feed orders rows by `turn_id` (a content hash), so every
    # new turn reshuffled the input and `k` swung 3..7 on identical data. `_lloyd` seeds the
    # first centre by index and k-means++ walks the target in row order - both become
    # order-independent once the points are visited in a canonical order.
    order = sorted(range(n), key=lambda i: tuple(pts[i]))
    if kk is None:
        return _xmeans_cpu(pts, order, kcap, seed, max_iter, t0)
    ops = kk.ops
    X = ops.convert_to_tensor([pts[i] for i in order], dtype="float32")
    try:
        labels, centroids = _lloyd(X, 2, seed, max_iter, ops)
        k = 2
        hist = []
        improved = True
        while k < kcap and improved:
            improved = False
            bic_before = _bic(ops, X, labels, centroids, k)
            candidates = []
            for ci in range(k):
                members = [i for i, l in enumerate(labels) if l == ci]
                if len(members) < 4:
                    continue
                sub = ops.take(X, ops.cast(ops.convert_to_tensor(members), "int64"), axis=0)
                sub_labels, sub_centroids = _lloyd(sub, 2, seed + 1000 + ci, max_iter, ops)
                if len(set(sub_labels)) < 2:
                    continue
                cand_labels = list(labels)
                for j, m in enumerate(members):
                    cand_labels[m] = ci if sub_labels[j] == 0 else k
                # labels: the split cluster (ci) keeps its id for the first child and the NEW id `k`
                # for the second — so the centroid array must keep every existing position and APPEND
                # the second child at index k (inserting both at ci shifted the other labels).
                cand_centroids = list(centroids)
                cand_centroids[ci] = sub_centroids[0]
                cand_centroids.append(sub_centroids[1])
                bic_after = _bic(ops, X, cand_labels, cand_centroids, k + 1)
                if bic_after > bic_before:
                    candidates.append((bic_after, cand_centroids))
            for bic_candidate, cand_centroids in sorted(candidates, key=lambda t: -t[0]):
                pl, pc = _lloyd_iterate(X, ops.convert_to_tensor(cand_centroids, dtype="float32"),
                                        k + 1, max_iter, ops)
                if pl is None:
                    continue
                polished_labels = [int(v) for v in ops.convert_to_numpy(pl)]
                polished_centroids = [[float(x) for x in row] for row in ops.convert_to_numpy(pc)]
                bic_polished = _bic(ops, X, polished_labels, polished_centroids, k + 1)
                if bic_polished > bic_before:
                    labels, centroids = polished_labels, polished_centroids
                    k += 1
                    hist.append({"k": k, "bic": bic_polished})
                    improved = True
                    break
        return _result(k, _restore(labels, order, n), centroids, hist, t0)
    except Exception as exc:                                   # pragma: no cover - degraded path
        return _result(1, [0] * n, [pts[0]], [], t0, degraded=f"xmeans_failed: {type(exc).__name__}: {str(exc)[:120]}")
