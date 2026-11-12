// M7 — RF-22: Reflexion lite (Retry-with-rubric, plano §3-M7).
// DORMANT: no production importer; reachable from tests only (hygiene audit 2026-11-11).
// Each iteration: attempt -> critique via the sub-LLM (APPROVED ends it).
export interface ReflectOptions {
  maxIters?: number; // default 3
}
export interface ReflectResult {
  output: string;
  iters: number;
  exhausted: boolean;
}
export interface ReflectEvent {
  iter: number;
  approved: boolean;
  critique: string;
}
export interface Reflector {
  reflect(taskPrompt: string, rubric: string, opts?: ReflectOptions): Promise<ReflectResult>;
}

const isApproved = (critique: string): boolean => /\bAPPROVED\b/.test(critique);

export function createReflector(opts: {
  llmQuery: (prompt: string) => Promise<string>;
  onEvent?: (e: ReflectEvent) => void;
}): Reflector {
  return {
    async reflect(taskPrompt, rubric, reflectOpts): Promise<ReflectResult> {
      const maxIters = Math.max(1, reflectOpts?.maxIters ?? 3);
      let context = "";
      let lastAttempt = "";
      for (let iter = 1; iter <= maxIters; iter++) {
        const prompt =
          context === ""
            ? `${taskPrompt}`
            : `${taskPrompt}\n\n# Crítica da tentativa anterior — corrija:\n${context}`;
        const attempt = await opts.llmQuery(prompt);
        lastAttempt = attempt;
        const critique = await opts.llmQuery(
          `Avalie a SAÍDA contra a RUBRICA. Responda EXATAMENTE "APPROVED" se satisfeita; ` +
            `senão, liste as falhas.\n\nRUBRICA:\n${rubric}\n\nSAÍDA:\n${attempt}`,
        );
        if (isApproved(critique)) {
          opts.onEvent?.({ iter, approved: true, critique });
          return { output: attempt, iters: iter, exhausted: false };
        }
        opts.onEvent?.({ iter, approved: false, critique });
        context = critique;
      }
      // exhausted: return the last attempt made (no extra call)
      return { output: lastAttempt, iters: maxIters, exhausted: true };
    },
  };
}
