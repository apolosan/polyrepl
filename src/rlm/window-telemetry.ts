// M4a — RF-27: telemetria de janela. Sinal REAL (ctx.getContextUsage) primário;
// heurística chars/4 como fallback documentado (plano §1.1-RF20/§5-M4a).
export interface WindowSample {
  turn: number;
  /** Uso REAL informado pelo host (undefined => heurística). */
  usageTokens?: number;
  /** Tamanho do working set do REPL (chars). */
  workingSetChars?: number;
  /** Limite de janela do modelo ativo, quando conhecido. */
  limitTokens?: number;
}

export type WindowLevel = "OK" | "INFO" | "SOFT" | "HARD";

export interface WindowVerdict {
  level: WindowLevel;
  tokensEst: number;
  source: "real" | "heuristic";
  /** Δtokens/Δturno sobre as últimas k=3 amostras (0 se insuficiente). */
  slopePerTurn: number;
  /** Turnos projetados até o limite; null se indeterminado. */
  etaTurns: number | null;
}

// Limiares absolutos quando o limite do modelo é desconhecido (plano RF-20).
const ABS_INFO = 24_000;
const ABS_SOFT = 27_000;
const ABS_HARD = 30_000;

const SLOPE_WINDOW = 3;

export function computeWindowLevel(sample: WindowSample, history: WindowSample[]): WindowVerdict {
  const source = sample.usageTokens !== undefined ? "real" : "heuristic";
  const tokensEst = sample.usageTokens ?? Math.ceil((sample.workingSetChars ?? 0) / 4);

  // slope sobre as últimas k amostras (incluindo a atual)
  const series = [...history.slice(-(SLOPE_WINDOW - 1)), sample];
  let slopePerTurn = 0;
  if (series.length >= 2) {
    const first = series[0]!;
    const last = series[series.length - 1]!;
    const dTurns = Math.max(1, last.turn - first.turn);
    const firstTok = first.usageTokens ?? Math.ceil((first.workingSetChars ?? 0) / 4);
    slopePerTurn = (tokensEst - firstTok) / dTurns;
  }

  let etaTurns: number | null = null;
  const limit = sample.limitTokens ?? null;
  if (limit !== null && slopePerTurn > 0) {
    etaTurns = Math.max(0, (limit - tokensEst) / slopePerTurn);
  }

  let level: WindowLevel;
  const ratio = limit !== null ? tokensEst / limit : null;
  const projectedOverflow = etaTurns !== null && etaTurns <= 3;
  // Limiares absolutos aplicam-se SOMENTE sem limite conhecido (fallback do plano RF-20).
  if (ratio !== null) {
    if (ratio > 0.95 || projectedOverflow) level = "HARD";
    else if (ratio > 0.85) level = "SOFT";
    else if (ratio > 0.7) level = "INFO";
    else level = "OK";
  } else if (tokensEst > ABS_HARD) level = "HARD";
  else if (tokensEst > ABS_SOFT) level = "SOFT";
  else if (tokensEst > ABS_INFO) level = "INFO";
  else level = "OK";
  return { level, tokensEst, source, slopePerTurn, etaTurns };
}
