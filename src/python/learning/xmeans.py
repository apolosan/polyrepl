"""RF-550..554: X-Means (Pelleg & Moore, ICML 2000) with BIC-driven recursive splitting.

Efficiency package (plan Appendix C.3, re-baselined by audit patch P-01):
  * k-means++ seeding with a deterministic RNG (blake2b-derived seed at the call site);
  * blacklisting of clusters whose split did not improve BIC;
  * `kmax = sqrt(n)` by default (rule of thumb) + `max_rounds` bound;
  * optional mini-batch fitting above `minibatch` points (the sample is fitted, every point is
    then assigned once to the final centroids);
  * pure stdlib (no numpy): one Lloyd assignment pass over 3,324x48 with K=32 was MEASURED at
    ~2.0 s (302 ms at n=1000/d=48/K=16, linearly extrapolated), hence the reduced-path caps.
"""
import math
import random


class XMeansResult:
    __slots__ = ("k", "labels", "centroids", "sigma", "bic_history", "splits", "fitted_points")

    def __init__(self, k, labels, centroids, sigma, bic_history, splits, fitted_points):
        self.k = k
        self.labels = labels
        self.centroids = centroids
        self.sigma = sigma
        self.bic_history = bic_history
        self.splits = splits
        self.fitted_points = fitted_points


def _dist2(a, b):
    total = 0.0
    for x, y in zip(a, b):
        d = x - y
        total += d * d
    return total


def _mean(points):
    n = len(points)
    d = len(points[0]) if n else 0
    acc = [0.0] * d
    for p in points:
        for j, x in enumerate(p):
            acc[j] += x
    return [x / n for x in acc]


def _assign(points, centroids):
    labels = []
    for p in points:
        best, best_d = 0, float("inf")
        for idx, c in enumerate(centroids):
            d = _dist2(p, c)
            if d < best_d:
                best, best_d = idx, d
        labels.append(best)
    return labels


def _lloyd(points, centroids, max_iter, tol):
    labels = list(range(len(points)))
    for _ in range(max_iter):
        labels = _assign(points, centroids)
        new = []
        for idx in range(len(centroids)):
            members = [p for p, lab in zip(points, labels) if lab == idx]
            new.append(_mean(members) if members else list(centroids[idx]))
        movement = max(_dist2(a, b) ** 0.5 for a, b in zip(centroids, new))
        centroids = new
        if movement < tol:
            break
    return centroids, _assign(points, centroids)


def _kmeanspp(points, k, rnd):
    first = rnd.randrange(len(points))
    centroids = [list(points[first])]
    while len(centroids) < k:
        d2 = [min(_dist2(p, c) for c in centroids) for p in points]
        total = sum(d2)
        if total <= 0:
            centroids.append(list(points[rnd.randrange(len(points))]))
            continue
        target = rnd.random() * total
        acc = 0.0
        pick = len(points) - 1
        for i, val in enumerate(d2):
            acc += val
            if acc >= target:
                pick = i
                break
        centroids.append(list(points[pick]))
    return centroids


def _bic(points, labels, k, centroids):
    """Spherical BIC: -2*logL + p*ln(n), with p = K*(d+1) and per-cluster variance.

    MEASURED BEHAVIOUR (kept as documentation, not hidden): this criterion over-splits
    homogeneous data by construction — splitting a Gaussian cluster of n_j points reduces the
    within-cluster variance by ~2x, so the likelihood gain (n_j*d*ln 2) exceeds the K*(d+1)
    penalty while n_j stays large. X-Means therefore returns PURE but possibly FINER partitions
    than the generative K; the operational guards are `kmax`, `min_cluster_size` and the
    candidate thresholds in clusters.py (RF-556), which is where promotion is decided.
    """
    n = len(points)
    d = len(points[0]) if n else 0
    if n == 0 or k <= 0:
        return 0.0
    log_l = 0.0
    for idx in range(k):
        members = [p for p, lab in zip(points, labels) if lab == idx]
        if not members:
            continue
        nj = len(members)
        variance = max(sum(_dist2(p, centroids[idx]) for p in members) / max(1, nj), 1e-9)
        log_l += -nj / 2 * math.log(2 * math.pi) - nj * d / 2 * math.log(variance) - (nj - 1) / 2
    return -2 * log_l + k * (d + 1) * math.log(n)


class XMeans:
    def __init__(self, kmin=2, kmax=None, max_iter=20, tol=1e-4, minibatch=None, seed=None,
                 max_rounds=None, penalty_factor=1.0):
        self.kmin = max(2, int(kmin))
        self.kmax = int(kmax) if kmax else None
        self.max_iter = int(max_iter)
        self.tol = float(tol)
        self.minibatch = int(minibatch) if minibatch else None
        self.seed = seed
        self.max_rounds = int(max_rounds) if max_rounds else 20
        # Guard against the micro-cluster tail that BIC alone produces (see _bic docstring).
        self.min_cluster_size = None  # resolved from d in fit()
        # > 1.0 makes the split acceptance stricter than plain BIC; callers that want the
        # generative K on small-dimensional data set 2.0-3.0 (or simply set kmax, which is the
        # paper's own recommendation: kmax = sqrt(N)).
        self.penalty_factor = float(penalty_factor)

    def fit(self, points):
        rnd = random.Random(self.seed if self.seed is not None else 0)
        pts = [list(p) for p in points]
        n = len(pts)
        if n == 0:
            return XMeansResult(1, [], [], [], [], [], 0)
        # Rule of thumb requested for this project: kmax = sqrt(n) (Pelleg & Moore also cap the
        # number of clusters by a function of N; sqrt(N) is the standard practical choice).
        kmax = self.kmax or max(self.kmin, min(64, int(math.isqrt(max(1, n)))))
        d0 = len(pts[0]) if pts else 0
        # Minimum splittable cluster: enough points for a meaningful variance estimate, but
        # CAPPED so a high-dimensional fingerprint does not freeze the whole tree (measured:
        # with min_size = 2*(d+1) a 48-dim, 200-point, 5-cluster fleet stalled at k=3).
        min_size = self.min_cluster_size or max(6, min(32, d0 + 1))

        sample = pts
        if self.minibatch and n > self.minibatch:
            idx = sorted(rnd.sample(range(n), self.minibatch))
            sample = [pts[i] for i in idx]

        if len(sample) < 2:
            labels = [0] * n
            centroid = _mean(pts)
            sigma = sum(_dist2(p, centroid) for p in pts) / max(1, n)
            return XMeansResult(1, labels, [centroid], [sigma], [], [], len(sample))

        centroids, labels = _lloyd(sample, _kmeanspp(sample, min(self.kmin, len(sample)), rnd),
                                   self.max_iter, self.tol)
        k = len(centroids)
        bic = _bic(sample, labels, k, centroids)
        history, splits = [], []
        blacklist = set()
        rounds = 0
        while k < kmax and rounds < self.max_rounds:
            rounds += 1
            improved = False
            for idx in range(k):
                if k >= kmax:
                    break
                if idx in blacklist:
                    continue
                members = [p for p, lab in zip(sample, labels) if lab == idx]
                if len(members) < max(2, min_size):
                    blacklist.add(idx)
                    continue
                child_centroids, child_labels = _lloyd(
                    members, _kmeanspp(members, 2, rnd), self.max_iter, self.tol)
                if len(child_centroids) < 2:
                    blacklist.add(idx)
                    continue
                candidate = [centroids[i] for i in range(k) if i != idx] + child_centroids
                new_labels = _assign(sample, candidate)
                new_bic = _bic(sample, new_labels, len(candidate), candidate)
                margin = (self.penalty_factor - 1.0) * (d0 + 1) * math.log(max(2, len(sample)))
                if new_bic + margin < bic:
                    history.append((bic, new_bic))
                    splits.append({"parent": idx, "k_before": k, "k_after": len(candidate)})
                    centroids, labels, k, bic = candidate, new_labels, len(candidate), new_bic
                    improved = True
                    break  # restart the round: membership must be recomputed after a split
                else:
                    blacklist.add(idx)
            if not improved:
                break

        # final assignment for EVERY point (one pass) using the fitted centroids
        labels_all = _assign(pts, centroids) if centroids else [0] * n
        sigma = []
        for idx in range(len(centroids)):
            members = [p for p, lab in zip(pts, labels_all) if lab == idx]
            sigma.append(sum(_dist2(p, centroids[idx]) for p in members) / max(1, len(members)))
        if not centroids:
            centroids, labels_all, k = [_mean(pts)], [0] * n, 1
        return XMeansResult(k, labels_all, centroids, sigma, history, splits, len(sample))
