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
type PiTui = typeof import("@earendil-works/pi-tui");
let tui: PiTui | null = null;

/** The pi TUI runtime. Throws only when a pi renderer runs without pi installed. */
export function piTui(): PiTui {
  tui ??= createRequire(import.meta.url)("@earendil-works/pi-tui") as PiTui;
  return tui;
}
