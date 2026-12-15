export declare const OBSERVATION_CAP = 5;
export declare function _resetForTests(): void;
export declare function recordObservation(turnId: string, observation: string): void;
export declare function getObservationCount(turnId: string): number;
export declare function getObservations(turnId: string): string[];
export declare function clearObservations(turnId: string): void;
