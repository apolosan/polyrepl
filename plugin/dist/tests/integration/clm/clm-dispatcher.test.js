// tests/integration/clm/clm-dispatcher.test.ts
// RF-CLM-MENU: end-to-end /polyrepl clm on|off|debug|status routing.
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
function makeCtx(root) {
    const calls = [];
    return {
        cwd: root,
        ui: { notify: (msg, level) => { calls.push({ msg, level }); } },
        __calls: calls,
    };
}
function makeApi() {
    return {
        registerCommand: (_name, _def) => { },
        getActiveTools: () => ['polyrepl'],
        getAllTools: () => [{ name: 'polyrepl' }, { name: 'read' }],
        setActiveTools: (_names) => { },
    };
}
describe('integration/clm-dispatcher (RF-CLM-MENU)', () => {
    let work;
    beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'clm-disp-')); });
    afterEach(() => { rmSync(work, { recursive: true, force: true }); });
    async function dispatch(args, root) {
        const mod = await import('../../../src/tools/builtin-toggle.js');
        const api = makeApi();
        let captured;
        api.registerCommand = (_n, def) => { captured = def; };
        mod.registerPolyreplCommand(api);
        const ctx = makeCtx(root);
        await captured.handler(args, ctx);
        return ctx;
    }
    it('RF-CLM-MENU.d.1: /polyrepl clm on persists "on"', async () => {
        await dispatch("clm on", work);
        const fp = join(work, '.agent/polyrepl-state.json');
        expect(existsSync(fp)).toBe(true);
        const raw = JSON.parse(readFileSync(fp, "utf8"));
        expect(raw["__polyrepl_clm_active__"]).toBe("on");
    });
    it('RF-CLM-MENU.d.2: /polyrepl clm off persists "off"', async () => {
        await dispatch("clm off", work);
        const raw = JSON.parse(readFileSync(join(work, '.agent/polyrepl-state.json'), 'utf8'));
        expect(raw["__polyrepl_clm_active__"]).toBe("off");
    });
    it('RF-CLM-MENU.d.3: /polyrepl clm debug persists "debug"', async () => {
        await dispatch("clm debug", work);
        const raw = JSON.parse(readFileSync(join(work, '.agent/polyrepl-state.json'), 'utf8'));
        expect(raw["__polyrepl_clm_active__"]).toBe("debug");
    });
    it("RF-CLM-MENU.d.4: bare /polyrepl clm reports current status (no mutation)", async () => {
        await dispatch("clm", work);
        expect(existsSync(join(work, '.agent/polyrepl-state.json'))).toBe(false);
    });
    it("RF-CLM-MENU.d.5: /polyrepl clm foo does not persist a bogus value", async () => {
        await dispatch("clm foo", work);
        const fp = join(work, '.agent/polyrepl-state.json');
        if (existsSync(fp)) {
            const raw = JSON.parse(readFileSync(fp, "utf8"));
            expect(raw["__polyrepl_clm_active__"]).toBeUndefined();
        }
    });
});
