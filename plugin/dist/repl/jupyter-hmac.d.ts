export interface JupyterSignedMessage {
    header: unknown;
    parent_header: unknown;
    metadata: unknown;
    content: unknown;
}
export declare function computeJupyterSignature(key: string, message: JupyterSignedMessage): string;
export declare function verifyJupyterSignature(key: string, signature: string, message: JupyterSignedMessage): boolean;
