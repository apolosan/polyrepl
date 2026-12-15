// M8 — RF-23 circuit breaker + RF-24 timeout adaptativo + RNF-13 recovery
import { describe, expect, it } from "vitest";
import { createCircuitBreaker, adaptiveTimeout, makeFakeClock, } from "../../../src/rlm/resilience.js";
describe("createCircuitBreaker (RF-23)", () => {
    it("RF-23: N=3 falhas consecutivas abrem o circuito", () => {
        const clock = makeFakeClock();
        const cb = createCircuitBreaker({ threshold: 3, cooldownMs: 5000, clock });
        cb.recordFailure();
        cb.recordFailure();
        expect(cb.state()).toBe("CLOSED");
        cb.recordFailure();
        expect(cb.state()).toBe("OPEN");
        expect(cb.canPass()).toBe(false); // falha-fast, zero rede
    });
    it("RNF-13: OPEN -> HALF_OPEN após cooldown (fake clock, <= cooldown+100ms)", () => {
        const clock = makeFakeClock();
        const cb = createCircuitBreaker({ threshold: 1, cooldownMs: 5000, clock });
        cb.recordFailure();
        expect(cb.canPass()).toBe(false);
        clock.advance(5100); // cooldown + margem
        expect(cb.state()).toBe("HALF_OPEN");
        expect(cb.canPass()).toBe(true);
    });
    it("RF-23: prova na HALF_OPEN com sucesso fecha; com falha reabre", () => {
        const clock = makeFakeClock();
        const cb = createCircuitBreaker({ threshold: 1, cooldownMs: 1000, clock });
        cb.recordFailure();
        clock.advance(1100);
        cb.recordSuccess();
        expect(cb.state()).toBe("CLOSED");
        cb.recordFailure();
        clock.advance(1100);
        cb.recordFailure();
        expect(cb.state()).toBe("OPEN");
    });
    it("RF-23: sucesso em CLOSED zera contador de falhas consecutivas", () => {
        const cb = createCircuitBreaker({ threshold: 3, cooldownMs: 1000, clock: makeFakeClock() });
        cb.recordFailure();
        cb.recordFailure();
        cb.recordSuccess();
        cb.recordFailure();
        cb.recordFailure();
        expect(cb.state()).toBe("CLOSED"); // nunca chegou a 3 consecutivas
    });
});
describe("adaptiveTimeout (RF-24)", () => {
    it("RF-24: série [1000,1000,2000] => próximo ≈ p50×1.5 = 1500ms", () => {
        expect(adaptiveTimeout([1000, 1000, 2000])).toBe(1500);
    });
    it("RF-24: floor 100ms e cap 120000 respeitados", () => {
        expect(adaptiveTimeout([1, 1, 1])).toBeGreaterThanOrEqual(100);
        expect(adaptiveTimeout([200000, 300000])).toBeLessThanOrEqual(120000);
    });
    it("RF-24: histórico vazio => default conservador (floor)", () => {
        expect(adaptiveTimeout([])).toBe(100);
    });
});
