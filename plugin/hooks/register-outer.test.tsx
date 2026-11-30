// RF-CC-MENU-13/14: the Claude Code row draws ONE outer round frame per turn, titled "⏺ polyrepl #N",
// enclosing every section frame (whose a)/b) items stay nested inside their section).
import { expect, test } from "claude-code/testing";
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string) => "## [" + n + "]\n```text\n" + b + "\n```";
const ENV = [sec("AMBIENTE", "lang=js\nturn=#42 clm=on"), sec("ACOES_RECOMENDADAS", "a) Score: 9 | x -> did it\n\nb) Score: 1 | y -> other"), sec("SAÍDA", "ok"), sec("FIM", "")].join("\n\n");
const texts = (n: any): string[] => [n?.text ?? "", ...((n?.children ?? []) as any[]).flatMap(texts)].filter(Boolean);
const mount = async ($: any, on: any, errored: boolean) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  return $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: "o1",
    props: { tool_use_id: "o1", tool: OWN, input: { code: "o1" }, isRunning: false, isErrored: errored, isInterrupted: false, output: [{ type: "text", text: ENV }] } });
};
test("RF-CC-MENU-13: one outer round frame encloses the title and every section frame", async ($, on) => {
  const ui = await mount($, on, false);
  const outer: any = await ui.find({ key: "o1.turn" });
  expect(outer?.props?.borderStyle).toBe("round");
  expect(outer?.props?.borderColor).toBe("green");
  const inside = texts(outer).join("\n");
  for (const t of ["⏺ polyrepl #42", "AMBIENTE", "ACOES_RECOMENDADAS", "SAÍDA", "a) Score: 9 | x"]) expect(inside).toContain(t);
  expect(inside).not.toContain("AMBIENTE #42");
  const boxes = ((await ui.findAll({ type: "Box" })) as any[]).filter((b) => b.props?.borderStyle === "round");
  expect(boxes.filter((b) => b.key === "o1.turn").length).toBe(1);
  await ui.unmount();
});
test("RF-CC-MENU-14: an errored turn draws the outer frame red and says so in the title", async ($, on) => {
  const ui = await mount($, on, true);
  const outer: any = await ui.find({ key: "o1.turn" });
  expect(outer?.props?.borderColor).toBe("red");
  expect(texts(outer).join("\n")).toContain("⏺ polyrepl #42 · error");
  await ui.unmount();
});
