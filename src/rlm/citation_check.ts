// src/rlm/citation_check.ts - F.3 citation verification (Plan §6 Passo 1.5).
//
// When a claim touches a known source, the checker:
//   1. chunks the sources through the Python helper `helpers.llm.chunk(text, 1000)`;
//   2. keeps the TOP-3 chunks by lexical similarity (Boyer-Moore-Horspool counts);
//   3. asks Jev `Choice` for (verified | partial | unverifiable | wrong);
//   4. accepts the verdict only when `confidence >= 0.6`, else marks `unverified`.
//
// FAIL-OPEN (unlike the redactor, which fails closed): a claim is NEVER marked
// `wrong` without Jev. When Jev is off or unreachable the result is
// `status: "pending"` + `citation_pending = true`, and the claim is kept.
//
// Kill switch: `POLYREPL_JEV_CITATION=1` opts in.
//
// Design patterns: Strategy (verdict policy is a pure function), Façade (the
// kernel protocol is hidden behind `checkCitation`), Fall-back (fail-open).

export type CitationVerdict =
  | "verified"
  | "partial"
  | "unverifiable"
  | "wrong"
  | "unverified"
  | "pending";

export interface CitationResult {
  status: CitationVerdict;
  confidence: number;
  /** Indices (into the ranked chunk list) that were handed to Jev. */
  sourceChunks: number[];
  /** True when the claim keeps a `citation_pending` marker in the journal. */
  pending: boolean;
  /** Why this status was reached — telemetry only. */
  reason:
    | "jev_verdict"
    | "below_threshold"
    | "flag_off"
    | "no_key"
    | "no_sources"
    | "no_evidence"
    | "fallback";
}

export interface CitationCtx {
  /** PYREPL kernel handle — execute(code) runs Python and returns stdout. */
  kernel: { execute: (code: string) => Promise<unknown> };
}

/** Plan §6 Passo 1.5: acceptance threshold for a Jev verdict. */
export const CITATION_CONFIDENCE_THRESHOLD = 0.6;
/** Plan §6 Passo 1.5: how many of the best-matching chunks reach Jev. */
export const TOP_K_CHUNKS = 3;

/**
 * Boyer-Moore-Horspool occurrence count (plan §6 Passo 1.5). Pure, no regex —
 * the bad-character shift table is built once per needle.
 */
export function bmhCount(haystack: string, needle: string): number {
  if (needle.length === 0 || haystack.length < needle.length) return 0;
  const shift = new Map<string, number>();
  for (let i = 0; i < needle.length - 1; i += 1) shift.set(needle[i] ?? "", needle.length - 1 - i);

  let count = 0;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    let j = needle.length - 1;
    while (j >= 0 && haystack[pos + j] === needle[j]) j -= 1;
    if (j < 0) {
      count += 1;
      pos += 1; // count overlaps too: repeated evidence is real evidence
    } else {
      pos += shift.get(haystack[pos + needle.length - 1] ?? "") ?? needle.length;
    }
  }
  return count;
}

/**
 * Word-boundary-aware variant of `bmhCount`: "lines" must NOT match inside
 * "pipelines". The ranker uses THIS one; `bmhCount` stays a raw substring count
 * because that is the primitive the plan specifies.
 */
export function bmhCountWord(haystack: string, needle: string): number {
  if (needle.length === 0 || haystack.length < needle.length) return 0;
  const shift = new Map<string, number>();
  for (let i = 0; i < needle.length - 1; i += 1) shift.set(needle[i] ?? "", needle.length - 1 - i);

  const isWordChar = (ch: string | undefined): boolean =>
    ch !== undefined && /[a-z0-9]/.test(ch);

  let count = 0;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    let j = needle.length - 1;
    while (j >= 0 && haystack[pos + j] === needle[j]) j -= 1;
    if (j < 0) {
      if (!isWordChar(haystack[pos - 1]) && !isWordChar(haystack[pos + needle.length])) count += 1;
      pos += 1;
    } else {
      pos += shift.get(haystack[pos + needle.length - 1] ?? "") ?? needle.length;
    }
  }
  return count;
}

/** Lowercase alphanumeric terms long enough to carry meaning. */
function claimTerms(claim: string): string[] {
  const seen = new Set<string>();
  for (const raw of claim.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length >= 4) seen.add(raw);
  }
  return [...seen];
}

/**
 * Rank chunks by lexical overlap with the claim; chunks scoring zero are
 * dropped (no evidence is better than noise). Returns chunk indices.
 */
export function rankChunks(
  claim: string,
  chunks: readonly string[],
  k: number = TOP_K_CHUNKS,
): number[] {
  const terms = claimTerms(claim);
  if (terms.length === 0 || chunks.length === 0) return [];

  const scored = chunks.map((chunk, index) => {
    const haystack = chunk.toLowerCase();
    let score = 0;
    for (const term of terms) score += bmhCountWord(haystack, term) * term.length;
    return { index, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .slice(0, Math.max(0, k))
    .map((s) => s.index);
}

/** Plan §6 Passo 1.5 policy: accept a verdict only above the confidence bar. */
export function applyVerdictPolicy(
  choice: string,
  confidence: number,
): { status: CitationVerdict; confidence: number; accepted: boolean } {
  const normalized = String(choice ?? "").trim().toLowerCase();
  const allowed: readonly CitationVerdict[] = ["verified", "partial", "unverifiable", "wrong"];
  const safe = allowed.includes(normalized as CitationVerdict)
    ? (normalized as CitationVerdict)
    : "unverifiable";
  const conf = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
  if (conf >= CITATION_CONFIDENCE_THRESHOLD) return { status: safe, confidence: conf, accepted: true };
  return { status: "unverified", confidence: conf, accepted: false };
}

function failOpen(reason: CitationResult["reason"]): CitationResult {
  return { status: "pending", confidence: 0, sourceChunks: [], pending: true, reason };
}

/**
 * Verify `claim` against `sources` (paths). Never throws: every degraded path
 * returns `status: "pending"` so the claim survives with a `citation_pending` flag.
 */
export async function checkCitation(
  claim: string,
  sources: readonly string[],
  ctx: CitationCtx,
): Promise<CitationResult> {
  if (process.env.POLYREPL_JEV_CITATION !== "1") return failOpen("flag_off");
  if (!process.env.TYPESAFE_API_KEY) return failOpen("no_key");
  if (sources.length === 0 || String(claim ?? "").trim().length === 0) return failOpen("no_sources");
  if (!ctx?.kernel?.execute) return failOpen("fallback");

  try {
    // --- step 1: chunk the sources through the Python helper -------------
    const chunkSnippet = `
from helpers import llm
import json, pathlib
chunks = []
for p in ${JSON.stringify(sources)}:
    try:
        text = pathlib.Path(p).read_text(encoding="utf-8", errors="ignore")
    except OSError:
        continue
    for c in llm.chunk(text, 1000):
        chunks.append(c if isinstance(c, str) else getattr(c, "text", str(c)))
        if len(chunks) >= 400:
            break
print(json.dumps(chunks))
`.trim();

    const rawChunks = await ctx.kernel.execute(chunkSnippet);
    if (typeof rawChunks !== "string") return failOpen("fallback");
    const parsedChunks = JSON.parse(rawChunks) as unknown;
    if (!Array.isArray(parsedChunks)) return failOpen("fallback");
    const chunks = parsedChunks.map((c) => String(c));
    if (chunks.length === 0) return failOpen("no_sources");

    // --- step 2: keep the top-3 chunks by lexical similarity --------------
    const ranked = rankChunks(claim, chunks);
    if (ranked.length === 0) {
      // Deterministic finding, NOT an outage: no chunk mentions any claim term,
      // so these sources simply do not support the claim. That is precisely the
      // `unverifiable` verdict — a `pending` marker would promise a retry that
      // could never change the outcome. We are certain about the absence of
      // evidence, hence confidence 1.
      return {
        status: "unverifiable",
        confidence: 1,
        sourceChunks: [],
        pending: false,
        reason: "no_evidence",
      };
    }
    const evidence = ranked.map((i) => chunks[i]);

    // --- step 3: ask Jev for the verdict ---------------------------------
    const verdictSnippet = `
from helpers import jev_citation
import json
print(json.dumps(jev_citation.choose(${JSON.stringify(claim)}, ${JSON.stringify(evidence)})))
`.trim();

    const rawVerdict = await ctx.kernel.execute(verdictSnippet);
    if (typeof rawVerdict !== "string") return failOpen("fallback");
    const verdict = JSON.parse(rawVerdict) as { choice?: unknown; confidence?: unknown };
    const policy = applyVerdictPolicy(
      String(verdict?.choice ?? ""),
      Number(verdict?.confidence ?? 0),
    );

    return {
      status: policy.status,
      confidence: policy.confidence,
      sourceChunks: ranked,
      pending: !policy.accepted,
      reason: policy.accepted ? "jev_verdict" : "below_threshold",
    };
  } catch {
    return failOpen("fallback");
  }
}

/** Journal record for the `jev_citation` event (Plan §11.3 logs). */
export function citationJournalRecord(
  result: CitationResult,
  claimLength: number,
  sourcesCount: number,
): {
  event: "jev_citation";
  uc_id: "F.3";
  claim_length: number;
  sources_count: number;
  status: CitationVerdict;
  confidence: number;
  citation_pending: boolean;
} {
  return {
    event: "jev_citation",
    uc_id: "F.3",
    claim_length: Math.max(0, Math.trunc(claimLength)),
    sources_count: Math.max(0, Math.trunc(sourcesCount)),
    status: result.status,
    confidence: result.confidence,
    citation_pending: result.pending,
  };
}
