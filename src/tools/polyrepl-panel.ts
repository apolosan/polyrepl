// RF-330-PANEL-1..11 / RNF-330-PANEL-1..8: the `/polyrepl` interactive panel.
//
// Visual and behavioural parity with the `/clm` panel (pi-clm):
//   ╭──── title · version ────╮      box-drawing chrome, accent-bold centered title
//   │ [1:status] 2:commands … │      numbered tab bar, active tab bracketed
//   ├─────────────────────────┤
//   │  ▸ page body            │      bounded viewport (8..26 lines, ≤62% of rows)
//   ├─────────────────────────┤
//   │  ↑↓ move · 1–4 or Tab … │      dim footer: page help + `lines a-b/N`
//   ╰─────────────────────────╯
//
// Design patterns (design-patterns MCP, 2026-10-25):
//   - Compound Components: `PolyreplPanelRow` + `PolyreplPanelPage` compose the model.
//   - Page Controller: one tab index drives which page renders; each page is a row list.
//   - Command: every keystroke maps to one named action (move, adjust, activate, close).
//   - Memento: the panel keeps no durable state — it rebuilds from live state on apply.
//   - Strategy: `kind` selects the row renderer and the activation strategy.
//
// Guarantees:
//   - Building the model is READ-ONLY (RF-906 parity): no setActiveTools, no notify,
//     no write to .agent/polyrepl-state.json.
//   - Chrome colors come from the pi Theme (`border`, `accent`, `muted`, `dim`); no
//     hard-coded ANSI, so NO_COLOR and every pi theme keep working.
//   - Boolean states render icon + localized word (WCAG 1.4.1), never color-only.
//   - Every mutation reuses the existing persisted writers (single source of truth).
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { listLocales, recallLocale, rememberLocale, t } from "../i18n/index.js";
import { POLYREPL_VERSION } from "../version.js";
import {
  MIN_SAMPLES_KEY,
  MIN_SAMPLES_MAX,
  MIN_SAMPLES_MIN,
  TOP_K_KEY,
  TOP_K_MAX,
  TOP_K_MIN,
  clampMinSamples,
  clampTopK,
  recallLearningActive,
  recallLearningMinSamples,
  recallLearningMode,
  recallLearningTopK,
  rememberLearningActive,
  rememberLearningKnob,
  rememberLearningMode,
} from "../repl/learning-flag.js";
import { recallClmActive } from "../clm/clm-flag.js";
import { detectClmProvider } from "../clm/provider.js";
import { computeClmMetrics, formatTokens, formatRolesBreakdown } from "../clm/metrics.js";
import { clmSessionId, getClmBufferSize, getClmSnapshotForSession } from "../clm/live-context-tool.js";
import { mirrorPathForSession } from "../clm/mirror-store.js";
import * as path from "node:path";
import { recallLanguage, rememberLanguage, type PolyreplLanguage } from "./polyrepl.js";
import { DEFAULT_REPL } from "./repl-toggle.js";

/** The four pages, mirroring the `/clm` panel (overview · input · edits · settings). */
export const POLYREPL_PANEL_TABS = ["status", "commands", "toggles", "settings"] as const;
export type PolyreplPanelTab = (typeof POLYREPL_PANEL_TABS)[number];

/** Minimal tool-registry surface the panel needs (compatible with the pi ExtensionAPI). */
export interface PolyreplPanelApi {
  getActiveTools(): string[];
  getAllTools(): Array<{ name: string; sourceInfo?: { source?: string } }>;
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

/** Commands page — the SAME order and i18n keys as the RF-330 text menu. */
const PANEL_COMMANDS: ReadonlyArray<{ id: string; key: string }> = [
  { id: "cmd.builtin", key: "menu.cmd.builtin" },
  { id: "cmd.extension", key: "menu.cmd.extension" },
  { id: "cmd.lua", key: "menu.cmd.lua" },
  { id: "cmd.clm", key: "menu.cmd.clm" },
  { id: "cmd.onlyTool", key: "menu.cmd.onlyTool" },
  { id: "cmd.python", key: "menu.cmd.python" },
  { id: "cmd.js", key: "menu.cmd.js" },
  { id: "cmd.julia", key: "menu.cmd.julia" },
  { id: "cmd.lisp", key: "menu.cmd.lisp" },
  { id: "cmd.shell", key: "menu.cmd.shell" },
  { id: "cmd.unsafe", key: "menu.cmd.unsafe" },
  { id: "cmd.language", key: "menu.cmd.language" },
  { id: "cmd.learning", key: "menu.cmd.learning" },
  { id: "cmd.learning.knobs", key: "menu.cmd.learning.knobs" },
  { id: "cmd.typesafeai", key: "menu.cmd.typesafeai" },
  { id: "cmd.libraries", key: "menu.cmd.libraries" },
  { id: "cmd.binaries", key: "menu.cmd.binaries" },
  { id: "cmd.toolOnOff", key: "menu.cmd.toolOnOff" },
  { id: "cmd.panel", key: "menu.cmd.panel" },
];

const REPL_CHOICES: readonly string[] = ["lua", "python", "js", "julia", "lisp", "shell"];
const MODE_CHOICES: readonly string[] = ["knn", "xmeans"];

function sourceOf(tool: { sourceInfo?: { source?: string } }): string {
  return tool.sourceInfo?.source ?? "";
}

/** Kill-switch rule, identical to isTypesafeaiEnabled(): only the literal "1" enables. */
function typesafeaiOn(env: NodeJS.ProcessEnv): boolean {
  return env.POLYREPL_JEV_ALL === "1";
}

function cycleValue(choices: readonly string[], current: string, delta: number): string {
  const index = choices.indexOf(current);
  const step = delta === 0 ? 1 : delta;
  const from = index < 0 ? 0 : index;
  return choices[(((from + step) % choices.length) + choices.length) % choices.length] ?? current;
}

/**
 * RF-CLM-PANEL-STATUS-02..07: build the per-snapshot readouts (doc id, revision,
 * managed bytes, injected bytes, protected blocks, roles breakdown, pending edits).
 * Pure: no I/O beyond the in-memory snapshot Map. Returns `[]` when CLM is off or
 * no turn has rendered a snapshot yet (so the panel doesn't carry stale rows).
 */
function buildClmSnapshotReadouts(projectRoot: string | undefined): PolyreplPanelRow[] {
  const sessionId = clmSessionId();
  const snapshot = getClmSnapshotForSession(sessionId);
  const metrics = computeClmMetrics(snapshot);
  const pending = getClmBufferSize(sessionId);
  // RNF-CLM-TOKENS-MIRROR: surface the physical LIVE_CONTEXT.md location for the
  // current session and report the managed/injected sizes in TOKENS — the unit
  // the context window consumes. RNF-330-PANEL-8 (RNF-628 parity): the panel
  // NEVER leaks an absolute filesystem path, so the location is rendered
  // relative to the project root (or as the session directory + filename when
  // the base dir lives elsewhere, e.g. POLYREPL_CLM_BASE_DIR). The absolute
  // path is always available through `/polyrepl clm status`.
  const baseDir = process.env.POLYREPL_CLM_BASE_DIR ?? (projectRoot ? path.join(projectRoot, ".agent", "clm") : undefined);
  const absoluteMirror = mirrorPathForSession({ sessionId, baseDir });
  let mirrorLocation = `${path.basename(path.dirname(absoluteMirror))}/${path.basename(absoluteMirror)}`;
  if (projectRoot) {
    const relative = path.relative(projectRoot, absoluteMirror);
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
      mirrorLocation = relative;
    }
  }
  // RF-CLMP-02: when pi-clm owns the domain, polyrepl has no CLM state to show.
  if (detectClmProvider().owner === "pi-clm") {
    return [
      {
        id: "status.clm.delegated",
        kind: "readout",
        label: t("menu.status.clm"),
        value: t("menu.status.clmDelegated"),
      },
    ];
  }
  const out: PolyreplPanelRow[] = [
    { id: "status.clm.blocks", kind: "readout", label: t("menu.status.clmBlocks"), value: String(snapshot?.blocks.length ?? 0) },
    { id: "status.clm.managed", kind: "readout", label: t("menu.status.clmManaged"), value: formatTokens(metrics.managedTokens) },
    { id: "status.clm.injected", kind: "readout", label: t("menu.status.clmInjected"), value: formatTokens(metrics.injectedTokens) },
    { id: "status.clm.protected", kind: "readout", label: t("menu.status.clmProtected"), value: String(metrics.protectedBlocks) },
    { id: "status.clm.roles", kind: "readout", label: t("menu.status.clmRoles"), value: formatRolesBreakdown(metrics.rolesBreakdown) },
    { id: "status.clm.mirror", kind: "readout", label: t("menu.status.clmMirror"), value: mirrorLocation },
  ];
  if (pending > 0) {
    out.push({ id: "status.clm.pending", kind: "readout", label: t("menu.status.clmPending"), value: String(pending) });
  }
  if (snapshot) {
    out.unshift(
      { id: "status.clm.doc", kind: "readout", label: t("menu.status.clmDoc"), value: snapshot.documentId },
      { id: "status.clm.rev", kind: "readout", label: t("menu.status.clmRev"), value: String(snapshot.revision) },
    );
  }
  return out;
}

/**
 * RF-330-PANEL-1..5: build the panel view model from LIVE state. Read-only by contract.
 */
export function buildPolyreplPanelModel(
  api: PolyreplPanelApi,
  opts?: { projectRoot?: string; env?: NodeJS.ProcessEnv },
): PolyreplPanelModel {
  const root = opts?.projectRoot;
  const env = opts?.env ?? process.env;
  const active = api.getActiveTools();
  const all = api.getAllTools();
  const builtins = all.filter((tool) => sourceOf(tool) === "builtin").map((tool) => tool.name);
  const others = all
    .filter((tool) => sourceOf(tool) !== "builtin" && tool.name !== "polyrepl")
    .map((tool) => tool.name);
  const builtinActive = active.filter((name) => builtins.includes(name)).length;
  const otherActive = active.filter((name) => others.includes(name)).length;

  const repl = recallLanguage(root) ?? DEFAULT_REPL;
  const locale = recallLocale(root);
  const polyreplActive = active.includes("polyrepl");
  const learningOn = recallLearningActive(root);
  const topK = recallLearningTopK(root);
  const minSamples = recallLearningMinSamples(root);
  const mode = recallLearningMode(root);
  const tsaiOn = typesafeaiOn(env);

  const yn = (value: boolean): string =>
    value ? `\u2713 ${t("menu.status.yes")}` : `\u2717 ${t("menu.status.no")}`;

  // TOOLSURF-F03: delegation-aware CLM readouts (parity with the text menu in
  // builtin-toggle.ts). When pi-clm owns the domain, show the delegated label
  // instead of the raw persisted flag. Uses detectClmProvider() as-is.
  const clmProvider = detectClmProvider();
  const clmModeLabel =
    clmProvider.owner === "pi-clm" ? t("menu.status.clmDelegated") : recallClmActive(root);

  const statusRows: PolyreplPanelRow[] = [
    { id: "status.repl", kind: "readout", label: t("menu.status.activeRepl"), value: repl },
    { id: "status.tool", kind: "readout", label: t("menu.status.tool"), value: yn(polyreplActive) },
    // RF-CLM-PANEL-STATUS-01..08: CLM context-management readouts.
    { id: "status.clm.mode", kind: "readout", label: t("menu.status.clm"), value: clmModeLabel },
    { id: "status.clm.tool", kind: "readout", label: t("menu.status.clmTool"), value: yn(clmProvider.polyreplClmActive) },
    { id: "status.clm.session", kind: "readout", label: t("menu.status.clmSession"), value: clmSessionId() },
    ...buildClmSnapshotReadouts(root),
    { id: "status.learning", kind: "readout", label: t("menu.status.learning"), value: yn(learningOn) },
    { id: "status.learning.topk", kind: "readout", label: t("menu.status.learningTopK"), value: String(topK) },
    {
      id: "status.learning.minsamples",
      kind: "readout",
      label: t("menu.status.learningMinSamples"),
      value: String(minSamples),
    },
    { id: "status.typesafeai", kind: "readout", label: t("menu.status.typesafeai"), value: yn(tsaiOn) },
    {
      id: "status.builtins",
      kind: "readout",
      label: t("menu.status.builtins"),
      value: `${builtinActive}/${builtins.length}`,
    },
    {
      id: "status.extensions",
      kind: "readout",
      label: t("menu.status.extensions"),
      value: `${otherActive}/${others.length}`,
    },
    { id: "status.locale", kind: "readout", label: t("menu.status.locale"), value: locale },
  ];

  const commandRows: PolyreplPanelRow[] = PANEL_COMMANDS.map(({ id, key }) => {
    const spec = t(key);
    return {
      id,
      kind: "command" as const,
      label: spec,
      value: spec,
      spec,
      token: spec.split(/\s+/)[0] ?? spec,
      detail: t(`${key}.detail`),
    };
  });

  const togglesRows: PolyreplPanelRow[] = [
    {
      id: "toggle.builtin",
      kind: "toggle",
      label: t("menu.status.builtins"),
      value: yn(builtinActive > 0),
      on: builtinActive > 0,
    },
    {
      id: "toggle.extension",
      kind: "toggle",
      label: t("menu.status.extensions"),
      value: yn(otherActive > 0),
      on: otherActive > 0,
    },
    {
      id: "toggle.learning",
      kind: "toggle",
      label: t("menu.status.learning"),
      value: yn(learningOn),
      on: learningOn,
    },
    {
      id: "toggle.typesafeai",
      kind: "toggle",
      label: t("menu.status.typesafeai"),
      value: yn(tsaiOn),
      on: tsaiOn,
    },
    {
      id: "toggle.repl",
      kind: "cycle",
      label: t("menu.status.activeRepl"),
      value: repl,
      choices: REPL_CHOICES,
    },
    {
      id: "toggle.locale",
      kind: "cycle",
      label: t("menu.status.locale"),
      value: locale,
      choices: listLocales().map((entry) => entry.id),
    },
  ];

  const settingsRows: PolyreplPanelRow[] = [
    {
      id: "knob.learning.topk",
      kind: "knob",
      label: t("menu.status.learningTopK"),
      value: String(topK),
      min: TOP_K_MIN,
      max: TOP_K_MAX,
    },
    {
      id: "knob.learning.minsamples",
      kind: "knob",
      label: t("menu.status.learningMinSamples"),
      value: String(minSamples),
      min: MIN_SAMPLES_MIN,
      max: MIN_SAMPLES_MAX,
    },
    {
      id: "knob.learning.mode",
      kind: "cycle",
      label: t("panel.knob.mode"),
      value: mode,
      choices: MODE_CHOICES,
    },
  ];

  return {
    title: t("panel.title"),
    version: POLYREPL_VERSION,
    locale,
    repl,
    tabs: POLYREPL_PANEL_TABS,
    pages: [
      { id: "status", heading: t("panel.page.status"), rows: statusRows },
      { id: "commands", heading: t("panel.page.commands"), rows: commandRows },
      { id: "toggles", heading: t("panel.page.toggles"), rows: togglesRows },
      { id: "settings", heading: t("panel.page.settings"), rows: settingsRows },
    ],
  };
}

/** Look up a row by id across every page (key dispatch identity). */
export function findPanelRow(model: PolyreplPanelModel, id: string): PolyreplPanelRow | undefined {
  for (const page of model.pages) {
    const row = page.rows.find((candidate) => candidate.id === id);
    if (row) return row;
  }
  return undefined;
}

/** Page lookup by tab id (throws never — falls back to the first page). */
export function pageOf(model: PolyreplPanelModel, tab: string): PolyreplPanelPage {
  return model.pages.find((page) => page.id === tab) ?? model.pages[0]!;
}

/**
 * RF-330-PANEL-11: the panel controller — maps a row id to the EXISTING persisted
 * writers. Builtin/extension toggles are inlined (rather than imported from
 * builtin-toggle.ts) to keep the module dependency graph acyclic.
 */
export function createPolyreplPanelController(opts: {
  api: PolyreplPanelApi;
  projectRoot?: string;
  env?: NodeJS.ProcessEnv;
}): PolyreplPanelController {
  const { api } = opts;
  const root = opts.projectRoot;
  const env = opts.env ?? process.env;

  const toggleFamily = (family: "builtin" | "extension"): void => {
    const all = api.getAllTools();
    const active = api.getActiveTools();
    const targets = new Set(
      all
        .filter((tool) =>
          family === "builtin"
            ? sourceOf(tool) === "builtin"
            : sourceOf(tool) !== "builtin" && tool.name !== "polyrepl",
        )
        .map((tool) => tool.name),
    );
    const activeTargets = active.filter((name) => targets.has(name));
    if (activeTargets.length > 0) {
      api.setActiveTools(active.filter((name) => !targets.has(name)));
      return;
    }
    const missing = [...targets].filter((name) => !active.includes(name));
    api.setActiveTools([...active, ...missing]);
  };

  return {
    apply(rowId: string, delta: number): void {
      switch (rowId) {
        case "toggle.builtin":
          toggleFamily("builtin");
          return;
        case "toggle.extension":
          toggleFamily("extension");
          return;
        case "toggle.learning":
          rememberLearningActive(!recallLearningActive(root), root);
          return;
        case "toggle.typesafeai":
          if (typesafeaiOn(env)) delete env.POLYREPL_JEV_ALL;
          else env.POLYREPL_JEV_ALL = "1";
          return;
        case "toggle.repl": {
          const next = cycleValue(REPL_CHOICES, recallLanguage(root) ?? DEFAULT_REPL, delta);
          rememberLanguage(next as PolyreplLanguage, root);
          const active = api.getActiveTools();
          if (!active.includes("polyrepl")) api.setActiveTools([...active, "polyrepl"]);
          return;
        }
        case "toggle.locale": {
          const ids = listLocales().map((entry) => entry.id as string);
          const next = cycleValue(ids, recallLocale(root), delta);
          rememberLocale(next as "en-us" | "pt-br", root);
          return;
        }
        case "knob.learning.topk":
          rememberLearningKnob(TOP_K_KEY, clampTopK(recallLearningTopK(root) + (delta === 0 ? 1 : delta)), root);
          return;
        case "knob.learning.minsamples":
          rememberLearningKnob(
            MIN_SAMPLES_KEY,
            clampMinSamples(recallLearningMinSamples(root) + (delta === 0 ? 1 : delta)),
            root,
          );
          return;
        case "knob.learning.mode":
          rememberLearningMode(cycleValue(MODE_CHOICES, recallLearningMode(root), delta) as "knn" | "xmeans", root);
          return;
        default:
          return;
      }
    },
  };
}

interface PanelTui {
  terminal: { rows: number };
  requestRender(): void;
}

/** RF-330-PANEL-8: the panel is TUI-only — every other mode keeps the text menu. */
export function shouldOpenPolyreplPanel(ctx: unknown): boolean {
  const candidate = ctx as { mode?: unknown; ui?: { custom?: unknown } } | undefined;
  if (!candidate) return false;
  if (candidate.mode !== "tui") return false;
  return typeof candidate.ui?.custom === "function";
}

/** RNF-330-PANEL-7: identical overlay geometry to the `/clm` panel. */
export function polyreplPanelOverlayOptions(): {
  overlay: boolean;
  overlayOptions: { anchor: string; width: string; minWidth: number; maxHeight: string; margin: number };
} {
  return {
    overlay: true,
    overlayOptions: { anchor: "center", width: "90%", minWidth: 52, maxHeight: "85%", margin: 1 },
  };
}

/** RF-330-PANEL-1..7: the interactive component. */
export class PolyreplPanel implements Component {
  private model: PolyreplPanelModel;
  private tabIndex: number;
  private scroll = 0;
  private closed = false;
  private readonly selection: number[];

  constructor(
    private readonly tui: PanelTui,
    private readonly theme: Theme,
    model: PolyreplPanelModel,
    initialTab: string,
    private readonly done: () => void,
    private readonly controller: PolyreplPanelController,
    private readonly rebuild?: () => PolyreplPanelModel,
  ) {
    this.model = model;
    const index = model.tabs.findIndex((tab) => tab === initialTab);
    this.tabIndex = index >= 0 ? index : 0;
    this.selection = model.pages.map(() => 0);
  }

  /** Current page id (test/observability helper). */
  currentTab(): PolyreplPanelTab {
    return this.model.tabs[this.tabIndex] ?? "status";
  }

  /** Per-page selection cursor (always defined once a page has rows). */
  private selectedIndex(): number {
    return this.selection[this.tabIndex] ?? 0;
  }

  /** Selected row id on the current page (test/observability helper). */
  selectedRowId(): string | undefined {
    return this.currentPage().rows[this.selectedIndex()]?.id;
  }

  handleInput(data: string): void {
    if (this.closed) return;
    try {
      if (matchesKey(data, "q") || matchesKey(data, "escape")) {
        this.closed = true;
        this.done();
        return;
      }
      if (/^\d$/.test(data)) {
        const index = Number(data) - 1;
        if (index >= 0 && index < this.model.tabs.length) this.activateTab(index);
        this.tui.requestRender();
        return;
      }
      const tabCount = this.model.tabs.length;
      if (matchesKey(data, "tab")) this.activateTab((this.tabIndex + 1) % tabCount);
      else if (matchesKey(data, "shift+tab")) this.activateTab((this.tabIndex - 1 + tabCount) % tabCount);
      else if (matchesKey(data, "down") || matchesKey(data, "j")) this.moveSelection(1);
      else if (matchesKey(data, "up") || matchesKey(data, "k")) this.moveSelection(-1);
      else if (matchesKey(data, "g")) this.setSelection(0);
      else if (matchesKey(data, "shift+g")) this.setSelection(this.currentPage().rows.length - 1);
      else if (matchesKey(data, "pageDown")) this.scrollBy(this.viewportHeight());
      else if (matchesKey(data, "pageUp")) this.scrollBy(-this.viewportHeight());
      else if (matchesKey(data, "left")) this.adjust(-1);
      else if (matchesKey(data, "right")) this.adjust(1);
      else if (matchesKey(data, "enter") || matchesKey(data, "space")) this.activate();
    } catch {
      /* RNF-330-PANEL-6: raw input must never break the panel */
    }
    this.tui.requestRender();
  }

  invalidate(): void {
    /* nothing cached: the model is rebuilt from live state on every apply */
  }

  render(width: number): string[] {
    const frameWidth = Math.max(4, width);
    const innerWidth = Math.max(1, frameWidth - 2);
    const contentWidth = Math.max(1, innerWidth - 2);
    const page = this.pageLines(contentWidth);
    const viewport = this.viewportHeight();
    const maxScroll = Math.max(0, page.length - viewport);
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));
    const visible = page.slice(this.scroll, this.scroll + viewport);
    while (visible.length < viewport) visible.push("");

    const border = (value: string): string => this.theme.fg("border", value);
    const row = (value: string): string => {
      const clipped = truncateToWidth(value, innerWidth, "");
      return (
        border("\u2502") +
        clipped +
        " ".repeat(Math.max(0, innerWidth - visibleWidth(clipped))) +
        border("\u2502")
      );
    };
    const title = truncateToWidth(` ${this.model.title} \u00B7 ${this.model.version} `, innerWidth, "");
    const titleWidth = visibleWidth(title);
    const left = Math.max(0, Math.floor((innerWidth - titleWidth) / 2));
    const right = Math.max(0, innerWidth - titleWidth - left);
    const tabs = this.model.tabs
      .map((tab, index) => {
        const label = `${index + 1}:${t(`panel.tab.${tab}`)}`;
        return index === this.tabIndex
          ? this.theme.fg("accent", this.theme.bold(`[${label}]`))
          : this.theme.fg("muted", ` ${label} `);
      })
      .join(" ");
    const position =
      page.length > viewport
        ? ` \u00B7 ${t("panel.position", {
            from: String(this.scroll + 1),
            to: String(Math.min(page.length, this.scroll + viewport)),
            total: String(page.length),
          })}`
        : "";

    return [
      border(`\u256D${"\u2500".repeat(left)}`) +
        this.theme.fg("accent", this.theme.bold(title)) +
        border(`${"\u2500".repeat(right)}\u256E`),
      row(` ${tabs}`),
      border(`\u251C${"\u2500".repeat(innerWidth)}\u2524`),
      ...visible.map((line) => row(` ${line}`)),
      border(`\u251C${"\u2500".repeat(innerWidth)}\u2524`),
      row(` ${this.theme.fg("dim", `${this.helpText()}${position}`)}`),
      border(`\u2570${"\u2500".repeat(innerWidth)}\u256F`),
    ];
  }

  private currentPage(): PolyreplPanelPage {
    return pageOf(this.model, this.currentTab());
  }

  /** RNF-330-PANEL-5: `/clm`-style bounded viewport (8..26 lines, ≤62% of the terminal). */
  private viewportHeight(): number {
    const rows = this.tui.terminal?.rows ?? 24;
    return Math.max(8, Math.min(26, Math.floor(rows * 0.62)));
  }

  private helpText(): string {
    return t(`panel.help.${this.currentTab()}`);
  }

  private activateTab(index: number): void {
    this.tabIndex = index;
    this.scroll = 0;
    this.tui.requestRender();
  }

  private moveSelection(delta: number): void {
    this.setSelection(this.selectedIndex() + delta);
  }

  private setSelection(index: number): void {
    const rows = this.currentPage().rows.length;
    if (rows === 0) return;
    this.selection[this.tabIndex] = Math.max(0, Math.min(index, rows - 1));
  }

  private scrollBy(delta: number): void {
    const maxScroll = Math.max(0, this.pageLines(1).length - this.viewportHeight());
    this.scroll = Math.max(0, Math.min(this.scroll + delta, maxScroll));
  }

  private adjust(delta: number): void {
    const row = this.currentPage().rows[this.selectedIndex()];
    if (!row || row.kind !== "knob") return;
    this.controller.apply(row.id, delta);
    this.refresh();
  }

  private activate(): void {
    const row = this.currentPage().rows[this.selectedIndex()];
    if (!row) return;
    if (row.kind === "readout" || row.kind === "command") return;
    this.controller.apply(row.id, row.kind === "knob" ? 1 : 0);
    this.refresh();
  }

  /** Memento-free refresh: rebuild from live state and keep the selection on its row. */
  private refresh(): void {
    if (!this.rebuild) return;
    const selectedId = this.selectedRowId();
    this.model = this.rebuild();
    const rows = this.currentPage().rows;
    const index = rows.findIndex((row) => row.id === selectedId);
    if (index >= 0) this.selection[this.tabIndex] = index;
  }

  private pageLines(_width: number): string[] {
    const page = this.currentPage();
    const lines: string[] = [this.theme.fg("accent", this.theme.bold(page.heading))];
    page.rows.forEach((row, index) => lines.push(this.rowLine(row, index)));
    return lines;
  }

  private rowLine(row: PolyreplPanelRow, index: number): string {
    const head = index === this.selectedIndex() ? "\u203A " : "  ";
    switch (row.kind) {
      case "toggle":
        return `${head}[${row.on ? "x" : " "}] ${row.label}  ${row.value}`;
      case "cycle":
        return `${head}[ ] ${row.label}  < ${row.value} >`;
      case "knob":
        return `${head}[ ] ${row.label}  < ${row.value} >  (${row.min}\u2013${row.max})`;
      case "command":
        // Nielsen #4 + #8: removed the fake "[ ]" checkbox prefix —
        // it suggested an actionable checkbox that does not exist (affordance violation).
        return `${head}/polyrepl ${row.spec ?? row.token ?? ""} \u2014 ${row.detail ?? ""}`;
      default:
        return `${head}${row.label}  ${row.value}`;
    }
  }
}

/**
 * RF-330-PANEL-8..10: open the panel overlay. Returns true when it was shown; false
 * lets the caller fall back to the RF-330 text menu (never leave the user with nothing).
 */
export async function showPolyreplPanel(
  api: PolyreplPanelApi,
  ctx: unknown,
  initialTab: string,
  opts?: { projectRoot?: string; env?: NodeJS.ProcessEnv },
): Promise<boolean> {
  const candidate = ctx as { ui?: { custom?: unknown } } | undefined;
  const custom = candidate?.ui?.custom;
  if (typeof custom !== "function") return false;
  const root = opts?.projectRoot;
  const build = (): PolyreplPanelModel => buildPolyreplPanelModel(api, { projectRoot: root, env: opts?.env });
  const controller = createPolyreplPanelController({ api, projectRoot: root, env: opts?.env });
  try {
    await (custom as (factory: unknown, options: unknown) => Promise<unknown>)(
      (tui: unknown, theme: unknown, _keybindings: unknown, done: () => void) =>
        new PolyreplPanel(
          tui as PanelTui,
          theme as Theme,
          build(),
          initialTab,
          done,
          controller,
          build,
        ),
      polyreplPanelOverlayOptions(),
    );
    return true;
  } catch {
    return false;
  }
}
