// src/clm/index-section.ts
// RF-CLM-IDX-01..04: body of the [CLM] envelope section — the current CLM context index
// (one header per block, never bodies), capped at the first 500 bytes with "..." when longer.
import type { ContextDocumentSnapshot } from "./types.js";
import { t, type LocaleId } from "../i18n/index.js";

export const CLM_INDEX_MAX_BYTES = 500;

export function clmIndexText(snap: ContextDocumentSnapshot | undefined): string {
  return snap?.blocks.map((b) => b.header).join("\n") ?? "";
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
export function clmSectionBody(mode: string, snap: ContextDocumentSnapshot | undefined, locale?: LocaleId): string | undefined {
  if (mode !== "on") return undefined;
  const index = clmIndexText(snap);
  return index ? capUtf8(index) : t("clm.index.empty", undefined, locale);
}
