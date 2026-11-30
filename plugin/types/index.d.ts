// State contract of the polyrepl Claude Code mod (plugin/hooks/register.tsx).
export type PanelRow = {
  id: string;
  kind: "readout" | "toggle" | "cycle" | "knob" | "command";
  label: string;
  value: string;
  spec?: string;
  detail?: string;
  on?: boolean;
};
export type PanelPage = { id: string; heading: string; rows: PanelRow[] };
export type PanelModel = { title: string; version: string; locale: string; repl: string; tabs: string[]; pages: PanelPage[] };

declare module "claude-code" {
  interface PluginState {
    polyrepl: {
      model: Shaped<PanelModel | null>;
      tab: string;
      turns: Shaped<Record<string, string>>;
    };
  }
}
