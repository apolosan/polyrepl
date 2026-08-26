// RF-04: formatação do texto voltado ao modelo — output impresso,
// valores de retorno, anotação de truncamento (50KB/2000 linhas) e bloco de erro.

export interface TurnOk {
  ok: true;
  output: string;
  returns: string[];
}
export interface TurnErr {
  ok: false;
  error: string;
  output: string;
}
export type TurnResult = TurnOk | TurnErr;

/** Forma estrutural do resultado de truncateHead (pi-coding-agent). */
export interface TruncationShape {
  truncated: boolean;
  content: string;
  totalLines?: number;
  outputLines?: number;
  totalBytes?: number;
  outputBytes?: number;
}

/**
 * Retorna a linha de anotação quando houve truncamento; null caso contrário.
 * Formato segue a doc oficial do pi ([Output truncated: N of M lines ...]).
 */
export function annotateTruncation(
  truncation: TruncationShape | null,
  fullPath?: string,
): string | null {
  if (!truncation || !truncation.truncated) return null;
  const lines = `Output truncated: ${truncation.outputLines ?? "?"} of ${truncation.totalLines ?? "?"} lines`;
  const bytes =
    truncation.outputBytes != null && truncation.totalBytes != null
      ? ` (${truncation.outputBytes} of ${truncation.totalBytes} bytes)`
      : "";
  const where = fullPath ? ` Full output saved to: ${fullPath}]` : "]";
  return `[${lines}${bytes}.${where}`;
}

export function buildToolText(
  result: TurnResult,
  truncation: TruncationShape | null,
  fullPath?: string,
): string {
  if (!result.ok) {
    const parts = [result.output];
    parts.push(`[ERROR] ${result.error}`);
    const joined = parts.filter((p) => p.length > 0).join("\n");
    return annotateTruncation(truncation, fullPath)
      ? `${joined}\n${annotateTruncation(truncation, fullPath)}`
      : joined;
  }

  const sections: string[] = [];
  if (result.output.length > 0) sections.push(result.output);
  for (const value of result.returns) sections.push(`=> ${value}`);
  const base = sections.join("\n");
  const annotation = annotateTruncation(truncation, fullPath);
  return annotation ? `${base}\n\n${annotation}` : base;
}
