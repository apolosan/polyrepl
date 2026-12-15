// M4b — RF-21 notes + RF-20 compactação transacional de eras
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNotes } from "../../../src/rlm/notes.js";
import { compactEra, compactionRatio } from "../../../src/rlm/compaction.js";
import { createFakeBackend } from "../../../src/rlm/backend.js";
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "rlm-m4b-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
describe("createNotes (RF-21)", () => {
    it("write/read/list roundtrip com frontmatter ts", () => {
        const notes = createNotes(dir);
        notes.write("decisao-rlm", "usar depth cap 1");
        const body = notes.read("decisao-rlm");
        expect(body).toContain("usar depth cap 1");
        expect(body).toMatch(/^---\nts: /); // frontmatter
        expect(notes.list()).toEqual(["decisao-rlm"]);
    });
    it("read de nota inexistente retorna null (sem throw)", () => {
        expect(createNotes(dir).read("fantasma")).toBeNull();
    });
    it("list ordena alfabeticamente", () => {
        const notes = createNotes(dir);
        notes.write("zeta", "1");
        notes.write("alfa", "2");
        expect(notes.list()).toEqual(["alfa", "zeta"]);
    });
});
describe("compactEra (RF-20/RNF-18)", () => {
    const fixture = Array.from({ length: 250 }, (_, i) => `linha ${i}: evento detalhado do turno com contexto longo e repetitivo`).join("\n"); // ~20k chars
    it("sucesso arquiva era resumida e ratio >= 10x (golden)", async () => {
        const erasDir = join(dir, "eras");
        const backend = createFakeBackend(["RESUMO: turnos 1..N sem incidentes."]);
        const r = await compactEra(fixture, {
            llmQuery: (p) => backend.complete(p),
            erasDir,
            now: () => "2026-01-01T00:00:00Z",
        });
        expect(existsSync(r.eraPath)).toBe(true);
        expect(compactionRatio(fixture.length, r.summary.length)).toBeGreaterThanOrEqual(10);
    });
    it("falha de backend é transacional — working set intacto, nada gravado", async () => {
        const erasDir = join(dir, "eras");
        const backend = { complete: async (_p) => { throw new Error("backend down"); } };
        await expect(compactEra(fixture, { llmQuery: (p) => backend.complete(p), erasDir })).rejects.toThrow(/backend down/);
        expect(existsSync(erasDir)).toBe(false);
        // working set do chamador não foi tocado (string imutável por construção)
        expect(fixture.length).toBeGreaterThan(0);
    });
    it("nome da era inclui timestamp informado", async () => {
        const r = await compactEra("pequeno", {
            llmQuery: () => Promise.resolve("s"),
            erasDir: join(dir, "e"),
            now: () => "2026-05-05T10:00:00Z",
        });
        expect(r.eraPath).toContain("2026-05-05T10-00-00");
    });
});
