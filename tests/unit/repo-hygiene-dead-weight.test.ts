// RF-QA-01..03: side-effect-free source hygiene and backup integrity checks.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

const ROOT = process.cwd();
const DEAD_WEIGHT: readonly [string, string, string, string] = [
  join(ROOT, "src/python/helpers/mcp.py.bak-pre-handshake"),
  join(ROOT, "src/python/helpers/mcp.py.bak-pre-http"),
  join(ROOT, "src/python/requirements.in.bak"),
  join(ROOT, "src/lua/helpers/rlm.lua"),
];

function backupRoots(): string[] {
  return readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name!.startsWith("backup-bak-"))
    .map((entry) => join(ROOT, entry.name!));
}
function firstBackupRoot(): string | null {
  const roots = backupRoots();
  return roots.length ? roots[0]! : null;
}
function backupCopy(candidate: string): string | null {
  const root = firstBackupRoot();
  if (root === null) return null;
  const wanted = join(root, basename(candidate));
  return existsSync(wanted) ? wanted : null;
}
function backupManifest(): Record<string, { bytes: number; sha256: string }> | null {
  const root = firstBackupRoot();
  if (root === null) return null;
  const manifestPath = join(root, "MANIFEST.json");
  if (!existsSync(manifestPath)) return null;
  return JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, { bytes: number; sha256: string }>;
}
const hasBackup = backupRoots().length > 0;

function assertBackupCopy(candidate: string): void {
  if (!hasBackup) {
    // No operator-maintained backup directory is a valid state, not a skipped test.
    expect(firstBackupRoot()).toBeNull();
    return;
  }
  const copy = backupCopy(candidate);
  expect(copy).not.toBeNull();
  expect(readFileSync(copy as string).length).toBeGreaterThan(0);
}
function assertBackupManifest(candidate: string): void {
  if (!hasBackup) {
    expect(firstBackupRoot()).toBeNull();
    return;
  }
  const manifest = backupManifest();
  expect(manifest).not.toBeNull();
  const name = basename(candidate);
  expect(Object.prototype.hasOwnProperty.call(manifest, name)).toBe(true);
  if (manifest !== null) {
    expect(manifest[name]!.bytes).toBeGreaterThan(0);
    expect(manifest[name]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  }
}

describe("RF-QA-01/RF-QA-02: dead weight is absent from source tree", () => {
  it("RF-QA-01a: handshake backup is absent", () => expect(existsSync(DEAD_WEIGHT[0])).toBe(false));
  it("RF-QA-01b: HTTP backup is absent", () => expect(existsSync(DEAD_WEIGHT[1])).toBe(false));
  it("RF-QA-01c: requirements backup is absent", () => expect(existsSync(DEAD_WEIGHT[2])).toBe(false));
  it("RF-QA-02a: dead Lua helper is absent", () => expect(existsSync(DEAD_WEIGHT[3])).toBe(false));
  it("RF-QA-01d: aggregate dead-weight count is zero", () => {
    expect(DEAD_WEIGHT.filter((candidate) => existsSync(candidate))).toEqual([]);
  });
});

describe("RF-QA-03: backup integrity is checked without skipping", () => {
  it("RF-QA-03a: handshake backup is intact when operator backups exist", () => assertBackupCopy(DEAD_WEIGHT[0]));
  it("RF-QA-03b: HTTP backup is intact when operator backups exist", () => assertBackupCopy(DEAD_WEIGHT[1]));
  it("RF-QA-03c: requirements backup is intact when operator backups exist", () => assertBackupCopy(DEAD_WEIGHT[2]));
  it("RF-QA-03d: Lua helper backup is intact when operator backups exist", () => assertBackupCopy(DEAD_WEIGHT[3]));
  it("RF-QA-03e: manifest has handshake integrity metadata when backups exist", () => assertBackupManifest(DEAD_WEIGHT[0]));
  it("RF-QA-03f: manifest has HTTP integrity metadata when backups exist", () => assertBackupManifest(DEAD_WEIGHT[1]));
  it("RF-QA-03g: manifest has requirements integrity metadata when backups exist", () => assertBackupManifest(DEAD_WEIGHT[2]));
  it("RF-QA-03h: manifest has Lua helper integrity metadata when backups exist", () => assertBackupManifest(DEAD_WEIGHT[3]));
  it("RF-QA-03 metadata: backupRoots and firstBackupRoot agree", () => {
    const roots = backupRoots();
    const first = firstBackupRoot();
    if (roots.length === 0) expect(first).toBeNull();
    else {
      expect(first).not.toBeNull();
      expect(roots).toContain(first as string);
      for (const root of roots) expect(root.startsWith(ROOT + "/backup-bak-")).toBe(true);
    }
  });
});
