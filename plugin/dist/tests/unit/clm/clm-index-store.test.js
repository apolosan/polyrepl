// tests/unit/clm/clm-index-store.test.ts
// RF-CLM-IDX-09 (v1): the [CLM] section reads ONE registry, written by polyrepl in every
// host/arrangement — no provider detection, no foreign document, no write-order dependence.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryFromMessages, entryFromSessionEntries } from "../../../src/clm/last-entry.js";
import { readIndexEntry, writeIndexEntry } from "../../../src/clm/index-store.js";
const assistant = (text) => ({ role: "assistant", content: [{ type: "text", text }] });
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });
const toolOnly = () => ({ role: "assistant", content: [{ type: "toolCall", name: "polyrepl" }] });
const envelope = () => ({
    role: "assistant",
    content: [{ type: "text", text: "## [POLYREPL]\n```text\n[ENV] lua=5.5 polyrepl=1.0.2\n```" }],
});
describe("RF-CLM-IDX-09 entryFromMessages", () => {
    it("returns the last assistant text", () => {
        expect(entryFromMessages([assistant("primeiro"), user("pergunta"), assistant("última")])).toBe("última");
    });
    it("skips the polyrepl envelope so the section never quotes itself", () => {
        expect(entryFromMessages([assistant("resposta"), envelope()])).toBe("resposta");
    });
    it("skips an assistant entry made only of a tool call", () => {
        expect(entryFromMessages([assistant("resposta"), toolOnly()])).toBe("resposta");
    });
    it("returns empty when only user turns exist", () => {
        expect(entryFromMessages([user("oi")])).toBe("");
    });
    it("returns empty for empty, malformed or missing input", () => {
        expect(entryFromMessages([])).toBe("");
        expect(entryFromMessages(undefined)).toBe("");
        expect(entryFromMessages([null, 42, { role: "assistant" }])).toBe("");
    });
    it("accepts a plain string content as well as a parts array", () => {
        expect(entryFromMessages([{ role: "assistant", content: "texto simples" }])).toBe("texto simples");
    });
});
describe("RF-CLM-IDX-09 index store", () => {
    let root;
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), "clm-index-")); });
    afterEach(() => { rmSync(root, { recursive: true, force: true }); });
    it("round-trips one entry under the fixed path", () => {
        writeIndexEntry(root, "s1", { role: "assistant", text: "entrada", source: "polyrepl" });
        expect(readIndexEntry(root, "s1")).toEqual({ role: "assistant", text: "entrada", source: "polyrepl" });
        expect(JSON.parse(readFileSync(join(root, ".agent", "clm", "index.json"), "utf8")).sessions.s1.text).toBe("entrada");
    });
    it("keeps sessions isolated and survives a second write", () => {
        writeIndexEntry(root, "s1", { role: "assistant", text: "um", source: "polyrepl" });
        writeIndexEntry(root, "s2", { role: "assistant", text: "dois", source: "pi-clm" });
        expect(readIndexEntry(root, "s1")?.text).toBe("um");
        expect(readIndexEntry(root, "s2")?.text).toBe("dois");
    });
    it("is last-write-wins per session regardless of order", () => {
        writeIndexEntry(root, "s1", { role: "assistant", text: "novo", source: "polyrepl" });
        writeIndexEntry(root, "s1", { role: "assistant", text: "antigo", source: "polyrepl" });
        expect(readIndexEntry(root, "s1")?.text).toBe("antigo");
    });
    it("returns undefined for an unknown session and for a missing file", () => {
        expect(readIndexEntry(root, "nope")).toBeUndefined();
        writeIndexEntry(root, "s1", { role: "assistant", text: "x", source: "polyrepl" });
        expect(readIndexEntry(root, "outra")).toBeUndefined();
    });
    it("treats a corrupt file as empty instead of throwing", () => {
        mkdirSync(join(root, ".agent", "clm"), { recursive: true });
        writeFileSync(join(root, ".agent", "clm", "index.json"), "{ não é json");
        expect(readIndexEntry(root, "s1")).toBeUndefined();
        writeIndexEntry(root, "s1", { role: "assistant", text: "depois", source: "polyrepl" });
        expect(readIndexEntry(root, "s1")?.text).toBe("depois");
    });
    it("ignores an entry without usable text", () => {
        writeIndexEntry(root, "s1", { role: "assistant", text: "   ", source: "polyrepl" });
        expect(readIndexEntry(root, "s1")).toBeUndefined();
    });
});
describe("RF-CLM-IDX-09 entryFromSessionEntries (delegated owner fallback)", () => {
    it("reads the last assistant message out of session entries", () => {
        const entries = [
            { type: "message", message: assistant("antiga") },
            { type: "thinking", thinking: "..." },
            { type: "message", message: assistant("recente") },
            { type: "message", message: user("pergunta") },
        ];
        expect(entryFromSessionEntries(entries)).toBe("recente");
    });
    it("ignores entries that are not messages and returns empty for unusable input", () => {
        expect(entryFromSessionEntries([{ type: "header" }, { type: "message" }])).toBe("");
        expect(entryFromSessionEntries(undefined)).toBe("");
    });
});
