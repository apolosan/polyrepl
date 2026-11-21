import { describe, expect, it } from "vitest";
import { buildQueueBody } from "../../../src/repl/envelope.js";

type Queue = Parameters<typeof buildQueueBody>[0];

function job(id: string, status = "done", acked?: boolean) {
  return { id, status, acked };
}

function rows(body: string): string[] {
  return body.split("\n").filter((line) => /J\d+\(/.test(line));
}

describe("buildQueueBody — [QUEUE] completed rows (RF-3260)", () => {
  it("RF-3260: five unacked jobs render only the three most recent", () => {
    const body = buildQueueBody({
      completed: [job("J1"), job("J2"), job("J3"), job("J4"), job("J5")],
    } as unknown as Queue);
    expect(rows(body)).toHaveLength(3);
    expect(rows(body).join(" ")).toContain("J3");
    expect(rows(body).join(" ")).toContain("J4");
    expect(rows(body).join(" ")).toContain("J5");
    expect(body).not.toContain("J1(done)");
    expect(body).not.toContain("J2(done)");
  });

  it("RF-3260: acked jobs are dropped before the last-three cut", () => {
    const body = buildQueueBody({
      completed: [job("J1"), job("J2"), job("J3"), job("J4", "done", true)],
    } as unknown as Queue);
    expect(rows(body)).toHaveLength(3);
    expect(body).not.toContain("J4(done)");
    expect(body).toContain("J3(done)");
  });

  it("RF-3260: fewer than three completed jobs are all rendered", () => {
    const body = buildQueueBody({ completed: [job("J1"), job("J2")] } as unknown as Queue);
    expect(rows(body)).toHaveLength(2);
  });
});
