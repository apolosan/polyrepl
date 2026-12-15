import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
/**
 * Minimal API surface that the L3 guard needs: read/write the active tools list
 * and discover what tools exist. Compatible with the full `ExtensionAPI` (pi
 * host) AND with the narrower `BuiltinToggleApi` used in unit tests.
 *
 * Retained for backwards compatibility; the guard implementation takes the
 * structural `BuiltinToggleApi` from `./tools/builtin-toggle.ts`.
 */
export interface ToolToggleApi {
    getActiveTools(): string[];
    getAllTools(): Array<{
        name: string;
        sourceInfo?: {
            source?: string;
        };
    }>;
    setActiveTools(names: string[]): void;
}
export { applyToolActivationGuard } from "./tools/builtin-toggle.js";
export default function polyreplExtension(pi: ExtensionAPI): void;
