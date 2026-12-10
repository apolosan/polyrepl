// RF-WASM-01 (Phase 4) — the lazy accessor for the pi HOST runtime.
//
// WHY THIS EXISTS (measured on the reference host, pi 1.5.0, `PI_TIMING=1`):
//
//   extension with NO imports ............  63 ms
//   extension importing `typebox` ........ 211 ms
//   extension importing `pi-tui` .........  92 ms
//   extension importing `pi-coding-agent` 1001 ms   <-- the entire cost
//
// pi loads extensions with jiti, and jiti resolves
// `@earendil-works/pi-coding-agent` into its OWN module registry — dragging
// jiti, Babel and pi's barrel in a second time. That is ~940 ms paid on EVERY
// session start, for a single helper.
//
// The extension therefore NEVER imports the host runtime statically. The one
// runtime value it needs (`getMarkdownTheme`) is resolved here, lazily, and
// cached. The module is warmed in the BACKGROUND at session start, so the
// first turn already has the real theme.
//
// TYPE-ONLY imports of the host runtime are erased by the compiler
// (`verbatimModuleSyntax`), so they cost nothing at runtime — only the
// VALUE import matters.

import { createRequire } from "node:module";
import type { MarkdownTheme } from "@earendil-works/pi-tui";

/** The subset of the host runtime the extension uses. */
type PiHostModule = typeof import("@earendil-works/pi-coding-agent");

/**
 * The global theme key pi publishes (`Symbol.for("@earendil-works/pi-coding-agent:theme")`).
 *
 * pi's own `getMarkdownTheme()` builds its MarkdownTheme from THIS object, so
 * reading it directly gives the extension the real theme WITHOUT importing the
 * host runtime (the import is what costs ~940 ms). Only `highlightCode` (the
 * optional syntax highlighter) needs the host runtime; it is added as soon as
 * the runtime is loaded.
 */
const THEME_KEY = Symbol.for("@earendil-works/pi-coding-agent:theme");

/** The shape of pi's Theme that the markdown theme needs. */
interface HostTheme {
  fg(color: string, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  underline(text: string): string;
}

/** The loaded host runtime, or null while it is still loading. */
let runtime: PiHostModule | null = null;
/** The in-flight load — concurrent callers share it. */
let pending: Promise<PiHostModule | null> | null = null;

/**
 * A plain-text markdown theme.
 *
 * Used only until the host runtime is loaded. `Markdown` REQUIRES a theme, so
 * a no-colour theme is the safe fallback: the content renders identically,
 * without ANSI colouring, for the (rare) window between extension load and
 * the background warm-up completing.
 */
const PLAIN_THEME: MarkdownTheme = {
  heading: (text) => text,
  link: (text) => text,
  linkUrl: (text) => text,
  code: (text) => text,
  codeBlock: (text) => text,
  codeBlockBorder: (text) => text,
  quote: (text) => text,
  quoteBorder: (text) => text,
  hr: (text) => text,
  listBullet: (text) => text,
  bold: (text) => text,
  italic: (text) => text,
  strikethrough: (text) => text,
  underline: (text) => text,
};

/**
 * Build the markdown theme from pi's GLOBAL theme object.
 *
 * Returns null when pi's theme is not initialised yet (the proxy throws until
 * `initTheme()` has run) or when the global object is missing.
 */
function themeFromGlobal(): MarkdownTheme | null {
  try {
    const theme = (globalThis as Record<symbol, unknown>)[THEME_KEY] as HostTheme | undefined;
    if (!theme || typeof theme.fg !== "function") return null;
    return {
      heading: (text) => theme.fg("mdHeading", text),
      link: (text) => theme.fg("mdLink", text),
      linkUrl: (text) => theme.fg("mdLinkUrl", text),
      code: (text) => theme.fg("mdCode", text),
      codeBlock: (text) => theme.fg("mdCodeBlock", text),
      codeBlockBorder: (text) => theme.fg("mdCodeBlockBorder", text),
      quote: (text) => theme.fg("mdQuote", text),
      quoteBorder: (text) => theme.fg("mdQuoteBorder", text),
      hr: (text) => theme.fg("mdHr", text),
      listBullet: (text) => theme.fg("mdListBullet", text),
      bold: (text) => theme.bold(text),
      italic: (text) => theme.italic(text),
      underline: (text) => theme.underline(text),
      // chalk's strikethrough — the same ANSI sequence, without the dependency.
      strikethrough: (text) => `\u001b[9m${text}\u001b[29m`,
    };
  } catch {
    // pi's theme proxy throws until initTheme() has run.
    return null;
  }
}

/** The markdown theme — the real one when the host runtime is loaded. */
export function markdownTheme(): MarkdownTheme {
  if (runtime) {
    try {
      return runtime.getMarkdownTheme();
    } catch {
      // The host theme is not initialised yet (pi calls initTheme() during
      // startup). Fall through to the global theme.
    }
  }
  return themeFromGlobal() ?? PLAIN_THEME;
}

/** pi's syntax highlight of `code`, one string per line; null without the host runtime or on any highlighter error. */
export function highlight(code: string, lang?: string): string[] | null {
  try {
    return runtime ? runtime.highlightCode(code, lang) : null;
  } catch {
    return null; // theme not initialised or unknown language: the caller draws plain text
  }
}
/** True when the real host theme is available. */
export function hasHostTheme(): boolean {
  return runtime !== null;
}

/**
 * Load the pi host runtime in the background.
 *
 * Never throws: a host runtime that fails to load leaves the extension on
 * the plain-text theme, which is a cosmetic difference, not a failure.
 */
export async function loadPiHost(): Promise<PiHostModule | null> {
  if (runtime) return runtime;
  if (pending) return pending;
  pending = import("@earendil-works/pi-coding-agent")
    .then((module) => {
      runtime = module;
      return module;
    })
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Reset the cached runtime — test seam. */
export function resetPiHostForTests(): void {
  runtime = null;
  pending = null;
}

// RF-CC-TUI-01: lazy, synchronous accessor for the pi TUI runtime. Only pi's renderers
// (renderCall / renderResult / the panel) need it, and they only run inside pi; loading it on
// first use keeps the tool modules importable in hosts without pi (the Claude Code MCP server).
// `require(esm)` is synchronous on Node >= 22.12, so the sync render contract is unchanged.
import type { Component } from "@earendil-works/pi-tui";

/**
 * RF-PI-TUI-FB: the exact surface the extension consumes from pi-tui. Narrower than the
 * whole module type so the fallback below can satisfy it structurally.
 */
export interface PiTuiSurface {
  Text: new (text?: string, paddingX?: number, paddingY?: number, customBgFn?: (text: string) => string) => Component;
  Markdown: new (
    text: string,
    paddingX: number,
    paddingY: number,
    theme: MarkdownTheme,
    defaultTextStyle?: unknown,
    options?: unknown,
  ) => Component;
  visibleWidth(text: string): number;
  wrapTextWithAnsi(text: string, width: number): string[];
  truncateToWidth(text: string, width: number, ellipsis?: string): string;
  matchesKey(data: string, keyId: unknown): boolean;
}

let tui: PiTuiSurface | null = null;
/** Test seam: force the next piTui() resolution to fail (published-install scenario). */
let forceResolveFailureForTests = false;

export function setPiTuiResolveFailureForTests(v: boolean): void {
  forceResolveFailureForTests = v;
}

export function resetPiTuiForTests(): void {
  tui = null;
}

// ---- Fallback Pattern: degraded surface, never a throw. A published polyrepl install
// (npm:polyrepl) has no @earendil-works/pi-tui in its node_modules chain (it lives in
// pi's own install tree), so the resolution fails INSIDE the TUI render and a throw
// there closes pi (observed 2026-12-10: MODULE_NOT_FOUND at FramedEnvelope.render).
const ANSI_SEQ = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;
const stripAnsi = (s: string): string => s.replace(ANSI_SEQ, "");
const fbVisibleWidth = (s: string): number => [...stripAnsi(s)].length; // shortcut: wide chars count 1, degraded mode only

function fbTruncateToWidth(text: string, width: number, ellipsis?: string): string {
  if (width <= 0) return "";
  let out = "";
  let w = 0;
  let cut = false;
  let esc = "";
  for (const ch of text) {
    if (esc) {
      esc += ch;
      if (/[A-Za-z\\\x07]/.test(ch)) {
        out += esc;
        esc = "";
      }
      continue;
    }
    if (ch === "\x1b") {
      esc = ch;
      continue;
    }
    if (w >= width) {
      cut = true;
      break;
    }
    out += ch;
    w++;
  }
  if (esc) out += esc;
  if (!cut) return out;
  if (ellipsis) {
    const ew = fbVisibleWidth(ellipsis);
    if (ew < width) {
      const chars = [...out];
      while (w + ew > width && chars.length > 0) {
        const last = chars.pop()!;
        w -= fbVisibleWidth(last);
      }
      return chars.join("") + ellipsis;
    }
  }
  return out;
}

function fbWrapWord(word: string, width: number): string[] {
  if (fbVisibleWidth(word) <= width) return [word];
  const parts: string[] = [];
  let cur = "";
  let w = 0;
  let esc = "";
  for (const ch of word) {
    if (esc) {
      esc += ch;
      if (/[A-Za-z\\\x07]/.test(ch)) {
        cur += esc;
        esc = "";
      }
      continue;
    }
    if (ch === "\x1b") {
      esc = ch;
      continue;
    }
    if (w >= width) {
      parts.push(cur);
      cur = "";
      w = 0;
    }
    cur += ch;
    w++;
  }
  if (esc) cur += esc;
  if (cur) parts.push(cur);
  return parts;
}

function fbWrapTextWithAnsi(text: string, width: number): string[] {
  if (width <= 0) return [text];
  if (fbVisibleWidth(text) <= width) return [text];
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    let w = 0;
    let first = true;
    for (const word of raw.split(" ")) {
      const fits = fbVisibleWidth(word) <= width;
      const chunks = fits ? [word] : fbWrapWord(word, width);
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i]!;
        const sep = first ? "" : w > 0 && w + 1 + fbVisibleWidth(c) <= width ? " " : "";
        if (first || (sep === " " && w + 1 + fbVisibleWidth(c) <= width)) {
          line += sep + c;
          w += sep.length + fbVisibleWidth(c);
        } else {
          out.push(line);
          line = c;
          w = fbVisibleWidth(c);
        }
        first = false;
      }
    }
    out.push(line);
  }
  return out.length > 0 ? out : [""];
}

const fbMatchesKey = (data: string, keyId: unknown): boolean => {
  const k = String(keyId).toLowerCase();
  return data.toLowerCase() === (k.split("+").pop() ?? k);
};

class FallbackText implements Component {
  constructor(private readonly text: string = "", private readonly padX: number = 0, private readonly padY: number = 0) {}
  render(width: number): string[] {
    const inner = Math.max(1, width - this.padX * 2);
    const body = this.text.split("\n").map((l) => fbTruncateToWidth(l, inner));
    const rows: string[] = [];
    for (let i = 0; i < this.padY; i++) rows.push("");
    rows.push(...body);
    for (let i = 0; i < this.padY; i++) rows.push("");
    return rows;
  }
  invalidate(): void {}
}

class FallbackMarkdown implements Component {
  constructor(private readonly text: string, private readonly padX: number = 1, private readonly padY: number = 1) {}
  render(width: number): string[] {
    const inner = Math.max(1, width - this.padX * 2);
    const rows: string[] = [];
    for (let i = 0; i < this.padY; i++) rows.push("");
    for (const line of this.text.split("\n")) rows.push(...fbWrapTextWithAnsi(line, inner).map((l) => fbTruncateToWidth(l, inner)));
    for (let i = 0; i < this.padY; i++) rows.push("");
    return rows;
  }
  invalidate(): void {}
}

function fallbackTui(): PiTuiSurface {
  return {
    Text: FallbackText as unknown as PiTuiSurface["Text"],
    Markdown: FallbackMarkdown as unknown as PiTuiSurface["Markdown"],
    visibleWidth: fbVisibleWidth,
    wrapTextWithAnsi: fbWrapTextWithAnsi,
    truncateToWidth: fbTruncateToWidth,
    matchesKey: fbMatchesKey,
  };
}

/**
 * The pi TUI runtime. RF-PI-TUI-FB: when pi-tui cannot be resolved (published install
 * without the host package in the module chain) this returns the degraded fallback
 * surface instead of throwing — a throw here runs inside pi's TUI render and closes pi.
 */
export function piTui(): PiTuiSurface {
  if (tui !== null) return tui;
  if (!forceResolveFailureForTests) {
    try {
      tui = createRequire(import.meta.url)("@earendil-works/pi-tui") as unknown as PiTuiSurface;
      return tui;
    } catch {
      // unresolvable: degrade (the render keeps working, pi stays alive)
    }
  }
  tui = fallbackTui();
  return tui;
}
