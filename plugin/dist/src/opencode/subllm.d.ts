import type { Model } from "@earendil-works/pi-ai";
import type { HostRegistryLike } from "../rlm/backend.js";
export interface OpenCodeModelRef {
    providerID: string;
    id: string;
}
export interface GenerateTextInput {
    prompt: string;
    model?: OpenCodeModelRef;
}
export interface GenerateTextOutput {
    text?: string;
    tokens?: {
        input?: number;
        output?: number;
    };
}
export type GenerateText = (input: GenerateTextInput) => Promise<GenerateTextOutput>;
/** Model descriptor for the RLM backend; an empty id means "OpenCode's default model". Mutable in place. */
export declare function openCodeModel(ref: OpenCodeModelRef | undefined): Model<string>;
export declare function createOpenCodeRegistry(generate: GenerateText): HostRegistryLike;
