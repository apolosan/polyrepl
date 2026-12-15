// src/clm/size-trailer.ts
// RF-CLM-038: size trailer (annotate block when over 50KB / 2000 lines).
export const MAX_BLOCK_BYTES = 50000;
export const MAX_BLOCK_LINES = 2000;
export function needsTrailer(block) {
    const bytes = Buffer.byteLength(block.body, "utf8");
    const lines = block.body.split("\n").length;
    return bytes > MAX_BLOCK_BYTES || lines > MAX_BLOCK_LINES;
}
export function formatTrailer(m) {
    return `[Oversize: ${m.blockBytes}/${m.totalBytes} bytes, ${m.blockLines}/${m.totalLines} lines]`;
}
export function annotateBlockIfOversize(block) {
    if (!needsTrailer(block))
        return block;
    const bytes = Buffer.byteLength(block.body, "utf8");
    const lines = block.body.split("\n").length;
    const trailer = formatTrailer({ blockBytes: bytes, totalBytes: bytes, blockLines: lines, totalLines: lines });
    return { ...block, body: block.body + "\n" + trailer };
}
