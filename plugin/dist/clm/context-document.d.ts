import type { ContextDocumentSnapshot, LiveContextMessage } from './types.js';
export interface RenderOptions {
    revision: number;
    documentSeed: string;
}
export interface ApplyOptions {
    editingMode: 'clm' | 'append' | 'reset';
}
export interface ApplyResult {
    accepted: boolean;
    changed: boolean;
    messages: LiveContextMessage[];
    reason?: string;
}
/** Render messages into a versioned ContextDocumentSnapshot. */
export declare function renderContextDocument(messages: LiveContextMessage[], opts: RenderOptions): ContextDocumentSnapshot;
/**
 * Validate the complete envelope and project body edits/removals onto the message set.
 * Structural edits are restricted to the original ordered blocks: additions go through the
 * explicit `live_context add` operation, protected blocks cannot be removed or edited, and
 * unknown/duplicated/reordered block IDs are refused rather than silently ignored.
 */
export declare function applyContextDocument(snap: ContextDocumentSnapshot, editedText: string, opts: ApplyOptions): ApplyResult;
