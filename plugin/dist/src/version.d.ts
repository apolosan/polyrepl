/** Reads package.json (one IO call, cached for the process lifetime). */
export declare function getPolyreplVersion(): string;
/** RF-96 + RF-330: the eagerly-evaluated constant form (used by importers that
 * want a static reference, e.g. the bare `/polyrepl` menu title). */
export declare const POLYREPL_VERSION: string;
