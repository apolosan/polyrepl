// src/clm/index-section.ts
// RF-CLM-IDX-01..04 (amended 2026-11-30): body of the [CLM] envelope section — ONLY the last CLM
// index entry (its header) followed by its content, capped at the first 500 bytes with "..." when longer.
import type { ContextDocumentSnapshot } from "./types.js";
import { t, type LocaleId } from "../i18n/index.js";

export const CLM_INDEX_MAX_BYTES = 500;

// RF-CLM-IDX-07: polyrepl's own call (Claude Code `[tool_use …polyrepl]`, pi `toolCall` named polyrepl) and its
// envelope result (every backend's [ENV] line carries `polyrepl=<semver>`) never count as "the last entry".
// RF-CLM-IDX-08: the body must BE an envelope (header + fence + [ENV] line), not merely quote one.
const POLYREPL_ENVELOPE = /^(?:Error: )?## \[[^\]\n]+\]\n```[^\n]*\n[^\n]* polyrepl=\d+\.\d+\.\d+/;
const POLYREPL_CALL = /\[tool_use (?:\S*__)?polyrepl\]/g;

function partsText(body: string): string {
  try {
    const parts: unknown = JSON.parse(body);
    if (!Array.isArray(parts)) return body;
    return parts.map((p: any) => (p?.type === "toolCall" ? `[tool_use ${p.name ?? ""}]` : p?.type === "text" ? (p.text ?? "") : "")).join("");
  } catch {
    return body;
  }
}

function isPolyreplTraffic(body: string): boolean {
  const text = partsText(body);
  if (POLYREPL_ENVELOPE.test(text.trimStart())) return true;
  const rest = text.replace(POLYREPL_CALL, "");
  return rest !== text && !rest.trim();
}

export function clmLastEntryText(snap: ContextDocumentSnapshot | undefined): string {
  const blocks = snap?.blocks ?? [];
  const last = [...blocks].reverse().find((b) => !isPolyreplTraffic(b.body)) ?? blocks.at(-1);
  return last ? `${last.header}\n${last.body}` : "";
}

/** First `max` bytes of `text` (never splitting a UTF-8 sequence) + "..." when it was longer. */
export function capUtf8(text: string, max = CLM_INDEX_MAX_BYTES): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= max) return text;
  let end = max;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString("utf8") + "...";
}

/** undefined when CLM is not "on" (no section); a localized notice when there is no index yet. */
export function clmSectionBody(
  mode: string,
  snap: ContextDocumentSnapshot | undefined,
  locale?: LocaleId,
  fallbackEntry?: string,
): string | undefined {
  if (mode !== "on") return undefined;
  const entry = clmLastEntryText(snap) || (fallbackEntry ?? "");
  return entry ? capUtf8(entry) : t("clm.index.empty", undefined, locale);
}

