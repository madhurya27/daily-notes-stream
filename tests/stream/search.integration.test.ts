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

    beforeEach(async () => {
        vi.useFakeTimers();
        actAsIos();
        fillsMs = BASE_FILLS_MS;
        const highlighter = new SearchHighlighter();
        open = await openStream({
            notes,
            shapeOf: (file) => ({ text: 600, base: 400, ...(file === target && { fillsMs }) }),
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

    // A known bug, in docs/TODO.md: far from the pane, the note is unloaded
    // while its Bases fill in, then drawn again.
    it.fails("draws the note once", async () => {
        void search.next();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(open.draws(target)).toBe(1);
    });

    // The step stops waiting for a Base after `BASES_LOAD_LIMIT_MS`.
    it.each([
        ["the Bases around it fill in", BASE_FILLS_MS],
        ["a slow Base above it fills in", BASES_LOAD_LIMIT_MS + 200],
    ])("keeps the match centered in every frame while %s", async (_, ms) => {
        fillsMs = ms;
        const seen = new Set<number>();
        open.layout.onPaint(() => {
            if (open.pane.scrollTop > 0) seen.add(offCenter());
        });

        void search.next();
        await vi.advanceTimersByTimeAsync(3_000);

        expect(status).toBe("1 / 1");
        expect([...seen]).toEqual([0]);
    });
});
