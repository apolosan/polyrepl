export interface ClmSettings {
    clmEnabled: boolean;
    strictSteering: boolean;
    annotationBaseDir: string;
}
export declare const DEFAULT_SETTINGS: ClmSettings;
export declare function loadSettings(baseDir?: string): ClmSettings;
export declare function saveSettings(settings: ClmSettings, baseDir?: string): string;
