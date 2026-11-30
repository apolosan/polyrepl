// RF-CC-MENU-01..06: native `/polyrepl` for Claude Code. The engine (not the model) shows the
// command output; bare `/polyrepl` opens pi's panel as a pane; every polyrepl turn is drawn in
// full for the user while the model reads the compact copy (compact.ts). Server-side learning
// is untouched: the narrative is produced and stored before the tool returns.
import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";
import type { PanelModel, PanelRow } from "../types";
import { compactEnvelope, envelopeSections } from "./compact";

const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const PANE = "polyrepl-menu";
const MAX_TURNS = 40;
/** Frame color per section (pt-br + en-us labels); unknown sections draw white. */
const COLOR: Record<string, string> = {
  AMBIENTE: "gray", ENV: "gray", MCP: "gray", AJUDANTES: "gray", HELPERS: "gray", FIM: "gray", END: "gray",
  SITUACAO: "cyan", "SITUAÇÃO": "cyan", SITUATION: "cyan",
  CONTEXTO: "magenta", CONTEXT: "magenta",
  ACOES_RECOMENDADAS: "yellow", "AÇÕES_RECOMENDADAS": "yellow", RECOMMENDED_ACTIONS: "yellow",
  APRENDIZADO: "blue", LEARNING: "blue", ESTADO: "blue", STATE: "blue",
  "SAÍDA": "green", OUTPUT: "green", ENTRADA: "white", INPUT: "white",
  "REFLEXÃO": "yellow", REFLECTION: "yellow", "MEMÓRIA": "magenta", MEMORY: "magenta",
  OBJETIVO: "cyan", GOAL: "cyan", CLM: "blue",
};
/** Subsection markers inside a body: `[tag] text`, `3. [tag] text`, `a) Score: …`. */
const SUB_TAG = /^(\d+\.\s*)?\[([^\]]+)\]\s?(.*)$/;
const SUB_ITEM = /^[a-z]\)\s/;
const SCORE = /(\[score:\s*[+-]?\d+\])/;
// RF-TURN-IDX-05 (amended): the turn index is read from [ENV] for the outer frame title only (RF-CC-MENU-13).
const ENVS = new Set(["AMBIENTE", "ENV", "ENVIRONMENT"]);
const TURN = /^turn=#(\d+)\b/m;
// RF-CC-MENU-10/11: item heads become subtitles in these; code is drawn by the engine highlighter in those.
const ACTIONS = new Set(["ACOES_RECOMENDADAS", "AÇÕES_RECOMENDADAS", "RECOMMENDED_ACTIONS"]);
const INPUTS = new Set(["ENTRADA", "INPUT"]);

const model = atom({ plugin: "polyrepl", key: "model" } as const, null, { shape: "model-1" });
const tab = atom({ plugin: "polyrepl", key: "tab" } as const, "status");
const turns = atom({ plugin: "polyrepl", key: "turns" } as const, {}, { shape: "turns-1" });

async function cli($: EngineInterface, args: string[]): Promise<{ ok: boolean; out: string }> {
  const env = await $.process.hookEnv();
  const r = await $.process.run(["node", `${env.CLAUDE_PLUGIN_ROOT}/dist/claude/cli.js`, ...args], { timeoutMs: 120_000 });
  return r.exitCode === 0 ? { ok: true, out: r.stdout.trimEnd() } : { ok: false, out: `polyrepl: ${r.stderr.trim() || `exit ${r.exitCode}`}` };
}

async function refresh($: EngineInterface, rowId?: string, delta = 0): Promise<string | undefined> {
  const r = await cli($, rowId === undefined ? ["panel"] : ["panel", rowId, String(delta)]);
  if (!r.ok) return r.out;
  let next: PanelModel;
  try {
    next = JSON.parse(r.out) as PanelModel;
    if (!Array.isArray(next?.pages)) throw new Error("no pages");
  } catch {
    // An MCP server started before this plugin version answers the panel op as a command.
    return `polyrepl: the running server predates the menu — restart Claude Code (${r.out.slice(0, 120)})`;
  }
  await update($, model, () => next);
  return undefined;
}

/** Applies `fn` to every string of a tool result (string, content blocks, nested objects). */
function mapStrings(v: unknown, fn: (s: string) => string): unknown {
  if (typeof v === "string") return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, fn)]));
  return v;
}

/** The text a model reads from a tool result: a string, content blocks, or `{ content }`. */
function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join("\n");
  if (v && typeof v === "object") {
    const o = v as { text?: unknown; content?: unknown };
    if (typeof o.text === "string") return o.text;
    if (o.content !== undefined) return textOf(o.content);
  }
  return "";
}

/** Turn lookup key from the call input (the live engine may not hand `tool.call` a tool_use_id). */
const codeKey = (input: unknown) => {
  const c = (input as { code?: unknown } | null)?.code;
  return typeof c === "string" ? `code:${c}` : "";
};
// shortcut: per module load; the model gets the compact copy only after this surface drew a framed row.
let framedShown = false;

const body = (raw: string) => raw.split("\n").slice(2, -1).join("\n");

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    await $.command.register({
      name: "polyrepl",
      description: "polyrepl menu (bare) or meta-command: <lang> on|off, learning, locale, goal, builtin|extension on|off …",
      argumentHint: "[panel | lua|python|js|julia|lisp|shell on|off | learning on|off | locale <id> | goal …]",
    });
    await $.command.register({ name: "clm", description: "polyrepl CLM: compact | annotations <action>", argumentHint: "compact | annotations <action> …" });
    return started;
  });

  on("command.run", { command: "polyrepl" }, async ($, e) => {
    const args = e.args.trim();
    if (args === "" || args === "panel") {
      const err = await refresh($);
      if (err) return { text: err, isTextDisplayOnly: true };
      await $.ui.open({ id: PANE, title: "polyrepl" });
      return { text: "polyrepl menu opened.", isTextDisplayOnly: true };
    }
    const r = await cli($, ["cmd", ...args.split(/\s+/)]);
    await refresh($).catch(() => undefined);
    return { text: r.out, isTextDisplayOnly: true };
  });

  on("command.run", { command: "clm" }, async ($, e) => {
    const r = await cli($, ["cmd-clm", ...e.args.trim().split(/\s+/).filter(Boolean)]);
    return { text: r.out, isTextDisplayOnly: true };
  });

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e);
    const m = await read($, model);
    if (!m) return <Text dimColor>polyrepl: loading…</Text>;
    const current = await read($, tab);
    const page = m.pages.find((p) => p.id === current) ?? m.pages[0]!;
    const apply = (id: string, delta: number) => async () => {
      const err = await refresh($, id, delta);
      if (err) $.ui.toast(err);
    };
    const row = (r: PanelRow) => {
      if (r.kind === "toggle")
        return <Button key={r.id} plain label={`${r.on ? "[x]" : "[ ]"} ${r.label}`} onPress={apply(r.id, 0)} />;
      if (r.kind === "cycle" || r.kind === "knob")
        return (
          <Box key={r.id} flexDirection="row">
            <Button key={`${r.id}.dec`} label="-" onPress={apply(r.id, -1)} />
            <Text> {r.label}: <Text bold>{r.value}</Text> </Text>
            <Button key={`${r.id}.inc`} label="+" onPress={apply(r.id, 1)} />
          </Box>
        );
      if (r.kind === "command")
        return (
          <Box key={r.id} flexDirection="column">
            <Text bold color="cyan">/polyrepl {r.spec ?? r.label}</Text>
            {r.detail ? <Box paddingLeft={4}><Text>{r.detail}</Text></Box> : null}
          </Box>
        );
      return <Text>{r.label} · <Text bold>{r.value}</Text></Text>;
    };
    return (
      <Box flexDirection="column">
        <Text bold>{m.title} {m.version} · {m.repl} · {m.locale}</Text>
        <Box flexDirection="row">
          {m.tabs.map((t) => (
            <Button key={`tab.${t}`} label={t} variant={t === page.id ? "primary" : "secondary"} onPress={() => update($, tab, () => t)} />
          ))}
        </Box>
        <Text bold>{page.heading}</Text>
        {page.rows.map(row)}
      </Box>
    );
  });

  // The model reads the compact copy; the full envelope is kept for the row below.
  on("tool.call", { tool: OWN }, async ($, e, next) => {
    const ran = await next(e);
    if (!("result" in ran) || ran.result === undefined) return ran; // RF-CC-MENU-15: an errored turn is framed too
    const full = textOf(ran.result);
    const compact = compactEnvelope(full);
    if (compact === full) return ran;
    const keys = [e.tool_use_id, codeKey(e)].filter((k): k is string => Boolean(k));
    await update($, turns, (m) => Object.fromEntries([...Object.entries(m ?? {}), ...keys.map((k) => [k, full])].slice(-MAX_TURNS * 2)));
    if (!framedShown) return ran; // the user has not seen a framed row yet: keep the narrative in the visible result
    return { ...ran, result: mapStrings(ran.result, compactEnvelope) as typeof ran.result }; // keeps isError
  }).catch(($, e, next) => next(e));

  // Every section of the turn as a framed box (subsections highlighted inside). The frame already
  // shows the whole turn, so isExpanded (ctrl+o, `verbose: true`) draws it too, not the raw markdown.
  on("ui.render", { component: "ToolUse" }, async ($, e, next) => {
    const p = e.props;
    if (p.tool !== OWN || p.isRunning) return next(e);
    const stored = await read($, turns);
    const full = stored?.[p.tool_use_id] ?? stored?.[codeKey(p.input)] ?? textOf(p.output); // output: a resumed row
    const sections = full ? envelopeSections(full) : [];
    if (sections.length === 0) return next(e);
    const { Box, Text, Code } = $.ui.resolve(e);
    framedShown = true;
    const lines = (id: string, text: string) =>
      text.split("\n").map((line, i) => {
        const m = SUB_TAG.exec(line);
        return m ? (
          <Text key={`${id}.${i}`}>
            {m[1] ?? ""}<Text bold color="cyan">[{m[2]}]</Text>{" "}
            {/* RF-CC-MENU-12: the verdict's [score: ±N] is drawn like the tag */}
            {m[3]!.split(SCORE).map((p, j) => (SCORE.test(p) ? <Text key={`${id}.${i}.s${j}`} bold color="cyan">{p}</Text> : p))}
          </Text>
        ) : (
          <Text key={`${id}.${i}`}>{line}</Text>
        );
      });
    const item = (id: string, x: string, color: string, actions: boolean) => {
      const k = actions ? x.indexOf(" -> ") : -1;
      return k > 0 ? [<Text key={`${id}.head`} bold color={color}>{x.slice(0, k)}</Text>, ...lines(id, x.slice(k + 4))] : lines(id, x);
    };
    const sectionBody = (id: string, text: string, name: string, color: string, lang: string) => {
      if (INPUTS.has(name)) return <Code source={text} {...(lang ? { language: lang } : {})} />;
      const paras = text.split(/\n\s*\n/);
      if (!paras.some((x) => SUB_ITEM.test(x))) return lines(id, text);
      return paras.map((x, i) =>
        SUB_ITEM.test(x) ? (
          <Box key={`${id}.item${i}`} borderStyle="single" borderColor="gray" flexDirection="column" paddingX={1}>
            {item(`${id}.item${i}`, x, color, ACTIONS.has(name))}
          </Box>
        ) : (
          <Box key={`${id}.p${i}`} flexDirection="column">{lines(`${id}.p${i}`, x)}</Box>
        ),
      );
    };
    // RF-CC-MENU-13/14: one outer frame per turn encloses the title and every section frame.
    const envText = sections.map((s) => body(s.raw)).find((t, i) => ENVS.has(sections[i]!.name) && TURN.test(t));
    const n = envText ? TURN.exec(envText)![1] : undefined;
    const turnColor = p.isErrored ? "red" : "green";
    return (
      <Box key={`${p.tool_use_id}.turn`} borderStyle="round" borderColor={turnColor} flexDirection="column" paddingX={1}>
        <Text bold color={turnColor}>{`⏺ polyrepl${n ? ` #${n}` : ""}${p.isErrored ? " · error" : ""}`}</Text>
        {sections.map((s) => {
          const id = `${p.tool_use_id}.${s.name}`;
          const color = COLOR[s.name] ?? "white";
          const text = body(s.raw);
          return (
            <Box key={id} borderStyle="round" borderColor={color} flexDirection="column" paddingX={1}>
              <Text bold color={color}>{s.name}</Text>
              {text.trim() === "" ? <Text dimColor>—</Text> : sectionBody(id, text, s.name, color, s.raw.split("\n")[1]?.slice(3).trim() ?? "")}
            </Box>
          );
        })}
      </Box>
    );
  });
};
