import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ReplSession } from "../../src/repl/session.js";
let root;
let session = null;
beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "luarepl-mnemonic-"));
    session = await ReplSession.start({ projectRoot: root });
});
afterEach(() => {
    session?.kill();
    session = null;
    fs.rmSync(root, { recursive: true, force: true });
});
const run = (code) => session.execute(code, { timeoutMs: 5000 });
describe("RF-100: state mnemonic keys — suggest_key generates descriptive keys", () => {
    it("RF-100: suggest_key from title + rf produces snake_case key 12-48 chars with mnemonic words", async () => {
        const r = await run(`
      local key, err = state.suggest_key({ title = "pyrepl collapsed preview header reflects the active REPL tool", prefix = "fix", rf = "RF-93" })
      return tostring(type(key) == "string"), tostring(err == nil), tostring(key:match("^[a-z][a-z0-9_]*$") ~= nil), tostring(#key >= 12 and #key <= 48), tostring(key:find("fix") ~= nil and key:find("rf93") ~= nil), tostring(key ~= "fix_rf93")
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true", "true", "true", "true"]);
    });
    it("RF-100: suggest_key picks 3-4 significant words and skips stopwords", async () => {
        const r = await run(`
      local key = state.suggest_key({ title = "pyrepl sub-LLM and helpers parity", prefix = "fix", rf = "RF-94" })
      return tostring(key:find("pyrepl") ~= nil), tostring(key:find("parity") ~= nil or key:find("helpers") ~= nil), tostring(key:find("and") == nil)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true"]);
    });
    it("RF-100: suggest_key with only title generates mnemonic without prefix", async () => {
        const r = await run(`
      local key, err = state.suggest_key({ title = "analysis of polyrepl scope and architecture" })
      return tostring(key:match("^[a-z][a-z0-9_]*$") ~= nil), tostring(#key >= 12), tostring(err == nil)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true"]);
    });
});
describe("RF-100: state.validate_key enforces mnemonic convention", () => {
    it("RF-100: valid mnemonic keys pass", async () => {
        const r = await run(`
      local v1 = state.validate_key({ key = "fix_rf93_pyrepl_preview_header" })
      local v2 = state.validate_key({ key = "analysis_session_polyrepl_scope" })
      local v3 = state.validate_key({ key = "feat_rlm_chunking_overlap" })
      return tostring(v1.valid == true), tostring(v2.valid == true), tostring(v3.valid == true)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true"]);
    });
    it("RF-100: short or generic keys fail with suggestion", async () => {
        const r = await run(`
      local v1 = state.validate_key({ key = "fix_rf93" })
      local v2 = state.validate_key({ key = "a" })
      local v3 = state.validate_key({ key = "tmp" })
      return tostring(v1.valid == false and type(v1.suggestion) == "string"), tostring(v2.valid == false), tostring(v3.valid == false)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true"]);
    });
    it("RF-100: non-snake_case keys fail", async () => {
        const r = await run(`
      local v1 = state.validate_key({ key = "Fix_Rf93_BadCase" })
      local v2 = state.validate_key({ key = "fix-rf93-kebab" })
      return tostring(v1.valid == false), tostring(v2.valid == false)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true"]);
    });
    it("RF-201: validate_key accepts keys longer than the legacy 48-char cap", async () => {
        const r = await run(`
      local long = "rf201_compression_precheck_descriptive_words_extended"
      local v = state.validate_key({ key = long })
      return tostring(v.valid == true), tostring(#long)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "53"]);
    });
    it("RF-201: validate_key accepts very long keys (no upper cap, RF-201)", async () => {
        const r = await run(`
      local long = "rf201_max_length_compression_precheck_payload_extended_with_very_descriptive_descriptor_words"
      local v = state.validate_key({ key = long })
      return tostring(v.valid == true), tostring(#long)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "93"]);
    });
    it("RF-201: set_smart writes a 93-char mnemonic key (cap removed)", async () => {
        const r = await run(`
      local long = "rf201_max_length_compression_precheck_payload_extended_with_very_descriptive_descriptor_words"
      local ok, err = state.set_smart({ path = long, value = { x = 1 } })
      return tostring(ok == true and err == nil), tostring(AGENT_STATE[long] ~= nil)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true"]);
    });
});
describe("RF-100: state.set_smart validates before writing", () => {
    it("RF-100: set_smart with mnemonic key writes to AGENT_STATE", async () => {
        const r = await run(`
      local ok, err = state.set_smart({ path = "fix_rf95_state_cross_repl_json", value = { rf = "RF-95" } })
      return tostring(ok == true and err == nil), tostring(AGENT_STATE.fix_rf95_state_cross_repl_json.rf == "RF-95")
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true"]);
    });
    it("RF-100: set_smart with short key rejects and suggests", async () => {
        const r = await run(`
      local ok, err = state.set_smart({ path = "fix", value = 1 })
      return tostring(ok == nil and type(err) == "string" and err:find("suggestion") ~= nil), tostring(AGENT_STATE.fix == nil)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true"]);
    });
});
describe("RF-100: state.keys_detailed shows mnemonic quality", () => {
    it("RF-100: keys_detailed returns valid flag per key", async () => {
        const r = await run(`
      state.set("a", 1)
      state.set("fix_rf93_pyrepl_preview_header", 1)
      local details = state.keys_detailed()
      local short, long
      for _, d in ipairs(details) do
        if d.key == "a" then short = d end
        if d.key == "fix_rf93_pyrepl_preview_header" then long = d end
      end
      return tostring(short.valid == false), tostring(long.valid == true), tostring(type(details) == "table" and #details >= 2)
    `);
        expect(r.ok).toBe(true);
        expect(r.returns).toEqual(["true", "true", "true"]);
    });
});
