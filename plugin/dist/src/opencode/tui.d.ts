import type { PolyreplPanelModel } from "../tools/polyrepl-panel.js";
import { PolyreplRpc } from "./rpc.js";
export declare const POLYREPL_MENU_COMMAND = "polyrepl.menu";
interface PanelRpc {
    panel(input: {
        rowId?: string;
        delta?: number;
    }): Promise<{
        model: PolyreplPanelModel;
    }>;
}
interface TuiContext {
    client: {
        rpc(definition: typeof PolyreplRpc): PanelRpc;
    };
    ui: {
        dialog: {
            select(o: {
                title: string;
                options: Array<{
                    title: string;
                    value: string;
                    description?: string;
                    category?: string;
                }>;
            }): Promise<string | undefined>;
        };
        toast: {
            show(t: {
                title?: string;
                message: string;
                variant?: "success" | "error" | "info";
            }): void;
        };
    };
    keymap: {
        layer(factory: () => unknown): unknown;
    };
}
/** Picker loop: choose a row, apply it, toast its new value; Escape closes. Never rejects. */
export declare function openPolyreplMenu(context: TuiContext): Promise<void>;
declare const _default: {
    id: string;
    setup(context: TuiContext): void;
};
export default _default;
