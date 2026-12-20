import type { TFile } from "obsidian";
import type { ViewTimers } from "../stream/view-timers";

/** How long the app must go without input before a read (D-263). */
export const IDLE_MS = 1000;

/**
 * Reads every daily note's text while the reader does nothing, so Obsidian's
 * `cachedRead` holds it by the first search, which would otherwise read every
 * note from disk (D-067, D-263). Any input pauses it after the read under way.
 */
export class IdleNoteReader {
    /** Notes not yet read, newest first. */
    // Stryker disable next-line ArrayDeclaration: start() fills it before anything reads it.
    private unread: TFile[] = [];
    private lastInput = 0;

    constructor(
        private readonly notes: () => readonly TFile[],
        private read: (file: TFile) => Promise<unknown>,
        private readonly timers: ViewTimers
    ) {}

    start(): void {
        this.unread = [...this.notes()];
        this.interrupted();
        this.waitForIdle();
    }

    /**
     * The reader scrolled, typed, pointed or touched. Only noted, because it is
     * called on every pointer move: the wait checks when it ends.
     */
    interrupted(): void {
        this.lastInput = Date.now();
    }

    /** A wait under way then finds nothing to read. */
    stop(): void {
        this.unread = [];
    }

    private waitForIdle(): void {
        const left = this.lastInput + IDLE_MS - Date.now();
        this.timers.startInBackground(() => void this.readWhileIdle(), left);
    }

    private async readWhileIdle(): Promise<void> {
        while (this.unread.length > 0) {
            if (Date.now() - this.lastInput < IDLE_MS) return this.waitForIdle();
            // A note deleted since the list was taken fails. Search reads it
            // again anyway, and logs what fails then.
            await this.read(this.unread.shift()!).catch(() => {});
        }
    }
}
