export declare const INTERPRETER_PRIORITY: readonly ["lua5.5", "lua5.4", "lua5.3", "lua5.2", "lua5.1", "lua"];
type ProbeFn = () => Promise<Record<string, boolean>>;
export interface InterpreterChoice {
    /** Binário resolvido (caminho ou nome no PATH). */
    bin: string;
}
export declare function discoverInterpreter(opts?: {
    envLua?: string;
    probe?: ProbeFn;
}): Promise<InterpreterChoice>;
export {};
