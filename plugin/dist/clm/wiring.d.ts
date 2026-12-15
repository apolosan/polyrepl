/**
 * Minimal API surface the CLM extension needs. The real pi ExtensionAPI is
 * a structural superset; a test mock that satisfies this interface is enough
 * to drive the wiring.
 *
 * NB: the host's `ExtensionAPI.registerTool` (pi 1.1.0+) accepts the stricter
 * `ToolDefinition` shape, so the call site `installClmExtension(pi)` in
 * src/index.ts uses an explicit cast (`pi as unknown as MinimalExtensionAPI`)
 * to bypass the contravariant-parameter check on the host method.
 */
export interface MinimalExtensionAPI {
    registerTool(tool: {
        name: string;
        execute: (id: string, params: any) => Promise<any> | any;
    }): void;
    registerCommand(name: string, cmd: {
        description?: string;
        handler: (args: any, ctx: any) => Promise<any> | any;
    }): void;
    on(event: string, handler: (event: any, ctx?: any) => any): void;
}
/**
 * The CLM extension factory. Pass it to pi as the default export, or call it
 * from src/index.ts after the existing polyrepl extension to layer CLM on top.
 */
export declare function installClmExtension(pi: MinimalExtensionAPI): void;
/**
 * RF-CLMP-D1: the CLM SURFACE (the 3 tools + the `clm` command + the hooks that
 * intercept the session).
 *
 * It is registered at `session_start` — NOT at extension load — so the pi loader
 * can never see a tool-name collision: the CLM ownership is decided against the
 * LIVE registry, where the other extension's tools are already registered. The
 * decision is therefore dynamic and identity-agnostic: a fork of pi-clm under any
 * name is recognized by the tool names it registers.
 */
export declare function registerClmSurface(pi: MinimalExtensionAPI): void;
/**
 * RF-CLMP-D1: the EARLY hook — the `session_start` continuity/recovery handler.
 *
 * It is registered at extension LOAD time (it registers no tool and no command, so
 * it can never collide) and it must fire for the very first session, which a
 * session_start-time registration could not do.
 */
export declare function installClmEarlyHooks(pi: MinimalExtensionAPI): void;
export declare function registerClmCollector(pi: MinimalExtensionAPI, projectRoot?: string): void;
