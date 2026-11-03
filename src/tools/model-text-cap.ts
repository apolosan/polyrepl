// src/tools/model-text-cap.ts
//
// The model-facing text gate, shared by every backend so the SAME caps apply no
// matter which path produced the text: success, failed turn, or infrastructure
// failure.
//
//   F-REPLCORE-06 [S3]: the 50 KB / 2000-line truncation was applied on success
//   paths only — a failed lua/python turn threw BEFORE `truncateHead`, and every
//   infra-failure envelope was returned raw.
//   F-REPLCORE-07 [S3]: `e.message` interpolations at the envelope build sites
//   were unbounded, bypassing the <=500-char rule the onlyTool classifier already
//   enforces (RF-ANY-11).
//
// Both caps live here (one Chain of Responsibility step: capture -> clamp ->
// truncate) instead of being duplicated at six call sites.

import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { buildToolText, type TruncationShape } from "./format.js";

/**
 * RF-ANY-11 parity: no error text ever exceeds this bound. Equal by contract to
 * `MAX_DISPATCH_ERROR_CHARS` in `src/repl/only-tool-dispatch.ts` (pinned by
 * `tests/unit/tool-envelope-resilience.test.ts`).
 */
export const MAX_ERROR_TEXT_CHARS = 500;

/** Marker appended when the message was longer than the bound. */
const CLAMP_MARKER = "…";

/** Clamp free text (a runtime message) to `MAX_ERROR_TEXT_CHARS` characters. */
export function clampErrorText(text: string, max: number = MAX_ERROR_TEXT_CHARS): string {
  if (text.length <= max) return text;
  const keep = Math.max(0, max - CLAMP_MARKER.length);
  return `${text.slice(0, keep)}${CLAMP_MARKER}`;
}

/**
 * Message of an unknown thrown value, clamped. `e.message` can be an
 * interpolated OS/interpreter error of unbounded size, so it never reaches an
 * envelope raw.
 */
export function describeError(err: unknown, max: number = MAX_ERROR_TEXT_CHARS): string {
  const message = err instanceof Error ? err.message : String(err);
  return clampErrorText(message === "" ? "unknown error" : message, max);
}

export interface CappedText {
  /** Text to hand the model: the (possibly truncated) envelope. */
  text: string;
  truncated: boolean;
  /** Where the untruncated envelope was written, when truncation happened. */
  fullPath?: string;
}

/**
 * Apply the RF-04 gate to a completed envelope. The full envelope is written to
 * `<projectRoot>/.agent/last-full-output.log` before truncating, so the model can
 * always recover the tail it did not receive.
 */
export function capModelText(envelope: string, projectRoot: string): CappedText {
  const truncation = truncateHead(envelope, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  }) as unknown as TruncationShape;
  if (!truncation.truncated) return { text: envelope, truncated: false };

  const fullPath = path.join(projectRoot, ".agent", "last-full-output.log");
  let written: string | undefined;
  try {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, envelope, "utf8");
    written = fullPath;
  } catch {
    // Losing the recovery file must never lose the turn: the annotation simply
    // omits the path (annotateTruncation handles an undefined path).
    written = undefined;
  }
  const baseOutput = String(truncation.content);
  return {
    text: buildToolText({ ok: false, output: baseOutput, error: "" }, truncation, written),
    truncated: true,
    ...(written ? { fullPath: written } : {}),
  };
}
