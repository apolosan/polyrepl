// RF-SEAM-12: shared helpers for the Stage 1 characterization of luarepl / pyrepl / jsrepl / shellrepl.
// A golden records what the tool did BEFORE the turn-pipeline migration: either the envelope it
// RESOLVED with or the capped text it REJECTED with (the failure contract differs per backend).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const GOLDEN_DIR = join(process.cwd(), "tests", "fixtures", "legacy-turn-golden");

type Execute = (...a: unknown[]) => Promise<{ details?: Record<string, unknown>; content?: Array<{ type: string; text?: string }> }>;

/** Host facts only (versions, temp roots): a Node/polyrepl upgrade must not fail the golden. */
export const normalize = (text: string, root: string): string => text
  .split(root).join("<ROOT>")
  .replace(/polyrepl=\d+\.\d+\.\d+/g, "polyrepl=<V>")
  .replace(/node=\d+\.\d+\.\d+/g, "node=<V>")
  .replace(/\d+(?:\.\d+)? ?ms\b/g, "<MS>");

export interface Captured { contract: "resolved" | "rejected"; body: string; details?: Record<string, unknown> }

export async function captureTurn(tool: { execute: unknown }, params: Record<string, unknown>, root: string, extra?: () => string): Promise<Captured> {
  const exec = tool.execute as Execute;
  try {
    const r = await exec.call(tool, "id", params, undefined, undefined, { cwd: root });
    const body = String(r.details?.envelope ?? r.content?.find((c) => c.type === "text")?.text ?? "");
    return { contract: "resolved", body: normalize(body + (extra ? `\n--LEARNER-INPUT--\n${extra()}` : ""), root), details: r.details };
  } catch (e) {
    return { contract: "rejected", body: normalize((e instanceof Error ? e.message : String(e)) + (extra ? `\n--LEARNER-INPUT--\n${extra()}` : ""), root) };
  }
}

const render = (c: Captured): string => `${c.contract.toUpperCase()}\n${c.body}`;

/** Compare against the committed golden; UPDATE_GOLDEN=1 (re)captures it from the CURRENT code. */
export function expectGolden(name: string, c: Captured): { expected: string; actual: string } {
  const file = join(GOLDEN_DIR, `${name}.txt`);
  const actual = render(c);
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual, "utf8");
  }
  if (!existsSync(file)) throw new Error(`missing golden ${name}.txt — capture with UPDATE_GOLDEN=1 on the unmodified source`);
  return { expected: readFileSync(file, "utf8"), actual };
}
