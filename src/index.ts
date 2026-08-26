// Entry da extension luarepl.
//
// DISTINÇÃO IMPORTANTE (usuário, 2026-08-26):
//   - TOOL  `luarepl`   -> ambiente exclusivo de execução (registerTool)
//   - COMANDO `/luarepl` -> controle de builtins (registerCommand)
//
// RF-12: deactivate dos builtins ocorre no evento session_start (pós-bind;
// na factory as tools ainda não existem). Idempotente por design.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  deactivateBuiltins,
  registerBuiltinToggleCommand,
} from "./tools/builtin-toggle.js";
import { luareplTool, setBuiltinGuard } from "./tools/luarepl.js";

export default function luareplExtension(pi: ExtensionAPI): void {
  pi.registerTool(luareplTool);

  // RF-12: guard por turno + estado inicial na sessão
  setBuiltinGuard(() => deactivateBuiltins(pi));
  pi.on("session_start", async () => {
    deactivateBuiltins(pi);
  });

  // Reforço idempotente: defaults podem (re)ativar builtins APÓS session_start;
  // antes de CADA turno do agente garantimos o estado do produto.
  pi.on("before_agent_start", async () => {
    deactivateBuiltins(pi);
  });

  // RF-10/RF-11: /luarepl builtin activate|deactivate
  registerBuiltinToggleCommand(pi);
}
