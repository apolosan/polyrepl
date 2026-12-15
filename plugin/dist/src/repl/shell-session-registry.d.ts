import { ShellSession } from "../shell/bridge.mjs";
/** Directory holding the bundled shell helpers (`*.sh`). */
export declare function shellHelpersDir(): string;
/** RF-SH-010: per-project AGENT_STATE snapshot path (session convention). */
export declare function shellStatePath(projectRoot: string): string;
/** The one live shell session for `projectRoot`, created on first use. */
export declare function getShellSession(projectRoot: string): Promise<ShellSession>;
/** Kill every tracked shell subprocess and drop the singletons (test teardown). */
export declare function resetShellSessionRegistry(): void;
