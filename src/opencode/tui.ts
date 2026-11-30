// OpenCode TUI part (docs/opencode_plugin.html P4): a palette/slash command opens a native picker built
// from the same `/polyrepl` panel model pi and Claude Code use; the chosen row is applied by the server
// part through the plugin RPC and confirmed with a toast. Imports no server code (runs in the TUI process).
import type { PolyreplPanelModel, PolyreplPanelRow } from "../tools/polyrepl-panel.js";
import { PolyreplRpc } from "./rpc.js";

export const POLYREPL_MENU_COMMAND = "polyrepl.menu";

interface PanelRpc { panel(input: { rowId?: string; delta?: number }): Promise<{ model: PolyreplPanelModel }> }
interface TuiContext {
  client: { rpc(definition: typeof PolyreplRpc): PanelRpc };
  ui: {
    dialog: { select(o: { title: string; options: Array<{ title: string; value: string; description?: string; category?: string }> }): Promise<string | undefined> };
    toast: { show(t: { title?: string; message: string; variant?: "success" | "error" | "info" }): void };
  };
  keymap: { layer(factory: () => unknown): unknown };
}

const ACTIONABLE = new Set(["toggle", "cycle", "knob"]);
const actionable = (model: PolyreplPanelModel): Array<{ row: PolyreplPanelRow; heading: string }> =>
  model.pages.flatMap((p) => p.rows.filter((r) => ACTIONABLE.has(r.kind)).map((row) => ({ row, heading: p.heading })));

/** Picker loop: choose a row, apply it, toast its new value; Escape closes. Never rejects. */
export async function openPolyreplMenu(context: TuiContext): Promise<void> {
  try {
    const rpc = context.client.rpc(PolyreplRpc);
    for (;;) {
      const { model } = await rpc.panel({});
      const items = actionable(model);
      const picked = await context.ui.dialog.select({
        title: `${model.title} ${model.version}`,
        options: items.map(({ row, heading }) => ({ title: row.label, value: row.id, description: row.value, category: heading })),
      });
      if (picked === undefined) return;
      // A toggle flips on activation; cycles and knobs step forward.
      const kind = items.find((i) => i.row.id === picked)?.row.kind;
      const after = (await rpc.panel({ rowId: picked, delta: kind === "toggle" ? 0 : 1 })).model;
      const row = actionable(after).find((i) => i.row.id === picked)?.row;
      context.ui.toast.show({ title: "polyrepl", message: row ? `${row.label}: ${row.value}` : picked, variant: "success" });
    }
  } catch (err) {
    context.ui.toast.show({ title: "polyrepl", message: err instanceof Error ? err.message : String(err), variant: "error" });
  }
}

export default {
  id: "polyrepl.tui",
  setup(context: TuiContext) {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{ id: POLYREPL_MENU_COMMAND, title: "polyrepl menu", group: "polyrepl", palette: true, slash: { name: "polyrepl-menu" }, run: () => openPolyreplMenu(context) }],
    }));
  },
};
