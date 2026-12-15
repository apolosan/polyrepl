// RF-340..RF-345: Python helpers import transparency — `import helpers` must
// NEVER degrade the helpers surface (root-cause fix of the first-turn
// AttributeError: the plain package never exposed packs as attributes).
// Harness mirrors python-helpers-framework.test.ts (spawnSync python3 -c).
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
const PYTHON = process.env.PYREPL_PYTHON ?? "python3";
const SRC_PYTHON = path.resolve(process.cwd(), "src/python");
const HELPERS_DIR = path.resolve(process.cwd(), "src/python/helpers");
const ALL_PACKS = ["data", "dates", "fs", "json", "lcg", "llm", "path", "pi", "sh", "state", "stats", "text", "time", "validate"];
function runPy(body) {
    const script = [
        "import sys",
        `sys.path.insert(0, ${JSON.stringify(SRC_PYTHON)})`,
        `sys.path.insert(0, ${JSON.stringify(HELPERS_DIR)})`,
        body,
    ].join("\n");
    const r = spawnSync(PYTHON, ["-c", script], { encoding: "utf8", timeout: 60_000 });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
/** Simulates the kernel preamble path: top-level `import framework` + facade bind. */
const KERNEL_BOOT = [
    "import framework",
    "helpers_facade = framework.helpers",
    "framework.inject_into_namespace(globals())",
].join("\n");
describe("RF-340: `import helpers` exposes every pack as an attribute", () => {
    it("RF-340: plain import after kernel boot keeps helpers.sh.run working (first-turn repro)", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers  # agent reflex on the FIRST instruction — must not degrade the surface",
            "out, rc = helpers.sh.run('printf polyrepl_ok')",
            "print('OUT=' + out.strip())",
            "print('RC=' + str(rc))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("OUT=polyrepl_ok");
        expect(r.stdout).toContain("RC=0");
    });
    it("RF-340: every canonical pack is an attribute of the imported package", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers",
            `missing = [p for p in ${JSON.stringify(ALL_PACKS)} if not hasattr(helpers, p)]`,
            "print('MISSING=' + ','.join(missing))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("MISSING=");
        expect(r.stdout).not.toMatch(/MISSING=\w/);
    });
    it("RF-340: plain import WITHOUT prior kernel boot also works (standalone package path)", () => {
        const r = runPy([
            "import helpers",
            "content, err = helpers.fs.read_file(" + JSON.stringify(path.join(HELPERS_DIR, "fs.py")) + ")",
            "assert err is None or err == ''",
            "print('HAS_READ=' + str('def read_file' in content))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("HAS_READ=True");
    });
});
describe("RF-341: discovery parity on the imported package", () => {
    it("RF-341: helpers.list/help/search/catalog all work after plain import", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers",
            "lst = helpers.list()",
            "print('LIST_HAS=' + str('fs.read_file' in lst))",
            "print('HELP_HAS=' + str(bool(helpers.help('fs.read_file').strip())))",
            "print('SEARCH_HAS=' + str('fs.read_file' in helpers.search('read_file')))",
            "print('CATALOG_HAS=' + str('## fs' in helpers.catalog()))",
        ].join("\n"));
        expect(r.status).toBe(0);
        for (const probe of ["LIST_HAS=True", "HELP_HAS=True", "SEARCH_HAS=True", "CATALOG_HAS=True"]) {
            expect(r.stdout).toContain(probe);
        }
    });
});
describe("RF-342: facade/package surface parity", () => {
    it("RF-342: imported package exposes the same pack set as the injected facade", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers",
            "facade_packs = sorted(n for n in dir(helpers_facade) if not n.startswith('_') and n not in ('list','help','search','catalog','load_pack'))",
            "pkg_packs = sorted(n for n in dir(helpers) if not n.startswith('_') and n not in ('list','help','search','catalog','load_pack','framework'))",
            "print('FACADE=' + ','.join(facade_packs))",
            "print('PKG=' + ','.join(pkg_packs))",
            "print('PARITY=' + str(facade_packs == pkg_packs))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("PARITY=True");
    });
});
describe("RF-343: helpers.load_pack utility (importlib spec_from_file_location)", () => {
    it("RF-343: load_pack('fs') returns a module with read_file, on both surfaces", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers",
            "m1 = helpers.load_pack('fs')",
            "m2 = helpers_facade.load_pack('fs')",
            "print('PKG_LOAD=' + str(hasattr(m1, 'read_file')))",
            "print('FACADE_LOAD=' + str(hasattr(m2, 'read_file')))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("PKG_LOAD=True");
        expect(r.stdout).toContain("FACADE_LOAD=True");
    });
    it("RF-343: load_pack of an unknown pack raises ImportError naming the pack and the dir", () => {
        const r = runPy([
            "import helpers",
            "try:",
            "    helpers.load_pack('no_such_pack_xyz')",
            "    print('RAISED=False')",
            "except ImportError as e:",
            "    msg = str(e)",
            "    print('RAISED=True')",
            "    print('NAMES_PACK=' + str('no_such_pack_xyz' in msg))",
            "    print('NAMES_DIR=' + str('helpers' in msg))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("RAISED=True");
        expect(r.stdout).toContain("NAMES_PACK=True");
        expect(r.stdout).toContain("NAMES_DIR=True");
    });
});
describe("RF-345: framework dedupe — no double registration", () => {
    it("RF-345: `import helpers` reuses the top-level framework module already loaded by the preamble", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import sys",
            "import helpers",
            "print('SAME_FW=' + str(helpers.framework is sys.modules['framework']))",
            "print('SAME_PACK=' + str(helpers.fs is framework._PACKS['fs']))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("SAME_FW=True");
        expect(r.stdout).toContain("SAME_PACK=True");
    });
    it("RF-345: double `import helpers` is idempotent (same module object, same packs)", () => {
        const r = runPy([
            KERNEL_BOOT,
            "import helpers",
            "import helpers as helpers2",
            "print('SAME_MOD=' + str(helpers is helpers2))",
            "print('SAME_STATE=' + str(helpers.state is helpers2.state))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("SAME_MOD=True");
        expect(r.stdout).toContain("SAME_STATE=True");
    });
    it("RF-340/RF-210: helpers.state writes land in the caller's AGENT_STATE (no split-brain after import)", () => {
        const r = runPy([
            "AGENT_STATE = {}",
            KERNEL_BOOT,
            "import helpers",
            "helpers.state.set('import_parity_probe_key', 41)",
            "print('STATE_HAS=' + str(AGENT_STATE.get('import_parity_probe_key') == 41))",
        ].join("\n"));
        expect(r.status).toBe(0);
        expect(r.stdout).toContain("STATE_HAS=True");
    });
});
