import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { TFile } from "../mocks/obsidian";
import { actAsIos, dailyNotes, noteOn, openStream, type NoteShape, type OpenStream } from "./stream-fixture";

// A change to the vault goes through the stream to the note window, which keeps
// the reader's place through its scroll anchor.
describe("a vault change above the reader, on iOS", () => {
    const notes = dailyNotes(30);
    const above = notes[4]!;
    const read = notes[5]!;
    let shapes: Map<TFile, NoteShape>;
    let open: OpenStream;
    /** Every different place the note being read is shown at. */
    let places: Set<number>;

    beforeEach(async () => {
        vi.useFakeTimers();
        actAsIos();
        shapes = new Map();
        const shapeOf = (file: TFile) => shapes.get(file) ?? { text: 1000 };
        open = await openStream({ notes, shapeOf, remembered: () => 1000 });
        await vi.advanceTimersByTimeAsync(500);
        // The reader scrolls 300 px into the note.
        open.pane.scrollTop = 5_300;
        await vi.advanceTimersByTimeAsync(1_000);
        places = new Set();
        open.layout.onPaint(() => places.add(open.topOf(read)));
    });

    afterEach(() => open.close());

    const settle = () => vi.advanceTimersByTimeAsync(3_000);

    it("keeps the place when a note is added", async () => {
        const added = noteOn("2025-03-02");

        open.stream.onFileCreate(added);
        await settle();

        expect(open.stream.blockOf(added)).not.toBeNull();
        expect([...places]).toEqual([-300]);
    });

    it("returns to the place after a drawn note is deleted", async () => {
        open.stream.onFileDelete(above);
        await settle();

        expect(open.stream.blockOf(above)).toBeNull();
        expect(open.topOf(read)).toBe(-300);
    });

    // A known bug, in docs/TODO.md: nothing tells the anchor, so the text is
    // off by the note's height until another note is drawn.
    it.fails("keeps the place in every frame when a drawn note is deleted", async () => {
        open.stream.onFileDelete(above);
        await settle();

        expect([...places]).toEqual([-300]);
    });

    it.each([
        ["taller", { text: 1200, base: 400 }, 1600],
        ["shorter", { text: 300 }, 300],
    ])("keeps the place when a drawn note is saved %s, and draws it again once", async (_, shape, height) => {
        shapes.set(above, shape);

        open.stream.onFileModify(above);
        await settle();

        expect(open.stream.blockOf(above)!.getBoundingClientRect().height).toBe(height);
        expect([...places]).toEqual([-300]);
        expect(open.draws(above)).toBe(2);
    });

    it("draws a note saved several times in a row again once", async () => {
        for (let save = 0; save < 3; save++) {
            open.stream.onFileModify(above);
            await vi.advanceTimersByTimeAsync(100);
        }
        await settle();

        expect(open.draws(above)).toBe(2);
    });
});
