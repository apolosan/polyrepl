export interface NotesStore {
    write(title: string, body: string): string;
    read(title: string): string | null;
    list(): string[];
}
export declare function createNotes(dir: string, now?: () => string): NotesStore;
