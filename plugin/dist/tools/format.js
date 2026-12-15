// RF-04: formatting of model-facing text — printed output, return values,
// truncation annotation (50KB / 2000 lines) and error block.
import { t } from "../i18n/index.js";
/**
 * Returns the annotation line when truncation occurred; null otherwise.
 * Format follows pi's official doc ([Output truncated: N of M lines ...]).
 */
export function annotateTruncation(truncation, fullPath) {
    if (!truncation || !truncation.truncated)
        return null;
    const lines = `Output truncated: ${truncation.outputLines ?? "?"} of ${truncation.totalLines ?? "?"} lines`;
    const bytes = truncation.outputBytes != null && truncation.totalBytes != null
        ? ` (${truncation.outputBytes} of ${truncation.totalBytes} bytes)`
        : "";
    const where = fullPath ? ` Full output saved to: ${fullPath}]` : "]";
    return `[${lines}${bytes}.${where}`;
}
export function buildToolText(result, truncation, fullPath) {
    if (!result.ok) {
        const parts = [result.output];
        // RF-ANY-18: an EMPTY error carries no [DUMP][ERROR] line — a failed tool
        // turn already rendered its own text in `output` exactly once.
        if (result.error.length > 0)
            parts.push(`${t("dump.body.errorHeader")} ${result.error}`);
        const joined = parts.filter((p) => p.length > 0).join("\n");
        return annotateTruncation(truncation, fullPath)
            ? `${joined}\n${annotateTruncation(truncation, fullPath)}`
            : joined;
    }
    const sections = [];
    if (result.output.length > 0)
        sections.push(result.output);
    for (const value of result.returns)
        sections.push(`=> ${value}`);
    const base = sections.join("\n");
    const annotation = annotateTruncation(truncation, fullPath);
    return annotation ? `${base}\n\n${annotation}` : base;
}
