import type { ContextDocumentSnapshot } from "./types.js";
import { type LocaleId } from "../i18n/index.js";
export declare const CLM_INDEX_MAX_BYTES = 500;
export declare function clmLastEntryText(snap: ContextDocumentSnapshot | undefined): string;
/** First `max` bytes of `text` (never splitting a UTF-8 sequence) + "..." when it was longer. */
export declare function capUtf8(text: string, max?: number): string;
/** undefined when CLM is not "on" (no section); a localized notice when there is no index yet. */
export declare function clmSectionBody(mode: string, snap: ContextDocumentSnapshot | undefined, locale?: LocaleId, fallbackEntry?: string): string | undefined;
