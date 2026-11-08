// RF-795/RF-768/RF-775: field path for the reported JSREPL failure
// ("polyrepl / JSREPL: turn failed: snapshot restore failed: Error: SyntaxError:
// Unexpected token ')'") plus envelope-section parity with LUAREPL/PYREPL.
//
// The session restores `.agent/snapshots/agent_state.js` at startup; when the generated
// restore snippet was syntactically invalid the whole JSREPL was unusable in any project
// that already had a snapshot on disk.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rmrf } from "../helpers/tmpdir.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { ENVELOPE_CANONICAL_LABELS } from "../../src/repl/envelope.js";
import { jsreplTool, killAllJsReplForTests } from "../../src/tools/jsrepl.js";

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
}

let tmpDir: string;

const textOf = (r: ToolResult): string => r.content.map((c) => c.text).join("\n");
const snapshotPath = (): string => path.join(tmpDir, ".agent", "snapshots", "agent_state.js");
const jsonSnapshotPath = (): string => path.join(tmpDir, ".agent", "snapshots", "agent_state.json");

const seedNative = (state: unknown): void => {
  fs.mkdirSync(path.dirname(snapshotPath()), { recursive: true });
  fs.writeFileSync(snapshotPath(), "AGENT_STATE=" + JSON.stringify(state), "utf8");
};
const seedZstdJson = (state: unknown): void => {
  fs.mkdirSync(path.dirname(jsonSnapshotPath()), { recursive: true });
  fs.writeFileSync(jsonSnapshotPath(), zlib.zstdCompressSync(Buffer.from(JSON.stringify(state), "utf8")));
};

async function run(code: string): Promise<ToolResult> {
  return (await jsreplTool.execute("jsrepl-snapshot", { code }, undefined, undefined, {
    cwd: tmpDir,
  })) as ToolResult;
}

const sectionLabels = (text: string): string[] =>
  [...text.matchAll(/^#{1,6}\s*\[([A-Z_]+)\]\s*$/gm)].map((m) => m[1] as string);

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jsrepl-restore-"));
});
afterEach(() => {
  killAllJsReplForTests();
  rmrf(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("RF-795/RF-768: JSREPL startup restores an existing snapshot (field symptom)", () => {
  it("RF-795/RF-768: a session whose snapshot exists on disk starts with no restore failure", async () => {
    seedNative({ preRestored: "from-disk" });
    seedZstdJson({ jsonOnly: "from-json" });

    const r = await run("String(AGENT_STATE.preRestored) + '|' + String(AGENT_STATE.jsonOnly)");
    const text = textOf(r);

    expect(r.details.status).toBe("ok");
    expect(text).not.toContain("turn failed");
    expect(text).not.toContain("snapshot restore failed");
    expect(text).not.toContain("SyntaxError");
    expect(text).toContain("from-disk|from-json");
  });

  it("RF-775/RNF-24: a corrupt snapshot no longer kills the JSREPL session", async () => {
    seedNative({ ignored: true });
    fs.writeFileSync(snapshotPath(), "AGENT_STATE={ this is not json", "utf8");

    const r = await run("AGENT_STATE.afterCorrupt = 'still-alive'; String(AGENT_STATE.afterCorrupt)");
    const text = textOf(r);

    expect(r.details.status).toBe("ok");
    expect(text).not.toContain("turn failed");
    expect(text).toContain("still-alive");
  });

  it("RF-797/RF-767: state written before a full session restart survives the snapshot round-trip", async () => {
    const wrote = await run("AGENT_STATE.survivor = 'kept-across-restart'");
    expect(wrote.details.ok).toBe(true);
    expect(fs.existsSync(snapshotPath())).toBe(true);

    killAllJsReplForTests(); // full session restart: only the snapshot survives
    const read = await run("String(AGENT_STATE.survivor)");
    const text = textOf(read);

    expect(read.details.status).toBe("ok");
    expect(text).not.toContain("turn failed");
    expect(text).toContain("kept-across-restart");
  });
});

describe("RF-795: JSREPL envelope sections match the shared canonical contract", () => {
  it("RF-795: the JS envelope renders the canonical sections in canonical order", async () => {
    const r = await run("console.log('parity-js')");
    const labels = sectionLabels(textOf(r));

    // Core sections every REPL turn must carry (RF-06/RF-795).
    for (const required of ["ENV", "STATE", "INPUT", "OUTPUT", "END"]) {
      expect(labels).toContain(required);
    }
    // No non-canonical section may appear: JS uses the same builder as Lua/Python.
    for (const label of labels) {
      expect(ENVELOPE_CANONICAL_LABELS as readonly string[]).toContain(label);
    }
    // Order must follow the shared canonical sequence.
    const canonicalOrder = ENVELOPE_CANONICAL_LABELS as readonly string[];
    const positions = labels.map((l) => canonicalOrder.indexOf(l));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(textOf(r)).toContain("```javascript");
  });
});
