/**
 * RF-QA-04..08 + RNF-QA-04..06 + P-01/P-05/P-06/P-12/P-22/P-23:
 * serializeSession gates concurrent polyreplTool.execute invocations by projectRoot.
 */
type AbortSignal = any;

export interface SerializeSessionOptions {
  signal?: AbortSignal;
  /** Default 30000 ms (P-05). */
  timeoutMs?: number;
  /**
   * RF-NARR-ACCT-02: observes how long the call waited for the queue. The wait
   * happens BEFORE the turn's own clock starts, so without it a caller can
   * observe a turn far longer than its ceiling with every invariant green.
   */
  onQueueWait?: (waitMs: number) => void;
}

const DEFAULT_TIMEOUT_MS = 30000;

interface RootState {
  tail: Promise<void>;
  depth: number;
  cumulativeWaitMs: number;
  waitSamples: number;
}

const roots: Map<string, RootState> = new Map();

export function getSessionQueueDepth(root: string): number {
  return roots.get(root)?.depth ?? 0;
}

export function getSessionQueueWaitMs(root: string): number {
  const s = roots.get(root);
  if (!s || s.waitSamples === 0) return 0;
  return s.cumulativeWaitMs / s.waitSamples;
}

export function resetSessionQueueForTests(): void {
  roots.clear();
}

function ensureRoot(root: string): RootState {
  let s = roots.get(root);
  if (!s) {
    s = { tail: Promise.resolve(), depth: 0, cumulativeWaitMs: 0, waitSamples: 0 };
    roots.set(root, s);
  }
  return s;
}

function recordWait(state: RootState, waitMs: number): void {
  state.cumulativeWaitMs += waitMs;
  state.waitSamples += 1;
}

interface Abortable {
  aborted: boolean;
  reason?: unknown;
  addEventListener(type: "abort", listener: () => void, opts?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

function coerceAbortReason(sig: Abortable | undefined): Error {
  const raw = sig?.reason;
  if (raw === undefined || raw === null) return new Error("aborted");
  if (raw instanceof Error) {
    const nm = (raw as { name?: unknown }).name;
    const isPlatformDom =
      nm === "AbortError" ||
      (typeof globalThis !== "undefined" &&
        typeof (globalThis as { DOMException?: unknown }).DOMException !== "undefined" &&
        raw instanceof ((globalThis as { DOMException: unknown })
          .DOMException as unknown as new (...args: unknown[]) => object));
    if (isPlatformDom) {
      const msg = (raw as { message?: string }).message ?? "aborted";
      const wrapped = new Error(msg);
      wrapped.name = "AbortError";
      return wrapped;
    }
    return raw;
  }
  return new Error(String(raw));
}

export async function serializeSession<T>(
  root: string,
  fn: () => Promise<T>,
  opts: SerializeSessionOptions = {},
): Promise<T> {
  const state = ensureRoot(root);
  state.depth += 1;
  const previousTail = state.tail;

  // Bind both resolve and reject up front so the tail settles in all exit
  // paths (RF-QA-04c: error propagation must not break the tail).
  let release!: () => void;
  const myTail = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  state.tail = myTail;

  // Track aborted state. A Promise rejection with no .catch leaks as an
  // UnhandledRejection in Node — to avoid that, we never throw raw through
  // the await on fn(): we wrap fn() so that any rejection is captured
  // by an internal Promise that we then observe via try/catch.
  const sig = opts.signal as Abortable | undefined;
  let aborted = false;
  let abortReason: Error | null = null;
  let onAbort = () => {
    if (aborted) return;
    aborted = true;
    abortReason = coerceAbortReason(sig);
  };
  if (sig) {
    if (sig.aborted) {
      onAbort();
    } else {
      sig.addEventListener("abort", onAbort, { once: true });
    }
  }

  try {
    const waitStart = performance.now();
    await previousTail.catch(() => undefined);
    const waitMs = performance.now() - waitStart;
    recordWait(state, waitMs);
    try {
      opts.onQueueWait?.(waitMs);
    } catch {
      /* an observer never breaks the queue */
    }
    if (aborted) {
      throw abortReason!;
    }
    // RF-QA-09: gate timer starts AFTER the queue wait completes. It measures
    // ONLY fn() execution time, not the time spent waiting for prior calls on
    // the same projectRoot. Without this, a queued call would inherit the
    // prior call's wall-clock budget (cold-start, slow script) and be killed
    // before its own fn() got a chance to run.
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let gateTimer: ReturnType<typeof setTimeout> | null = null;
    if (timeoutMs > 0) {
      gateTimer = setTimeout(() => {
        if (aborted) return;
        aborted = true;
        abortReason = new Error(`serializeSession timeout after ${timeoutMs}ms`);
      }, timeoutMs);
    }
    // Run fn() and capture any rejection synchronously so we never leak
    // an unhandled rejection when the caller cancels during the call.
    let result: T;
    try {
      result = await fn();
    } catch (err) {
      // Caller-cancelled, timeout, or fn-throw — all are normal control flow.
      throw err;
    }
    if (gateTimer !== null) clearTimeout(gateTimer);
    if (aborted) {
      throw abortReason!;
    }
    return result;
  } finally {
    if (sig) {
      try {
        sig.removeEventListener("abort", onAbort);
      } catch {
        // ignore
      }
    }
    if (release) release();
    state.depth = Math.max(0, state.depth - 1);
  }
}
