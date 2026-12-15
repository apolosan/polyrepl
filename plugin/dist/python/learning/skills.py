"""RF-570/571/574: deterministic skill synthesis, registry, and promotion lifecycle.

Safety gates (plan B9 / audit P-11): the emitted code is parsed with `ast`, must not call any
name in DANGEROUS_CALLS, must not embed absolute paths from the source turns, must carry a
docstring (that is what `list()`/`describe()` read) and must run from parameters ONLY.
Nothing auto-executes: `run()` requires an explicit call, and promotion is explicit too.
"""
import ast
import hashlib
import importlib.util
import json
import os
import re
import sqlite3
import time

from . import config

DANGEROUS_CALLS = {
    "system", "popen", "remove", "rmtree", "unlink", "kill", "Popen", "call", "check_output",
    "eval", "exec", "__import__", "spawn", "fork", "chmod", "chown",
}
_SKILLS_DIRNAME = "skills"
_SIDECAR = ".json"
RUNS_TABLE = """
CREATE TABLE IF NOT EXISTS skill_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, ts TEXT NOT NULL,
  ok INTEGER NOT NULL, error TEXT
);
"""


def slug_for(cluster: dict) -> str:
    """Deterministic slug: readable label stem + short hash of the stage signature."""
    label = str(cluster.get("label") or " ".join(str(s.get("verb", "")) for s in (cluster.get("stages") or [])))
    stem = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:32] or "pattern"
    digest = hashlib.blake2b(
        json.dumps(cluster.get("stages") or [], sort_keys=True).encode("utf-8"), digest_size=4
    ).hexdigest()
    return f"{stem}_{digest}"


def signature_for(cluster: dict) -> str:
    """Canonical, order-independent identity of a behavior: sorted packs + ordered stages."""
    stages = cluster.get("stages") or []
    packs = sorted({str(st.get("pack")) for st in stages if isinstance(st, dict) and st.get("pack")}
                   or {str(p) for p in (cluster.get("packs") or [])})
    verbs = [str(st.get("verb")) if isinstance(st, dict) else str(st) for st in stages]
    return "%s|%s" % (",".join(packs), ",".join(verbs))


def _packs_of(signature: str) -> set:
    """Packs carried by a signature, tolerant of canonical CSV and legacy JSON notations."""
    head = (signature or "").split("|")[0].strip().strip("[]")
    parts = [p.strip().strip("'\"") for p in re.split(r"[,\s]+", head)]
    return {p for p in parts if p}


def _jaccard(a, b) -> float:
    sa, sb = set(a or []), set(b or [])
    union = len(sa | sb)
    return 0.0 if union == 0 else len(sa & sb) / union


def _cosine(a, b) -> float:
    if not a or not b:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(x * x for x in b) ** 0.5
    return 0.0 if na == 0 or nb == 0 else dot / (na * nb)


def coverage_match(candidate: dict, existing: list, cfg: dict = None) -> dict:
    """MINIMUM SIMILARITY CRITERION: does an existing skill already cover this behavior?

    Order of evidence (cheapest first): canonical signature -> centroid cosine
    (>= dedup_similarity_min) -> member-set Jaccard (>= dedup_member_jaccard_min).
    Demoted or superseded skills never suppress a fresh proposal; they only prevent duplication
    through the file-exists check.
    Returns ``{"slug", "reason", "similarity"}`` or ``None`` when the behavior is genuinely new.
    """
    cfg = cfg or {}
    sim_min = float(cfg.get("dedup_similarity_min", 0.85))
    jac_min = float(cfg.get("dedup_member_jaccard_min", 0.5))
    sig = candidate.get("signature") or ""
    best = None
    for row in existing or []:
        if row.get("demoted") or row.get("superseded_by"):
            continue
        row_sig = row.get("signature") or ""
        if sig and row_sig and sig == row_sig:
            return {"slug": row["slug"], "reason": "signature", "similarity": 1.0}
        # Hard veto: disjoint capability families are DIFFERENT behaviors, no matter how close
        # their latent codes are (a shared task class such as `structured_parse` must not merge
        # `helpers.pdf` with `helpers.df`).
        cand_packs = _packs_of(sig)
        row_packs = _packs_of(row_sig)
        if cand_packs and row_packs and not (cand_packs & row_packs):
            continue
        sim = _cosine(candidate.get("centroid") or [], row.get("centroid") or [])
        if sim >= sim_min:
            return {"slug": row["slug"], "reason": "centroid", "similarity": round(sim, 4)}
        jac = _jaccard(candidate.get("members"), row.get("members"))
        if jac >= jac_min:
            cand = {"slug": row["slug"], "reason": "members", "similarity": round(jac, 4)}
            if best is None or cand["similarity"] > best["similarity"]:
                best = cand
    return best


def refresh_skill(root: str, artifact: dict) -> str:
    """Rewrites an existing artifact IN PLACE (same slug), preserving its promotion state."""
    return write_skill(root, artifact)


def _params_for(cluster: dict) -> list:
    """Parameters the skill needs: the mutable inputs implied by the observed artifacts."""
    return ["rows", "out"]


def synthesize(cluster: dict) -> dict:
    """Template-first code generation — pure, deterministic, and safe by construction."""
    slug = str(cluster.get("slug") or slug_for(cluster))
    verbs = [str(s.get("verb", "step")) for s in (cluster.get("stages") or [])]
    params = _params_for(cluster)
    label = str(cluster.get("label") or " -> ".join(verbs) or slug)
    docstring = (
        f"Reusable skill for the repeated pattern {label!r} "
        f"({int(cluster.get('size', 0))} turns across {int(cluster.get('sessions', 0))} sessions). "
        f"Call with {', '.join(params)}."
    )
    code = "\n".join([
        '"""%s' % docstring,
        "Generated by polyrepl learning.skills from an observed cluster (deterministic template).",
        '"""',
        "",
        "PARAMS = %r" % (params,),
        "STEPS = %r" % (verbs,),
        "",
        "",
        "def run(**params):",
        '    """%s"""' % docstring.replace('"', "'"),
        "    missing = [key for key in PARAMS if key not in params]",
        "    if missing:",
        '        raise ValueError("missing params: " + ",".join(missing))',
        '    parts = ["steps=" + ",".join(STEPS)]',
        "    for key in PARAMS:",
        '        parts.append(f"{key}={params[key]}")',
        '    return " ".join(parts)',
        "",
    ])
    return {"slug": slug, "kind": "function", "code": code, "docstring": docstring,
            "params": params, "stages": verbs, "label": label}


def _skills_dir(root: str) -> str:
    return os.path.join(config.learning_dir(root), _SKILLS_DIRNAME)


def write_skill(root: str, artifact: dict) -> str:
    """Writes `<slug>.py` plus a metadata sidecar, so listing never executes generated code."""
    d = _skills_dir(root)
    os.makedirs(d, exist_ok=True)
    code = artifact["code"]
    tree = ast.parse(code)                                  # gate 1: syntactically valid
    for node in ast.walk(tree):                             # gate 2: no dangerous calls
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in DANGEROUS_CALLS:
                raise ValueError(f"dangerous call rejected: {node.func.id}")
        if isinstance(node, ast.Attribute) and node.attr in DANGEROUS_CALLS:
            raise ValueError(f"dangerous attribute rejected: {node.attr}")
    if "/home/" in code or "/tmp/" in code:                 # gate 3: no absolute paths
        raise ValueError("absolute path leaked into the generated skill")
    if not artifact.get("docstring", "").strip():           # gate 4: discoverability
        raise ValueError("generated skill must carry a docstring")
    path = os.path.join(d, f"{artifact['slug']}.py")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(code)
    with open(os.path.join(d, f"{artifact['slug']}{_SIDECAR}"), "w", encoding="utf-8") as fh:
        json.dump({k: artifact[k] for k in ("slug", "kind", "docstring", "params", "stages", "label")},
                  fh, indent=2, sort_keys=True)
    # Register the row so the promotion lifecycle (RF-574) has something to update.
    # Register the row only if it does not exist yet: an in-place REFRESH must preserve the
    # dedup metadata (signature/centroid/members/support_runs) and the promotion state.
    conn = _conn(root)
    conn.execute(
        "INSERT OR IGNORE INTO skills (slug, kind, path, docstring, created_at, promoted)"
        " VALUES (?,?,?,?,?, 0)",
        (artifact["slug"], artifact["kind"], path, artifact["docstring"],
         time.strftime("%Y-%m-%dT%H:%M:%S")),
    )
    conn.commit()
    conn.close()
    return path


def _conn(root: str) -> sqlite3.Connection:
    config.ensure(root)
    conn = sqlite3.connect(config.db_path(root))
    conn.executescript(RUNS_TABLE)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS skills (slug TEXT PRIMARY KEY, kind TEXT NOT NULL, path TEXT NOT NULL,"
        " docstring TEXT NOT NULL, created_at TEXT, promoted INTEGER DEFAULT 0)"
    )
    conn.commit()
    return conn


def list_skills(root: str) -> list:
    d = _skills_dir(root)
    if not os.path.isdir(d):
        return []
    out = []
    for name in sorted(os.listdir(d)):
        if name.endswith(_SIDECAR):
            with open(os.path.join(d, name), encoding="utf-8") as fh:
                out.append(json.load(fh))
    return out


def describe(root: str, slug: str) -> dict:
    for art in list_skills(root):
        if art["slug"] == slug:
            return {"slug": slug, "docstring": art["docstring"], "params": art["params"], "kind": art["kind"]}
    raise KeyError(f"unknown skill {slug!r}")


def run(root: str, slug: str, params: dict) -> dict:
    """Explicit execution only; failures are reported as data and recorded for demotion."""
    art = None
    for candidate in list_skills(root):
        if candidate["slug"] == slug:
            art = candidate
            break
    if art is None:
        return {"ok": False, "error": f"unknown skill {slug!r}"}
    path = os.path.join(_skills_dir(root), f"{slug}.py")
    try:
        spec = importlib.util.spec_from_file_location(f"_polyrepl_skill_{slug}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        result = module.run(**params)
        record_run(root, slug, ok=True)
        return {"ok": True, "result": result}
    except Exception as exc:  # noqa: BLE001 - reported, never raised to the model
        record_run(root, slug, ok=False, error=str(exc))
        return {"ok": False, "error": str(exc)}


def record_run(root: str, slug: str, ok: bool, error: str = None) -> None:
    conn = _conn(root)
    conn.execute("INSERT INTO skill_runs (slug, ts, ok, error) VALUES (?,?,?,?)",
                 (slug, time.strftime("%Y-%m-%dT%H:%M:%S"), 1 if ok else 0, error))
    conn.commit()
    conn.close()


def _last_two(root: str, slug: str) -> list:
    conn = _conn(root)
    rows = conn.execute("SELECT ok FROM skill_runs WHERE slug = ? ORDER BY id DESC LIMIT 2", (slug,)).fetchall()
    conn.close()
    return [int(r[0]) for r in rows]


def is_demoted(root: str, slug: str) -> bool:
    """RF-574: two CONSECUTIVE failures demote; any success resets the counter."""
    last = _last_two(root, slug)
    return len(last) >= 2 and last[0] == 0 and last[1] == 0


def promote(root: str, slug: str) -> bool:
    conn = _conn(root)
    conn.execute("UPDATE skills SET promoted = 1 WHERE slug = ?", (slug,))
    conn.commit()
    conn.close()
    return True


def demote(root: str, slug: str) -> bool:
    conn = _conn(root)
    conn.execute("UPDATE skills SET promoted = 0 WHERE slug = ?", (slug,))
    conn.commit()
    conn.close()
    return True


def is_promoted(root: str, slug: str) -> bool:
    conn = _conn(root)
    row = conn.execute("SELECT promoted FROM skills WHERE slug = ?", (slug,)).fetchone()
    conn.close()
    return bool(row and row[0])
