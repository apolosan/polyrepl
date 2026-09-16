"""RF-640..RF-648: the PORTABLE SKILL BUNDLE — generated behaviors as a shippable directory.

Everything the learner generalizes ends up in `<project>/polyrepl-skills/` (VISIBLE — never a
dot-directory, override with `POLYREPL_SKILLS_DIR`), one folder per behavior:

    polyrepl-skills/
      README.md                 generated: what this is, how to use it, how to ship it
      index.json                manifest (relative paths only, ASCII)
      <slug>/skill.py           the executable artifact, byte-identical to the stored one
      <slug>/skill.json         self-describing metadata (schema, params, requires, call example)
      <slug>/README.md          how to invoke THIS behavior

`cp -r` of a folder (or of the whole directory) into another instance is a valid install:
`import_bundle()` registers what the store does not know yet — no clustering, no consolidation, no
database copy. The private store (`.agent/learning/skills`) stays the runtime cache with 0600
permissions; the bundle is the interchange format with 0644/0755 so it can be versioned and shared.
"""
from __future__ import annotations

import json
import os
import re
import shutil
from datetime import datetime, timezone

from . import config, skills
from .store import Store

BUNDLE_DIRNAME = "polyrepl-skills"
BUNDLE_SCHEMA = 1
ENV_OVERRIDE = "POLYREPL_SKILLS_DIR"
SKILL_FILE = "skill.py"
META_FILE = "skill.json"
DOC_FILE = "README.md"
INDEX_FILE = "index.json"
BUNDLE_README = "README.md"
FILE_MODE = 0o644
DIR_MODE = 0o755
_SAFE_SLUG = re.compile(r"^[a-z0-9][a-z0-9_]{0,63}$")


def safe_slug(raw) -> str:
    """Accept only slugs that cannot escape the bundle (blocks `.`, `/`, `..`, uppercase)."""
    slug = str(raw or "").strip().lower()
    return slug if _SAFE_SLUG.match(slug) else ""


def bundle_dir(project_root: str) -> str:
    """Absolute path of the visible, copyable bundle directory."""
    override = os.environ.get(ENV_OVERRIDE)
    if override:
        return os.path.abspath(os.path.expanduser(override))
    return os.path.join(os.path.abspath(project_root), BUNDLE_DIRNAME)


def _ensure_dir(path: str) -> None:
    os.makedirs(path, exist_ok=True)
    try:
        os.chmod(path, DIR_MODE)
    except OSError:
        pass


def _atomic_write(path: str, data: bytes, mode: int = FILE_MODE) -> bool:
    """Write only when the content differs (keeps a versioned bundle quiet), atomically."""
    try:
        with open(path, "rb") as fh:
            if fh.read() == data:
                return False
    except OSError:
        pass
    _ensure_dir(os.path.dirname(path) or ".")
    tmp = f"{path}.tmp.{os.getpid()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    os.chmod(tmp, mode)
    os.replace(tmp, path)
    return True


def _ascii_text(text: str) -> str:
    """The bundle is ASCII-only by contract: it is copied between machines, editors and repos.

    Non-ASCII punctuation coming from a generated docstring is folded to its ASCII equivalent;
    anything else is dropped rather than shipped as mojibake.
    """
    table = {0x2014: "-", 0x2013: "-", 0x2018: "'", 0x2019: "'", 0x201c: '"', 0x201d: '"',
             0x2026: "...", 0x2022: "*", 0x00a0: " "}
    folded = str(text or "").translate(table)
    return re.sub(r"[^\x20-\x7e\n]", "", folded)


def _read_json(path: str):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


def _packs_of(stages) -> list:
    packs = []
    for stage in stages or []:
        if isinstance(stage, dict):
            pack = str(stage.get("pack") or "").strip()
            if pack and pack not in packs:
                packs.append(pack)
    return sorted(packs)


def _meta_for(root: str, artifact: dict, row: dict = None) -> dict:
    slug = safe_slug(artifact.get("slug"))
    stages = artifact.get("stages") or []
    libs = artifact.get("libs") or []
    signature = artifact.get("signature") or ""
    if not signature:
        try:
            signature = skills.signature_for({"stages": stages, "packs": _packs_of(stages)})
        except Exception:
            signature = ""
    return {
        "polyrepl_skill": BUNDLE_SCHEMA,
        "slug": slug,
        "kind": str(artifact.get("kind") or "workflow"),
        "label": str(artifact.get("label") or slug),
        "docstring": str(artifact.get("docstring") or ""),
        "params": [str(p) for p in (artifact.get("params") or [])],
        "stages": stages,
        "signature": signature,
        "requires": {"packs": _packs_of(stages), "libs": [str(x) for x in libs]},
        "entrypoint": SKILL_FILE,
        "call": f"helpers.skills.run('{slug}', {{...}})",
        "created_at": str(artifact.get("created_at") or ""),
        "exported_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stats": {"support_runs": int((row or {}).get("support_runs") or 0),
                  "promoted": 1 if (row or {}).get("promoted") else 0},
    }


def _skill_readme(meta: dict) -> str:
    params = ", ".join(f"`{p}`" for p in meta["params"]) or "(none)"
    packs = ", ".join(meta["requires"]["packs"]) or "(none)"
    return (
        f"# {meta['slug']}\n\n"
        f"{meta['docstring']}\n\n"
        f"- kind: `{meta['kind']}`\n"
        f"- parameters: {params}\n"
        f"- capability packs: {packs}\n"
        f"- signature: `{meta['signature']}`\n"
        f"- support runs: {meta['stats']['support_runs']} (promoted: {bool(meta['stats']['promoted'])})\n\n"
        "## Use it\n\n"
        "```python\n"
        f"{meta['call']}\n"
        "helpers.skills.describe('" + meta['slug'] + "')\n"
        "```\n\n"
        "## Ship it\n\n"
        "Copy this whole folder into another instance's `polyrepl-skills/` (or copy the entire\n"
        "`polyrepl-skills/` directory). The next turn imports it automatically; nothing else is needed.\n"
    )


def _bundle_readme(entries: list) -> str:
    lines = [
        "# polyrepl-skills — portable generalized behaviors",
        "",
        "Every behavior the unsupervised learner generalized from this project's usage, as a",
        "self-contained folder you can read, copy and ship:",
        "",
        "```text",
        "polyrepl-skills/",
        "  index.json          manifest of everything below (relative paths only)",
        "  <slug>/skill.py     the executable artifact",
        "  <slug>/skill.json   self-describing metadata (params, stages, signature, requirements)",
        "  <slug>/README.md    how to invoke it",
        "```",
        "",
        "## Use",
        "",
        "```python",
        "helpers.skills.list()                      # what exists (local + imported)",
        "helpers.skills.run('<slug>', {...})        # invoke one",
        "helpers.skills.export()                    # refresh this bundle from the store",
        "helpers.skills.import_()                   # register anything shipped into this folder",
        "```",
        "",
        "## Distribute",
        "",
        "Copy a `<slug>/` folder — or the whole `polyrepl-skills/` directory — into another project's",
        "`polyrepl-skills/`. The next turn registers it automatically (no clustering, no database copy).",
        "Set `POLYREPL_SKILLS_DIR` to relocate the bundle.",
        "",
        f"## Contents ({len(entries)})",
        "",
    ]
    for entry in entries:
        params = ", ".join(entry["params"]) or "-"
        lines.append(f"- `{entry['slug']}` — {entry['docstring'] or entry['label']} "
                     f"(params: {params}; packs: {', '.join(entry['requires']['packs']) or '-'})")
    lines.append("")
    return "\n".join(lines)


def index(project_root: str) -> list:
    """Manifest entries read from the bundle itself (works for a bundle that was just copied in)."""
    target = bundle_dir(project_root)
    data = _read_json(os.path.join(target, INDEX_FILE)) or {}
    entries = data.get("skills")
    return list(entries) if isinstance(entries, list) else []


def export_bundle(project_root: str) -> dict:
    """Store -> bundle. Idempotent, atomic, and cooperative with user files inside a folder."""
    root = os.path.abspath(project_root)
    target = bundle_dir(root)
    store = Store(root)
    try:
        rows = {r.get("slug"): r for r in store.skill_rows()}
    finally:
        try:
            store.close()
        except Exception:
            pass
    entries = []
    for artifact in skills.list_skills(root):
        slug = safe_slug(artifact.get("slug"))
        if not slug:
            continue
        source = os.path.join(skills._skills_dir(root), slug + ".py")
        if not os.path.isfile(source):
            continue
        try:
            with open(source, "rb") as fh:
                code = fh.read()
        except OSError:
            continue
        workdir = os.path.join(target, slug)
        _ensure_dir(workdir)
        _atomic_write(os.path.join(workdir, SKILL_FILE), code)
        meta = _meta_for(root, artifact, rows.get(slug))
        _atomic_write(os.path.join(workdir, META_FILE),
                      json.dumps(meta, ensure_ascii=True, sort_keys=True, indent=2).encode("ascii") + b"\n")
        _atomic_write(os.path.join(workdir, DOC_FILE), _ascii_text(_skill_readme(meta)).encode("ascii"))
        entries.append({"slug": slug, "label": meta["label"], "kind": meta["kind"],
                        "docstring": meta["docstring"], "params": meta["params"],
                        "stages": meta["stages"], "signature": meta["signature"],
                        "requires": meta["requires"], "path": f"{slug}/"})
        try:
            os.chmod(source, 0o600)      # the private store stays private
        except OSError:
            pass
    entries.sort(key=lambda e: e["slug"])
    _atomic_write(os.path.join(target, INDEX_FILE), json.dumps(
        {"polyrepl_bundle": BUNDLE_SCHEMA, "count": len(entries), "skills": entries},
        ensure_ascii=True, sort_keys=True, indent=2).encode("ascii") + b"\n")
    _atomic_write(os.path.join(target, BUNDLE_README), _ascii_text(_bundle_readme(entries)).encode("ascii"))
    return {"exported": len(entries), "dir": target}


def _existing_rows(project_root: str) -> list:
    """Store sidecars enriched for the dedup criterion — the signature must not depend on the DB.

    A shipped bundle carries its own identity (`stages` + `signature`), so duplicate detection
    works from disk alone, exactly like it does for locally generalized behaviors.
    """
    rows = []
    for artifact in skills.list_skills(project_root):
        stages = artifact.get("stages") or []
        signature = artifact.get("signature") or ""
        if not signature:
            try:
                signature = skills.signature_for({"stages": stages, "packs": _packs_of(stages)})
            except Exception:
                signature = ""
        rows.append({"slug": artifact.get("slug"), "kind": artifact.get("kind"),
                     "signature": signature, "packs": _packs_of(stages),
                     "members": artifact.get("members") or [], "centroid": artifact.get("centroid") or []})
    return rows


def _artifact_from_bundle(meta: dict, code: str, slug: str) -> dict:
    """Rebuild the write_skill() artifact so the shipped code passes the SAME security gates."""
    return {
        "slug": slug,
        "kind": str(meta.get("kind") or "workflow"),
        "label": str(meta.get("label") or slug),
        "docstring": str(meta.get("docstring") or ""),
        "params": [str(p) for p in (meta.get("params") or [])],
        "stages": list(meta.get("stages") or []),
        "signature": str(meta.get("signature") or ""),
        "libs": list((meta.get("requires") or {}).get("libs") or []),
        "code": code,
    }


def import_bundle(project_root: str) -> dict:
    """Bundle -> store. Idempotent, dedup-aware, and screened by write_skill()'s security gates."""
    root = os.path.abspath(project_root)
    target = bundle_dir(root)
    imported = 0
    skipped = 0
    rejected = 0
    if not os.path.isdir(target):
        return {"imported": 0, "skipped": 0, "rejected": 0, "dir": target}
    known = {a.get("slug") for a in skills.list_skills(root)}
    existing = _existing_rows(root)
    store = Store(root)
    try:
        for name in sorted(os.listdir(target)):
            workdir = os.path.join(target, name)
            if name.startswith(".") or not os.path.isdir(workdir):
                continue
            meta = _read_json(os.path.join(workdir, META_FILE)) or {}
            slug = safe_slug(meta.get("slug") or name)
            entry = meta.get("entrypoint") or SKILL_FILE
            source = os.path.join(workdir, str(entry))
            if not slug or not os.path.isfile(source) or os.path.basename(str(entry)) != str(entry):
                rejected += 1
                continue
            if slug in known:
                skipped += 1
                continue
            try:
                with open(source, encoding="utf-8") as fh:
                    code = fh.read()
            except OSError:
                rejected += 1
                continue
            artifact = _artifact_from_bundle(meta, code, slug)
            candidate = {"slug": slug, "signature": artifact["signature"],
                         "packs": (meta.get("requires") or {}).get("packs") or _packs_of(artifact["stages"]),
                         "stages": artifact["stages"], "members": [], "centroid": []}
            try:
                covered = skills.coverage_match(candidate, existing, _cfg())
            except Exception:
                # A dedup lookup that cannot run must never let a duplicate through.
                covered = any(str(a.get("slug")) == slug or
                              (candidate["signature"] and a.get("signature") == candidate["signature"])
                              for a in existing)
            if covered:
                # RF-645: the behavior already exists locally (same canonical signature) — never
                # duplicate it, and never overwrite what the local instance learned.
                skipped += 1
                continue
            try:
                skills.write_skill(root, artifact)          # gates: AST + dangerous calls + sidecar
            except Exception:
                rejected += 1
                continue
            try:
                store.register_skill(
                    slug=slug, kind=artifact["kind"],
                    path=os.path.join(skills._skills_dir(root), slug + ".py"),
                    docstring=artifact["docstring"], signature=artifact["signature"],
                    centroid=[], members=[], origin_run=0,
                    created_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
                store.conn.commit()
            except Exception:
                pass
            imported += 1
            known.add(slug)
            existing = _existing_rows(root)
        if imported:
            # S4 (RF-716): a shipped behavior must show up in the card on the SAME turn — no
            # consolidation required, and the pending proposal is preserved by the merge.
            try:
                from . import status as _status

                _status.refresh_card(root, reason="bundle_import")
            except Exception:
                pass
        return {"imported": imported, "skipped": skipped, "rejected": rejected, "dir": target}
    finally:
        try:
            store.close()
        except Exception:
            pass



def _cfg() -> dict:
    """The dedup criterion reads a plain dict (skills.coverage_match contract)."""
    return {
        "dedup_similarity_min": float(getattr(config, "dedup_similarity_min", 0.85)),
        "dedup_member_jaccard_min": float(getattr(config, "dedup_member_jaccard_min", 0.5)),
        "dedup_superset_ratio": float(getattr(config, "dedup_superset_ratio", 1.5)),
    }


def sync(project_root: str) -> dict:
    """Import first (a shipped folder becomes usable), then export (the bundle mirrors reality).

    Runs under the SAME lock as the consolidation (P-11): a session-start sync must never interleave
    with a detached consolidation writing the same store and card.
    """
    from . import consolidate as _consolidate

    if not _consolidate.acquire_lock(project_root):
        return {"locked": True, "imported": 0, "skipped": 0, "rejected": 0, "exported": 0,
                "dir": bundle_dir(project_root)}
    incoming = import_bundle(project_root)
    outgoing = export_bundle(project_root)
    result = {"imported": incoming["imported"], "skipped": incoming["skipped"],
              "rejected": incoming["rejected"], "exported": outgoing["exported"],
              "dir": outgoing["dir"]}
    # S17: a sync is observable from the journal, even when it moved nothing.
    try:
        from . import journal as _journal

        _journal.append_event(project_root, "bundle_sync", outcome="ok", imported=result["imported"],
                              exported=result["exported"], skipped=result["skipped"],
                              rejected=result["rejected"], source="py")
    except Exception:
        pass
    try:
        # S14: the session-start sync is the natural moment to refresh the library manifest — no extra
        # process, no kernel-boot cost, and the host renders `libs=` from it on the next turn.
        from . import journal as _journal
        from . import libs as _libs

        if _libs.probe_if_stale(project_root):
            _journal.append_event(project_root, "libs_probe", outcome="ok", source="py")
    except Exception:
        pass
    try:
        _consolidate.release_lock(project_root)
    except Exception:
        pass
    return result


def main(argv=None) -> int:
    import argparse

    parser = argparse.ArgumentParser(prog="learning.bundle")
    parser.add_argument("--project-root", default=os.getcwd())
    parser.add_argument("--export", action="store_true")
    parser.add_argument("--import", dest="do_import", action="store_true")
    args = parser.parse_args(argv)
    if args.do_import:
        print(json.dumps(import_bundle(args.project_root)))
    if args.export or not args.do_import:
        print(json.dumps(export_bundle(args.project_root)))
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
