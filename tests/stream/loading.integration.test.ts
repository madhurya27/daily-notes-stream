import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { dailyNotes, openStream, type OpenStream } from "./stream-fixture";
import { FRAME_MS, PANE_PX } from "./fake-layout";

// The loader adds empty blocks as the reader nears the stream's end (D-229),
// and the note window draws them before they come on screen.
describe("loading as the reader scrolls down", () => {
    const notes = dailyNotes(60);
    const NOTE_PX = 400;
    /** How far a fast scroll moves in a frame. */
    const STEP_PX = 100;
    let open: OpenStream;

    beforeEach(async () => {
        vi.useFakeTimers();
        open = await openStream({ notes, shapeOf: () => ({ text: NOTE_PX }), remembered: () => NOTE_PX });
        await vi.advanceTimersByTimeAsync(500);
    });

    afterEach(() => open.close());

    async function scrollDown(px: number): Promise<void> {
        for (let moved = 0; moved < px; moved += STEP_PX) {
            open.pane.scrollTop += STEP_PX;
            await vi.advanceTimersByTimeAsync(FRAME_MS);
        }
    }

    const loaded = () => open.pane.querySelectorAll(".daily-note-block").length;

    it("loads the next batch once the end is three panes away, and not before", async () => {
        const batches = loaded();
        const end = batches * NOTE_PX;
        const threePanesAway = end - 4 * PANE_PX;

        await scrollDown(threePanesAway - STEP_PX);
        expect(loaded()).toBe(batches);

        await scrollDown(3 * STEP_PX);
        expect(loaded()).toBe(batches + 10);
    });

    it("shows only drawn notes on the way to the end, each drawn once", async () => {
        const blank = new Set<string>();
        open.layout.onPaint(() => {
            for (const block of open.pane.querySelectorAll<HTMLElement>(".daily-note-block")) {
                const { top, bottom } = block.getBoundingClientRect();
                if (bottom > 0 && top < PANE_PX && !block.querySelector("p")) blank.add(block.dataset.sourcePath!);
            }
        });

        await scrollDown(notes.length * NOTE_PX);

        expect(open.pane.scrollTop).toBe(notes.length * NOTE_PX - PANE_PX);
        expect([...blank]).toEqual([]);
        expect(notes.map((note) => open.draws(note))).toEqual(notes.map(() => 1));
    });
});
