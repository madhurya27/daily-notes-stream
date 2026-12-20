import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TFile } from "obsidian";
import { IdleNoteReader, IDLE_MS } from "../../src/notes/idle-note-reader";
import { ViewTimers } from "../../src/stream/view-timers";

describe("IdleNoteReader", () => {
    let notes: TFile[];
    /** The notes whose read has started, in order. */
    let started: TFile[];
    /** Ends the read under way. */
    let finishRead: () => void;
    let timers: ViewTimers;
    let reader: IdleNoteReader;

    beforeEach(() => {
        vi.useFakeTimers();
        notes = ["2025-01-03", "2025-01-02", "2025-01-01"].map((day) => new TFile(`Notes/${day}.md`));
        started = [];
        timers = new ViewTimers();
        reader = new IdleNoteReader(
            () => notes,
            (file) => {
                started.push(file);
                return new Promise<void>((resolve) => (finishRead = resolve));
            },
            timers
        );
    });

    afterEach(() => {
        timers.cancelAll();
        vi.useRealTimers();
    });

    /** Ends the read under way, and lets the reader go on. */
    const finish = async () => {
        finishRead();
        await vi.advanceTimersByTimeAsync(0);
    };

    it("reads nothing until the app has been idle", async () => {
        reader.start();

        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);

        expect(started).toEqual([]);
    });

    it("reads every note, newest first, one at a time, once idle", async () => {
        reader.start();

        await vi.advanceTimersByTimeAsync(IDLE_MS);
        expect(started).toEqual([notes[0]]);
        await finish();
        expect(started).toEqual([notes[0], notes[1]]);
        await finish();
        await finish();

        expect(started).toEqual(notes);
        expect(timers.lastDueIn(Infinity)).toBeNull();
    });

    // The reads change nothing on screen, so the e2e tests' wait for the
    // stream to settle need not wait for them.
    it("waits in the background, apart from the view's work", () => {
        reader.start();

        expect(timers.lastDueIn(Infinity)).toBeNull();
    });

    it("waits out the idle time again after any input", async () => {
        reader.start();
        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);

        reader.interrupted();
        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
        expect(started).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(started).toEqual([notes[0]]);
    });

    it("pauses after the read under way when input comes, and goes on once idle", async () => {
        reader.start();
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        reader.interrupted();
        await finish();
        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
        expect(started).toEqual([notes[0]]);
        await vi.advanceTimersByTimeAsync(1);

        expect(started).toEqual([notes[0], notes[1]]);
    });

    // A note deleted since the list was taken cannot be read. Search reads it
    // again anyway, and logs what fails then.
    it("goes on past a note it cannot read", async () => {
        reader["read"] = (file) => {
            started.push(file);
            return file === notes[0] ? Promise.reject(new Error("gone")) : Promise.resolve();
        };
        reader.start();

        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(started).toEqual(notes);
    });

    it("reads no more once stopped", async () => {
        reader.start();
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        reader.stop();
        await finish();
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(started).toEqual([notes[0]]);
    });

    it("reads nothing when stopped before it was idle", async () => {
        reader.start();

        reader.stop();
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(started).toEqual([]);
    });

    it("lists the notes when it starts, not when it is made", async () => {
        notes = notes.slice(2);
        reader.start();

        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(started).toEqual(notes);
    });
});
