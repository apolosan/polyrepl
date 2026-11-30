// RF-CC-MENU-10: in [RECOMMENDED_ACTIONS]/[ACOES_RECOMENDADAS] each item's metrics head is a subtitle drawn like
// the section title (bold, section color); the narrative after " -> " follows as plain text.
// RF-CC-MENU-11: [INPUT]/[ENTRADA] is drawn as the engine's Code element in the fence language, source untouched.
import { expect, test } from "claude-code/testing";
const OWN = "mcp__plugin_polyrepl_repl__polyrepl";
const sec = (n: string, b: string, lang = "text") => `## [${n}]\n\`\`\`${lang}\n${b}\n\`\`\``;
const HEAD = "a) Score: 10.0 | Throughput: 0 B/s | Similarity: 0.7949 | Overall Score: 6.3187";
const CODE = "function f(x) {\n  return x;\n}";
const ENV = [sec("ENTRADA", CODE, "javascript"), sec("ACOES_RECOMENDADAS", `${HEAD} -> The agent fixed the queue.\n\n[aviso] closing notice`), sec("FIM", "")].join("\n\n");
async function mount($: any, id: string) {
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  return $.ui.mount({ plugin: "polyrepl", surface: "terminal", component: "ToolUse", requestId: id,
    props: { tool_use_id: id, tool: OWN, input: { code: id }, isRunning: false, isErrored: false, isInterrupted: false, output: [{ type: "text", text: ENV }] } });
}
test("RF-CC-MENU-10: the metrics head is a bold subtitle in the section color, separate from its narrative", async ($, on) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  const ui = await mount($, "m10");
  const head: any = await ui.find({ type: "Text", text: HEAD });
  const title: any = await ui.find({ type: "Text", text: "ACOES_RECOMENDADAS" });
  expect(head?.props?.bold).toBe(true);
  expect(head?.props?.color).toBe(title?.props?.color);
  expect(((await ui.find({ type: "Text", text: "The agent fixed the queue." })) as any)?.props?.bold).toBeFalsy();
  expect(((await ui.find({ type: "Text", text: /closing notice/ })) as any)?.props?.bold).toBeFalsy();
  await ui.unmount();
});
test("RF-CC-MENU-11: the input is a Code element with the fence language and the exact source", async ($, on) => {
  on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
  on("command.register", (_: unknown, e: any) => ({ value: { command: e.name } }));
  const ui = await mount($, "m11");
  const code: any = await ui.find({ type: "Code" });
  expect(code?.props?.source).toBe(CODE);
  expect(code?.props?.language).toBe("javascript");
  expect(await ui.find({ type: "Text", text: /return x;/ })).toBeFalsy();
  await ui.unmount();
});
