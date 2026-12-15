export interface JuliaDiscovery {
    version: string;
    path: string;
}
export interface JuliaDiscoveryOptions {
    paths: string[];
    probeTimeoutMs?: number;
}
export declare function discoverJulia(opts: JuliaDiscoveryOptions): Promise<JuliaDiscovery | null>;
export declare function parseVersion(banner: string): string | null;
export declare function juliaInitPreamble(version: string): string;
