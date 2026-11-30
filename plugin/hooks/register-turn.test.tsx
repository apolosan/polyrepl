// RF-TURN-IDX-05 (amended 2026-11-29): the turn index lives in the outer frame title ("⏺ polyrepl #N", RF-CC-MENU-13);
// the [ENV]/[AMBIENTE] title is just the section name, in the title style.
import { expect, test } from "claude-code/testing";
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string) => "## [" + n + "]\n```text\n" + b + "\n```";
const ENV = [sec("AMBIENTE", "lang=js node=22\nturn=#42 clm=on"), sec("FIM", "")].join("\n\n");
test("RF-TURN-IDX-05: the AMBIENTE title reads 'AMBIENTE' (no #42) and keeps the title style", async ($, on) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const ui = await $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: "t1",
    props: { tool_use_id: "t1", tool: OWN, input: { code: "t1" }, isRunning: false, isErrored: false, isInterrupted: false, output: [{ type: "text", text: ENV }] } });
  expect(((await ui.findAll({ type: "Text", text: /AMBIENTE #/ })) as any[]).length).toBe(0);
  const title: any = ((await ui.findAll({ type: "Text", text: "AMBIENTE" })) as any[]).find((n) => n.text === "AMBIENTE");
  expect(title?.props?.bold).toBe(true);
  expect(title?.props?.color).toBe("gray");
  await ui.unmount();
});
