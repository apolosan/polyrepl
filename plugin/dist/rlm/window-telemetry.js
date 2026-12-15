// Absolute thresholds when the model limit is unknown (RF-20 plan).
const ABS_INFO = 24_000;
const ABS_SOFT = 27_000;
const ABS_HARD = 30_000;
const SLOPE_WINDOW = 3;
export function computeWindowLevel(sample, history) {
    const source = sample.usageTokens !== undefined ? "real" : "heuristic";
    const tokensEst = sample.usageTokens ?? Math.ceil((sample.workingSetChars ?? 0) / 4);
    // slope over the last k samples (including the current one)
    const series = [...history.slice(-(SLOPE_WINDOW - 1)), sample];
    let slopePerTurn = 0;
    if (series.length >= 2) {
        const first = series[0];
        const last = series[series.length - 1];
        const dTurns = Math.max(1, last.turn - first.turn);
        const firstTok = first.usageTokens ?? Math.ceil((first.workingSetChars ?? 0) / 4);
        slopePerTurn = (tokensEst - firstTok) / dTurns;
    }
    let etaTurns = null;
    const limit = sample.limitTokens ?? null;
    if (limit !== null && slopePerTurn > 0) {
        etaTurns = Math.max(0, (limit - tokensEst) / slopePerTurn);
    }
    let level;
    const ratio = limit !== null ? tokensEst / limit : null;
    const projectedOverflow = etaTurns !== null && etaTurns <= 3;
    // Limiares absolutos aplicam-se SOMENTE sem limite conhecido (fallback do plano RF-20).
    if (ratio !== null) {
        if (ratio > 0.95 || projectedOverflow)
            level = "HARD";
        else if (ratio > 0.85)
            level = "SOFT";
        else if (ratio > 0.7)
            level = "INFO";
        else
            level = "OK";
    }
    else if (tokensEst > ABS_HARD)
        level = "HARD";
    else if (tokensEst > ABS_SOFT)
        level = "SOFT";
    else if (tokensEst > ABS_INFO)
        level = "INFO";
    else
        level = "OK";
    return { level, tokensEst, source, slopePerTurn, etaTurns };
}
