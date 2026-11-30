// RF-OC-MCPCFG-01..06: the native MCP layer (`mcp.*` inside scripts) also sees the servers
// configured for OpenCode (opencode.json(c), V2 `mcp.servers` and the V1 `mcp` map), at the
// lowest precedence: pi > Claude Code > OpenCode; inside OpenCode, .opencode/ > project > global.
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { loadMcpConfig } from "../../../src/mcp/config.js";

const ROOT = "/proj";
const HOME = "/home/u";
const GLOBAL = path.join(HOME, ".config", "opencode", "opencode.json");
const reader = (files: Record<string, unknown>) => (p: string) =>
  p in files ? (typeof files[p] === "string" ? (files[p] as string) : JSON.stringify(files[p])) : null;
const load = (files: Record<string, unknown>, env: Record<string, string> = {}) =>
  loadMcpConfig({ projectRoot: ROOT, home: HOME, readFile: reader(files), env });
const byName = (r: ReturnType<typeof load>) => Object.fromEntries(r.servers.map((s) => [s.name, s]));

describe("RF-OC-MCPCFG: OpenCode MCP sources in the native MCP layer", () => {
  it("RF-OC-MCPCFG-01: a V2 local server in the project's opencode.jsonc (comments, trailing commas) maps command array, environment and cwd", () => {
    const jsonc = `{
      // project servers
      "mcp": { "servers": { "every": {
        "type": "local", "command": ["npx", "-y", "srv"], "cwd": "tools",
        "environment": { "LOG_LEVEL": "info", "KEY": "{env:SECRET_K}", }, /* trailing */
      }, }, },
    }`;
    const s = byName(load({ [path.join(ROOT, "opencode.jsonc")]: jsonc }, { SECRET_K: "s3" })).every!;
    expect(s.transport).toBe("stdio");
    expect(s.command).toBe("npx");
    expect(s.args).toEqual(["-y", "srv"]);
    expect(s.env).toEqual({ LOG_LEVEL: "info", KEY: "s3" });
    expect(s.cwd).toBe(path.join(ROOT, "tools"));
    expect(s.enabled).toBe(true);
  });

  it("RF-OC-MCPCFG-02: a remote server becomes an HTTP server with its headers ({env:X} expanded)", () => {
    const r = load({ [path.join(ROOT, "opencode.json")]: { mcp: { servers: { docs: { type: "remote", url: "https://m.example/mcp", headers: { Authorization: "Bearer {env:TOK}" } } } } } }, { TOK: "t1" });
    const s = byName(r).docs!;
    expect(s.transport).toBe("http");
    expect(s.url).toBe("https://m.example/mcp");
    expect(s.headers.Authorization).toBe("Bearer t1");
  });

  it("RF-OC-MCPCFG-03: `disabled: true` keeps the server configured but disabled", () => {
    const r = load({ [GLOBAL]: { mcp: { servers: { off: { type: "local", command: ["x"], disabled: true } } } } });
    expect(byName(r).off?.enabled).toBe(false);
  });

  it("RF-OC-MCPCFG-04: precedence — pi beats Claude Code beats OpenCode; .opencode/ beats project beats global", () => {
    const oc = (cmd: string) => ({ mcp: { servers: { same: { type: "local", command: [cmd] } } } });
    expect(byName(load({ [GLOBAL]: oc("global"), [path.join(ROOT, "opencode.json")]: oc("project") })).same?.command).toBe("project");
    expect(byName(load({ [path.join(ROOT, "opencode.json")]: oc("project"), [path.join(ROOT, ".opencode", "opencode.jsonc")]: oc("dot") })).same?.command).toBe("dot");
    expect(byName(load({ [path.join(ROOT, ".opencode", "opencode.json")]: oc("dot"), [path.join(ROOT, ".mcp.json")]: { mcpServers: { same: { command: "cc" } } } })).same?.command).toBe("cc");
    expect(byName(load({ [path.join(ROOT, ".mcp.json")]: { mcpServers: { same: { command: "cc" } } }, [path.join(ROOT, ".pi", "mcp.json")]: { mcpServers: { same: { command: "pi" } } }, [GLOBAL]: oc("global") })).same?.command).toBe("pi");
  });

  it("RF-OC-MCPCFG-05: the V1 shape (servers directly under `mcp`, `enabled`) is still read", () => {
    const r = load({ [GLOBAL]: { mcp: { gortex: { type: "local", command: ["gortex", "mcp"], enabled: false } } } });
    expect(byName(r).gortex).toMatchObject({ command: "gortex", args: ["mcp"], enabled: false });
  });

  it("RF-OC-MCPCFG-06: malformed OpenCode config is a warning, never an exception; other sources survive", () => {
    const r = load({ [path.join(ROOT, "opencode.json")]: "{ nope", [path.join(ROOT, ".pi", "mcp.json")]: { mcpServers: { ok: { command: "ok" } } } });
    expect(byName(r).ok?.command).toBe("ok");
    expect(r.warnings.join("\n")).toMatch(/opencode\.json/);
  });
});
