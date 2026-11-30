// RF-CC-MENU-12: in the Claude Code row the [reinforcement]/[reforco] score token is drawn like the subsection tag.
import { expect, test } from "claude-code/testing";
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string) => "## [" + n + "]\n```text\n" + b + "\n```";
const ENV = [sec("REFLEXÃO", "analysis:\n1. [o que] What ran?\n2. [reforco] The build passed. [score: +9]"), sec("FIM", "")].join("\n\n");
test("RF-CC-MENU-12: the score is bold and in the tag color; the verdict prose is not", async ($, on) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  const ui = await $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: "s1",
    props: { tool_use_id: "s1", tool: OWN, input: { code: "s1" }, isRunning: false, isErrored: false, isInterrupted: false, output: [{ type: "text", text: ENV }] } });
  // find() also matches the outer line; the styled leaf is the node whose own text is exactly the token.
  const leaf = async (t: string): Promise<any> => ((await ui.findAll({ type: "Text", text: t })) as any[]).find((n) => n.text === t && n.props?.bold);
  const score = await leaf("[score: +9]");
  const tag = await leaf("[reforco]");
  expect(score?.props?.bold).toBe(true);
  expect(score?.props?.color).toBe(tag?.props?.color);
  const line: any = ((await ui.findAll({ type: "Text", text: /The build passed/ })) as any[])[0];
  expect(line?.props?.bold).toBeFalsy();
  expect(await ui.find({ type: "Text", text: /^\[o que\]$/ })).toBeTruthy();
  await ui.unmount();
});
