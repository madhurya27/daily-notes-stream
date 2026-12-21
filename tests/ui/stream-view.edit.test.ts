import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MarkdownView, TFile, WorkspaceLeaf } from "../mocks/obsidian";
import { makeApp, makeViewSetup } from "../stream-view-fixture";
import { centerSpot } from "../../src/ui/edit-place";
import type { ReadingSpot } from "../../src/stream/reading-spot";
import { SCROLL_IDLE_MS } from "../../src/stream/scroll-anchor";
import { moment } from "../../src/notes/moment";

vi.mock("../../src/ui/edit-place", () => ({ centerSpot: vi.fn() }));

// The edit button edits the note the header names (D-267), never one read
// again at the tap.
describe("DailyNotesStreamView — editing the current note", () => {
    const note = new TFile("Notes/2026-03-11.md");
    const later = new TFile("Notes/2026-03-10.md");

    beforeEach(() => {
        vi.useFakeTimers();
        vi.mocked(centerSpot).mockClear();
    });
    afterEach(() => vi.useRealTimers());

    async function openView(reading: TFile | null = note) {
        const app = makeApp();
        app.vault.getFileByPath.mockImplementation((path) => [note, later].find((f) => f.path === path) ?? null);
        const { view } = await makeViewSetup(app);
        Object.assign(view, { titleEl: document.createElement("div") });
        vi.spyOn(view["stream"], "readingNote").mockReturnValue(reading);
        const readingSpot = vi.spyOn(view["stream"], "readingSpot").mockResolvedValue(SPOT);
        // Opening a note shows it in editing view in the tab.
        const openFile = vi.spyOn(view.leaf, "openFile").mockImplementation((file) => {
            view.leaf.view = Object.assign(new MarkdownView(), { file }) as unknown as typeof view.leaf.view;
            return Promise.resolve();
        });
        const tap = async (keys: MouseEventInit = {}) => {
            view.actions.find((a) => a.title === "Edit current note")!.callback(new MouseEvent("click", keys));
            await vi.advanceTimersByTimeAsync(0);
        };
        return { view, app, openFile, readingSpot, tap };
    }

    const SPOT: ReadingSpot = { text: "Walked", offset: 2, fraction: 0.5, embeds: 0 };

    it("is a pencil in the header", async () => {
        const { view } = await openView();

        expect(view.actions.find((a) => a.title === "Edit current note")!.icon).toBe("pencil");
    });

    it("opens the note the header names in this tab, in editing view", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));

        await tap();

        expect(openFile).toHaveBeenCalledWith(note, { state: { mode: "source" } });
    });

    it.each([
        [{ metaKey: true }, "tab"],
        [{ ctrlKey: true }, "tab"],
        [{ metaKey: true, altKey: true }, "split"],
    ] as const)("opens the note in a pane of its own on a click with %o", async (keys, pane) => {
        const { view, app, openFile, tap } = await openView();
        const other = new WorkspaceLeaf(app as never);
        const openInOther = vi.spyOn(other, "openFile").mockImplementation((file) => {
            other.view = Object.assign(new MarkdownView(), { file }) as unknown as typeof other.view;
            return Promise.resolve();
        });
        app.workspace.getLeaf.mockReturnValue(other);
        view.contentEl.dispatchEvent(new Event("scroll"));

        await tap(keys);

        expect(app.workspace.getLeaf).toHaveBeenCalledWith(pane);
        expect(openInOther).toHaveBeenCalledWith(note, { state: { mode: "source" } });
        expect(openFile).not.toHaveBeenCalled();
        expect(centerSpot).toHaveBeenCalledExactlyOnceWith(other.view, SPOT);
    });

    it("opens no new pane when the edit is dropped", async () => {
        const { view, app, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        app.vault.getFileByPath.mockReturnValue(null);

        await tap({ metaKey: true });

        expect(app.workspace.getLeaf).not.toHaveBeenCalled();
    });

    it("opens the note the header names, though another has since reached the middle", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        vi.mocked(view["stream"].readingNote).mockReturnValue(later);

        await tap();

        expect(openFile).toHaveBeenCalledWith(note, expect.anything());
    });

    it("opens the note when the header shows its date short (D-266)", async () => {
        const { view, openFile, tap } = await openView();
        view["plugin"].settings.shortHeaderDates = true;
        vi.mocked(view["service"].parseNoteDate).mockReturnValue(moment("2026-03-11", "YYYY-MM-DD", true));
        view.contentEl.dispatchEvent(new Event("scroll"));

        await tap();

        expect(openFile).toHaveBeenCalledWith(note, expect.anything());
    });

    it("does the same from the command", async () => {
        const { view, openFile } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));

        await view.editCurrentNote();

        expect(openFile).toHaveBeenCalledWith(note, expect.anything());
    });

    it("does nothing while the header names no note", async () => {
        const { view, openFile, tap } = await openView(null);
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        await tap();
        await view.editCurrentNote();

        expect(openFile).not.toHaveBeenCalled();
    });

    it("does nothing once the header stops naming a note", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        vi.mocked(view["stream"].readingNote).mockReturnValue(null);
        vi.advanceTimersByTime(SCROLL_IDLE_MS);

        await tap();

        expect(openFile).not.toHaveBeenCalled();
    });

    // The header catches up once things are still.
    it("does nothing when the named note was deleted before the header caught up", async () => {
        const { view, app, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        app.vault.getFileByPath.mockReturnValue(null);

        await tap();

        expect(openFile).not.toHaveBeenCalled();
    });

    it("logs a note that fails to open", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        const error = new Error("locked");
        openFile.mockRejectedValue(error);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        await tap();

        expect(logged).toHaveBeenCalledWith("DailyNotesStream: Failed to open a note to edit", error);
    });
    it("centers the spot being read in the named note once the tab shows it (D-268)", async () => {
        const { view, readingSpot, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));

        await tap();

        expect(readingSpot).toHaveBeenCalledWith(note);
        expect(centerSpot).toHaveBeenCalledExactlyOnceWith(view.leaf.view, SPOT);
    });

    it("opens at the note's top when the note is not drawn", async () => {
        const { view, openFile, readingSpot, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        readingSpot.mockResolvedValue(null);

        await tap();

        expect(openFile).toHaveBeenCalledOnce();
        expect(centerSpot).not.toHaveBeenCalled();
    });

    it("leaves the tab alone when it shows another note once opened", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        openFile.mockImplementation(() => {
            view.leaf.view = Object.assign(new MarkdownView(), { file: later }) as unknown as typeof view.leaf.view;
            return Promise.resolve();
        });

        await tap();

        expect(centerSpot).not.toHaveBeenCalled();
    });

    it("leaves the tab alone when it shows no note's text once opened", async () => {
        const { view, openFile, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        openFile.mockResolvedValue();

        await tap();

        expect(centerSpot).not.toHaveBeenCalled();
    });

    // The spot is read in the stream's queue, after any change waiting there.
    it("drops the edit when the stream closes while the spot is read", async () => {
        const { view, openFile, readingSpot, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        readingSpot.mockImplementation(async () => {
            await view.onClose();
            return null;
        });

        await tap();

        expect(openFile).not.toHaveBeenCalled();
    });

    it("drops the edit when the note is deleted while the spot is read", async () => {
        const { view, app, openFile, readingSpot, tap } = await openView();
        view.contentEl.dispatchEvent(new Event("scroll"));
        readingSpot.mockImplementation(() => {
            app.vault.getFileByPath.mockReturnValue(null);
            return Promise.resolve(SPOT);
        });

        await tap();

        expect(openFile).not.toHaveBeenCalled();
    });
});
