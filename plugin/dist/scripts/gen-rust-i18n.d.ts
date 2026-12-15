interface Entry {
    key: string;
    value: string;
}
/**
 * Extract the `"key": "value"` pairs of a catalog object literal.
 *
 * A hand-written scanner (not a regex) because values may contain escaped
 * quotes, backslashes, newlines and `//` inside a string.
 */
export declare function parseCatalog(source: string): Entry[];
export {};
