// RF-CC-MENU-01..06: the polyrepl Claude Code mod, run against the engine's own test kit.
import { expect, test } from "claude-code/testing";

const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string) => `## [${n}]\n\`\`\`text\n${b}\n\`\`\``;
const FULL = [sec("SITUACAO", "the environment narrative"), sec("SAÍDA", "42"), sec("REFLEXÃO", "1. [reforco] ok [score: +9]"), sec("CONTEXTO", "the action narrative"), sec("FIM", "")].join("\n\n");
const MODEL = (learning: boolean) => ({
  title: "polyrepl", version: "0.31.0", locale: "pt-br", repl: "lua", tabs: ["status", "commands", "toggles"],
  pages: [
    { id: "status", heading: "Estado", rows: [{ id: "status.repl", kind: "readout", label: "REPL", value: "lua" }] },
    { id: "commands", heading: "Commands", rows: [{ id: "cmd.builtin", kind: "command", label: "builtin on|off", value: "builtin on|off", spec: "builtin on|off", detail: "Restore or remove the builtin tools." }] },
    { id: "toggles", heading: "Toggles", rows: [{ id: "toggle.learning", kind: "toggle", label: "learning", value: "", on: learning }] },
  ],
});

function engine(on: any, calls: string[][], fail: boolean | "stale" = false, names?: string[]) {
  let learning = false;
  on("process.hookEnv", () => ({ value: { CLAUDE_PLUGIN_ROOT: "/plug" } }));
  on("process.run", (_: unknown, e: any) => {
    const argv: string[] = e.argv ?? e[0] ?? e;
    calls.push(argv);
    if (fail === "stale") return { value: { exitCode: 0, stdout: '"unknown command: undefined"\n', stderr: "" } };
    if (fail) return { value: { exitCode: 1, stdout: "", stderr: "socket down" } };
    const [, , mode, ...rest] = argv;
    if (mode === "panel") {
      if (rest[0] === "toggle.learning") learning = !learning;
      return { value: { exitCode: 0, stdout: JSON.stringify(MODEL(learning)), stderr: "" } };
    }
    return { value: { exitCode: 0, stdout: `ran: ${rest.join(" ")}\n`, stderr: "" } };
  });
  on("command.register", (_: unknown, e: any) => (names?.push(e.name), { value: { command: e.name } }));
  on("ui.open", () => ({ value: { isPlaced: true } }));
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
}

test("RF-CC-MENU-01: session start registers bare /polyrepl and /clm", async ($, on) => {
  const names: string[] = [];
  engine(on, [], false, names);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  expect(names).toEqual(expect.arrayContaining(["polyrepl", "clm"]));
});

test("RF-CC-MENU-02: /polyrepl <args> runs the meta-command and shows it to the user only", async ($, on) => {
  const calls: string[][] = [];
  engine(on, calls);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const r = await $.command.run({ command: "polyrepl", args: "lua on" });
  expect(calls[0]).toEqual(["node", "/plug/dist/claude/cli.js", "cmd", "lua", "on"]);
  expect(r.text).toBe("ran: lua on");
  expect(r.isTextDisplayOnly).toBe(true);
});

test("RF-CC-MENU-03: bare /polyrepl opens the pane; a toggle press applies its row and redraws", async ($, on) => {
  const calls: string[][] = [];
  engine(on, calls);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  await $.command.run({ command: "polyrepl", args: "" });
  for (const surface of ["terminal", "desktop"] as const) {
    const ui = await $.ui.mount({ plugin: "polyrepl", surface, component: "Pane", requestId: "polyrepl-menu",
      props: { title: "polyrepl", isFocused: true, bodyColumns: 80, placement: "dock", scroll: { offset: 0, bodyRows: 30 }, view: {} } });
    await ui.press({ key: "tab.toggles" });
    const before = calls.length;
    await ui.press({ key: "toggle.learning" });
    expect(calls[before]).toEqual(["node", "/plug/dist/claude/cli.js", "panel", "toggle.learning", "0"]);
    expect((await ui.find({ type: "Button", key: "toggle.learning" }))?.text ?? "").toMatch(/\[x\]|\[ \]/);
    await ui.unmount();
  }
});

test("RF-CC-MENU-04: the model reads the compact turn; the user's row draws every section framed", async ($, on) => {
  engine(on, []);
  on("tool.call", () => ({ result: [{ type: "text", text: FULL }] }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  // Before any framed row was drawn, the narrative stays in the visible result (never hidden from the user).
  const first: any = await $.tool.call({ tool: OWN, tool_use_id: "tu1", code: "print(42)" } as any);
  expect(JSON.stringify(first.result)).toContain("the environment narrative");
  // The row is found by the code even when the engine gives tool.call no tool_use_id.
  const ui = await $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: "other-id",
    props: { tool_use_id: "other-id", tool: OWN, input: { code: "print(42)" }, isRunning: false, isErrored: false, isInterrupted: false } });
  expect((await ui.find({ type: "Text", text: /the environment narrative/ }))?.text).toContain("the environment narrative");
  expect((await ui.find({ type: "Text", text: /^SITUACAO$/ }))?.text).toBe("SITUACAO");
  await ui.unmount();
  // Once the user has seen a framed row, the model reads the compact copy.
  const seen = JSON.stringify(((await $.tool.call({ tool: OWN, tool_use_id: "tu3", code: "print(43)" } as any)) as any).result);
  expect(seen).not.toContain("the environment narrative");
  expect(seen).toContain("42");
});

test("RF-CC-MENU-05: a result that is not an envelope reaches the model unchanged", async ($, on) => {
  engine(on, []);
  on("tool.call", () => ({ result: [{ type: "text", text: "plain" }] }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const ran: any = await $.tool.call({ tool: OWN, tool_use_id: "tu2", code: "1" } as any);
  expect(JSON.stringify(ran.result)).toContain("plain");
});

test("RF-CC-MENU-06: a failing CLI is reported as text, never thrown", async ($, on) => {
  engine(on, [], true);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const r = await $.command.run({ command: "polyrepl", args: "" });
  expect(r.text).toMatch(/polyrepl: socket down/);
});

test("RF-CC-MENU-07: a server older than the menu yields a restart hint, not a crash or an empty pane", async ($, on) => {
  engine(on, [], "stale");
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const r = await $.command.run({ command: "polyrepl", args: "" });
  expect(r.text).toMatch(/restart Claude Code/);
  expect(r.isTextDisplayOnly).toBe(true);
});

test("RF-CC-MENU-08: a command row shows the command and its description as separate texts", async ($, on) => {
  engine(on, []);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  await $.command.run({ command: "polyrepl", args: "" });
  for (const surface of ["terminal", "desktop"] as const) {
    const ui = await $.ui.mount({ plugin: "polyrepl", surface, component: "Pane", requestId: "polyrepl-menu",
      props: { title: "polyrepl", isFocused: true, bodyColumns: 80, placement: "dock", scroll: { offset: 0, bodyRows: 30 }, view: {} } });
    await ui.press({ key: "tab.commands" });
    expect((await ui.find({ type: "Text", text: /^\/polyrepl builtin on\|off$/ }))?.text).toBe("/polyrepl builtin on|off");
    expect((await ui.find({ type: "Text", text: /^Restore or remove the builtin tools\.$/ }))?.text).toBe("Restore or remove the builtin tools.");
    await ui.unmount();
  }
});

test("RF-CC-MENU-09: under --verbose (isExpanded) and on a resumed row (no stored turn) the sections still draw framed, never raw markdown", async ($, on) => {
  engine(on, []);
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  // No tool.call ran in this load (a resume): the row's own stored output is the source.
  for (const isExpanded of [true, false]) {
    const ui = await $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: `r-${isExpanded}`,
      props: { tool_use_id: `r-${isExpanded}`, tool: OWN, input: { code: "resumed()" }, isRunning: false, isErrored: false, isInterrupted: false,
        isExpanded, output: [{ type: "text", text: FULL }] } });
    expect((await ui.find({ type: "Text", text: /^SAÍDA$/ }))?.text).toBe("SAÍDA");
    expect((await ui.find({ type: "Text", text: /```/ }))).toBeFalsy();
    await ui.unmount();
  }
});
