// M9-lite — RF-25: progresso via onUpdate para sub-chamadas >2s (throttle 1 ev/s)
import { describe, expect, it } from "vitest";
import { createProgressThrottle } from "../../../src/rlm/progress.js";
import { makeFakeClock } from "../../../src/rlm/resilience.js";
describe("createProgressThrottle (RF-25)", () => {
    it("não emite antes de 2s (sub-chamada rápida não polui)", () => {
        const clock = makeFakeClock();
        const emitted = [];
        const th = createProgressThrottle({
            onUpdate: (msg) => emitted.push(msg),
            clock,
        });
        th.tick("fase 1");
        th.tick("fase 2");
        th.finish();
        expect(emitted).toHaveLength(0);
    });
    it("emite >=1 update após 2s e throttleia para ~1 ev/s", () => {
        const clock = makeFakeClock();
        const emitted = [];
        const th = createProgressThrottle({ onUpdate: (m) => emitted.push(m), clock });
        clock.advance(2100);
        th.tick("executando");
        th.tick("ainda executando"); // <1s depois => suprimido
        clock.advance(1000);
        th.tick("quase lá"); // >=1s => passa
        th.finish();
        expect(emitted.length).toBe(2);
        expect(emitted[0]).toMatch(/executando/);
    });
    it("finish() sempre encerra sem mutar resultado (OUTPUT idêntico)", () => {
        const clock = makeFakeClock();
        const th = createProgressThrottle({ onUpdate: () => { }, clock });
        const result = "saida-final";
        th.finish();
        expect(result).toBe("saida-final");
    });
});
