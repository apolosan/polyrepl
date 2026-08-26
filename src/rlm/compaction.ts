// M4b — RF-20: auto-compact TRANSACIONAL de eras do working set (NÃO da sessão).
// Falha de backend => erro propaga ANTES de qualquer escrita (working set intacto).
// RNF-18: ratio alvo >= 10x medido sobre fixture golden.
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
  // FASE 1 (rede): só prossegue se o resumo vier — nada foi escrito ainda.
  const summary = redact(await opts.llmQuery(SUMMARY_PROMPT + workingSet));
  // FASE 2 (escrita): transacional após sucesso da rede.
  const ts = (opts.now ?? (() => new Date().toISOString()))().replace(/:/g, "-");
  fs.mkdirSync(opts.erasDir, { recursive: true });
  const eraPath = path.join(opts.erasDir, `era-${ts}.md`);
  fs.writeFileSync(eraPath, `---\nts: ${ts}\nchars_in: ${workingSet.length}\nchars_out: ${summary.length}\nratio: ${compactionRatio(workingSet.length, summary.length).toFixed(1)}\n---\n${summary}\n`);
  return { eraPath, summary };
}
