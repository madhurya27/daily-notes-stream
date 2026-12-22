import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
    isStreamPlace,
    keepInPlace,
    readPlace,
    readingLine,
    readingPathAt,
    scrollBlockTo,
    scrollIntoPlace,
} from "../../src/stream/scroll-position";
import { SETTLE_MS } from "../../src/stream/height-hold";
import { ViewTimers } from "../../src/stream/view-timers";
/**
 * An element at `rect`, with `scroll` as its scroll sizes, which jsdom does not
 * lay out.
 */
function makeEl(rect: { top: number; bottom: number }, scroll: Partial<Record<ScrollSize, number>> = {}): HTMLElement {
    const el = document.createElement("div");
    el.getBoundingClientRect = () =>
        ({ top: rect.top, bottom: rect.bottom, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
    for (const [key, value] of Object.entries(scroll)) Object.defineProperty(el, key, { value, writable: true });
    return el;
}

type ScrollSize = "scrollTop" | "scrollHeight" | "clientHeight";

/**
 * A pane at `rect` whose top `header` px are covered by a phone's floating
 * header, as its scroll padding says (D-249).
 */
function coveredPane(
    rect: { top: number; bottom: number },
    header: number,
    scroll: Partial<Record<ScrollSize, number>> = {}
): HTMLElement {
    const el = makeEl(rect, scroll);
    el.style.scrollPaddingTop = `${header}px`;
    return el;
}

describe("readPlace", () => {
    /**
     * A pane from `top` to 800, holding blocks at `rects`, and the empty
     * element that loads more after them.
     */
    function streamIn(top: number, ...rects: [path: string, top: number, bottom: number][]) {
        const pane = makeEl({ top, bottom: 800 });
        const stream = document.createElement("div");
        for (const [path, blockTop, bottom] of rects) {
            const block = stream.createDiv();
            block.dataset.sourcePath = path;
            block.getBoundingClientRect = () => ({ top: blockTop, bottom }) as DOMRect;
        }
        const last = rects.at(-1)?.[2] ?? 0;
        stream.createDiv().getBoundingClientRect = () => ({ top: last, bottom: last + 1 }) as DOMRect;
        return { pane, stream };
    }

    it("is the first note reaching into the pane, and how far above the pane's top it starts", () => {
        const { pane, stream } = streamIn(200, ["Notes/a.md", 0, 100], ["Notes/b.md", 100, 300]);

        expect(readPlace(stream, pane)).toEqual({ path: "Notes/b.md", offset: -100 });
    });

    it("is the first note when the stream starts inside the pane", () => {
        const { pane, stream } = streamIn(0, ["Notes/a.md", 10, 200], ["Notes/b.md", 200, 400]);

        expect(readPlace(stream, pane)).toEqual({ path: "Notes/a.md", offset: 10 });
    });

    it("is measured from below a header covering the pane's top", () => {
        const { stream } = streamIn(0, ["Notes/a.md", 0, 50], ["Notes/b.md", 50, 300]);

        expect(readPlace(stream, coveredPane({ top: 0, bottom: 800 }, 60))).toEqual({
            path: "Notes/b.md",
            offset: -10,
        });
    });

    it("is nowhere once the pane is past every note, or in an empty stream", () => {
        expect(readPlace(streamIn(500, ["Notes/a.md", 0, 100]).stream, makeEl({ top: 500, bottom: 800 }))).toBeNull();
        expect(readPlace(streamIn(0).stream, makeEl({ top: 0, bottom: 800 }))).toBeNull();
    });
});

describe("readingPathAt", () => {
    /**
     * A pane from 0 to 900, so its reading line is at 450, scrolled to
     * `scrollTop` of 5000, holding blocks at `rects`, and the empty element
     * that loads more after them. A block given a `titleTop` is drawn, with
     * its title there; one without is not drawn yet.
     */
    function streamOf(scrollTop: number, ...rects: [path: string, top: number, bottom: number, titleTop?: number][]) {
        const pane = makeEl({ top: 0, bottom: 900 }, { scrollTop, scrollHeight: 5000, clientHeight: 900 });
        const stream = document.createElement("div");
        for (const [path, blockTop, bottom, titleTop] of rects) {
            const block = stream.createDiv();
            block.dataset.sourcePath = path;
            block.getBoundingClientRect = () => ({ top: blockTop, bottom }) as DOMRect;
            if (titleTop === undefined) continue;
            block.createDiv({ cls: "daily-note-header" }).getBoundingClientRect = () =>
                ({ top: titleTop, bottom: titleTop + 40 }) as DOMRect;
        }
        const last = rects.at(-1)?.[2] ?? 0;
        stream.createDiv().getBoundingClientRect = () => ({ top: last, bottom: last + 1 }) as DOMRect;
        return { pane, stream };
    }

    const MIDDLE = 2000;
    const END = 5000 - 900;

    it("is the note crossing the pane's middle, though the note above fills the top third", () => {
        const { pane, stream } = streamOf(
            MIDDLE,
            ["Notes/a.md", -500, 440],
            ["Notes/b.md", 440, 800],
            ["Notes/c.md", 864, 1200]
        );

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is the note above while it still crosses the middle", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 460], ["Notes/b.md", 460, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/a.md");
    });

    it("is the note below when two notes split the pane exactly", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 450], ["Notes/b.md", 450, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is the note above while the middle is above the next note's title", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 430, 0], ["Notes/b.md", 430, 900, 470]);

        expect(readingPathAt(stream, pane)).toBe("Notes/a.md");
    });

    it("is the note below once the top of its title reaches the middle", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 430, 0], ["Notes/b.md", 430, 900, 450]);

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is the note above when the middle is in the gap above a note's title", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 420, 0], ["Notes/b.md", 484, 900, 500]);

        expect(readingPathAt(stream, pane)).toBe("Notes/a.md");
    });

    it("counts a note not drawn yet from its top, as it has no title", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -500, 420], ["Notes/b.md", 440, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is the first note at the top of the stream, though its title is below the pane's top", () => {
        const { pane, stream } = streamOf(0, ["Notes/today.md", 0, 120, 20], ["Notes/yesterday.md", 184, 900, 200]);

        expect(readingPathAt(stream, pane)).toBe("Notes/today.md");
    });

    it("measures the line from the pane's own top and height", () => {
        const { stream } = streamOf(MIDDLE, ["Notes/a.md", 0, 449], ["Notes/b.md", 449, 451], ["Notes/c.md", 451, 900]);
        const pane = makeEl({ top: 300, bottom: 600 }, { scrollTop: MIDDLE, scrollHeight: 5000, clientHeight: 300 });

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("puts the line in the middle of what a header covering the pane's top leaves", () => {
        const { stream } = streamOf(MIDDLE, ["Notes/a.md", 0, 490], ["Notes/b.md", 490, 510], ["Notes/c.md", 510, 900]);
        const pane = coveredPane({ top: 0, bottom: 900 }, 100, {
            scrollTop: MIDDLE,
            scrollHeight: 5000,
            clientHeight: 900,
        });

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is the first note at the top of the stream, however short", () => {
        const { pane, stream } = streamOf(0, ["Notes/today.md", 0, 120], ["Notes/yesterday.md", 184, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/today.md");
    });

    it("is the first note when the whole stream fits in the pane", () => {
        const { pane, stream } = streamOf(0, ["Notes/today.md", 0, 120], ["Notes/yesterday.md", 184, 400]);
        Object.assign(pane, { scrollHeight: 900 });

        expect(readingPathAt(stream, pane)).toBe("Notes/today.md");
    });

    it("is the last note at the end of the stream, though it never reaches the line", () => {
        const { pane, stream } = streamOf(END, ["Notes/b.md", -500, 700], ["Notes/oldest.md", 764, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/oldest.md");
    });

    it("counts a scroll that stops a pixel short as the end, as scrolling stops on fractions", () => {
        const { pane, stream } = streamOf(END - 1, ["Notes/b.md", -500, 700], ["Notes/oldest.md", 764, 900]);

        expect(readingPathAt(stream, pane)).toBe("Notes/oldest.md");
    });

    it("is the last note when the line is past every note", () => {
        const { pane, stream } = streamOf(MIDDLE, ["Notes/a.md", -100, 100], ["Notes/b.md", 100, 250]);

        expect(readingPathAt(stream, pane)).toBe("Notes/b.md");
    });

    it("is nothing in an empty stream, or before the stream has its loader", () => {
        const { pane, stream } = streamOf(0);

        expect(readingPathAt(stream, pane)).toBeNull();
        expect(readingPathAt(document.createElement("div"), pane)).toBeNull();
    });
});

describe("readingLine", () => {
    it("is the middle of what shows of the pane", () => {
        expect(readingLine(coveredPane({ top: 300, bottom: 900 }, 100, { scrollTop: 2000 }))).toBe(650);
    });

    it("is the top of what shows of the pane at the stream's top", () => {
        expect(readingLine(coveredPane({ top: 300, bottom: 900 }, 100, { scrollTop: 0 }))).toBe(400);
    });
});

describe("isStreamPlace", () => {
    it("is a note's path and its offset, and nothing else", () => {
        expect(isStreamPlace({ path: "a.md", offset: 0 })).toBe(true);
        expect(isStreamPlace(null)).toBe(false);
        expect(isStreamPlace("a.md")).toBe(false);
        expect(isStreamPlace({ path: "a.md" })).toBe(false);
    });
});

describe("scrollBlockTo", () => {
    it("measures the block from the pane's top, wherever the pane sits", () => {
        const scrollEl = makeEl({ top: 100, bottom: 600 }, { scrollTop: 200 });

        scrollBlockTo(makeEl({ top: 180, bottom: 400 }), 50, scrollEl);

        expect(scrollEl.scrollTop).toBe(230);
    });

    it("measures the block from below a header covering the pane's top", () => {
        const scrollEl = coveredPane({ top: 0, bottom: 600 }, 60, { scrollTop: 200 });

        scrollBlockTo(makeEl({ top: 80, bottom: 400 }), 0, scrollEl);

        expect(scrollEl.scrollTop).toBe(220);
    });

    it("scrolls by however far the block moved from the offset", () => {
        const scrollEl = makeEl({ top: 0, bottom: 500 }, { scrollTop: 200 });

        scrollBlockTo(makeEl({ top: 80, bottom: 300 }), 50, scrollEl);

        expect(scrollEl.scrollTop).toBe(230);
    });
});

describe("scrollIntoPlace", () => {
    /** A pane 800px tall at the window's top, scrolled to 0. */
    const freshPane = () => makeEl({ top: 0, bottom: 800 }, { scrollTop: 0 });

    /**
     * A layout whose number of changes follows `counts`, read twice per try.
     */
    function layoutCounting(counts: number[] = [0]) {
        let read = 0;
        return {
            layoutChanges: () => counts[Math.min(read++, counts.length - 1)]!,
            drain: vi.fn().mockResolvedValue(undefined),
            moveScroll: vi.fn((move: () => void) => move()),
            streamScrolled: vi.fn(),
            onLayoutMoved: vi.fn(() => () => {}),
        };
    }

    /**
     * A match 20px tall. After each try's renders, its center is the next of
     * `centers`, then stays at the last.
     */
    function matchMoving(centers: number[], layout: ReturnType<typeof layoutCounting>): Range {
        const range = document.createRange();
        range.getBoundingClientRect = () => {
            const tries = Math.max(layout.drain.mock.calls.length - 1, 0);
            const center = centers[Math.min(tries, centers.length - 1)]!;
            return { top: center - 10, bottom: center + 10 } as DOMRect;
        };
        return range;
    }

    it("stops after one try when the match lands centered on a quiet stream", async () => {
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([400], layout), freshPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledOnce();
        expect(layout.drain).toHaveBeenCalledOnce();
    });

    it("waits two frames for the observers after each scroll", async () => {
        const frame = vi.spyOn(window, "requestAnimationFrame");
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([400], layout), freshPane(), layout);

        expect(frame).toHaveBeenCalledTimes(2);
        frame.mockRestore();
    });

    it("counts a match within two pixels of the center as arrived", async () => {
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([402], layout), freshPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledOnce();
    });

    it("centers it on a pane lower in the window", async () => {
        const lower = makeEl({ top: 100, bottom: 900 }, { scrollTop: 0 });
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([500], layout), lower, layout);

        expect(layout.moveScroll).toHaveBeenCalledOnce();
    });

    it("centers it on what a header covering the pane's top leaves", async () => {
        const covered = coveredPane({ top: 0, bottom: 800 }, 100, { scrollTop: 0 });
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([450], layout), covered, layout);

        expect(layout.moveScroll).toHaveBeenCalledOnce();
    });

    it("centers a match on the pane, however tall the element holding it", async () => {
        const scrolled = makeEl({ top: 100, bottom: 900 }, { scrollTop: 0 });
        const range = document.createRange();
        range.getBoundingClientRect = () =>
            ({ top: 1390 - scrolled.scrollTop, bottom: 1410 - scrolled.scrollTop }) as DOMRect;

        await scrollIntoPlace(range, scrolled, layoutCounting());

        expect(scrolled.scrollTop).toBe(900);
    });

    it("centers it again while renders above it keep pushing it down", async () => {
        // Each render above it moves the match. The third try centers it.
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([1300, 480, 401], layout), freshPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledTimes(3);
    });

    // A shifted stream draws the match away from where the scroll puts it, and
    // the scroll anchor keeps the place it read before, in the note the reader
    // left. Each scroll goes through the stream, which moves what it owes into
    // the scroll first and reads its place after (D-180).
    it("sets each scroll through the stream, before anything renders", async () => {
        const layout = layoutCounting();
        let inside = false;
        layout.moveScroll.mockImplementation((move) => {
            inside = true;
            move();
            inside = false;
        });
        const pane = makeEl({ top: 0, bottom: 800 });
        let scrollTop = 0;
        const scrolledInside: boolean[] = [];
        Object.defineProperty(pane, "scrollTop", {
            get: () => scrollTop,
            set: (value: number) => {
                scrolledInside.push(inside);
                scrollTop = value;
            },
        });

        await scrollIntoPlace(matchMoving([1300, 480, 401], layout), pane, layout);

        expect(scrolledInside).toEqual([true, true, true]);
        const scrolls = layout.moveScroll.mock.invocationCallOrder;
        const drains = layout.drain.mock.invocationCallOrder;
        for (let pass = 0; pass < 3; pass++) expect(scrolls[pass]).toBeLessThan(drains[pass]!);
    });

    // Renders landed during the first try, so the second may find it pushed.
    it("tries again after renders landed during a try, though centered", async () => {
        const layout = layoutCounting([0, 1, 1, 1]);

        await scrollIntoPlace(matchMoving([400], layout), freshPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledTimes(2);
    });

    it("gives up rather than chase a match that never arrives", async () => {
        // Scrolled on every try, and pushed away again on every try.
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([1300], layout), freshPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledTimes(8); // MAX_SCROLL_PASSES
    });

    it("scrolls no more once told to stop", async () => {
        const layout = layoutCounting();
        let tries = 0;

        await scrollIntoPlace(matchMoving([1300], layout), freshPane(), layout, () => tries++ > 0);

        expect(layout.moveScroll).toHaveBeenCalledOnce();
    });

    it("scrolls nothing when told to stop before it starts", async () => {
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([1300], layout), freshPane(), layout, () => true);

        expect(layout.moveScroll).not.toHaveBeenCalled();
    });

    /** A pane already scrolled as far as it goes, so a scroll moves nothing. */
    function stuckPane(): HTMLElement {
        const pane = makeEl({ top: 0, bottom: 800 });
        Object.defineProperty(pane, "scrollTop", { get: () => 0, set: () => {} });
        return pane;
    }

    // A match in a note too short to reach the middle of a tall pane. The
    // scroll moves nothing, so no observer has anything new to report.
    it("stops once a scroll moves nothing on a quiet stream", async () => {
        const layout = layoutCounting();

        await scrollIntoPlace(matchMoving([500], layout), stuckPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledTimes(2);
    });

    it("keeps waiting on a stuck scroll while renders are still landing", async () => {
        // A render finishes between the first two tries, and the third sees
        // none.
        const layout = layoutCounting([0, 1, 2, 2, 2, 2]);

        await scrollIntoPlace(matchMoving([500], layout), stuckPane(), layout);

        expect(layout.moveScroll).toHaveBeenCalledTimes(3);
    });
});

describe("keepInPlace", () => {
    class FakeResizeObserver {
        static last: FakeResizeObserver;
        disconnected = false;
        readonly observed = new Set<Element>();
        constructor(readonly callback: () => void) {
            FakeResizeObserver.last = this;
        }
        observe(el: Element) {
            this.observed.add(el);
        }
        disconnect() {
            this.disconnected = true;
            this.observed.clear();
        }
    }
    // A real observer only reports what it observes, and nothing once it is
    // disconnected.
    const resized = (el: Element) => FakeResizeObserver.last.observed.has(el) && FakeResizeObserver.last.callback();

    const pane = document.createElement("div");
    pane.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
    const stream = document.createElement("div");
    pane.appendChild(stream);
    document.body.appendChild(pane);

    const listeners = new Set<() => void>();
    const layout = {
        streamScrolled: vi.fn(),
        onLayoutMoved: (listener: () => void) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
    };
    /** A note in the stream changed height. */
    const moved = () => listeners.forEach((listener) => listener());

    /**
     * A match 20px tall in the text of `holder`, centered at `center.at`, which
     * a test can move.
     */
    function match(center: { at: number }, holder: HTMLElement = stream.createSpan()): Range {
        const range = document.createRange();
        range.selectNodeContents(holder.appendChild(document.createTextNode("Wombat")));
        range.getBoundingClientRect = () => ({ top: center.at - 10, bottom: center.at + 10 }) as DOMRect;
        return range;
    }

    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        layout.streamScrolled.mockClear();
        listeners.clear();
        pane.scrollTop = 0;
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    // A Base above the match fills in after the match was centered.
    it("centers it again when a note above it grows", () => {
        const center = { at: 400 };
        keepInPlace(match(center), pane, stream, new ViewTimers(), layout);

        center.at = 6400;
        moved();

        expect(pane.scrollTop).toBe(6000);
    });

    // The reader did not move the pane, so a note drawn next is still held.
    it("says the scroll is the stream's, not the reader's", () => {
        const center = { at: 400 };
        keepInPlace(match(center), pane, stream, new ViewTimers(), layout);

        center.at = 6400;
        moved();

        expect(layout.streamScrolled).toHaveBeenCalledOnce();
    });

    it("says nothing when it did not scroll", () => {
        keepInPlace(match({ at: 400 }), pane, stream, new ViewTimers(), layout);

        moved();

        expect(layout.streamScrolled).not.toHaveBeenCalled();
    });

    // A note with a remembered height is held at its full height. A Base
    // filling in inside it moves the match, but changes the size of nothing
    // outside the note.
    it("centers it again when a Base above it in its note fills in", () => {
        const center = { at: 400 };
        const block = stream.createDiv({ cls: "daily-note-block" });
        const section = block.createDiv();
        const base = section.createDiv();
        const heading = section.createDiv().createEl("h3");
        keepInPlace(match(center, heading), pane, stream, new ViewTimers(), layout);

        center.at = 1300;
        resized(base);

        expect(pane.scrollTop).toBe(900);
    });

    it("centers a range again, watching what lies above its text", () => {
        const center = { at: 400 };
        const block = stream.createDiv({ cls: "daily-note-block" });
        const base = block.createDiv();
        const text = block.createEl("pre").appendChild(document.createTextNode("Wombat"));
        const range = document.createRange();
        range.selectNodeContents(text);
        range.getBoundingClientRect = () => ({ top: center.at - 10, bottom: center.at + 10 }) as DOMRect;
        pane.scrollTop = 0;
        keepInPlace(range, pane, stream, new ViewTimers(), layout);

        center.at = 1300;
        resized(base);

        expect(pane.scrollTop).toBe(900);
        expect([...FakeResizeObserver.last.observed]).toEqual([base]);
    });

    it("leaves it alone while it is still in place", () => {
        keepInPlace(match({ at: 401 }), pane, stream, new ViewTimers(), layout);

        moved();

        expect(pane.scrollTop).toBe(0);
    });

    it("leaves it alone within two pixels of its place", () => {
        keepInPlace(match({ at: 402 }), pane, stream, new ViewTimers(), layout);

        moved();

        expect(pane.scrollTop).toBe(0);
    });

    // A note re-pinned in a round of reports resizes the stream too late for
    // it, which WebKit logs as an error (D-297).
    it("watches what lies above it in its note, and not the stream", () => {
        const block = stream.createDiv({ cls: "daily-note-block" });
        const section = block.createDiv();
        const base = section.createDiv();
        const heading = section.createDiv().createEl("h3");

        keepInPlace(match({ at: 400 }, heading), pane, stream, new ViewTimers(), layout);

        expect([...FakeResizeObserver.last.observed]).toEqual([base]);
    });

    it("lets go once the stream is still", () => {
        keepInPlace(match({ at: 400 }), pane, stream, new ViewTimers(), layout);

        vi.advanceTimersByTime(SETTLE_MS);

        expect(FakeResizeObserver.last.disconnected).toBe(true);
        expect(listeners.size).toBe(0);
    });

    it("keeps holding while notes keep changing height", () => {
        keepInPlace(match({ at: 400 }), pane, stream, new ViewTimers(), layout);

        vi.advanceTimersByTime(SETTLE_MS - 1);
        moved();
        vi.advanceTimersByTime(SETTLE_MS - 1);

        expect(FakeResizeObserver.last.disconnected).toBe(false);
    });

    it("lets go when stopped", () => {
        const stop = keepInPlace(match({ at: 400 }), pane, stream, new ViewTimers(), layout);

        stop();

        expect(FakeResizeObserver.last.disconnected).toBe(true);
        expect(listeners.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("lets go of a match no longer in the stream", () => {
        const center = { at: 400 };
        const holder = stream.createSpan();
        keepInPlace(match(center, holder), pane, stream, new ViewTimers(), layout);

        holder.remove();
        center.at = 6400;
        moved();

        expect(pane.scrollTop).toBe(0);
        expect(FakeResizeObserver.last.disconnected).toBe(true);
        expect(listeners.size).toBe(0);
    });
});
