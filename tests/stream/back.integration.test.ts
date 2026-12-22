import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { TFile } from "../mocks/obsidian";
import { actAsIos, dailyNotes, openStream, type OpenStream, type StreamSetup } from "./stream-fixture";

// `returnTo` sets the scroll once. The note window and its scroll anchor keep
// the place from there on, as the notes around it are drawn (D-289).
describe("Back to a place, on iOS", () => {
    const notes = dailyNotes(30);
    let open: OpenStream;

    beforeEach(() => {
        vi.useFakeTimers();
        actAsIos();
    });

    afterEach(() => open.close());

    /**
     * Returns to `offset` in `file`. Returns every different place its block
     * was shown at, from the first frame after the scroll.
     */
    async function goBack(file: TFile, offset: number, setup: Omit<StreamSetup, "notes">): Promise<number[]> {
        open = await openStream({ notes, ...setup });
        const shown = new Set<number>();
        open.layout.onPaint(() => {
            if (open.pane.scrollTop > 0) shown.add(open.topOf(file));
        });
        void open.stream.restorePlace({ path: file.path, offset });
        await vi.advanceTimersByTimeAsync(2_500);
        return [...shown];
    }

    it("keeps the place while Bases above it and in it fill in", async () => {
        const shapeOf = () => ({ text: 600, base: 400 });

        expect(await goBack(notes[20]!, -300, { shapeOf, remembered: () => 1000 })).toEqual([-300]);
    });

    it("keeps the place while notes above it are drawn shorter than their estimate", async () => {
        const shapeOf = () => ({ text: 700 });

        expect(await goBack(notes[20]!, -300, { shapeOf })).toEqual([-300]);
    });

    it("keeps the place while notes above it are drawn taller than their estimate", async () => {
        const shapeOf = (file: TFile) => (file === notes[20] ? { text: 1500 } : { text: 1500, base: 700 });

        expect(await goBack(notes[20]!, -300, { shapeOf })).toEqual([-300]);
    });

    it("reaches a place in the last note of a batch", async () => {
        const shapeOf = () => ({ text: 300 });

        expect(await goBack(notes[9]!, 0, { shapeOf, remembered: () => 300 })).toEqual([0]);
    });

    it("draws no note at the stream's top, and each note near the place once", async () => {
        await goBack(notes[20]!, -300, { shapeOf: () => ({ text: 600, base: 400 }), remembered: () => 1000 });

        expect(open.draws(notes[0]!)).toBe(0);
        expect([19, 20, 21].map((i) => open.draws(notes[i]!))).toEqual([1, 1, 1]);
    });
});
