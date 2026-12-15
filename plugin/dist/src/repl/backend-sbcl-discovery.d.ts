export interface SbclDiscovery {
    version: string;
    path: string;
}
export interface SbclDiscoveryOptions {
    paths: string[];
    probeTimeoutMs?: number;
}
export declare function discoverSbcl(opts: SbclDiscoveryOptions): Promise<SbclDiscovery | null>;
export declare function parseVersion(banner: string): string | null;
export declare function sbclInitPreamble(version: string): string;
