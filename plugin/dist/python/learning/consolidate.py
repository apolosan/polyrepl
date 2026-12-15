"""RF-570..572 + user requirement: AUTOMATIC consolidation (embedding + clustering) every turn.

Pipeline (runs with no agent in the loop; usable as `python3 -m learning.consolidate`):
  1. ingest the append-only telemetry JSONL into SQLite (idempotent);
  2. HARD GATE: below MIN_PATTERN_SAMPLES (20) samples the pipeline stops — no clustering and
     no generalization happen at all (status `ok`, reason `insufficient_samples`);
  3. rebuild the 1024-dim capability fingerprints from the stored rows (no raw text anywhere);
  4. load the PRE-TRAINED auto-encoder (shipped artifact) and store the latent code of every
     turn — RF-AE-OFFLINE: INFERENCE ONLY, the extension never trains;
  5. cluster the latents with X-Means (kmax = sqrt(n), calibrated penalty factor);
  6. compute per-cluster sessions / intra-similarity / stability (Jaccard vs the previous run)
     and mark candidates with the same rules used at promotion time;
  7. synthesize + write skills for candidates only, then release the lock.

Bounded by `consolidation_timeout_ms`; resumable (`meta.last_processed_turn`) and safe to run
concurrently thanks to `.agent/learning/.consolidate.lock`.
"""
import json
import re
import os
import sys
import time

from . import clusters as CL, config, embed as EB, reduce as RD, skills as SK, store as ST, telemetry as TL, train as TR, xmeans as XM

LOCK_NAME = ".consolidate.lock"


def lock_path(project_root: str) -> str:
    return os.path.join(config.learning_dir(project_root), LOCK_NAME)


def acquire_lock(project_root: str) -> bool:
    """Returns True when this process owns the lock; stale locks (older than lock_ttl_s) are stolen."""
    config.ensure(project_root)
    path = lock_path(project_root)
    cfg = config.ensure(project_root)
    ttl = float(cfg.get("lock_ttl_s", 900))
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as fh:
                info = json.load(fh)
            age = time.time() - float(info.get("ts", 0))
        except Exception:
            age = ttl + 1
        if age < ttl:
            return False
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"pid": os.getpid(), "ts": time.time()}, fh)
    return True


def release_lock(project_root: str) -> None:
    try:
        os.remove(lock_path(project_root))
    except OSError:
        pass


def _turn_record(row) -> dict:
    _id, ts, session, turn_index, code_hash, status, script_bytes, caps, duration_ms = row
    cap = {}
    try:
        cap = json.loads(caps) if caps else {}
    except Exception:
        cap = {}
    return {"ts": ts, "session": session, "turn_index": turn_index, "code_hash": code_hash,
            "status": status, "script_bytes": script_bytes, "duration_ms": duration_ms,
            "packs": cap.get("packs") or [], "libs": cap.get("libs") or [],
            "verbs": cap.get("verbs") or [],
            "classes": cap.get("capability_classes") or cap.get("classes") or []}


def _fingerprints(rows: list) -> list:
    return [EB.embed(_turn_record(row)) for row in rows]


def _label_for(members_rows: list) -> str:
    packs, verbs = {}, {}
    for row in members_rows:
        rec = _turn_record(row)
        for pack in rec["packs"]:
            packs[pack] = packs.get(pack, 0) + 1
        for verb in rec["verbs"]:
            verbs[verb] = verbs.get(verb, 0) + 1
    top_packs = [p for p, _ in sorted(packs.items(), key=lambda kv: -kv[1])[:2]]
    top_verbs = [v for v, _ in sorted(verbs.items(), key=lambda kv: -kv[1])[:3]]
    return " ".join(top_packs) + " " + "->".join(top_verbs) if top_packs or top_verbs else "unnamed pattern"


def _intra_similarity(latents: list, cap_pairs: int = 200) -> float:
    """Mean pairwise NORMALIZED cosine inside a cluster (scale invariant)."""
    def unit(v):
        norm = sum(x * x for x in v) ** 0.5
        return v if norm == 0 else [x / norm for x in v]
    if len(latents) < 2:
        return 0.0
    latents = [unit(v) for v in latents]
    total, pairs = 0.0, 0
    for i in range(len(latents)):
        for j in range(i + 1, len(latents)):
            total += EB.cosine(latents[i], latents[j])
            pairs += 1
            if pairs >= cap_pairs:
                return total / pairs
    return total / max(1, pairs)


def consolidate(project_root: str, *, force_synthesis: bool = False, synthesis: bool = True,
                timeout_ms: int = None, now: str = None) -> dict:
    """Runs the whole pipeline. Never raises; returns a report dict (status/reason/counters)."""
    project_root = os.path.abspath(project_root)
    cfg = config.ensure(project_root)
    limit_ms = int(timeout_ms if timeout_ms is not None else cfg.get("consolidation_timeout_ms", 20000))
    t0 = time.time()
    report = {"status": "ok", "reason": None, "turns": 0, "embedded_this_run": 0, "clusters": 0,
              "candidates": 0, "skills_created": 0, "skills_reused": 0,
              "suppressed_by_similarity": 0, "proactive_candidates": [], "max_stability": 0.0,
              "blocked_by_gate": {}, "near_misses": [], "promoted": 0, "promoted_slugs": [],
              "embed_dim": cfg.get("embed_dim", EB.EMBED_DIM), "latent_dim": 0, "ae": None,
              "aborted_runs_24h": 0,
              "min_pattern_samples": config.MIN_PATTERN_SAMPLES, "duration_ms": 0}
    if not acquire_lock(project_root):
        report["status"] = "locked"
        return report
    store = None
    try:
        store = ST.Store(project_root)
        try:
            report["aborted_runs_24h"] = int(store.recent_aborted_runs(hours=24))
        except Exception:
            pass
        store.ingest_jsonl(config.jsonl_path(project_root))
        total = store.count_turns()
        report["turns"] = total

        # HARD GATE (non-negotiable): no detection, no clustering, no generalization below 20.
        if total < config.MIN_PATTERN_SAMPLES:
            report["reason"] = "insufficient_samples"
            return report

        pending = store.pending_turns()
        report["embedded_this_run"] = len(pending)
        latent_dim = int(cfg.get("latent_dim", 48))
        report["latent_dim"] = latent_dim
        # RF-AE-OFFLINE (user requirement, 2026-09-19): the auto-encoder is trained exactly ONCE,
        # OUTSIDE the polyrepl execution scope, on fully random samples, and its weights SHIP WITH
        # THE PROJECT (learning/artifacts/ae_mlp.json). This layer runs INFERENCE ONLY — there is no
        # fit() and no runtime training anywhere below. A missing or architecture-incompatible
        # artifact degrades EXPLICITLY instead of silently training: that silent training is what
        # made every slow host hang and what made the test suite non-deterministic.
        ae_reducer = TR.load_artifact(cfg)
        report["ae"] = "artifact" if ae_reducer is not None else "artifact_unavailable"

        if pending:
            if ae_reducer is None:
                report["status"] = "degraded"
                report["reason"] = "ae_artifact_unavailable"
                report["latent_dim"] = 0
                report["duration_ms"] = int((time.time() - t0) * 1000)
                return report
            # RNF-570: build the batch and persist it in ONE transaction. Calling put_vector() per
            # pending turn cost one fsync each, which hung the suite on slow-sync hosts.
            batch = [(int(row[0]), ae_reducer.transform([EB.embed(_turn_record(row))])[0])
                     for row in pending]
            store.put_vectors(batch)
            store.set_meta("last_processed_turn", int(pending[-1][0]))
        else:
            latent_dim = int(cfg.get("latent_dim", 48))
            report["latent_dim"] = latent_dim

        if (time.time() - t0) * 1000 > limit_ms:
            store.record_run("consolidate", now, time.strftime("%Y-%m-%dT%H:%M:%S"), total, 0, "timeout")
            report["status"] = "timeout"
            report["reason"] = "timeout_after_embedding"
            return report

        rows = store.all_turns()
        vectors = [(int(r[0]), store.get_vector(int(r[0]))) for r in rows]
        vectors = [(tid, v) for tid, v in vectors if v]
        if len(vectors) < config.MIN_PATTERN_SAMPLES:
            report["reason"] = "insufficient_vectors"
            return report

        points = [v for _t, v in vectors]
        # Rule of thumb applied to the LIVE corpus: kmax = sqrt(n) (capped at 64). The stored
        # config value is a bootstrap snapshot (n=0 at first run) and must not freeze the ceiling.
        kmax = max(2, min(int(cfg.get("kmax_max", 64) or 64), int(len(points) ** 0.5)))
        model = XM.XMeans(kmin=2, kmax=kmax, max_iter=15, seed=1,
                          penalty_factor=float(cfg.get("penalty_factor", 5.0))).fit(points)
        run_id = store.record_run("consolidate", now, time.strftime("%Y-%m-%dT%H:%M:%S"),
                                  len(points), model.k, "ok", {"latent_dim": latent_dim})
        previous = store.previous_members(run_id)

        by_turn = {tid: idx for idx, (tid, _v) in enumerate(vectors)}
        turn_sessions = {int(r[0]): r[2] for r in rows}
        built = []
        audit_suppressed = []
        max_stability = 0.0
        for cid in range(model.k):
            member_idx = [i for i, lab in enumerate(model.labels) if lab == cid]
            members = [vectors[i][0] for i in member_idx]
            latents = [vectors[i][1] for i in member_idx]
            member_rows = [r for r in rows if int(r[0]) in set(members)]
            jaccard = 0.0
            if previous and members:
                now_set = set(members)
                for prev_members in previous.values():
                    union = len(now_set | prev_members)
                    if union:
                        jaccard = max(jaccard, len(now_set & prev_members) / union)
            max_stability = max(max_stability, jaccard)
            entry = {
                "label": _label_for(member_rows),
                "centroid": model.centroids[cid] if cid < len(model.centroids) else [],
                "dim": latent_dim,
                "size": len(members),
                "sessions": len({turn_sessions.get(m, "?") for m in members}),
                "intra_sim": _intra_similarity(latents),
                "stability": jaccard,
                "members": members,
                "created_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "stages": [{"verb": v} for v in _stages(member_rows)],
            }
            if not members:
                continue                      # never persist an empty (phantom) cluster
            # S9: the audit needs the cluster's OWN turns as DICTS — the store hands back sqlite
            # rows (tuples), and every audit helper is key-based.
            entry["records"] = [_turn_record(row) for row in member_rows]
            veto = CL.audit_veto(entry, cfg)
            # candidacy is decided AFTER the sibling centroids are known (see the separation pass)
            if veto is not None:
                audit_suppressed.append(veto)
                try:  # S17 journal: a suppressed candidate is an event, not a silence
                    from . import journal as _journal

                    _journal.append_event(project_root, "veto", outcome=str(veto.get("stat") or "suppressed"),
                                          sig=None, source="py")
                except Exception:
                    pass
            built.append(entry)

        # RF-SEPARATION: `separation = intra_sim - max cosine to a sibling centroid` — a relative,
        # scale-free criterion, so the verdict does not move when the encoder's cosine scale moves.
        for entry in built:
            rivals = [CL.centroid_similarity(entry.get("centroid") or [], other.get("centroid") or [])
                      for other in built if other is not entry]
            # A LONE cluster carries no separation evidence at all: defaulting to `intra_sim` would
            # label it "perfectly separated" and promote it (measured: separation 0.9999 for a single
            # cluster). Absence of siblings is absence of evidence -> not promotable (-1.0).
            entry["separation"] = (float(entry.get("intra_sim", 0.0)) - max(rivals)) if rivals else -1.0
        for entry in built:
            # RF-GATE-VERDICT (audit F-02/F-03): one rule, two views — the stored row carries the
            # verdict AND the gate that produced it, so a past zero-candidate run stays diagnosable.
            verdict = CL.candidate_verdict(entry, cfg)
            entry["is_candidate"] = verdict["ok"]
            entry["gate"] = verdict["gate"]
            entry["gate_value"] = verdict["value"]
            entry["gate_threshold"] = verdict["threshold"]
            entry["gate_gap"] = verdict["gap"]

        store.save_clusters(run_id, built)
        report["clusters"] = len(built)
        candidates = [c for c in built if c["is_candidate"]]
        report["candidates"] = len(candidates)
        report["separation_min"] = float(cfg.get("separation_min", 0.05))
        report["max_separation"] = max([float(c.get("separation", 0.0)) for c in built] or [0.0])
        report["suppressed_by_separation"] = sum(
            1 for c in built if float(c.get("separation", 0.0)) < float(cfg.get("separation_min", 0.05)))
        report["suppressed_by_audit"] = len(audit_suppressed)
        report["suppressed_audit"] = audit_suppressed
        report["max_stability"] = round(max_stability, 4)
        # RF-GATE-VERDICT (audit F-02/F-07): a zero-candidate run must NAME its cause and rank the
        # closest misses, otherwise "bad corpus" and "one gate blocked" look identical.
        report["blocked_by_gate"] = CL.blocked_by_gate(built, cfg)
        report["near_misses"] = CL.near_misses(built, cfg, limit=5)

        # ---- generalization with the MINIMUM SIMILARITY CRITERION -------------------
        # A candidate that matches an existing skill (signature / centroid >= dedup_similarity_min
        # / member Jaccard >= dedup_member_jaccard_min) is REUSED: support grows and the artifact is
        # refreshed IN PLACE. New artifacts are only created for genuinely new behaviors.
        created = reused = suppressed = 0
        now_ts = now or time.strftime("%Y-%m-%dT%H:%M:%S")
        existing = store.skill_rows()
        if synthesis and candidates:
            for cluster in CL.rank(candidates):
                if (time.time() - t0) * 1000 > limit_ms:
                    report["status"] = "timeout"
                    report["reason"] = "timeout_during_synthesis"
                    break
                signature = SK.signature_for(cluster)
                candidate = {"slug": SK.slug_for(cluster), "signature": signature,
                             "centroid": cluster.get("centroid") or [],
                             "members": cluster.get("members") or []}
                match = SK.coverage_match(candidate, existing, cfg)
                if match:
                    store.touch_skill(match["slug"], signature, cluster.get("centroid") or [],
                                      cluster.get("members") or [], now_ts)
                    SK.refresh_skill(project_root, SK.synthesize({**cluster, "slug": match["slug"]}))
                    reused += 1
                    continue
                artifact = SK.synthesize(cluster)
                artifact_path = os.path.join(config.learning_dir(project_root), "skills",
                                             artifact["slug"] + ".py")
                if os.path.exists(artifact_path):
                    suppressed += 1          # file already there: never duplicate
                    continue
                SK.write_skill(project_root, artifact)
                store.register_skill(artifact["slug"], artifact["kind"], artifact_path,
                                     artifact["docstring"], signature, cluster.get("centroid") or [],
                                     cluster.get("members") or [], run_id, now_ts)
                created += 1
                for row in existing:         # a bigger pattern supersedes the smaller ones
                    if row.get("demoted") or row.get("superseded_by") or row["slug"] == artifact["slug"]:
                        continue
                    jac = SK._jaccard(cluster.get("members"), row.get("members"))
                    size_new = len(cluster.get("members") or [])
                    size_old = max(1, len(row.get("members") or []))
                    if jac >= float(cfg.get("dedup_member_jaccard_min", 0.5)) and \
                       size_new >= float(cfg.get("dedup_superset_ratio", 1.5)) * size_old:
                        store.set_superseded(row["slug"], artifact["slug"])
                existing = store.skill_rows()
        report["skills_created"] = created
        report["skills_reused"] = reused
        report["suppressed_by_similarity"] = suppressed

        # RF-AUTO-PROMOTION (requirement R2): the pipeline — not the store primitive — promotes.
        # `write_skill()` stays inert on purpose (pinned by RF-574), and the DECISION belongs here
        # because only here is the full gate evidence known. `auto_promote=false` restores the old
        # behaviour without touching a single artifact.
        promoted_slugs = []
        if bool(cfg.get("auto_promote", True)):
            for cluster in CL.rank(candidates):
                slug = SK.slug_for(cluster)
                try:
                    # One policy, one place: `should_promote` re-checks the verdict (defense in
                    # depth) and refuses to undo a demotion.
                    if CL.should_promote(cluster, cfg, demoted=SK.is_demoted(project_root, slug)) \
                            and not SK.is_promoted(project_root, slug):
                        SK.promote(project_root, slug)
                        promoted_slugs.append(slug)
                        try:  # auditability: an automatic action must be as visible as a manual one
                            from . import journal as _journal

                            _journal.append_event(
                                project_root, "promote", outcome="auto", slug=slug,
                                sig=SK.signature_for(cluster), source="py",
                                size=int(cluster.get("size") or 0))
                        except Exception:
                            pass
                except Exception:
                    pass                           # promotion must never break the pipeline
        report["promoted"] = len(promoted_slugs)
        report["promoted_slugs"] = promoted_slugs

        # RF-AUTO-INVOCATION (requirement R3): the behavior that was just promoted is IMMEDIATELY
        # reusable, so the run reports how to use it. The arm comes from `invoke.plan` — `surface`
        # unless the artifact declares itself executable AND proves equivalence.
        reuse = []
        try:
            from . import invoke as _invoke

            rows = store.skill_rows()
            for cluster in CL.rank(candidates):
                decision = _invoke.plan(_turn_record_from_cluster(cluster), rows, cfg)
                line = _invoke.report_line(decision)
                if line:
                    reuse.append(line)
        except Exception:
            pass
        report["reuse"] = reuse

        # Proactive surface: only behaviors with NO healthy skill covering them AND never shown.
        proactive = []
        for cluster in built:
            if not cluster.get("is_candidate"):
                continue
            signature = SK.signature_for(cluster)
            if store.is_surfaced(signature):
                continue
            covered = SK.coverage_match({"slug": SK.slug_for(cluster), "signature": signature,
                                         "centroid": cluster.get("centroid") or [],
                                         "members": cluster.get("members") or []},
                                        store.skill_rows(), cfg)
            if covered:
                continue
            proactive.append({"signature": signature, "label": cluster.get("label")})
        report["proactive_candidates"] = proactive
        return report
    except Exception as exc:  # noqa: BLE001 - a background job must never explode
        report["status"] = "error"
        report["reason"] = f"{type(exc).__name__}: {exc}"
        return report
    finally:
        if store is not None:
            try:
                store.close()
            except Exception:
                pass
        report["duration_ms"] = int((time.time() - t0) * 1000)
        release_lock(project_root)


def _turn_record_from_cluster(cluster: dict) -> dict:
    """The capability identity of a CLUSTER, in the same shape `_turn_record` gives a turn.

    `invoke.plan` matches an incoming turn against stored skills, so the caller needs the cluster in
    the record notation (packs/verbs) rather than the cluster notation (stages).
    """
    packs, verbs = [], []
    for stage in cluster.get("stages") or []:
        if isinstance(stage, dict):
            if stage.get("pack") and stage["pack"] not in packs:
                packs.append(stage["pack"])
            if stage.get("verb"):
                verbs.append(stage["verb"])
    return {"packs": sorted(packs), "verbs": verbs, "centroid": cluster.get("centroid") or []}


def _stages(member_rows: list) -> list:
    verbs = {}
    for row in member_rows:
        for verb in _turn_record(row)["verbs"]:
            verbs[verb] = verbs.get(verb, 0) + 1
    return [v for v, _ in sorted(verbs.items(), key=lambda kv: -kv[1])[:4]]


def surface(project_root: str, signature: str) -> bool:
    """Marks a proactive candidate as shown (persisted, so it survives restarts/other sessions).

    The envelope is the caller: it prints the line and then records it here, which is what stops
    the same behavior from being proposed again and again.
    """
    store = ST.Store(project_root)
    try:
        store.mark_surfaced(signature)
        try:  # S17: the persisted mark is observable (the host logs the REQUEST, this logs the FACT)
            from . import journal as _journal

            _journal.append_event(project_root, "proactive_surfaced", outcome="marked",
                                  sig=signature, source="py")
        except Exception:
            pass
        return True
    finally:
        store.close()


# _STATUS_WRAPPER (RF-610): single funnel for the status card, on EVERY terminal path —
# ok, insufficient samples, cooldown, locked or exception. The card is derived data: failures to
# write it are swallowed so the pipeline contract (and its report) never changes.
_consolidate_impl = consolidate


def consolidate(project_root: str, *args, **kwargs):  # noqa: F811 - intentional public wrapper
    from . import status as _status

    started = time.time()
    try:
        report = _consolidate_impl(project_root, *args, **kwargs)
    except Exception as exc:  # pragma: no cover - defensive: the card must exist even on failure
        _status.write_card(project_root, {"status": "error", "reason": str(exc)[:120]},
                           int((time.time() - started) * 1000))
        raise
    _status.write_card(project_root, report, int((time.time() - started) * 1000))
    try:  # RF-641: keep the visible bundle in step with what was just generalized
        from . import bundle as _bundle

        _bundle.sync(project_root)
    except Exception:
        pass
    return report


def main(argv=None) -> int:
    """CLI entry point: `python3 -m learning.consolidate --project-root <dir>`."""
    argv = list(sys.argv[1:] if argv is None else argv)
    root = os.environ.get("PYREPL_PROJECT_ROOT") or os.getcwd()
    for i, token in enumerate(argv):
        if token == "--project-root" and i + 1 < len(argv):
            root = argv[i + 1]
    if "--mark-surfaced" in argv:
        # S3: record that the envelope displayed this proposal. The signature is UNTRUSTED input —
        # refuse anything that is not a plain token instead of writing it to the store.
        index = argv.index("--mark-surfaced")
        raw = argv[index + 1] if index + 1 < len(argv) else ""
        signature = str(raw).strip()
        if not re.fullmatch(r"[a-z0-9_][a-z0-9_|.:+-]{0,63}", signature):
            print(json.dumps({"error": "invalid signature", "marked": False}), file=sys.stderr)
            return 2
        surface(root, signature)
        print(json.dumps({"marked": signature, "project_root": root}, sort_keys=True))
        return 0
    report = consolidate(root)
    print(json.dumps(report, sort_keys=True))
    return 0 if report["status"] in ("ok", "locked", "timeout") else 1


if __name__ == "__main__":  # pragma: no cover - direct script execution
    sys.exit(main())
