import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { moment } from "../mocks/obsidian";
import { actAsIos, dailyNotes, openStream, type OpenStream } from "./stream-fixture";

describe("a jump to a note far down the stream, on iOS", () => {
    const notes = dailyNotes(30);
    const target = notes[25]!;
    let open: OpenStream;

    beforeEach(async () => {
        vi.useFakeTimers();
        actAsIos();
        open = await openStream({ notes, shapeOf: () => ({ text: 600, base: 400 }), remembered: () => 1000 });
        void open.stream.showDay(moment(target.basename, "YYYY-MM-DD", true));
        await vi.advanceTimersByTimeAsync(2_500);
    });

    afterEach(() => open.close());

    // As Back returns to a place (D-289).
    it("scrolls to the note before drawing any note", () => {
        expect(open.events[0]).toBe("scroll to 25000");
    });

    it("draws the note once", () => {
        expect(open.draws(target)).toBe(1);
    });

    it("draws none of the notes at the stream's top", () => {
        expect(open.draws(notes[0]!)).toBe(0);
    });
});

// The end of the note above is under the header, so it draws first. The note
// jumped to is the last one loaded: as it draws shorter than its estimate, the
// stream ends too soon to scroll to it, until the next notes load (D-301).
describe("a jump to a short note below a tall one, neither measured yet, on an iPhone", () => {
    const HEADER_PX = 114;
    const notes = dailyNotes(30);
    const target = notes[9]!;
    let open: OpenStream;

    beforeEach(async () => {
        vi.useFakeTimers();
        actAsIos();
        const tall = { text: 450, base: 2100 };
        open = await openStream({ notes, shapeOf: (file) => (file === notes[8] ? tall : { text: 280 }) });
        open.pane.style.setProperty("scroll-padding-top", `${HEADER_PX}px`);
        void open.stream.showDay(moment(target.basename, "YYYY-MM-DD", true));
        await vi.advanceTimersByTimeAsync(2_500);
    });

    afterEach(() => open.close());

    it("ends with the note just below the header", () => {
        expect(open.topOf(target)).toBe(HEADER_PX);
    });
});
