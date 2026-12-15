export interface ReflectOptions {
    maxIters?: number;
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
export declare function createReflector(opts: {
    llmQuery: (prompt: string) => Promise<string>;
    onEvent?: (e: ReflectEvent) => void;
}): Reflector;
