import type { Debouncer, TFile } from "obsidian";
import { SCROLL_IDLE_MS } from "./scroll-anchor";
import type { ViewTimers } from "./view-timers";

/**
 * When to report a view's note being read (D-220). While scrolling, at once
 * whenever it changes, so a visible calendar keeps up. Once scrolling stops,
 * again if it changed since the last stop, so a hidden one catches up (ADR
 * 0024). A stop with no note left reports null, so the header can say so
 * (D-254).
 */
export class ReadingNoteWatch {
    private lastScrolled: TFile | null = null;
    private lastStopped: TFile | null = null;
    /** Reports at the next stop even if the note is the same. */
    // Stryker disable next-line BooleanLiteral: the first stop reports anyway, as nothing has been reported yet.
    private announce = false;
    private readonly stopped: Debouncer<[], void>;

    constructor(
        private readonly read: () => TFile | null,
        private readonly report: (note: TFile | null, scrolling: boolean) => void,
        timers: ViewTimers
    ) {
        this.stopped = timers.debounce(() => this.onStop(), SCROLL_IDLE_MS, true);
    }

    /**
     * The note last reported, to hold through a change the reader didn't make
     * (D-273). None until things have been still with a note: on a phone,
     * notes settle for about a second after opening (D-254).
     */
    noteShown(): TFile | null {
        return this.lastStopped && this.lastScrolled;
    }

    onScroll(): void {
        this.reportIfChanged();
        this.stopped();
    }

    /**
     * Reports the note once things are still, even if it has not changed:
     * after opening, focus, a refresh, or a delete or rename, which changes a
     * note's date without changing its `TFile`.
     */
    announceSoon(): void {
        this.announce = true;
        this.reportFirst();
        this.stopped();
    }

    /**
     * The layout moved without a scroll, so another note may be under the
     * line. Checks once things are still, and reports only a changed note.
     */
    recheckSoon(): void {
        this.reportFirst();
        this.stopped();
    }

    /**
     * Until things have been still with a note, a change is reported at once:
     * notes settle for about a second after opening on a phone, moving the
     * note in the middle (D-254).
     */
    private reportFirst(): void {
        if (!this.lastStopped) this.reportIfChanged();
    }

    private reportIfChanged(): void {
        const note = this.read();
        if (note && note !== this.lastScrolled) {
            this.lastScrolled = note;
            this.report(note, true);
        }
    }

    private onStop(): void {
        const note = this.read();
        this.lastScrolled = note;
        if (note === this.lastStopped && !this.announce) return;
        this.announce = false;
        this.lastStopped = note;
        this.report(note, false);
    }
}
