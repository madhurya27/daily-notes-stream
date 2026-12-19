import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Platform, TFile } from "../mocks/obsidian";
import { makeStubbedView } from "../stream-view-fixture";
import { SCROLL_IDLE_MS } from "../../src/stream/scroll-anchor";

// When the cue shows is tested in newest-above.test.ts. This tests what the
// view connects to it (D-274).
describe("DailyNotesStreamView — a new note above", () => {
    const newest = new TFile("Notes/2026-03-14.md");
    const newer = new TFile("Notes/2026-03-15.md");

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
        vi.useRealTimers();
        Platform.isMobile = false;
        Platform.isPhone = false;
    });

    async function openView() {
        const setup = makeStubbedView();
        const titleEl = document.createElement("div");
        document.createElement("div").append(titleEl);
        Object.assign(setup.view, { titleEl });
        const { view, service } = setup;
        let notes = [newest];
        vi.mocked(service.getBatch).mockImplementation((offset, limit) => notes.slice(offset, offset + limit));
        vi.mocked(service.indexOf).mockImplementation((path) => notes.findIndex((n) => n.path === path));
        const firstVisible = vi.spyOn(view["stream"], "firstVisibleNote").mockReturnValue(newest);
        vi.spyOn(view["stream"], "blockOf").mockReturnValue(document.createElement("div"));
        const drawn = vi.mocked(view["stream"].window.isDrawn);
        await view.onOpen();
        /** A note newer than the newest arrives out of sight and is applied. */
        const arrive = () => {
            notes = [newer, newest];
            view["stream"]["notesChanged"]();
        };
        const marked = () => view.containerEl.hasClass("is-newest-above");
        return { view, titleEl, firstVisible, drawn, arrive, marked };
    }

    /** Past the pane's wait to be still, and the task after it. */
    const stillAndNext = () => vi.advanceTimersByTime(SCROLL_IDLE_MS + 1);

    it("marks a new note out of sight once the pane is still", async () => {
        const { arrive, marked } = await openView();

        arrive();
        expect(marked()).toBe(false);
        stillAndNext();

        expect(marked()).toBe(true);
    });

    // Before it is drawn, the new note's block holds an estimate of its height,
    // which may reach into the pane before the stream keeps the reader's place.
    it("marks a new note not drawn yet, even where its estimate reaches the pane", async () => {
        const { firstVisible, drawn, arrive, marked } = await openView();
        firstVisible.mockReturnValue(newer);
        drawn.mockReturnValue(false);

        arrive();
        stillAndNext();

        expect(marked()).toBe(true);
    });

    // As in a stream shorter than the pane, where the scroll cannot move by the
    // new note's height.
    it("unmarks it once it is drawn in sight", async () => {
        const { view, firstVisible, drawn, arrive, marked } = await openView();
        firstVisible.mockReturnValue(newer);
        drawn.mockReturnValue(false);
        arrive();
        stillAndNext();

        drawn.mockReturnValue(true);
        vi.mocked(view["stream"].window.onLayoutMoved).mock.calls[0]![0]();
        stillAndNext();

        expect(marked()).toBe(false);
    });

    it("checks a stream with no notes left without asking for a block", async () => {
        const { view, marked } = await openView();
        vi.mocked(view["stream"].blockOf).mockRestore();
        vi.mocked(view["service"].getBatch).mockReturnValue([]);

        view.contentEl.dispatchEvent(new Event("scroll"));
        stillAndNext();

        expect(marked()).toBe(false);
    });

    it("unmarks it once a scroll brings the newest note into sight", async () => {
        const { view, firstVisible, arrive, marked } = await openView();
        arrive();
        stillAndNext();

        firstVisible.mockReturnValue(newer);
        view.contentEl.dispatchEvent(new Event("scroll"));
        stillAndNext();

        expect(marked()).toBe(false);
    });

    // At the stream's top, the anchor handing over its shift moves the notes
    // with no scroll event.
    it("unmarks it once the layout moves the newest note into sight", async () => {
        const { view, firstVisible, arrive, marked } = await openView();
        arrive();
        stillAndNext();

        firstVisible.mockReturnValue(newer);
        vi.mocked(view["stream"].window.onLayoutMoved).mock.calls[0]![0]();
        stillAndNext();

        expect(marked()).toBe(false);
    });

    it("puts the mark on Scroll to top", async () => {
        const { view } = await openView();

        const toTop = view.actions.find((a) => a.title === "Scroll to top")!.el;

        expect(toTop.querySelector(".daily-notes-stream-newest-above")).not.toBeNull();
        // What the dot is placed against.
        expect(toTop.hasClass("daily-notes-stream-to-top")).toBe(true);
    });

    // A phone has no Scroll to top: a tap on its title scrolls to the top.
    it("puts an arrow before the title, on a phone", async () => {
        Object.assign(Platform, { isMobile: true, isPhone: true });
        const { titleEl } = await openView();

        const arrow = titleEl.previousElementSibling!;

        expect(arrow.hasClass("daily-notes-stream-newest-above")).toBe(true);
        expect(arrow.getAttribute("data-icon")).toBe("arrow-up");
    });
});
