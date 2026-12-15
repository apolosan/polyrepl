export type ConformanceLanguage = "lua" | "python" | "js" | "julia" | "lisp" | "shell";
/**
 * RF-CONF-05: the six-backend guideline set.
 * Same six lines everywhere; only the SPECS substitution differs, so a capability added here
 * cannot reach one backend and miss the other five.
 */
export declare function backendGuidelines(language: ConformanceLanguage): string[];
