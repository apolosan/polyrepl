import type { MarkdownTheme } from "@earendil-works/pi-tui";
/** The subset of the host runtime the extension uses. */
type PiHostModule = typeof import("@earendil-works/pi-coding-agent");
/** The markdown theme — the real one when the host runtime is loaded. */
export declare function markdownTheme(): MarkdownTheme;
/** pi's syntax highlight of `code`, one string per line; null without the host runtime or on any highlighter error. */
export declare function highlight(code: string, lang?: string): string[] | null;
/** True when the real host theme is available. */
export declare function hasHostTheme(): boolean;
/**
 * Load the pi host runtime in the background.
 *
 * Never throws: a host runtime that fails to load leaves the extension on
 * the plain-text theme, which is a cosmetic difference, not a failure.
 */
export declare function loadPiHost(): Promise<PiHostModule | null>;
/** Reset the cached runtime — test seam. */
export declare function resetPiHostForTests(): void;
import type { Component } from "@earendil-works/pi-tui";
/**
 * RF-PI-TUI-FB: the exact surface the extension consumes from pi-tui. Narrower than the
 * whole module type so the fallback below can satisfy it structurally.
 */
export interface PiTuiSurface {
    Text: new (text?: string, paddingX?: number, paddingY?: number, customBgFn?: (text: string) => string) => Component;
    Markdown: new (text: string, paddingX: number, paddingY: number, theme: MarkdownTheme, defaultTextStyle?: unknown, options?: unknown) => Component;
    visibleWidth(text: string): number;
    wrapTextWithAnsi(text: string, width: number): string[];
    truncateToWidth(text: string, width: number, ellipsis?: string): string;
    matchesKey(data: string, keyId: unknown): boolean;
}
export declare function setPiTuiResolveFailureForTests(v: boolean): void;
export declare function resetPiTuiForTests(): void;
/**
 * The pi TUI runtime. RF-PI-TUI-FB: when pi-tui cannot be resolved (published install
 * without the host package in the module chain) this returns the degraded fallback
 * surface instead of throwing — a throw here runs inside pi's TUI render and closes pi.
 */
export declare function piTui(): PiTuiSurface;
export {};
