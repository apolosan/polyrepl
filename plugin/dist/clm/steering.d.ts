export interface SteeringSection {
    name: string;
    content: string;
}
export interface SteeringDocument {
    version: 1;
    sections: SteeringSection[];
}
export interface BuildOpts {
    sections?: SteeringSection[];
}
export declare const DEFAULT_SECTIONS: SteeringSection[];
export declare function buildSteeringDocument(opts?: BuildOpts): SteeringDocument;
export interface ValidationResult {
    ok: boolean;
    reason?: string;
}
export declare function validateSteeringDocument(doc: SteeringDocument): ValidationResult;
export declare function formatSteeringDocument(doc: SteeringDocument): string;
