import { vi } from "vitest";
import { Component, Platform, TFile, moment } from "../mocks/obsidian";
import { NoteStream } from "../../src/stream/note-stream";
import type { NoteRenderer } from "../../src/render/note-renderer";
import { DailyNoteService } from "../../src/notes/daily-note-service";
import { NoteHeights } from "../../src/stream/note-heights";
import { layoutOf } from "../../src/stream/layout-memory";
import { ViewTimers } from "../../src/stream/view-timers";
import { FarRuns } from "../../src/render/far-runs";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";
import { BASE_RESIZED } from "../../src/render/bases/note-bases";
import type { SearchHighlighter } from "../../src/render/search-highlights";
import { __mockSettings, __setMockSettings } from "../mocks/daily-notes";
import { FakeLayout, setHeight } from "./fake-layout";

// The stream with its real note window, loader and notes, for the integration
// tests (D-291). Only Obsidian, the renderer and the layout are fakes.

/** How long a fake Base takes to fill in, as 7 Bases took on an iPad. */
export const BASE_FILLS_MS = 300;

/** What the fake renderer draws a note as: a Base, then text. */
export interface NoteShape {
    text: number;
    /** The Base's height once filled in. It is empty until then. */
    base?: number;
    /** How long the Base takes to fill in, if not `BASE_FILLS_MS`. */
    fillsMs?: number;
}

/** `count` daily notes, a day apart, newest first. */
export function dailyNotes(count: number, newest = "2025-03-01"): TFile[] {
    return Array.from({ length: count }, (_, i) => noteOn(moment(newest).subtract(i, "days").format("YYYY-MM-DD")));
}

export function noteOn(day: string): TFile {
    return new TFile(`Notes/${day}.md`);
}

export interface StreamSetup {
    /** The vault's daily notes, newest first. */
    notes: TFile[];
    /** What the fake renderer draws each note as. */
    shapeOf?: (file: TFile) => NoteShape;
    /** The height each note is remembered at, if any. */
    remembered?: (file: TFile) => number;
    /** Draws the notes instead of the fake renderer. */
    renderer?: NoteRenderer;
    /** Marks a search's matches in each note drawn. */
    highlighter?: SearchHighlighter;
}

/** Runs as the iOS app, where the stream keeps the reader's place itself. */
export function actAsIos(): void {
    Platform.isIosApp = true;
    Platform.isMobile = true;
}

/** Opens a stream on fake timers. `close` it after the test. */
export async function openStream({
    notes,
    shapeOf = () => ({ text: 1000 }),
    remembered,
    renderer,
    highlighter,
}: StreamSetup) {
    __setMockSettings({ format: "YYYY-MM-DD", folder: "Notes" });
    const service = new DailyNoteService(() => notes, __mockSettings);
    await service.initialize();

    /** Each draw and each scroll set, in order. */
    const events: string[] = [];
    const pane = document.body.createDiv();
    const layout = new FakeLayout(pane, (scrollTop) => events.push(`scroll to ${scrollTop}`));
    const container = pane.createDiv();

    const heights = new NoteHeights();
    if (remembered) for (const file of notes) heights.keep(layoutOf(container), file.path, remembered(file));
    const timers = new ViewTimers();
    const drawing = renderer ?? (fakeRenderer(events, shapeOf, highlighter) as unknown as NoteRenderer);
    const stream = new NoteStream(service, drawing, { notes: heights }, timers);
    // As the view passes them on.
    pane.addEventListener("scroll", () => stream.onScroll());
    pane.addEventListener(BASE_RESIZED, (evt) => stream.window.onBaseResized(evt.target));
    stream.open(pane, container);

    return {
        stream,
        layout,
        pane,
        events,
        /** How often `file` was drawn. */
        draws: (file: TFile) => events.filter((event) => event === `draw ${file.path}`).length,
        /** Where `file`'s block starts in the pane. */
        topOf: (file: TFile) => stream.blockOf(file)!.getBoundingClientRect().top,
        close: () => {
            vi.clearAllTimers();
            stream.close();
            timers.cancelAll();
            document.body.empty();
            layout.restore();
            Platform.isIosApp = false;
            Platform.isMobile = false;
            vi.useRealTimers();
        },
    };
}

export type OpenStream = Awaited<ReturnType<typeof openStream>>;

/** Draws each note as `shapeOf` says, and records each draw in `events`. */
function fakeRenderer(events: string[], shapeOf: (file: TFile) => NoteShape, highlighter?: SearchHighlighter) {
    return {
        createBlock: (file: TFile) => {
            const block = createDiv({ cls: "daily-note-block" });
            block.dataset.sourcePath = file.path;
            return block;
        },
        renderInto: vi.fn((block: HTMLElement, file: TFile) => {
            events.push(`draw ${file.path}`);
            const { text, base, fillsMs = BASE_FILLS_MS } = shapeOf(file);
            const content = block.createDiv({ cls: "daily-note-content" });
            if (base !== undefined) {
                const drawn = content.createDiv({ cls: BASE_SLOT_CLASS }).createDiv({ cls: "is-loading" });
                setHeight(drawn, 0);
                setTimeout(() => {
                    drawn.removeClass("is-loading");
                    setHeight(drawn, base);
                }, fillsMs);
            }
            setHeight(content.createEl("p", { text: `Text of ${file.basename}` }), text);
            const component = new Component();
            component.load();
            highlighter?.track(block, component);
            return Promise.resolve({ component, footer: Promise.resolve() });
        }),
        discard: (component: Component) => component.unload(),
        update: vi.fn(() => Promise.resolve(false)),
        runsOf: vi.fn(() => []),
        isLong: vi.fn(() => false),
        farRuns: new FarRuns(() => null),
        onBaseLayout: vi.fn(),
        holdWhileScrolling: vi.fn(),
    };
}
