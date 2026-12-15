import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { FileView, TFile } from "../mocks/obsidian";
import { makeApp, makeViewSetup } from "../stream-view-fixture";
import { SCROLL_IDLE_MS } from "../../src/stream/scroll-anchor";
import type { ReadingNote } from "../../src/stream/reading-notes";
import { moment } from "../../src/notes/moment";
import { JumpToDateModal } from "../../src/ui/jump-to-date-modal";
import type { DailyNotesStreamView } from "../../src/ui/stream-view";

// When the watch reports is tested in reading-note-watch.test.ts. This tests
// what the view connects to it (ADR 0024).
describe("DailyNotesStreamView — the note being read", () => {
    const note = new TFile("Notes/2026-03-11.md");

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    async function openView(reading: TFile | null = note) {
        const app = makeApp();
        app.vault.getFileByPath.mockImplementation((path) => (path === note.path ? note : null));
        const setup = await makeViewSetup(app);
        const { view, plugin } = setup;
        // The title Obsidian draws in the view's header.
        const titleEl = document.createElement("div");
        Object.assign(view, { titleEl });
        vi.spyOn(view["stream"], "readingNote").mockReturnValue(reading);
        const heard: ReadingNote[] = [];
        plugin.readingNotes.subscribe((r) => heard.push(r));
        const on = (name: string) =>
            [...app.workspace.on.mock.calls, ...app.vault.on.mock.calls].find(([n]) => n === name)![1];
        return { view, heard, on, titleEl, service: setup.service };
    }

    it("is a file view that has no file, so Obsidian sees no open file (D-029)", async () => {
        const { view } = await openView();

        expect(view).toBeInstanceOf(FileView);
        expect(view.allowNoFile).toBe(true);
        expect(view.file).toBeNull();
    });

    it("keeps no file in its state, so Back and the layout reopen the stream", async () => {
        const { view } = await openView();

        expect(view.getState()).not.toHaveProperty("file");
    });

    it("reports the note under the line as the stream scrolls", async () => {
        const { view, heard } = await openView();

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(heard).toEqual([{ view, note, date: null, scrolling: true }]);
    });

    it("reports the note's date, read with the vault's own format", async () => {
        const { view, heard, service } = await openView();
        const date = moment("2026-03-11", "YYYY-MM-DD", true);
        vi.mocked(service.parseNoteDate).mockImplementation((text) => (text === "2026-03-11" ? date : null));

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(heard[0]!.date).toBe(date);
    });

    it("announces the note once it has opened", async () => {
        const { view, heard } = await openView();

        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(heard).toEqual([{ view, note, date: null, scrolling: false }]);
    });

    it("announces the note again when its tab becomes active, and not for another tab", async () => {
        const { view, heard, on } = await openView();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        on("active-leaf-change")({});
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        expect(heard).toHaveLength(1);

        on("active-leaf-change")(view.leaf);
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        expect(heard).toHaveLength(2);
    });

    it.each(["delete", "rename"])("announces the note again after a %s", async (event) => {
        const { heard, on } = await openView();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        on(event)(note, "Notes/old.md");
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(heard).toHaveLength(2);
    });

    it("announces the note again after a refresh", async () => {
        const { view, heard } = await openView();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        vi.spyOn(view["stream"], "refresh").mockResolvedValue();

        await view.refresh();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(heard).toHaveLength(2);
    });

    it("shows the note being read in the header, and keeps the tab's title", async () => {
        const { view, titleEl } = await openView();

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(titleEl.textContent).toBe("2026-03-11");
        expect(view.getDisplayText()).toBe("Daily Notes Stream");
    });

    it("still reports the note once Obsidian removes the header title", async () => {
        const { view, heard } = await openView();
        Object.assign(view, { titleEl: undefined });

        view.contentEl.dispatchEvent(new Event("scroll"));

        expect(heard).toHaveLength(1);
    });

    it("shows the stream's name, and tells Calendar nothing, once no note is left", async () => {
        const { view, heard, on, titleEl } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        vi.mocked(view["stream"].readingNote).mockReturnValue(null);

        on("delete")(note);
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(titleEl.textContent).toBe("Daily Notes Stream");
        expect(heard.map((r) => r.note)).toEqual([note, note]);
    });

    describe("when the layout moves without a scroll", () => {
        /** Opens on `note`, then puts `later` in the middle with no scroll. */
        async function movedUnder() {
            const opened = await openView();
            opened.view.contentEl.dispatchEvent(new Event("scroll"));
            vi.advanceTimersByTime(SCROLL_IDLE_MS);
            vi.mocked(opened.view["stream"].readingNote).mockReturnValue(later);
            return opened;
        }
        const later = new TFile("Notes/2026-03-10.md");

        // The reader didn't move, so the header doesn't either (D-273). The
        // stream lets go of the note once the reader scrolls, or the note is
        // gone.
        it.each([
            [
                "a note's height changes",
                (view: DailyNotesStreamView) => vi.mocked(view["stream"].window.onLayoutMoved).mock.calls[0]![0](),
            ],
            ["a note is added, removed or saved", (view: DailyNotesStreamView) => view["stream"]["notesChanged"]()],
        ])("holds the note it names when %s, and checks it again", async (_, change) => {
            const { view, titleEl } = await movedUnder();
            const hold = vi.spyOn(view["stream"], "hold");

            change(view);
            vi.advanceTimersByTime(SCROLL_IDLE_MS);

            expect(hold).toHaveBeenCalledWith(note);
            // The stream answers with the note it holds; here, `later`.
            expect(titleEl.textContent).toBe("2026-03-10");
        });

        // Until then, notes still settle from opening (D-254).
        it("holds nothing before things have been still with a note", async () => {
            const { view } = await openView();
            const hold = vi.spyOn(view["stream"], "hold");

            view["stream"]["notesChanged"]();

            expect(hold).not.toHaveBeenCalled();
        });

        // A phone's keyboard shortens the pane, which moves its middle. A
        // resize that reflows the notes is heard as their heights change.
        it("keeps the note when only the pane is resized", async () => {
            const { view, titleEl } = await movedUnder();

            view.onResize();
            vi.advanceTimersByTime(SCROLL_IDLE_MS);

            expect(titleEl.textContent).toBe("2026-03-11");
        });
    });

    // The stream starts at the top, then moves to the place it was handed. The
    // notes it passes on the way are not the reader's (D-254).
    it.each([
        ["Back's place", { place: { path: note.path, offset: 0 } }, "restorePlace"],
        ["Show in stream's note", { note: note.path }, "show"],
    ] as const)("names no note while moving to %s, then names it at once", async (_, state, move) => {
        const { view, titleEl } = await openView();
        let arrive!: () => void;
        vi.spyOn(view["stream"], move).mockReturnValue(new Promise<void>((resolve) => (arrive = resolve)));

        view.setEphemeralState(state);
        await vi.advanceTimersByTimeAsync(0);
        vi.mocked(view["stream"].window.onLayoutMoved).mock.calls[0]![0]();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        expect(titleEl.textContent).toBe("Daily Notes Stream");

        arrive();
        await vi.advanceTimersByTimeAsync(0);
        expect(titleEl.textContent).toBe("2026-03-11");
    });

    it.each([{}, { note: 3 }])("starts no move for a state that hands over nothing: %o", async (state) => {
        const { view, heard } = await openView();
        vi.advanceTimersByTime(SCROLL_IDLE_MS);
        const opened = heard.length;

        view.setEphemeralState(state);
        await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS);

        expect(heard).toHaveLength(opened);
    });

    // A jump to a note already at the top scrolls nothing (D-256).
    describe("checks the note again once a jump arrives", () => {
        const jumpedTo = new TFile("Notes/2026-03-10.md");

        async function stillOnNote() {
            const opened = await openView();
            vi.advanceTimersByTime(SCROLL_IDLE_MS);
            vi.mocked(opened.view["stream"].readingNote).mockReturnValue(jumpedTo);
            return opened;
        }

        it("from Jump to date", async () => {
            const { view, titleEl } = await stillOnNote();
            vi.spyOn(view["stream"], "jumpToDate").mockResolvedValue();
            const opened: JumpToDateModal[] = [];
            vi.spyOn(JumpToDateModal.prototype, "open").mockImplementation(function (this: JumpToDateModal) {
                opened.push(this);
            });

            view.promptJumpToDate();
            opened[0]!["onSubmit"](moment("2026-03-10", "YYYY-MM-DD", true));
            await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS);

            expect(titleEl.textContent).toBe("2026-03-10");
        });

        it("from a day Calendar shows", async () => {
            const { view, titleEl } = await stillOnNote();
            vi.spyOn(view["stream"], "showDay").mockResolvedValue(true);

            await view.showDay(moment("2026-03-10", "YYYY-MM-DD", true));
            vi.advanceTimersByTime(SCROLL_IDLE_MS);

            expect(titleEl.textContent).toBe("2026-03-10");
        });
    });

    describe("with short dates in the header (D-266)", () => {
        async function openShort() {
            const opened = await openView();
            opened.view["plugin"].settings.shortHeaderDates = true;
            return opened;
        }

        it("shows the note's date short, and tells Calendar the same", async () => {
            const { view, heard, service, titleEl } = await openShort();
            const date = moment("2025-03-11", "YYYY-MM-DD", true);
            vi.mocked(service.parseNoteDate).mockReturnValue(date);

            view.contentEl.dispatchEvent(new Event("scroll"));

            expect(titleEl.textContent).toBe("11 Mar 2025");
            expect(heard[0]!.date).toBe(date);
        });

        it("renames the header once the setting is turned on, with no scroll", async () => {
            const { view, service, titleEl } = await openView();
            vi.mocked(service.parseNoteDate).mockReturnValue(moment("2025-03-11", "YYYY-MM-DD", true));
            vi.advanceTimersByTime(SCROLL_IDLE_MS);
            expect(titleEl.textContent).toBe("2026-03-11");

            view["plugin"].settings.shortHeaderDates = true;
            await view.refresh();
            vi.advanceTimersByTime(SCROLL_IDLE_MS);

            expect(titleEl.textContent).toBe("11 Mar 2025");
        });

        it("keeps the name of a note whose name is not a date", async () => {
            const { view, titleEl } = await openShort();

            view.contentEl.dispatchEvent(new Event("scroll"));

            expect(titleEl.textContent).toBe("2026-03-11");
        });
    });

    it("shows a renamed note's new name", async () => {
        // Obsidian renames a file by changing its TFile in place.
        const renamed = new TFile("Notes/2026-03-11.md");
        const { view, on, titleEl } = await openView(renamed);
        view.contentEl.dispatchEvent(new Event("scroll"));

        renamed.basename = "2026-03-12";
        on("rename")(renamed, "Notes/2026-03-11.md");
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        expect(titleEl.textContent).toBe("2026-03-12");
    });
});
