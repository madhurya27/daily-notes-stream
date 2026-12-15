import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TFile } from "obsidian";
import { ReadingNoteWatch } from "../../src/stream/reading-note-watch";
import { SCROLL_IDLE_MS } from "../../src/stream/scroll-anchor";
import { ViewTimers } from "../../src/stream/view-timers";

describe("ReadingNoteWatch", () => {
    const a = new TFile("Notes/2026-03-12.md");
    const b = new TFile("Notes/2026-03-11.md");
    let under: TFile | null;
    let reports: [path: string | null, scrolling: boolean][];
    let watch: ReadingNoteWatch;

    beforeEach(() => {
        vi.useFakeTimers();
        under = a;
        reports = [];
        watch = new ReadingNoteWatch(
            () => under,
            (note, scrolling) => reports.push([note?.path ?? null, scrolling]),
            new ViewTimers()
        );
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    describe("the note it last reported, to hold through a change (D-273)", () => {
        it("is none while notes still settle from opening", () => {
            watch.onScroll();

            expect(watch.noteShown()).toBeNull();
        });

        it("is the note reported once things were still", () => {
            watch.onScroll();
            vi.advanceTimersByTime(SCROLL_IDLE_MS);

            expect(watch.noteShown()).toBe(a);
        });

        it("is the note reported while scrolling, since then", () => {
            watch.onScroll();
            vi.advanceTimersByTime(SCROLL_IDLE_MS);
            under = b;
            watch.onScroll();

            expect(watch.noteShown()).toBe(b);
        });
    });

    it("reports a new note under the line at once, while scrolling", () => {
        watch.onScroll();
        under = b;
        watch.onScroll();

        expect(reports).toEqual([
            [a.path, true],
            [b.path, true],
        ]);
    });

    it("reports nothing more while the same note stays under the line", () => {
        watch.onScroll();
        watch.onScroll();

        expect(reports).toEqual([[a.path, true]]);
    });

    it("reports the note again once scrolling has stopped, and only then", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS - 1);
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS - 1);
        expect(reports).toEqual([[a.path, true]]);

        vi.advanceTimersByTime(1);
        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
        ]);
    });

    it("reports nothing when scrolling stops on the note it last stopped on", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
        ]);
    });

    it("reports when scrolling stops on a note that changed after the last scroll", () => {
        watch.onScroll();
        under = b;
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [b.path, false],
        ]);
    });

    it("announces the same note again, once things are still, when asked", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        watch.announceSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
            [a.path, false],
        ]);
    });

    it("checks again once things are still when the layout moves, and reports a changed note", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        under = b;
        watch.recheckSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
            [b.path, false],
        ]);
    });

    it("reports nothing when a moved layout leaves the same note under the line", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        watch.recheckSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
        ]);
    });

    it("reports nothing while scrolling with no note under the line", () => {
        under = null;
        watch.onScroll();

        expect(reports).toEqual([]);
    });

    it("reports no note once scrolling stops after the last note is gone", () => {
        watch.onScroll();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        under = null;
        watch.announceSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
            [null, false],
        ]);
    });

    it("reports a note again when one is back under the line", () => {
        under = null;
        watch.announceSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        under = a;
        watch.announceSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(reports).toEqual([
            [null, false],
            [a.path, true],
            [a.path, false],
        ]);
    });

    // The header shows the note as soon as there is one, and follows it while
    // the notes settle (D-254).
    it("reports the first note at once when announcing, and again once still", () => {
        watch.announceSoon();
        expect(reports).toEqual([[a.path, true]]);

        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
        ]);
    });

    it("reports the first note at once when the layout moves it under the line", () => {
        under = null;
        watch.announceSoon();
        under = a;
        watch.recheckSoon();

        expect(reports).toEqual([[a.path, true]]);
    });

    // Notes settle their heights after opening, moving another note into the
    // middle with no scroll.
    it("follows a moved layout at once until things have been still with a note", () => {
        watch.announceSoon();
        under = b;
        watch.recheckSoon();

        expect(reports).toEqual([
            [a.path, true],
            [b.path, true],
        ]);
    });

    it("waits for things to be still once they have been still with a note", () => {
        watch.announceSoon();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        under = b;
        watch.recheckSoon();

        expect(reports).toEqual([
            [a.path, true],
            [a.path, false],
        ]);
    });
});
