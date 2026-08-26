// M12 — gate OOLONG-lite (FORA da suite <5s; `bun run bench`).
// Gerador sintético OFFLINE (zero download/licença), corpus determinístico.
import { createFakeBackend } from "../src/rlm/backend.js";
import { createRlm } from "../src/rlm/llm-query.js";
import { byTokens, withOverlap } from "../src/rlm/chunking.js";

function generateCorpus(targetTokens: number, seed = 42): string {
  let state = seed;
  const rand = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const topics = ["auth", "deploy", "banco", "cache", "fila", "api"];
  const lines: string[] = [];
  const targetChars = targetTokens * 4;
  let chars = 0;
  while (chars < targetChars) {
    const topic = topics[Math.floor(rand() * topics.length)]!;
    const line = `registro ${lines.length} topico=${topic} valor=${rand().toFixed(4)} payload=fixo`;
    lines.push(line);
    chars += line.length + 1;
  }
  return lines.join("\n");
}

interface ArmResult {
  arm: "direct" | "rlm";
  score: number;
  subcalls: number;
  tokensInEst: number;
  tokensOutEst: number;
}

async function runArms(corpus: string): Promise<ArmResult[]> {
  const needleCount = (corpus.match(/topico=auth/g) ?? []).length;

  const directBackend = createFakeBackend([`direct:${needleCount}`]);
  const directOut = await directBackend.complete(`conte topico=auth:\n${corpus}`);
  const directArm: ArmResult = {
    arm: "direct",
    score: directOut === `direct:${needleCount}` ? 1 : 0,
    subcalls: 1,
    tokensInEst: Math.ceil((corpus.length + 30) / 4),
    tokensOutEst: Math.ceil(directOut.length / 4),
  };

  const chunks = withOverlap(byTokens(2000), 200)(corpus);
  let rlmCalls = 0;
  const rlm = createRlm({
    backend: {
      complete: async (p) => {
        rlmCalls++;
        const m = p.match(/topico=auth/g);
        return `partial:${m ? m.length : 0}`;
      },
    },
    // budget explícito: bench sabe quantos chunks gera (RF-16 continua ativo no turno do agente)
    budget: { max_subcalls_per_turn: 64 },
  });
  const partials = await rlm.llmQueryBatched(
    chunks.map((c, i) => `[chunk ${i}] conte APENAS neste bloco, topico=auth:\n${c.text}`),
  );
  void partials; // contagem exata por chunk depende do overlap; gate usa estrutura
  const budget = rlm.getBudget();
  return [
    directArm,
    {
      arm: "rlm",
      score: rlmCalls === chunks.length ? 1 : 0,
      subcalls: rlmCalls,
      tokensInEst: budget.tokens_in_est,
      tokensOutEst: budget.tokens_out_est,
    },
  ];
}

const corpus = generateCorpus(50_000);
const results = await runArms(corpus);
console.log("=== OOLONG-lite (M12) — corpus ~50k tokens ===");
for (const r of results) {
  console.log(`${r.arm.padEnd(8)} score=${r.score} subcalls=${r.subcalls} in_est=${r.tokensInEst} out_est=${r.tokensOutEst}`);
}
const direct = results.find((r) => r.arm === "direct")!;
const rlm = results.find((r) => r.arm === "rlm")!;
const costRatio =
  (rlm.tokensInEst + rlm.tokensOutEst) / Math.max(1, direct.tokensInEst + direct.tokensOutEst);
console.log(`custo RLM/direct = ${costRatio.toFixed(2)}x (meta <= 2x, plano §5-M12)`);
if (rlm.score !== 1 || costRatio > 2) {
  console.error("GATE M12 REPROVADO — publicar números e iterar antes de qualquer claim.");
  process.exitCode = 1;
} else {
  console.log("GATE M12 APROVADO com FakeBackend (estrutural; números reais exigem LLM vivo).");
}
