// tests/unit/install-progress.test.ts — RF-1009/RNF-1004: styled progress for `/polyrepl libraries install`.
//
// Research basis (pi docs/extensions.md §ui): `ctx.ui.setStatus(key, text)` is the footer status line,
// fire-and-forget and updated live in TUI and RPC modes; `ctx.ui.notify` is a toast. The install runs in
// a child process and streams NDJSON, so the renderer must be PURE and cheap: the child's stdout is the
// transport, the footer is the display, and redraws are throttled to avoid flicker.
import { describe, expect, it } from "vitest";
import { applyEvent, createProgress, etaSeconds, formatPlainLine, formatStatusBar, parseEventLine, shouldRedraw, spinnerFrame, } from "../../src/repl/install-progress.js";
const T0 = 1_000_000;
describe("NDJSON transport (RF-1009)", () => {
    it("RF-1009: parses one event per line and ignores foreign or broken lines", () => {
        expect(parseEventLine('{"event":"plan","total":32,"missing":17}')).toEqual({ event: "plan", total: 32, missing: 17 });
        expect(parseEventLine('{"event":"package","pip":"pandas","status":"installing","done":4,"total":17}'))
            .toMatchObject({ event: "package", pip: "pandas", status: "installing", done: 4 });
        expect(parseEventLine("Resolved 12 packages")).toBeUndefined();
        expect(parseEventLine("{not json")).toBeUndefined();
        expect(parseEventLine('{"no":"event"}')).toBeUndefined();
        expect(parseEventLine("")).toBeUndefined();
    });
});
describe("progress state machine (RF-1009)", () => {
    it("RF-1009: the plan event fixes the total and starts the resolution phase", () => {
        const s = applyEvent(createProgress(T0), { event: "plan", total: 17, missing: 17 }, T0 + 50);
        expect(s.total).toBe(17);
        expect(s.phase).toBe("resolving");
        expect(s.done).toBe(0);
    });
    it("RF-1009: installed/failed/deferred events advance the bar and never move it backwards", () => {
        let s = createProgress(T0);
        s = applyEvent(s, { event: "plan", total: 3 }, T0);
        s = applyEvent(s, { event: "package", pip: "numpy", status: "installing" }, T0 + 10);
        expect(s.current).toBe("numpy");
        expect(s.phase).toBe("installing");
        expect(s.done).toBe(0);
        s = applyEvent(s, { event: "package", pip: "numpy", status: "installed" }, T0 + 20);
        s = applyEvent(s, { event: "package", pip: "torch", status: "failed" }, T0 + 30);
        expect(s.done).toBe(2);
        expect(s.failed).toBe(1);
        s = applyEvent(s, { event: "package", pip: "numpy", status: "installed" }, T0 + 40);
        expect(s.done).toBe(2);
        s = applyEvent(s, { event: "package", pip: "old", status: "installed", done: 1, total: 3 }, T0 + 50);
        expect(s.done).toBe(2);
    });
    it("RF-1009: the done event closes the bar at 100% and records the action", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 4 }, T0);
        s = applyEvent(s, { event: "done", action: "completed", installed: ["a", "b"] }, T0 + 500);
        expect(s.phase).toBe("done");
        expect(s.action).toBe("completed");
        expect(s.done).toBe(s.total);
    });
});
describe("styled rendering (RNF-1004)", () => {
    const styled = (s, now) => formatStatusBar(s, now, 20);
    it("RNF-1004: renders a fixed-width bar with blocks, percentage, counter and current package", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 8 }, T0);
        s = applyEvent(s, { event: "package", pip: "torch", status: "installing" }, T0 + 1000);
        for (let i = 0; i < 4; i += 1) {
            s = applyEvent(s, { event: "package", pip: `p${i}`, status: "installed" }, T0 + 2000 + i * 1000);
        }
        const line = styled(s, T0 + 6000);
        expect(line).toContain("50%");
        expect(line).toContain("4/8");
        expect(line).toContain("torch");
        expect(line).toMatch(/[█▉▊▋▌▍▎▏]/);
        expect(line).toMatch(/[░ ]/);
        const bar = line.slice(line.indexOf("▕") + 1, line.indexOf("▏"));
        expect(bar.length).toBe(20);
    });
    it("RNF-1004: the bar is monotone and never exceeds its width", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 5 }, T0);
        let filled = 0;
        for (let i = 0; i < 5; i += 1) {
            s = applyEvent(s, { event: "package", pip: `p${i}`, status: "installed" }, T0 + i * 100);
            const line = styled(s, T0 + i * 100 + 10);
            const bar = line.slice(line.indexOf("▕") + 1, line.indexOf("▏"));
            const now = (bar.match(/█/g) ?? []).length;
            expect(now).toBeGreaterThanOrEqual(filled);
            expect(bar.length).toBe(20);
            filled = now;
        }
        expect(filled).toBe(20);
    });
    it("RNF-1004: failures are visible in the tail of the line", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 4 }, T0);
        s = applyEvent(s, { event: "package", pip: "torch", status: "failed" }, T0 + 10);
        expect(styled(s, T0 + 20)).toMatch(/fail|✖|! /);
    });
    it("RNF-1004: an unresolved plan shows a spinner instead of a fake percentage", () => {
        const s = createProgress(T0);
        const line = styled(s, T0 + 200);
        expect(line).not.toContain("%");
        expect(spinnerFrame(T0)).not.toBe(spinnerFrame(T0 + 100));
    });
    it("RNF-1004: the plain fallback carries the same facts without ANSI or block glyphs", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 4 }, T0);
        s = applyEvent(s, { event: "package", pip: "pandas", status: "installed" }, T0 + 100);
        const plain = formatPlainLine(s, T0 + 200);
        expect(plain).toContain("1/4");
        expect(plain).toContain("%");
        expect(plain).not.toMatch(/[\u2580-\u259F\u2800-\u28FF]/);
        expect(plain).not.toContain("\u001b");
    });
});
describe("ETA and redraw throttling (RNF-1004)", () => {
    it("RNF-1004: the ETA is a smoothed estimate from the observed rate", () => {
        let s = applyEvent(createProgress(T0), { event: "plan", total: 10 }, T0);
        for (let i = 1; i <= 5; i += 1) {
            s = applyEvent(s, { event: "package", pip: `p${i}`, status: "installed" }, T0 + i * 1000);
        }
        const eta = etaSeconds(s, T0 + 5000);
        expect(eta).toBeGreaterThan(3);
        expect(eta).toBeLessThanOrEqual(7);
        expect(etaSeconds(createProgress(T0), T0)).toBeUndefined();
    });
    it("RNF-1004: redraws are throttled so the footer cannot flicker", () => {
        expect(shouldRedraw(T0, T0 + 10, 120)).toBe(false);
        expect(shouldRedraw(T0, T0 + 119, 120)).toBe(false);
        expect(shouldRedraw(T0, T0 + 120, 120)).toBe(true);
        expect(shouldRedraw(undefined, T0, 120)).toBe(true);
    });
});
