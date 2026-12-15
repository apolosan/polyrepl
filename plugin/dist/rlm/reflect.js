const isApproved = (critique) => /\bAPPROVED\b/.test(critique);
export function createReflector(opts) {
    return {
        async reflect(taskPrompt, rubric, reflectOpts) {
            const maxIters = Math.max(1, reflectOpts?.maxIters ?? 3);
            let context = "";
            let lastAttempt = "";
            for (let iter = 1; iter <= maxIters; iter++) {
                const prompt = context === ""
                    ? `${taskPrompt}`
                    : `${taskPrompt}\n\n# Crítica da tentativa anterior — corrija:\n${context}`;
                const attempt = await opts.llmQuery(prompt);
                lastAttempt = attempt;
                const critique = await opts.llmQuery(`Avalie a SAÍDA contra a RUBRICA. Responda EXATAMENTE "APPROVED" se satisfeita; ` +
                    `senão, liste as falhas.\n\nRUBRICA:\n${rubric}\n\nSAÍDA:\n${attempt}`);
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
