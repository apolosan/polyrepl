// RF-CC-COMPACT-01..07: the model's copy of a polyrepl turn. The user sees the WHOLE envelope
// (drawn by register.tsx); the learner is fed server-side before the tool returns, so the
// narrative sections can leave the MODEL view without shrinking the corpus. Pure, no Node.
export type EnvelopeSection = { name: string; raw: string };
type Chunk = { name?: string; raw: string };

const HEADER = /^## \[([^\]\n]+)\]$/;
const FENCE = "```";
/** User-facing narrative: shown to the user, omitted for the model (pt-br + en-us labels). */
const DROPPED = new Set(["SITUACAO", "SITUAÇÃO", "SITUATION", "CONTEXTO", "CONTEXT", "ENTRADA", "INPUT", "APRENDIZADO", "LEARNING"]);
const ACTIONS = new Set(["ACOES_RECOMENDADAS", "AÇÕES_RECOMENDADAS", "RECOMMENDED_ACTIONS"]);
const TOP_ITEM_MAX = 400;
const OMITTED = "omitted from the model view: ";

function chunks(text: string): Chunk[] {
  const lines = text.split("\n");
  const out: Chunk[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) out.push({ raw: buf.join("\n") });
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const m = HEADER.exec(lines[i]!);
    if (m && lines[i + 1]?.startsWith(FENCE)) {
      let j = i + 2;
      while (j < lines.length && lines[j] !== FENCE) j++;
      if (j < lines.length) {
        flush();
        out.push({ name: m[1]!, raw: lines.slice(i, j + 1).join("\n") });
        i = j;
        continue;
      }
    }
    buf.push(lines[i]!);
  }
  flush();
  return out;
}

export function envelopeSections(text: string): EnvelopeSection[] {
  return chunks(text).filter((c): c is EnvelopeSection => c.name !== undefined);
}

function trimActions(raw: string): string {
  const lines = raw.split("\n");
  const paras = lines.slice(2, -1).join("\n").split(/\n\s*\n/);
  const isItem = (p: string) => /^[a-z]\)\s/.test(p);
  const top = paras.find(isItem);
  const body = [
    top && top.length > TOP_ITEM_MAX ? `${top.slice(0, TOP_ITEM_MAX - 1)}…` : top,
    ...paras.filter((p) => !isItem(p) && p.trim() !== ""),
  ].filter((p): p is string => Boolean(p));
  return [lines[0], lines[1], body.join("\n\n"), lines[lines.length - 1]].join("\n");
}

/** The model's copy of a turn; a text that is not a fenced envelope comes back unchanged. */
export function compactEnvelope(text: string): string {
  const all = chunks(text);
  if (!all.some((c) => c.name)) return text;
  const dropped: string[] = [];
  const kept: Chunk[] = [];
  for (const c of all) {
    if (c.name && DROPPED.has(c.name)) dropped.push(c.name);
    else if (c.name && ACTIONS.has(c.name)) kept.push({ ...c, raw: trimActions(c.raw) });
    else if (!c.name && c.raw.trim() === "" && kept.length && !kept[kept.length - 1]!.name && kept[kept.length - 1]!.raw.trim() === "") continue;
    else kept.push(c);
  }
  if (dropped.length) kept.push({ raw: `\n(${OMITTED}${dropped.join(", ")}; shown to the user)` });
  return kept.map((c) => c.raw).join("\n");
}
