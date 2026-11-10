// RF-OPS-1 — bound the runtime artifacts under `.agent/`.
//
// Finding (2026-11-10): `.agent/` had grown to 263 MB — `events.log` alone was
// 13 MB with no rotation, plus stale `*.bak`, `*.dev-backup` and old `*.log`
// files. Nothing in the repo pruned them, so every session added noise that
// future audits had to read.
//
//   bun run hygiene:agent-logs            # report what would happen
//   bun run hygiene:agent-logs --apply    # rotate + prune (irreversible)
//
// Rotation is copy-and-truncate: the newest `KEEP` generations survive as
// `events.log.1` … `events.log.KEEP`; nothing is deleted until `--apply`.
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const AGENT = join(ROOT, ".agent");
const ROTATE_AT_BYTES = 10 * 1024 * 1024; // 10 MB
const KEEP = 5;
const MAX_AGE_DAYS = 30;

/** Logs that may be rotated (append-only audit trails). */
const ROTATING = ["events.log"];

/** Files pruned once older than MAX_AGE_DAYS (stale dumps and backups). */
const PRUNABLE = /\.(log|txt|bak|bak\d+|dev-backup)$/;

const apply = process.argv.includes("--apply");
const actions = [];

function human(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

for (const name of ROTATING) {
  const path = join(AGENT, name);
  if (!existsSync(path)) continue;
  const size = statSync(path).size;
  if (size < ROTATE_AT_BYTES) continue;
  // Shift generations: events.log.5 is dropped, 4->5, 3->4, …, events.log->.1
  for (let generation = KEEP; generation >= 1; generation -= 1) {
    const from = generation === 1 ? path : `${path}.${generation - 1}`;
    const to = `${path}.${generation}`;
    if (!existsSync(from)) continue;
    actions.push({ kind: "rotate", from, to });
  }
  actions.push({ kind: "truncate", path, size });
}

if (existsSync(AGENT)) {
  const cutoff = Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  for (const entry of readdirSync(AGENT, { withFileTypes: true })) {
    if (!entry.isFile() || !PRUNABLE.test(entry.name)) continue;
    // Rotated generations are managed by the rotation above, never by age.
    if (/^(events\.log)\.\d+$/.test(entry.name)) continue;
    const path = join(AGENT, entry.name);
    const stat = statSync(path);
    if (stat.mtimeMs > cutoff) continue;
    actions.push({ kind: "prune", path, size: stat.size });
  }
}

if (actions.length === 0) {
  console.log(".agent: nothing to do");
  process.exit(0);
}

const reclaimed = actions.reduce((sum, action) => sum + (action.size ?? 0), 0);
for (const action of actions) {
  const label = action.kind === "truncate" ? human(action.size) : "";
  console.log(`${apply ? "" : "[dry-run] "}${action.kind} ${action.from ?? action.path} ${label}`.trim());
}

if (!apply) {
  console.log(`\nwould reclaim ~${human(reclaimed)} — re-run with --apply`);
  process.exit(0);
}

for (const action of actions) {
  if (action.kind === "rotate") renameSync(action.from, action.to);
  else if (action.kind === "truncate") writeFileSync(action.path, "");
  else if (action.kind === "prune") renameSync(action.path, `${action.path}.deleted`);
}
console.log(`\nreclaimed ~${human(reclaimed)} (pruned files renamed *.deleted, not unlinked)`);
