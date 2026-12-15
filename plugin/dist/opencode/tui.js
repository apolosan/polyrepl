import { PolyreplRpc } from "./rpc.js";
export const POLYREPL_MENU_COMMAND = "polyrepl.menu";
const ACTIONABLE = new Set(["toggle", "cycle", "knob"]);
const actionable = (model) => model.pages.flatMap((p) => p.rows.filter((r) => ACTIONABLE.has(r.kind)).map((row) => ({ row, heading: p.heading })));
/** Picker loop: choose a row, apply it, toast its new value; Escape closes. Never rejects. */
export async function openPolyreplMenu(context) {
    try {
        const rpc = context.client.rpc(PolyreplRpc);
        for (;;) {
            const { model } = await rpc.panel({});
            const items = actionable(model);
            const picked = await context.ui.dialog.select({
                title: `${model.title} ${model.version}`,
                options: items.map(({ row, heading }) => ({ title: row.label, value: row.id, description: row.value, category: heading })),
            });
            if (picked === undefined)
                return;
            // A toggle flips on activation; cycles and knobs step forward.
            const kind = items.find((i) => i.row.id === picked)?.row.kind;
            const after = (await rpc.panel({ rowId: picked, delta: kind === "toggle" ? 0 : 1 })).model;
            const row = actionable(after).find((i) => i.row.id === picked)?.row;
            context.ui.toast.show({ title: "polyrepl", message: row ? `${row.label}: ${row.value}` : picked, variant: "success" });
        }
    }
    catch (err) {
        context.ui.toast.show({ title: "polyrepl", message: err instanceof Error ? err.message : String(err), variant: "error" });
    }
}
export default {
    id: "polyrepl.tui",
    setup(context) {
        context.keymap.layer(() => ({
            mode: "global",
            commands: [{ id: POLYREPL_MENU_COMMAND, title: "polyrepl menu", group: "polyrepl", palette: true, slash: { name: "polyrepl-menu" }, run: () => openPolyreplMenu(context) }],
        }));
    },
};
