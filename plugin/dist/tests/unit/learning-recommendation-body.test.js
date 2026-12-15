/**
 * RF-2008: a rendered action narrative must be the STORED body, not the 400-char preview.
 *
 * Python writes both `text` (capped at RECOMMENDATION_TEXT_CAP=400) and `body_zstd_b64`
 * (the full [CONTEXT] narrative). `buildRecommendedActionsBody` prefers the body; when
 * `decompressBodyField` cannot reach node:zlib it silently falls back to the preview, which
 * is what made every recommendation end mid-sentence.
 *
 * Measured on the live data: 3 stored bodies = 3502 chars vs 1200 chars of preview, and
 * RECOMMENDED_BODY_MAX = 4000 - so the full text fits; only the decompression was failing.
 * The extension runs as ESM under Node (v24 here), where CommonJS `require` does not exist.
 */
import { describe, it, expect } from "vitest";
import { decompressBodyField } from "../../src/repl/learning-v3.js";
const FULL = "O agente executou a bateria de testes automatizados da pasta de testes de unidade do modulo de aprendizado. Foram 38 verificacoes, todas passaram em cerca de 29 segundos, com codigo de saida zero. Isso confirma que o modulo de aprendizado do projeto continua funcionando corretamente apos as alteracoes recentes, sem nenhuma regressao introduzida. O agente executou a bateria de testes automatizados da pasta de testes de unidade do modulo de aprendizado. Foram 38 verificacoes, todas passaram em cerca de 29 segundos, com codigo de saida zero. Isso confirma que o modulo de aprendizado do projeto continua funcionando corretamente apos as alteracoes recentes, sem nenhuma regressao introduzida. O agente executou a bateria de testes automatizados da pasta de testes de unidade do modulo de aprendizado. Foram 38 verificacoes, todas passaram em cerca de 29 segundos, com codigo de saida zero. Isso confirma que o modulo de aprendizado do projeto continua funcionando corretamente apos as alteracoes recentes, sem nenhuma regressao introduzida. ";
const B64 = "KLUv/WAUA+UGADaQKxtwS9IGcEGrrW0TlK2bpZGgP3wwQmVtGKr+3wshACUAJQBlTk+JPmoqGjlR6WJ5XHzis6e67umDusfykDe8T3PDNQjGsQMA5E5abkSTZQu8EZNC1J2hAgEtPiPogczvsCkcslKjnkwBxoqYg6iPqcwn2B39WajLFcIYqSEW9GD3RE1lNIqMtBhpgUbmBD2YKnHILk3VjPgzfnU5COam5dgCya/3VHDRRTtcnL8j4w8ArvW16vkYAfv2LZYUOGNNvQKZBTxYdbqQFoYzQw1bBXNbdYFzZUs4BQU=";
describe("RF-2008: the recommendation body is the stored narrative", () => {
    it("returns the full stored body instead of the truncated preview", () => {
        const out = decompressBodyField({ body_zstd_b64: B64, text: FULL.slice(0, 400) });
        expect(out).toBe(FULL);
    });
    it("falls back to undefined only when the line carries no body", () => {
        expect(decompressBodyField({ text: "preview only" })).toBeUndefined();
        expect(decompressBodyField({})).toBeUndefined();
        expect(decompressBodyField(undefined)).toBeUndefined();
    });
});
// ---------------------------------------------------------------------------
// The extension runs as ESM under Node (pi is a Node CLI, v24 here), where
// CommonJS `require` does not exist. Vitest/Bun DO provide `require`, so the
// unit test above cannot catch this: the helper silently returns undefined and
// the card falls back to the 400-char preview. This test runs the BUILT module
// under the real runtime, which is what `pi` loads (`bun run build` first).
// ---------------------------------------------------------------------------
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/repl/learning-v3.js");
describe("RF-2008: the body decompresses under the Node runtime pi uses", () => {
    it("returns the full stored body instead of falling back to the preview", () => {
        if (!existsSync(DIST)) {
            throw new Error(`missing ${DIST} - run \`bun run build\` before this test`);
        }
        const script = [
            `import { decompressBodyField } from ${JSON.stringify(DIST)};`,
            `const out = decompressBodyField({ body_zstd_b64: ${JSON.stringify(B64)},`,
            `                                 text: ${JSON.stringify(FULL.slice(0, 400))} });`,
            `process.stdout.write(out === undefined ? "UNDEFINED" : String(out.length));`,
        ].join("\n");
        const got = execFileSync("node", ["--input-type=module", "-e", script], {
            encoding: "utf8",
            timeout: 30_000,
        }).trim();
        expect(got).toBe(String(FULL.length));
    });
});
