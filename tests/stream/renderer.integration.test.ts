import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Component, type TFile } from "../mocks/obsidian";
import { asApp, makePlugin } from "../stream-view-fixture";
import { NoteRenderer } from "../../src/render/note-renderer";
import { CollapsibleManager } from "../../src/render/collapsible";
import { SearchHighlighter } from "../../src/render/search-highlights";
import { UNMEASURED_PANES } from "../../src/stream/note-window";
import { PANE_PX } from "./fake-layout";
import { actAsIos, dailyNotes, openStream, type OpenStream } from "./stream-fixture";
import { appWith, base, drawMarkdown, paragraph } from "./obsidian-app-fixture";

// The note window with the real renderer, which draws a long note in slices
// and gives the thread back between them (ADR 0020).
describe("the note window and the renderer, on iOS", () => {
    const notes = dailyNotes(30);
    const LONG_PARAGRAPHS = 80;
    /** Drawn in slices, and taller than the hiding distance. */
    const long = Array.from({ length: LONG_PARAGRAPHS }, (_, i) => paragraph(100, `part ${i}`, 500));
    let open: OpenStream;
    /** Each paragraph drawn, in order. */
    let drawn: string[];

    beforeEach(() => {
        vi.useFakeTimers();
        actAsIos();
        drawn = [];
    });

    afterEach(() => open.close());

    /** Opens the stream on notes of one paragraph, other than those given. */
    async function openWith(texts: Map<TFile, string[]>): Promise<void> {
        drawMarkdown(drawn);
        const plugin = makePlugin();
        const owner = new Component();
        owner.load();
        const renderer = new NoteRenderer(
            asApp(appWith(notes, (file) => texts.get(file) ?? [paragraph(1000, "whole")])),
            owner,
            new CollapsibleManager(plugin.collapseStore),
            () => plugin.settings,
            new SearchHighlighter(),
            plugin.layoutMemory.bases,
            plugin.backlinks
        );
        open = await openStream({ notes, renderer });
    }

    /** Every different place `find` is shown at, in the frames it is shown. */
    function placesOf(find: () => Element | null | undefined): Set<number> {
        const places = new Set<number>();
        open.layout.onPaint(() => {
            const el = find();
            if (el) places.add(el.getBoundingClientRect().top);
        });
        return places;
    }

    const paragraphIn = (file: TFile, name: string) =>
        [...(open.stream.blockOf(file)?.querySelectorAll("p") ?? [])].find((p) => p.textContent.includes(` ${name}.`));

    const heightOf = (file: TFile) => open.stream.blockOf(file)!.getBoundingClientRect().height;

    /** The order the parts of `file` were drawn in. */
    const partsOf = (file: TFile) =>
        drawn.filter((entry) => entry.startsWith(file.path)).map((entry) => Number(entry.split(" ").at(-1)));

    it("draws a long note above the reader from its end, with its last lines still", async () => {
        await openWith(new Map([[notes[15]!, long]]));
        const tail = placesOf(() => paragraphIn(notes[15]!, `part ${LONG_PARAGRAPHS - 1}`));

        // The last 300 px of the height it is given until it is drawn.
        const estimate = UNMEASURED_PANES * PANE_PX;
        void open.stream.restorePlace({ path: notes[15]!.path, offset: 300 - estimate });
        await vi.advanceTimersByTimeAsync(3_000);

        expect(partsOf(notes[15]!)[0]).toBeGreaterThan(LONG_PARAGRAPHS / 2);
        expect(new Set(partsOf(notes[15]!)).size).toBe(LONG_PARAGRAPHS);
        expect(heightOf(notes[15]!)).toBe(LONG_PARAGRAPHS * 100);
        expect([...tail]).toEqual([200]);
    });

    it("draws a long note at the reader from its start, with its first lines still", async () => {
        await openWith(new Map([[notes[15]!, long]]));
        const start = placesOf(() => paragraphIn(notes[15]!, "part 0"));

        void open.stream.restorePlace({ path: notes[15]!.path, offset: 0 });
        await vi.advanceTimersByTimeAsync(3_000);

        expect(partsOf(notes[15]!)).toEqual(long.map((_, i) => i));
        expect(heightOf(notes[15]!)).toBe(LONG_PARAGRAPHS * 100);
        expect([...start]).toEqual([0]);
    });

    describe("with a Base above the reader", () => {
        const withBase = notes[15]!;
        const read = notes[16]!;

        beforeEach(async () => {
            await openWith(new Map([[withBase, [paragraph(500, "before"), base(700), paragraph(300, "after")]]]));
        });

        async function goBack(): Promise<void> {
            void open.stream.restorePlace({ path: read.path, offset: -100 });
            await vi.advanceTimersByTimeAsync(3_000);
        }

        it("keeps the reader in place as the Base fills in", async () => {
            const text = placesOf(() => paragraphIn(read, "whole"));

            await goBack();

            expect(heightOf(withBase)).toBe(1500);
            expect([...text]).toEqual([-100]);
        });

        // iOS paints a resize before it reports it (ADR 0013).
        it("re-pins the note in the task in which its Base grows", async () => {
            const cutOff = new Set<number>();
            // Runs at the end of each task that changed the stream.
            const changes = new MutationObserver(() => {
                const block = open.stream.blockOf(withBase);
                if (!block?.hasClass("is-pinned")) return;
                const content = block.querySelector(".daily-note-content")!.getBoundingClientRect();
                cutOff.add(content.height - heightOf(withBase));
            });
            changes.observe(open.pane, { subtree: true, childList: true, attributes: true });

            await goBack();
            changes.disconnect();

            expect(heightOf(withBase)).toBe(1500);
            expect([...cutOff]).toEqual([0]);
        });
    });
});
