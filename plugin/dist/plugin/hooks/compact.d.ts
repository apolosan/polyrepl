export type EnvelopeSection = {
    name: string;
    raw: string;
};
export declare function envelopeSections(text: string): EnvelopeSection[];
/** The model's copy of a turn; a text that is not a fenced envelope comes back unchanged. */
export declare function compactEnvelope(text: string): string;
