import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DailyNotesStreamView } from "../../src/ui/stream-view";
import { IDLE_MS } from "../../src/notes/idle-note-reader";
import { TFile } from "../mocks/obsidian";
import { makeApp, makeStubbedView } from "../stream-view-fixture";

const NOTES = ["Notes/2025-01-03.md", "Notes/2025-01-02.md", "Notes/2025-01-01.md"].map((p) => new TFile(p));

describe("DailyNotesStreamView — reading notes while idle", () => {
    let view: DailyNotesStreamView;
    let app: ReturnType<typeof makeApp>;

    beforeEach(async () => {
        vi.useFakeTimers();
        app = makeApp();
        const setup = makeStubbedView(app);
        view = setup.view;
        setup.service.getBatch = vi.fn((offset: number, limit: number) => NOTES.slice(offset, offset + limit));
        Object.assign(setup.service, { length: NOTES.length });
        document.body.appendChild(view.containerEl);
        await view.onOpen();
    });

    afterEach(() => {
        view.containerEl.remove();
        vi.useRealTimers();
    });

    const read = () => app.vault.cachedRead.mock.calls.map(([file]) => file);

    it("reads every note into Obsidian's cache once the app is idle", async () => {
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(read()).toEqual(NOTES);
    });

    it.each(["pointermove", "pointerdown", "keydown", "wheel", "touchstart"])(
        "waits for the app to be idle again after a %s anywhere in the window",
        async (type) => {
            await vi.advanceTimersByTimeAsync(IDLE_MS - 1);

            document.body.dispatchEvent(new Event(type, { bubbles: true }));
            await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
            expect(read()).toEqual([]);
            await vi.advanceTimersByTimeAsync(1);

            expect(read()).toEqual(NOTES);
        }
    );

    // A scroll does not bubble, and anything in the window may scroll.
    it("waits for the app to be idle again after a scroll of anything in the window", async () => {
        const sidebar = document.body.createDiv();
        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);

        sidebar.dispatchEvent(new Event("scroll"));
        await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
        expect(read()).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(read()).toEqual(NOTES);
        sidebar.remove();
    });

    it("reads no more once the view closes", async () => {
        view.unload();

        await vi.advanceTimersByTimeAsync(IDLE_MS);

        expect(read()).toEqual([]);
    });

    it("reads no more once the view closes during a read", async () => {
        let finishRead!: (text: string) => void;
        app.vault.cachedRead.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
        await vi.advanceTimersByTimeAsync(IDLE_MS);

        view.unload();
        finishRead("");
        await vi.advanceTimersByTimeAsync(0);

        expect(read()).toEqual([NOTES[0]]);
    });
});
