// RF-CC-MENU-15: an errored polyrepl turn (a runtime error, e.g. the session's first turn with the
// [HELPERS] catalog) is drawn framed like any other turn, and the model reads its compact copy with
// the error flag kept.
import { expect, test } from "claude-code/testing";
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string) => "## [" + n + "]\n```text\n" + b + "\n```";
const FULL = [sec("AMBIENTE", "lang=python\nturn=#63 clm=on"), sec("AJUDANTES", "helpers catalog"), sec("SITUACAO", "the environment narrative"),
  sec("SAÍDA", "[RUNTIME] NameError: name '_VERSION' is not defined"), sec("FIM", "")].join("\n\n");
const texts = (n: any): string[] => [n?.text ?? "", ...((n?.children ?? []) as any[]).flatMap(texts)].filter(Boolean);
const start = async ($: any, on: any) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  on("tool.call", () => ({ result: [{ type: "text", text: FULL }], isError: true }));
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
};
const row = ($: any, id: string, code: string) =>
  $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: id,
    props: { tool_use_id: id, tool: OWN, input: { code }, isRunning: false, isErrored: true, isInterrupted: false, output: "Error: " + FULL } });

test("RF-CC-MENU-15: the first, errored turn is drawn in the red outer frame with every section framed", async ($, on) => {
  await start($, on);
  await $.tool.call({ tool: OWN, tool_use_id: "e1", code: "print(_VERSION)" } as any);
  const ui = await row($, "e1", "print(_VERSION)");
  const outer: any = await ui.find({ key: "e1.turn" });
  expect(outer?.props?.borderColor).toBe("red");
  const inside = texts(outer).join("\n");
  for (const t of ["⏺ polyrepl #63 · error", "AMBIENTE", "AJUDANTES", "SITUACAO", "NameError"]) expect(inside).toContain(t);
  expect(inside).not.toContain("Error: ## [");
  await ui.unmount();
});

test("RF-CC-MENU-15: after a framed row, an errored turn reaches the model compact and still flagged as an error", async ($, on) => {
  await start($, on);
  await $.tool.call({ tool: OWN, tool_use_id: "e2", code: "a()" } as any);
  const ui = await row($, "e2", "a()");
  await ui.unmount();
  const ran: any = await $.tool.call({ tool: OWN, tool_use_id: "e3", code: "b()" } as any);
  expect(ran.isError).toBe(true);
  const seen = JSON.stringify(ran.result);
  expect(seen).not.toContain("the environment narrative");
  expect(seen).toContain("NameError");
});
