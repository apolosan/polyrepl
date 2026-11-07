// RF-WASM-01 (Phase 4) — host-independent output truncation.
//
// pi's `truncateHead` (from `@earendil-works/pi-coding-agent`) is a PURE
// function, but reaching it through the host runtime costs ~940 ms under
// pi's loader (the host barrel is resolved a second time by jiti). The
// truncation is a TEXT function, so it belongs in the WASM core.
//
// This module is the TypeScript SPECIFICATION of the behaviour: the golden
// corpus (tests/fixtures/wasm-core/corpus.json) captures pi's own
// implementation, and BOTH this port and the Rust core must reproduce it
// exactly — including the byte accounting and the `truncatedBy` verdict.
import { truncateHeadViaCoreSync } from "../wasm/sync-ops.js";

/** The result shape — identical to pi's `TruncationResult`. */
export interface TruncationResult {
  content: string;
  truncated: boolean;
  truncatedBy: "lines" | "bytes" | null;
  totalLines: number;
  totalBytes: number;
  outputLines: number;
  outputBytes: number;
  lastLinePartial: boolean;
  firstLineExceedsLimit: boolean;
  maxLines: number;
  maxBytes: number;
}

/** pi's default limits (RF-04): 2000 lines / 50KB. */
export const DEFAULT_MAX_LINES = 2000;
export const DEFAULT_MAX_BYTES = 50 * 1024;

/** UTF-8 byte length — the unit pi's truncation counts in. */
export function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf-8");
}

/** Split for line counting: a trailing newline does NOT create an extra line. */
function splitLinesForCounting(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  return lines;
}

/**
 * Truncate content from the head (keep the first N lines/bytes).
 *
 * Never returns partial lines. If the first line alone exceeds the byte
 * limit, the content is empty and `firstLineExceedsLimit` is true.
 */
export function truncateHead(
  content: string,
  options: { maxLines?: number; maxBytes?: number } = {},
): TruncationResult {
  // RF-WASM-01 (Phase 4): the WASM core owns the truncation when it is warm.
  // The TypeScript implementation below stays the SPECIFICATION.
  const viaCore = truncateHeadViaCoreSync(content, options);
  if (viaCore !== null) return viaCore as unknown as TruncationResult;
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = byteLength(content);
  const lines = splitLinesForCounting(content);
  const totalLines = lines.length;

  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return {
      content,
      truncated: false,
      truncatedBy: null,
      totalLines,
      totalBytes,
      outputLines: totalLines,
      outputBytes: totalBytes,
      lastLinePartial: false,
      firstLineExceedsLimit: false,
      maxLines,
      maxBytes,
    };
  }

  const firstLineBytes = byteLength(lines[0] ?? "");
  if (firstLineBytes > maxBytes) {
    return {
      content: "",
      truncated: true,
      truncatedBy: "bytes",
      totalLines,
      totalBytes,
      outputLines: 0,
      outputBytes: 0,
      lastLinePartial: false,
      firstLineExceedsLimit: true,
      maxLines,
      maxBytes,
    };
  }

  const output: string[] = [];
  let outputBytesCount = 0;
  let truncatedBy: "lines" | "bytes" = "lines";
  for (let i = 0; i < lines.length && i < maxLines; i++) {
    const line = lines[i]!;
    const lineBytes = byteLength(line) + (i > 0 ? 1 : 0);
    if (outputBytesCount + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      break;
    }
    output.push(line);
    outputBytesCount += lineBytes;
  }
  if (output.length >= maxLines && outputBytesCount <= maxBytes) {
    truncatedBy = "lines";
  }
  const outputContent = output.join("\n");
  return {
    content: outputContent,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: output.length,
    outputBytes: byteLength(outputContent),
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}
