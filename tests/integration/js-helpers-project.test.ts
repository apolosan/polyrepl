// RF-JSH-12/13/14: vcs (jj), learn, skills, libs and mcp packs.
import { describe, expect, it } from "vitest";
import { withBridge } from "../helpers/js-bridge-harness";

async function turn(code: string): Promise<{ kind: string; value: unknown; payload: string }> {
  return withBridge(async (b) => {
    const r = await b.send(code);
    let value: unknown;
    try { value = JSON.parse(r.payload); } catch { value = undefined; }
    return { kind: r.kind, value, payload: r.payload };
  });
}

describe("RF-JSH-12: vcs pack (jj)", () => {
  it("RF-JSH-12.1: vcs.status reports availability and status text", async () => {
    const r = await turn("const stato = helpers.vcs.status(); JSON.stringify([stato.available, typeof stato.output, typeof stato.exit_code])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([true, "string", "number"]);
  });

  it("RF-JSH-12.2: vcs.log returns at most the requested number of lines", async () => {
    const r = await turn("const l = helpers.vcs.log(3); JSON.stringify([Array.isArray(l.lines), l.lines.length <= 3, l.available])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([true, true, true]);
  });

  it("RF-JSH-12.3: mutating vcs operations refuse to run without confirm=true (restriction 10/12)", async () => {
    const code = "const d = helpers.vcs.describe({ message: String.fromCharCode(110, 111, 112) }); const p = helpers.vcs.push({}); JSON.stringify([d[0], /confirm/.test(String(d[1])), p[0], /confirm/.test(String(p[1]))])";
    const r = await turn(code);
    expect(r.kind).toBe("OK");
    const [dVal, dRefused, pVal, pRefused] = r.value as [null, boolean, null, boolean];
    expect(dVal).toBeNull();
    expect(dRefused).toBe(true);
    expect(pVal).toBeNull();
    expect(pRefused).toBe(true);
  });
});

describe("RF-JSH-13: learn, skills and libs packs", () => {
  it("RF-JSH-13.1: learn.tables/counts describe the learning store read-only", async () => {
    const r = await turn("const t = helpers.learn.tables(); const c = helpers.learn.counts(); JSON.stringify([Array.isArray(t), t.length > 0, c.pairs > 0, Object.keys(c.rows).length > 0, c.source])");
    expect(r.kind).toBe("OK");
    const [isArr, hasTables, actions, pairs, source] = r.value as [boolean, boolean, boolean, boolean, string];
    expect(isArr).toBe(true);
    expect(hasTables).toBe(true);
    expect(actions).toBe(true);
    expect(pairs).toBe(true);
    expect(source).toBe("sqlite");
  });

  it("RF-JSH-13.2: learn.query refuses write statements", async () => {
    const r = await turn("const q = helpers.learn.query({ sql: String.fromCharCode(68, 69, 76, 69, 84, 69) + \" from pairs\" }); JSON.stringify([q[0], /read-only/.test(String(q[1]))])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([null, true]);
  });

  it("RF-JSH-13.3: learn.query reads the pairs table (int64-safe)", async () => {
    const r = await turn("const q = helpers.learn.query({ sql: \"select count(*) as n from pairs\", limit: 1 }); JSON.stringify([Array.isArray(q[0]), q[0][0].n > 0, q[1]])");
    expect(r.kind).toBe("OK");
    const [isArr, hasRows, err] = r.value as [boolean, boolean, null];
    expect(isArr).toBe(true);
    expect(hasRows).toBe(true);
    expect(err).toBeNull();
  });

  it("RF-JSH-13.4: skills.list/describe expose the visible bundle", async () => {
    const r = await turn("const l = helpers.skills.list(); const d = helpers.skills.describe(l[0].id); JSON.stringify([l.length > 0, typeof l[0].id, Array.isArray(d.files), typeof d.meta])");
    expect(r.kind).toBe("OK");
    const [hasSkills, idKind, filesIsArr, metaKind] = r.value as [boolean, string, boolean, string];
    expect(hasSkills).toBe(true);
    expect(idKind).toBe("string");
    expect(filesIsArr).toBe(true);
    expect(metaKind).toBe("object");
  });

  it("RF-JSH-13.5: skills.export then skills.import round-trips the bundle", async () => {
    const code = "const dir = helpers.sys.tmpdir() + String.fromCharCode(47) + \"jsrepl-skills-\" + Date.now(); const out = helpers.skills.export({ path: dir }); const back = helpers.skills.import({ path: dir }); JSON.stringify([out[0], out[1], typeof back[0], back[1], back[0].skills > 0])";
    const r = await turn(code);
    expect(r.kind).toBe("OK");
    const [exported, exportErr, backKind, importErr, count] = r.value as [string, null, string, null, boolean];
    expect(typeof exported).toBe("string");
    expect(exportErr).toBeNull();
    expect(backKind).toBe("object");
    expect(importErr).toBeNull();
    expect(count).toBe(true);
  });

  it("RF-JSH-13.6: libs.catalog lists the library report and libs.route scores a task", async () => {
    const r = await turn("const c = helpers.libs.catalog({ max_chars: 200 }); const route = helpers.libs.route({ task: \"dataframe tabular analysis\", limit: 3 }); JSON.stringify([c.count > 0, route.length > 0, typeof route[0].title, route[0].score > 0])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([true, true, "string", true]);
  });
});

describe("RF-JSH-14: mcp pack", () => {
  it("RF-JSH-14.1: mcp.config/servers describe the configured MCP surface", async () => {
    const r = await turn("const c = helpers.mcp.config(); const s = helpers.mcp.servers(); JSON.stringify([Array.isArray(s), typeof c.count, c.count === s.length])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([true, "number", true]);
  });

  it("RF-JSH-14.2: mcp.call on an unknown server returns a tuple instead of throwing", async () => {
    const r = await turn("const out = await helpers.mcp.call({ server: \"definitely-absent-server\", tool: String.fromCharCode(120) }); JSON.stringify([out[0], typeof out[1], /unknown server/.test(String(out[1]))])");
    expect(r.kind).toBe("OK");
    expect(r.value).toEqual([null, "string", true]);
  });
});
