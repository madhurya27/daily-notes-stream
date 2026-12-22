import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Component, Platform, TFile, moment } from "../mocks/obsidian";
import { NoteStream } from "../../src/stream/note-stream";
import type { NoteRenderer } from "../../src/render/note-renderer";
import { DailyNoteService, type NoteFilter } from "../../src/notes/daily-note-service";
import { ParsedDates } from "../../src/notes/parsed-dates";
import { __mockSettings, __setMockSettings } from "../mocks/daily-notes";
import { NoteHeights } from "../../src/stream/note-heights";
import { ViewTimers } from "../../src/stream/view-timers";
import { FarRuns } from "../../src/render/far-runs";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";

// The stream and its note window together, with only Obsidian, the renderer
// and the layout faked. jsdom has no layout, so the test reports what the
// observers would see.

/** How long the fake Base takes to fill in, as 7 Bases took on an iPad. */
const BASE_FILLS_MS = 300;

/** The pane's height. */
const PANE_PX = 800;

/**
 * Stands in for the browser's IntersectionObserver: each frame it measures
 * every observed element against the pane, grown by the observer's margin, and
 * reports only the elements whose answer changed.
 */
class LayoutObserver {
    static all: LayoutObserver[] = [];
    private readonly seen = new Map<Element, boolean>();
    private readonly margin: number;

    constructor(
        private readonly report: IntersectionObserverCallback,
        init?: IntersectionObserverInit
    ) {
        this.margin = parseFloat(init?.rootMargin ?? "0");
        LayoutObserver.all.push(this);
    }

    observe(el: Element): void {
        this.seen.set(el, undefined as unknown as boolean);
    }

    unobserve(el: Element): void {
        this.seen.delete(el);
    }

    disconnect(): void {
        this.seen.clear();
    }

    /** What one frame's layout would report. */
    deliver(): void {
        const entries: IntersectionObserverEntry[] = [];
        for (const [el, was] of this.seen) {
            const { top, bottom } = el.getBoundingClientRect();
            const isIntersecting = bottom > -this.margin && top < PANE_PX + this.margin;
            if (isIntersecting === was) continue;
            this.seen.set(el, isIntersecting);
            entries.push({ target: el, isIntersecting } as IntersectionObserverEntry);
        }
        if (entries.length > 0) this.report(entries, this as unknown as IntersectionObserver);
    }
}

/**
 * Stands in for the browser's ResizeObserver, where nothing changes size: it
 * reports each element once, in the frame after it starts watching it.
 */
class FirstReportObserver {
    static all: FirstReportObserver[] = [];
    private readonly unreported = new Set<Element>();

    constructor(private readonly report: ResizeObserverCallback) {
        FirstReportObserver.all.push(this);
    }

    observe(el: Element): void {
        this.unreported.add(el);
    }

    unobserve(el: Element): void {
        this.unreported.delete(el);
    }

    disconnect(): void {
        this.unreported.clear();
    }

    /** What one frame's layout would report. */
    deliver(): void {
        const entries = Array.from(this.unreported, (target) => ({ target }) as ResizeObserverEntry);
        this.unreported.clear();
        if (entries.length > 0) this.report(entries, this);
    }
}

function stubObservers(): void {
    LayoutObserver.all = [];
    FirstReportObserver.all = [];
    vi.stubGlobal("IntersectionObserver", LayoutObserver);
    vi.stubGlobal("ResizeObserver", FirstReportObserver);
    // A frame every 16ms. A browser reports sizes before what is on screen.
    setInterval(() => [...FirstReportObserver.all, ...LayoutObserver.all].forEach((o) => o.deliver()), 16);
}

/**
 * Lays each note out 1,000px below the one before, in a pane scrolled
 * `scrollTop()` down, and draws it with one Base that fills in after
 * `BASE_FILLS_MS`. Records each draw in `events`.
 */
function makeRenderer(events: string[], scrollTop: () => number) {
    let blocks = 0;
    return {
        createBlock: vi.fn((file: TFile) => {
            const block = document.createElement("div");
            block.addClass("daily-note-block");
            block.dataset.sourcePath = file.path;
            const start = 1000 * blocks++;
            block.getBoundingClientRect = () => {
                const top = start - scrollTop();
                return { top, bottom: top + 1000 } as DOMRect;
            };
            return block;
        }),
        renderInto: vi.fn(async (block: HTMLElement) => {
            events.push(`draw ${block.dataset.sourcePath}`);
            const loading = block.createDiv({ cls: BASE_SLOT_CLASS }).createDiv({ cls: "is-loading" });
            setTimeout(() => loading.removeClass("is-loading"), BASE_FILLS_MS);
            return { component: new Component(), footer: Promise.resolve() };
        }),
        discard: vi.fn(),
        update: vi.fn(async () => false),
        runsOf: vi.fn(() => []),
        isLong: vi.fn(() => false),
        farRuns: new FarRuns(() => null),
        onBaseLayout: vi.fn(),
        holdWhileScrolling: vi.fn(),
    };
}

describe("a jump to a note far down the stream, on iOS", () => {
    const notes = Array.from(
        { length: 30 },
        (_, i) => new TFile(`Notes/${moment("2025-03-01").subtract(i, "days").format("YYYY-MM-DD")}.md`)
    );
    const target = notes[25]!;
    let stream: NoteStream;
    let renderer: ReturnType<typeof makeRenderer>;
    let events: string[];

    beforeEach(async () => {
        vi.useFakeTimers();
        Platform.isIosApp = true;
        Platform.isMobile = true;
        stubObservers();
        __setMockSettings({ format: "YYYY-MM-DD", folder: "Notes" });
        const filter: NoteFilter = {
            prepare: () => Promise.resolve(),
            check: () => Promise.resolve(),
            recheck: () => Promise.resolve(),
            isHidden: () => false,
            signature: () => "",
        };
        const service = new DailyNoteService(() => notes, __mockSettings, new ParsedDates(), filter);
        await service.initialize();
        events = [];
        let scrollTop = 0;
        renderer = makeRenderer(events, () => scrollTop);
        stream = new NoteStream(
            service,
            renderer as unknown as NoteRenderer,
            { notes: new NoteHeights() },
            new ViewTimers()
        );
        const pane = document.createElement("div");
        pane.getBoundingClientRect = () => ({ top: 0, bottom: PANE_PX }) as DOMRect;
        Object.defineProperties(pane, {
            clientHeight: { value: PANE_PX },
            scrollHeight: { value: 100_000 },
            scrollTop: {
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = value;
                    events.push(`scroll to ${value}`);
                },
            },
        });
        // As a browser does, it scrolls the pane so the block's top is at the
        // pane's top.
        HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
            pane.scrollTop += this.getBoundingClientRect().top;
        };
        document.body.append(pane);
        stream.open(pane, pane.createDiv());
    });

    afterEach(() => {
        vi.clearAllTimers();
        stream.close();
        document.body.empty();
        Platform.isIosApp = false;
        Platform.isMobile = false;
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    async function jumpToTarget(): Promise<void> {
        const jump = stream.showDay(moment(target.basename, "YYYY-MM-DD", true));
        await vi.advanceTimersByTimeAsync(5_000);
        await jump;
    }

    // As Back returns to a place (D-289).
    it("scrolls to the note before drawing any note", async () => {
        await jumpToTarget();

        const scroll = events.indexOf("scroll to 25000");
        expect(scroll).toBeGreaterThanOrEqual(0);
        expect(events.slice(0, scroll).filter((e) => e.startsWith("draw"))).toEqual([]);
    });

    it("draws the note once", async () => {
        await jumpToTarget();

        expect(events.filter((e) => e === `draw ${target.path}`)).toHaveLength(1);
    });

    it("draws none of the notes at the stream's top", async () => {
        await jumpToTarget();

        expect(events).not.toContain(`draw ${notes[0]!.path}`);
    });
});
