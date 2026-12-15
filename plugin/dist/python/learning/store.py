"""RF-531/533/534 + RNF-523: SQLite vector store with content-addressed fingerprint blobs.

Storage rule (P-02): blobs hold a *fingerprint* of the turn (canonical JSON of the metadata the
host already journaled) compressed with zlib — never the script text. Vectors are float32 packed
little-endian, and kNN is brute-force cosine (measured 302 ms/pass at n=1000/d=48/K=16 ⇒ fine for
the current corpus; VP-tree is deferred by patch P-15 until N > 20k).
"""
import array
import json
import os
import sqlite3
import time
import zlib

from . import config, telemetry

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS code_blobs (code_hash TEXT PRIMARY KEY, zlib BLOB NOT NULL, bytes_raw INTEGER NOT NULL, first_seen TEXT);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, session TEXT, turn_index INTEGER, project TEXT,
  code_hash TEXT, status TEXT, duration_ms INTEGER, script_bytes INTEGER, caps TEXT,
  UNIQUE(session, turn_index));
CREATE TABLE IF NOT EXISTS vectors (turn_id INTEGER PRIMARY KEY, dim INTEGER NOT NULL, vec BLOB NOT NULL, norm REAL NOT NULL, body_status TEXT DEFAULT 'present', kind TEXT);
CREATE TABLE IF NOT EXISTS bodies (
  turn_id INTEGER PRIMARY KEY,
  body_zstd BLOB NOT NULL,
  length INTEGER NOT NULL,
  FOREIGN KEY(turn_id) REFERENCES vectors(turn_id)
);
CREATE INDEX IF NOT EXISTS idx_bodies_length ON bodies(length);
CREATE TABLE IF NOT EXISTS pairs (
  env_id INTEGER NOT NULL,
  action_id INTEGER NOT NULL,
  score REAL NOT NULL,
  freq INTEGER NOT NULL DEFAULT 1,
  ts TEXT,
  throughput REAL,
  UNIQUE(env_id, action_id)
);
CREATE INDEX IF NOT EXISTS idx_pairs_env ON pairs(env_id);
CREATE INDEX IF NOT EXISTS idx_pairs_score_freq ON pairs(score DESC, freq DESC);
CREATE TABLE IF NOT EXISTS clusters (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER, label TEXT, centroid BLOB, dim INTEGER, size INTEGER, intra_sim REAL, is_candidate INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS skills (slug TEXT PRIMARY KEY, kind TEXT NOT NULL, path TEXT NOT NULL, docstring TEXT NOT NULL, created_at TEXT, promoted INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, started_at TEXT, finished_at TEXT, n_points INTEGER, k_found INTEGER, status TEXT, params TEXT);
CREATE TABLE IF NOT EXISTS cluster_members (run_id INTEGER, cluster_id INTEGER, turn_id INTEGER, PRIMARY KEY (run_id, cluster_id, turn_id));
CREATE TABLE IF NOT EXISTS models (name TEXT PRIMARY KEY, zlib BLOB NOT NULL, created_at TEXT);
"""


def kind_from_preimage(turn_id, text):
    """Inverse of `universes.write`'s id derivation: kind + "\x00" + text -> blake2b -> 63 bits.

    Returns the exact kind when the stored text reproduces the stored id, else None. Used ONLY to
    classify legacy rows (written before `vectors.kind` existed) — never to guess.
    """
    import hashlib
    if text is None:
        return None
    for kind in ("environment", "action"):
        payload = (kind + "\x00" + str(text)).encode("utf-8")
        candidate = int(hashlib.blake2b(payload, digest_size=8).hexdigest(), 16) & 0x7FFFFFFFFFFFFFFF
        if candidate == int(turn_id):
            return kind
    return None


class Store:
    def __init__(self, project_root: str):
        config.ensure(project_root)
        config.harden(project_root)
        self.project_root = os.path.abspath(project_root)
        self.db_path = config.db_path(project_root)
        self.jsonl_path = config.jsonl_path(project_root)
        first = not os.path.exists(self.db_path)
        self.conn = sqlite3.connect(self.db_path)
        # RNF-570: this store is a DERIVED cache -- every row can be recomputed from the JSONL
        # source of truth -- so it must not pay one full-durability fsync per commit. Measured on a
        # slow-sync host: raw fsync ~158 ms and `synchronous=FULL` ~452 ms/commit, which turned a
        # 72-turn consolidation into minutes of pure I/O wait. WAL + NORMAL stays crash-safe for the
        # application (only an OS/power loss can drop the last transactions) at ~0 ms/commit.
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        # SQLite quirk: FK enforcement is OFF by default and must be enabled per-connection.
        # Without this, bodies.turn_id REFERENCES vectors(turn_id) is parsed but ignored
        # (T-store-03 regression guard).
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.executescript(_SCHEMA)
        self.conn.commit()
        self._migrate()
        # RF-AE-LOAD-07: a NEW database is born in the current latent space; an existing one without the
        # stamp predates the encoder fix and is marked "1" so universes.reencode_legacy_latents rewrites it.
        if self.get_meta(config.LATENT_SPACE_KEY) is None:
            self.set_meta(config.LATENT_SPACE_KEY, config.LATENT_SPACE_VERSION if first else "1")
        if first:
            try:
                os.chmod(self.db_path, 0o600)
            except OSError:
                pass

    # ---- ingestion -------------------------------------------------------
    def ingest_records(self, records: list) -> int:
        n = 0
        for rec in records:
            code_hash = rec.get("code_hash") or "nohash"
            blob = zlib.compress(json.dumps(rec, sort_keys=True).encode("utf-8"), 6)
            self.conn.execute(
                "INSERT OR IGNORE INTO code_blobs (code_hash, zlib, bytes_raw, first_seen) VALUES (?,?,?,?)",
                (code_hash, blob, len(json.dumps(rec)), rec.get("ts")),
            )
            cur = self.conn.execute(
                "INSERT OR IGNORE INTO turns (ts, session, turn_index, project, code_hash, status, duration_ms, script_bytes, caps)"
                " VALUES (?,?,?,?,?,?,?,?,?)",
                (rec.get("ts"), rec.get("session"), rec.get("turn_index"), self.project_root, code_hash,
                 rec.get("status"), rec.get("duration_ms"), rec.get("script_bytes"),
                 json.dumps(self._caps_of(rec))),
            )
            if cur.rowcount:
                n += 1
        self.conn.commit()
        return n

    @staticmethod
    def _caps_of(rec: dict) -> dict:
        """Normalises the capability fingerprint: accept top-level fields OR a nested `caps`."""
        nested = rec.get("caps") if isinstance(rec.get("caps"), dict) else {}
        return {
            "packs": list(rec.get("packs") or nested.get("packs") or []),
            "libs": list(rec.get("libs") or nested.get("libs") or []),
            "verbs": list(rec.get("verbs") or nested.get("verbs") or []),
            "capability_classes": list(rec.get("classes") or rec.get("capability_classes")
                                       or nested.get("classes") or nested.get("capability_classes") or []),
        }

    def ingest_jsonl(self, path: str) -> int:
        return self.ingest_records(telemetry.read_all(path))

    def export_jsonl(self, path: str) -> int:
        rows = self.conn.execute("SELECT id, ts, session, turn_index, code_hash, status, duration_ms, script_bytes, caps FROM turns ORDER BY id").fetchall()
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            for r in rows:
                fh.write(json.dumps({"ts": r[1], "session": r[2], "turn_index": r[3], "code_hash": r[4],
                                     "status": r[5], "duration_ms": r[6], "script_bytes": r[7],
                                     "caps": json.loads(r[8] or "{}")}, sort_keys=True) + "\n")
        return len(rows)

    # ---- views -----------------------------------------------------------
    def count_turns(self) -> int:
        return int(self.conn.execute("SELECT COUNT(*) FROM turns").fetchone()[0])

    def blob_count(self) -> int:
        return int(self.conn.execute("SELECT COUNT(*) FROM code_blobs").fetchone()[0])

    def get_blob(self, code_hash: str):
        row = self.conn.execute("SELECT zlib FROM code_blobs WHERE code_hash = ?", (code_hash,)).fetchone()
        return None if row is None else bytes(row[0])

    # ---- vectors ---------------------------------------------------------
    def put_vector(self, turn_id: int, vec: list) -> None:
        packed = array.array("f", [float(x) for x in vec]).tobytes()
        norm = sum(float(x) * float(x) for x in vec) ** 0.5
        self.conn.execute("INSERT OR REPLACE INTO vectors (turn_id, dim, vec, norm) VALUES (?,?,?,?)",
                          (int(turn_id), len(vec), packed, norm))
        self.conn.commit()

    def put_vectors(self, items) -> int:
        """Persist a whole set of vectors in ONE transaction (RNF-570).

        `put_vector` commits per row, so a consolidation pass over N pending turns paid N durable
        commits -- N fsyncs. On a host where fsync is slow (containers, overlayfs) that turned a
        72-turn corpus into minutes of pure I/O wait. This batches the set into a single commit.
        """
        rows = []
        for turn_id, vec in items:
            xs = [float(x) for x in vec]
            rows.append((int(turn_id), len(xs), array.array("f", xs).tobytes(),
                         sum(x * x for x in xs) ** 0.5))
        if not rows:
            return 0
        self.conn.executemany(
            "INSERT OR REPLACE INTO vectors (turn_id, dim, vec, norm) VALUES (?,?,?,?)", rows)
        self.conn.commit()
        return len(rows)

    def get_vector(self, turn_id: int) -> list:
        row = self.conn.execute("SELECT vec FROM vectors WHERE turn_id = ?", (int(turn_id),)).fetchone()
        if row is None:
            return []
        arr = array.array("f")
        arr.frombytes(bytes(row[0]))
        return list(arr)

    # ---- bodies (zstd lossless text, L1) --------------------------------------
    def put_body(self, turn_id: int, body_zstd: bytes, length: int) -> None:
        """T-store-01..03, T-univ-01..03: store the zstd-compressed original narrative.

        Marks vectors.body_status='present' for this turn_id (the default for new bodies;
        pre-existing vectors without a body are marked 'missing' by the backfill in _migrate).
        """
        self.conn.execute(
            "INSERT OR REPLACE INTO bodies (turn_id, body_zstd, length) VALUES (?, ?, ?)",
            (int(turn_id), bytes(body_zstd), int(length)),
        )
        self.conn.execute(
            "UPDATE vectors SET body_status = 'present' WHERE turn_id = ?",
            (int(turn_id),),
        )
        self.conn.commit()

    def get_body(self, turn_id: int) -> bytes:
        """T-store-01: return the stored zstd bytes (lossless roundtrip).

        Raises RuntimeError on length mismatch (T-store-05).
        """
        row = self.conn.execute(
            "SELECT body_zstd, length FROM bodies WHERE turn_id = ?",
            (int(turn_id),),
        ).fetchone()
        if row is None:
            raise LookupError(f"no body stored for turn_id={turn_id}")
        body_zstd, length = row
        if len(body_zstd) != length:
            raise RuntimeError(
                f"body length mismatch for turn_id={turn_id}: "
                f"stored length={length} but actual bytes={len(body_zstd)}"
            )
        return bytes(body_zstd)

    def knn(self, vec: list, k: int = 5) -> list:
        qn = sum(float(x) * float(x) for x in vec) ** 0.5 or 1.0
        out = []
        for turn_id, packed, norm in self.conn.execute("SELECT turn_id, vec, norm FROM vectors"):
            arr = array.array("f")
            arr.frombytes(bytes(packed))
            dot = sum(float(a) * float(b) for a, b in zip(vec, arr))
            out.append((turn_id, dot / (qn * (norm or 1.0))))
        out.sort(key=lambda t: (-t[1], t[0]))
        return out[:k]


    # ---- schema migration (additive; older stores are upgraded in place) --
    @staticmethod
    def _columns(conn, table: str) -> set:
        try:
            return {row[1] for row in conn.execute("PRAGMA table_info(%s)" % table)}
        except Exception:
            return set()

    def _migrate(self) -> None:
        wanted = {
            "skills": [("signature", "TEXT"), ("centroid", "TEXT"), ("members", "TEXT"),
                       ("origin_run", "INTEGER"), ("support_runs", "INTEGER DEFAULT 1"),
                       ("last_seen_at", "TEXT"), ("superseded_by", "TEXT")],
            # RF-GATE-VERDICT (audit F-03): the DECIDING evidence must outlive the run. Without these
            # columns a zero-candidate run left no trace of WHY, and the report died with the process.
            "clusters": [("surfaced_at", "TEXT"), ("separation", "REAL"), ("stability", "REAL"),
                         ("gate", "TEXT")],
            # L1 / Passo 1: vectors.body_status column for bodies-table backfill (T-backfill-01..03).
            # RF-2001/RF-2002 (2026-09-27): `kind` keeps the two universes apart in SQL, the
            # only store (RF-3109). Without it the SQL read
            # projection cannot tell an ENVIRONMENT row from an ACTION row.
            "vectors": [("body_status", "TEXT DEFAULT 'present'"), ("kind", "TEXT")],
            # RF-OS-10: per-pair throughput (B/s) for the Overall Score of [RECOMMENDED_ACTIONS].
            "pairs": [("throughput", "REAL")],
        }
        for table, columns in wanted.items():
            present = self._columns(self.conn, table)
            for name, decl in columns:
                if name not in present:
                    try:
                        self.conn.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, name, decl))
                    except sqlite3.OperationalError as exc:
                        # Two warm workers may open a legacy DB together; the loser sees the column
                        # the winner just added. Any other failure still propagates.
                        if "duplicate column" not in str(exc).lower():
                            raise
        # L1 / Passo 1: bodies table (zstd-compressed text). Also created in _SCHEMA for fresh DBs;
        # this IF NOT EXISTS handles the migration path for existing DBs that predate bodies.
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS bodies ("
            "turn_id INTEGER PRIMARY KEY, "
            "body_zstd BLOB NOT NULL, "
            "length INTEGER NOT NULL, "
            "FOREIGN KEY(turn_id) REFERENCES vectors(turn_id))"
        )
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_bodies_length ON bodies(length)")
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS pairs ("
            "env_id INTEGER NOT NULL, action_id INTEGER NOT NULL, "
            "score REAL NOT NULL, freq INTEGER NOT NULL DEFAULT 1, "
            "ts TEXT, throughput REAL, UNIQUE(env_id, action_id))"
        )
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_pairs_env ON pairs(env_id)")
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_pairs_score_freq ON pairs(score DESC, freq DESC)")
        self.conn.execute("CREATE TABLE IF NOT EXISTS surfaced (signature TEXT PRIMARY KEY, ts TEXT NOT NULL)")
        # RF-2001/RF-2002 (2026-09-27): give pre-`kind` rows their universe back (risk #3).
        self._backfill_vector_kinds()
        # L1.5 / Passo 1.5: distinguish historical vector-only rows from rows with a stored body.
        # This must run in `_migrate` (not after `_backfill_vector_kinds`' return paths): SQLite's
        # added-column DEFAULT fills old rows with 'present', which is false for vectors that predate
        # the `bodies` table. Rows with a body are left untouched; repeated migrations are idempotent.
        self.conn.execute(
            "UPDATE vectors SET body_status = 'missing' "
            "WHERE NOT EXISTS (SELECT 1 FROM bodies WHERE bodies.turn_id = vectors.turn_id) "
            "AND (body_status IS NULL OR body_status != 'missing')"
        )
        self.conn.commit()

    def _backfill_vector_kinds(self) -> int:
        """RF-2001/RF-2002 + RNF-2006: classify legacy `vectors` rows that predate `kind`.

        Classification is EVIDENCE-BASED, never a guess:
          1. the `pairs` table is authoritative — an id referenced as `env_id` IS an environment row,
             and an id referenced as `action_id` IS an action row (that linkage is what `learn_turn`
             wrote);
          2. otherwise the id is a blake2b preimage of `kind + "\x00" + text` (exactly how
             `universes.write` derives it), so the stored body text identifies the kind EXACTLY;
          3. rows that neither link nor reproduce are marked `legacy` — explicitly unclassified,
             visible for audit, and never retried.

        Idempotent and total: rows that already carry a kind are untouched, and any failure rolls back
        and returns 0 instead of breaking the Store open (RNF-2006).
        """
        try:
            pending = [r[0] for r in self.conn.execute(
                "SELECT turn_id FROM vectors WHERE kind IS NULL OR kind = ''").fetchall()]
            if not pending:
                return 0
            self.conn.execute(
                "UPDATE vectors SET kind = 'environment' WHERE (kind IS NULL OR kind = '') "
                "AND turn_id IN (SELECT env_id FROM pairs)")
            self.conn.execute(
                "UPDATE vectors SET kind = 'action' WHERE (kind IS NULL OR kind = '') "
                "AND turn_id IN (SELECT action_id FROM pairs)")
            left = [r[0] for r in self.conn.execute(
                "SELECT turn_id FROM vectors WHERE kind IS NULL OR kind = ''").fetchall()]
            import zstandard as _zstd
            for turn_id in left:
                text = None
                row = self.conn.execute(
                    "SELECT body_zstd FROM bodies WHERE turn_id = ?", (int(turn_id),)).fetchone()
                if row is not None and row[0] is not None:
                    try:
                        text = _zstd.decompress(bytes(row[0])).decode("utf-8")
                    except Exception:
                        text = None                     # corrupt body: fall through to `legacy`
                kind = kind_from_preimage(turn_id, text)
                self.conn.execute("UPDATE vectors SET kind = ? WHERE turn_id = ?",
                                  (kind or "legacy", int(turn_id)))
            self.conn.execute(
                "UPDATE vectors SET kind = 'legacy' WHERE kind IS NULL OR kind = ''")
            self.conn.commit()
            return len(pending)
        except Exception:
            try:
                self.conn.rollback()
            except Exception:
                pass
            return 0

    # ---- skill registry + dedup support ----------------------------------
    def skill_rows(self) -> list:
        """Every generated skill with the evidence the minimum-similarity criterion needs."""
        out = []
        for row in self.conn.execute(
                "SELECT slug, kind, path, docstring, created_at, promoted, signature, centroid, members,"
                " origin_run, support_runs, last_seen_at, superseded_by FROM skills"):
            last_two = [int(r[0]) for r in self.conn.execute(
                "SELECT ok FROM skill_runs WHERE slug = ? ORDER BY id DESC LIMIT 2", (row[0],))]
            demoted = len(last_two) >= 2 and last_two[0] == 0 and last_two[1] == 0
            member_list = []
            try:
                member_list = json.loads(row[8]) if row[8] else []
            except Exception:
                member_list = []
            centroid = []
            try:
                centroid = json.loads(row[7]) if row[7] else []
            except Exception:
                centroid = []
            out.append({"slug": row[0], "kind": row[1], "path": row[2], "docstring": row[3],
                        "created_at": row[4], "promoted": int(row[5] or 0), "signature": row[6] or "",
                        "centroid": centroid, "members": member_list, "origin_run": row[9],
                        "support_runs": int(row[10] or 1), "last_seen_at": row[11],
                        "superseded_by": row[12], "demoted": demoted})
        return out

    def register_skill(self, slug: str, kind: str, path: str, docstring: str, signature: str,
                       centroid: list, members: list, origin_run: int, created_at: str) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO skills (slug, kind, path, docstring, created_at, promoted,"
            " signature, centroid, members, origin_run, support_runs, last_seen_at, superseded_by)"
            " VALUES (?,?,?,?,?, COALESCE((SELECT promoted FROM skills WHERE slug=?),0), ?,?,?,?, 1, ?, NULL)",
            (slug, kind, path, docstring, created_at, slug, signature, json.dumps(centroid),
             json.dumps(members), int(origin_run or 0), created_at))
        self.conn.commit()

    def touch_skill(self, slug: str, signature: str, centroid: list, members: list, seen_at: str) -> None:
        """The behavior was seen again: strengthen support instead of generating a new artifact."""
        self.conn.execute(
            "UPDATE skills SET support_runs = COALESCE(support_runs,1) + 1, last_seen_at = ?,"
            " signature = COALESCE(?, signature), centroid = COALESCE(?, centroid),"
            " members = COALESCE(?, members) WHERE slug = ?",
            (seen_at, signature, json.dumps(centroid) if centroid else None,
             json.dumps(members) if members else None, slug))
        self.conn.commit()

    def set_superseded(self, slug: str, by_slug: str) -> None:
        self.conn.execute("UPDATE skills SET superseded_by = ? WHERE slug = ?", (by_slug, slug))
        self.conn.commit()

    def mark_surfaced(self, signature: str, ts: str = None) -> None:
        import time as _time
        self.conn.execute("INSERT OR REPLACE INTO surfaced (signature, ts) VALUES (?,?)",
                          (signature, ts or _time.strftime("%Y-%m-%dT%H:%M:%S")))
        self.conn.commit()

    def is_surfaced(self, signature: str) -> bool:
        row = self.conn.execute("SELECT 1 FROM surfaced WHERE signature = ?", (signature,)).fetchone()
        return row is not None

    # ---- meta ------------------------------------------------------------
    def set_meta(self, key: str, value) -> None:
        self.conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)", (key, str(value)))
        self.conn.commit()

    # ---- fitted models (RF-573) -------------------------------------------
    def put_model(self, name: str, payload) -> str:
        """Persist a FITTED model (zlib+JSON), so later passes reuse it instead of retraining."""
        blob = zlib.compress(json.dumps(payload, sort_keys=True).encode("utf-8"), 6)
        self.conn.execute("INSERT OR REPLACE INTO models (name, zlib, created_at) VALUES (?,?,?)",
                          (str(name), blob, time.strftime("%Y-%m-%dT%H:%M:%S")))
        self.conn.commit()
        return str(name)

    def get_model(self, name: str):
        """The stored payload, or None when absent/corrupt -- never raises."""
        row = self.conn.execute("SELECT zlib FROM models WHERE name = ?", (str(name),)).fetchone()
        if row is None:
            return None
        try:
            return json.loads(zlib.decompress(bytes(row[0])).decode("utf-8"))
        except Exception:  # noqa: BLE001 - a corrupt row must degrade, not break consolidation
            return None

    def get_meta(self, key: str, default=None):
        row = self.conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return default if row is None else row[0]

    # ---- consolidation helpers ------------------------------------------
    def pending_turns(self) -> list:
        """Turns that still have no latent vector (RF-570: incremental embedding)."""
        return self.conn.execute(
            "SELECT t.id, t.ts, t.session, t.turn_index, t.code_hash, t.status, t.script_bytes, t.caps, t.duration_ms"
            " FROM turns t LEFT JOIN vectors v ON v.turn_id = t.id WHERE v.turn_id IS NULL ORDER BY t.id"
        ).fetchall()

    def all_turns(self) -> list:
        return self.conn.execute(
            "SELECT t.id, t.ts, t.session, t.turn_index, t.code_hash, t.status, t.script_bytes, t.caps, t.duration_ms"
            " FROM turns t ORDER BY t.id"
        ).fetchall()

    def recent_aborted_runs(self, hours: int = 24) -> int:
        """RF-740/742 (P-14): count runs with status='aborted' started within the last `hours`.

        Robust against missing/corrupt `runs` table — returns 0 in that case rather than
        raising, so the [LEARNING] section keeps rendering even on a half-broken store.
        Time comparison uses SQLite TEXT lexicographic ordering, which works for ISO-8601
        timestamps (the format used everywhere in this codebase).
        """
        try:
            from datetime import datetime, timezone, timedelta
            cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%S")
            row = self.conn.execute(
                "SELECT COUNT(*) FROM runs WHERE status = 'aborted' AND started_at >= ?",
                (cutoff,),
            ).fetchone()
            return int(row[0]) if row and row[0] is not None else 0
        except Exception:
            return 0


    def latest_run_id(self, kind: str = "consolidate"):
        row = self.conn.execute("SELECT MAX(id) FROM runs WHERE kind = ?", (kind,)).fetchone()
        return row[0] if row and row[0] is not None else None

    def record_run(self, kind: str, started_at: str, finished_at: str, n_points: int, k_found: int,
                   status: str, params: dict = None) -> int:
        cur = self.conn.execute(
            "INSERT INTO runs (kind, started_at, finished_at, n_points, k_found, status, params)"
            " VALUES (?,?,?,?,?,?,?)",
            (kind, started_at, finished_at, int(n_points), int(k_found), status, json.dumps(params or {})),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def save_clusters(self, run_id: int, clusters: list) -> int:
        for cluster in clusters:
            cur = self.conn.execute(
                "INSERT INTO clusters (run_id, label, centroid, dim, size, intra_sim, is_candidate,"
                " created_at, separation, stability, gate) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (run_id, cluster.get("label"), json.dumps(cluster.get("centroid") or []),
                 int(cluster.get("dim") or 0), int(cluster.get("size") or 0),
                 float(cluster.get("intra_sim") or 0.0), 1 if cluster.get("is_candidate") else 0,
                 cluster.get("created_at"),
                 None if cluster.get("separation") is None else float(cluster.get("separation")),
                 None if cluster.get("stability") is None else float(cluster.get("stability")),
                 cluster.get("gate")),
            )
            cid = int(cur.lastrowid)
            for turn_id in cluster.get("members") or []:
                self.conn.execute("INSERT OR IGNORE INTO cluster_members (run_id, cluster_id, turn_id) VALUES (?,?,?)",
                                  (run_id, cid, int(turn_id)))
        self.conn.commit()
        return len(clusters)

    def previous_members(self, before_run_id: int) -> dict:
        """{cluster_id: set(turn_id)} for the newest run strictly before `before_run_id`."""
        row = self.conn.execute("SELECT MAX(id) FROM clusters WHERE run_id < ?", (int(before_run_id),)).fetchone()
        prev_run = row[0] if row else None
        if prev_run is None:
            return {}
        out = {}
        for cid, turn_id in self.conn.execute(
                "SELECT cluster_id, turn_id FROM cluster_members WHERE run_id = (SELECT run_id FROM clusters WHERE id = ?)",
                (prev_run,)):
            out.setdefault(cid, set()).add(int(turn_id))
        return out

    def cluster_rows(self) -> list:
        """RF-GATE-VERDICT (audit F-03): read back the stored clusters WITH their gate evidence.

        `save_clusters` used to be write-only: the separation/stability verdict was computed, used
        once, and lost. This is the accessor that makes a past run auditable after the fact.
        """
        out = []
        cols = self._columns(self.conn, "clusters")
        extra = ", separation, stability, gate" if {"separation", "stability", "gate"} <= cols else ""
        for row in self.conn.execute(
                "SELECT id, run_id, label, dim, size, intra_sim, is_candidate, created_at" + extra
                + " FROM clusters ORDER BY id"):
            entry = {"id": row[0], "run_id": row[1], "label": row[2], "dim": row[3], "size": row[4],
                     "intra_sim": row[5], "is_candidate": bool(row[6]), "created_at": row[7],
                     "separation": None, "stability": None, "gate": None}
            if extra:
                entry["separation"] = row[8]
                entry["stability"] = row[9]
                entry["gate"] = row[10]
            out.append(entry)
        return out

    def count_clusters(self) -> int:
        return int(self.conn.execute("SELECT COUNT(*) FROM clusters").fetchone()[0])

    # ---- lifecycle -------------------------------------------------------
    def purge(self) -> bool:
        for table in ("vectors", "turns", "code_blobs", "clusters", "cluster_members", "runs"):
            self.conn.execute(f"DELETE FROM {table}")
        self.conn.commit()
        self.conn.execute("VACUUM")
        return True

    def close(self) -> None:
        self.conn.close()
