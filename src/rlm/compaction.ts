// M4b — RF-20: TRANSACTIONAL auto-compaction of working-set eras (NOT the session).
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// A backend failure => the error propagates BEFORE any write (working set intact).
// RNF-18: target ratio >= 10x measured against the golden fixture.
import * as fs from "node:fs";
import * as path from "node:path";
import { redact } from "./redact.js";

export function compactionRatio(originalChars: number, summaryChars: number): number {
  if (summaryChars <= 0) return Infinity;
  return originalChars / summaryChars;
}

export interface CompactResult {
  eraPath: string;
  summary: string;
}

const SUMMARY_PROMPT =
  "Resuma o working set abaixo em fatos duradouros (decisões, estado, pendências). " +
  "Seja no máximo 5% do tamanho original.\n\n<working_set>\n";

export async function compactEra(
  workingSet: string,
  opts: {
    llmQuery: (prompt: string) => Promise<string>;
    erasDir: string;
    now?: () => string;
  },
): Promise<CompactResult> {
  // PHASE 1 (network): proceed only when the summary arrives — nothing written yet.
  const summary = redact(await opts.llmQuery(SUMMARY_PROMPT + workingSet));
  // PHASE 2 (write): transactional after the network succeeds.
  const ts = (opts.now ?? (() => new Date().toISOString()))().replace(/:/g, "-");
  fs.mkdirSync(opts.erasDir, { recursive: true });
  const eraPath = path.join(opts.erasDir, `era-${ts}.md`);
  fs.writeFileSync(eraPath, `---\nts: ${ts}\nchars_in: ${workingSet.length}\nchars_out: ${summary.length}\nratio: ${compactionRatio(workingSet.length, summary.length).toFixed(1)}\n---\n${summary}\n`);
  return { eraPath, summary };
}
