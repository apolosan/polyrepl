import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
/** The four pages, mirroring the `/clm` panel (overview · input · edits · settings). */
export declare const POLYREPL_PANEL_TABS: readonly ["status", "commands", "toggles", "settings"];
export type PolyreplPanelTab = (typeof POLYREPL_PANEL_TABS)[number];
/** Minimal tool-registry surface the panel needs (compatible with the pi ExtensionAPI). */
export interface PolyreplPanelApi {
    getActiveTools(): string[];
    getAllTools(): Array<{
        name: string;
        sourceInfo?: {
            source?: string;
        };
    }>;
    setActiveTools(names: string[]): void;
}
export type PolyreplPanelRowKind = "readout" | "toggle" | "cycle" | "knob" | "command";
export interface PolyreplPanelRow {
    /** Stable id — the key-dispatch identity of the row (e.g. `toggle.learning`). */
    id: string;
    kind: PolyreplPanelRowKind;
    label: string;
    value: string;
    /** Full localized command spec (commands page) and its first word (parity token). */
    spec?: string;
    token?: string;
    detail?: string;
    /** Toggle state (kind `toggle`). */
    on?: boolean;
    /** Knob bounds (kind `knob`). */
    min?: number;
    max?: number;
    /** Cycle alternatives (kinds `cycle`). */
    choices?: readonly string[];
}
export interface PolyreplPanelPage {
    id: PolyreplPanelTab;
    heading: string;
    rows: PolyreplPanelRow[];
}
export interface PolyreplPanelModel {
    title: string;
    version: string;
    locale: string;
    repl: string;
    tabs: readonly PolyreplPanelTab[];
    pages: PolyreplPanelPage[];
}
/** Mutations requested from the panel. `delta` is 0 for activation, ±1 for steps. */
export interface PolyreplPanelController {
    apply(rowId: string, delta: number): void;
}
/**
 * RF-330-PANEL-1..5: build the panel view model from LIVE state. Read-only by contract.
 */
export declare function buildPolyreplPanelModel(api: PolyreplPanelApi, opts?: {
    projectRoot?: string;
    env?: NodeJS.ProcessEnv;
}): PolyreplPanelModel;
/** Look up a row by id across every page (key dispatch identity). */
export declare function findPanelRow(model: PolyreplPanelModel, id: string): PolyreplPanelRow | undefined;
/** Page lookup by tab id (throws never — falls back to the first page). */
export declare function pageOf(model: PolyreplPanelModel, tab: string): PolyreplPanelPage;
/**
 * RF-330-PANEL-11: the panel controller — maps a row id to the EXISTING persisted
 * writers. Builtin/extension toggles are inlined (rather than imported from
 * builtin-toggle.ts) to keep the module dependency graph acyclic.
 */
export declare function createPolyreplPanelController(opts: {
    api: PolyreplPanelApi;
    projectRoot?: string;
    env?: NodeJS.ProcessEnv;
}): PolyreplPanelController;
interface PanelTui {
    terminal: {
        rows: number;
    };
    requestRender(): void;
}
/** RF-330-PANEL-8: the panel is TUI-only — every other mode keeps the text menu. */
export declare function shouldOpenPolyreplPanel(ctx: unknown): boolean;
/** RF-330-PANEL-1..7: the interactive component. */
export declare class PolyreplPanel implements Component {
    private readonly tui;
    private readonly theme;
    private readonly done;
    private readonly controller;
    private readonly rebuild?;
    private model;
    private tabIndex;
    private scroll;
    private closed;
    private readonly selection;
    constructor(tui: PanelTui, theme: Theme, model: PolyreplPanelModel, initialTab: string, done: () => void, controller: PolyreplPanelController, rebuild?: (() => PolyreplPanelModel) | undefined);
    /** Current page id (test/observability helper). */
    currentTab(): PolyreplPanelTab;
    /** Per-page selection cursor (always defined once a page has rows). */
    private selectedIndex;
    /** Selected row id on the current page (test/observability helper). */
    selectedRowId(): string | undefined;
    handleInput(data: string): void;
    invalidate(): void;
    render(width: number): string[];
    private currentPage;
    /** RNF-330-PANEL-5: `/clm`-style bounded viewport (8..26 lines, ≤62% of the terminal). */
    private viewportHeight;
    private helpText;
    private activateTab;
    private moveSelection;
    private setSelection;
    private scrollBy;
    private adjust;
    private activate;
    /** Memento-free refresh: rebuild from live state and keep the selection on its row. */
    private refresh;
    private pageLines;
    private rowLine;
}
/**
 * RF-330-PANEL-8..10: open the panel overlay. Returns true when it was shown; false
 * lets the caller fall back to the RF-330 text menu (never leave the user with nothing).
 */
export declare function showPolyreplPanel(api: PolyreplPanelApi, ctx: unknown, initialTab: string, opts?: {
    projectRoot?: string;
    env?: NodeJS.ProcessEnv;
}): Promise<boolean>;
export {};
