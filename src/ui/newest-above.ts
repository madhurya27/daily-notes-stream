/** What the cue reads of the stream. */
export interface NewestSource {
    /** The path of the newest listed note, or null if there is none. */
    newest(): string | null;
    indexOf(path: string): number;
    /** Whether any of the newest note is in the pane. */
    newestInSight(): boolean;
}

/**
 * Says when a note newer than any in the stream arrived out of sight, as from
 * a sync, so the reader knows to scroll up. The stream keeps the reader's
 * place, so even at the top a new note lands above the screen. The cue goes
 * once the newest note is in sight, however the reader got there.
 */
export class NewestAboveCue {
    private newest: string | null = null;
    /** A new newest note arrived since the last check. */
    private arrived = false;
    private shown = false;

    constructor(
        private readonly source: NewestSource,
        private readonly show: (shown: boolean) => void
    ) {}

    /** The stream opened: its notes are not new. */
    start(): void {
        this.newest = this.source.newest();
    }

    /**
     * Notes were added, removed or saved. Only a note that pushed the newest
     * down to second counts.
     */
    notesChanged(): void {
        // Stryker disable next-line ConditionalExpression: no note is at null, so indexOf finds none there either.
        if (this.newest !== null && this.source.indexOf(this.newest) === 1) this.arrived = true;
        this.newest = this.source.newest();
    }

    /** Shows or hides the cue, once the layout has caught up with a change. */
    check(): void {
        const hidden = !this.source.newestInSight();
        const shown = this.arrived ? hidden : this.shown && hidden;
        this.arrived = false;
        if (shown !== this.shown) this.show((this.shown = shown));
    }
}
