export type AnnotationType = "pin" | "continuity" | "archive";
export declare const ANNOTATION_TYPES: readonly AnnotationType[];
export interface Annotation {
    id: string;
    sessionId: string;
    blockId: string;
    type: AnnotationType;
    title: string;
    body: string;
    createdAt: number;
    resolved?: boolean;
    resolvedAt?: number;
    archived?: boolean;
    archivedAt?: number;
}
export interface ListOpts {
    includeResolved?: boolean;
    includeArchived?: boolean;
}
export declare function _resetAnnotationsForTests(): void;
export declare function addAnnotation(a: Annotation): Annotation;
export declare function getAnnotation(id: string): Annotation | undefined;
export declare function listAnnotations(sessionId: string, opts?: ListOpts): Annotation[];
export declare function listAnnotationsByBlock(sessionId: string, blockId: string): Annotation[];
export declare function listAnnotationsByType(sessionId: string, type: AnnotationType): Annotation[];
export declare function resolveAnnotation(id: string): boolean;
export declare function archiveAnnotation(id: string): boolean;
export declare function clearAnnotations(sessionId: string): number;
export declare function persistAnnotations(sessionId: string, baseDir?: string): string;
export declare function loadAnnotations(sessionId: string, baseDir?: string): Annotation[];
