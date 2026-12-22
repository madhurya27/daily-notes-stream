import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SearchHighlighter } from "../../src/render/search-highlights";
import { BASES_LOAD_LIMIT_MS } from "../../src/render/bases/bases-loaded";
import { StreamSearch } from "../../src/stream/stream-search";
import { actAsIos, BASE_FILLS_MS, dailyNotes, openStream, type OpenStream } from "./stream-fixture";
import { PANE_PX } from "./fake-layout";

// Only a search step draws its note, with its Bases, before it scrolls: it
// needs the drawn text to find its match (D-082).
describe("a search step to a note far down the stream, on iOS", () => {
    const notes = dailyNotes(30);
    const target = notes[25]!;
    let open: OpenStream;
    let search: StreamSearch;
    let status: string;
    /** How long the match's own Base, above the match, takes to fill in. */
    let fillsMs: number;
    /** How tall the other notes' Bases fill in. */
    let othersPx: number;

    beforeEach(async () => {
        vi.useFakeTimers();
        actAsIos();
        fillsMs = BASE_FILLS_MS;
        othersPx = 400;
        const highlighter = new SearchHighlighter();
        open = await openStream({
            notes,
            shapeOf: (file) => ({ text: 600, ...(file === target ? { base: 400, fillsMs } : { base: othersPx }) }),
            remembered: () => 1000,
            highlighter,
        });
        search = new StreamSearch(
            {
                notes: () => notes,
                read: (file) => Promise.resolve(`Text of ${file.basename}`),
            },
            open.stream,
            highlighter,
            { folds: () => false, unfold: () => {} },
            (text) => (status = text)
        );
        await vi.advanceTimersByTimeAsync(1_000);
        void search.search(target.basename);
    });

    afterEach(() => open.close());

    /** How far the match's middle is from the pane's. */
    function offCenter(): number {
        const { top, bottom } = open.stream.blockOf(target)!.querySelector("p")!.getBoundingClientRect();
        return (top + bottom - PANE_PX) / 2;
    }

    // Far from the pane, it would be unloaded while its Bases fill in (D-296).
    it("draws the note once", async () => {
        void search.next();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(open.draws(target)).toBe(1);
    });

    // The step stops waiting for a Base after `BASES_LOAD_LIMIT_MS`.
    it.each([
        ["the Bases around it fill in", BASE_FILLS_MS, 400],
        ["the notes around it grow past the heights remembered", BASE_FILLS_MS, 700],
        ["a slow Base above it fills in", BASES_LOAD_LIMIT_MS + 200, 400],
    ])("keeps the match centered in every frame while %s", async (_, ms, px) => {
        fillsMs = ms;
        othersPx = px;
        const seen = new Set<number>();
        open.layout.onPaint(() => {
            if (open.pane.scrollTop > 0) seen.add(offCenter());
        });

        void search.next();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(status).toBe("1 / 1");
        expect([...seen]).toEqual([0]);
    });

    // Watching the stream for that, a note re-pinned in a round of resize
    // reports resized it too late for the round, which WebKit logs as an error
    // (D-297).
    it("resizes nothing too late for its frame as the notes around the match grow", async () => {
        othersPx = 700;

        void search.next();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(open.stream.blockOf(notes[24]!)!.getBoundingClientRect().height).toBe(1300);
        expect(open.layout.lateFrames).toBe(0);
    });
});
