import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Platform } from "../mocks/obsidian";
import { __mockSettings } from "../mocks/daily-notes";
import { makePlugin, makeView } from "../stream-view-fixture";
import { DailyNoteService } from "../../src/notes/daily-note-service";
import type { DailyNotesStreamView } from "../../src/ui/stream-view";
import { FakeLayout } from "../stream/fake-layout";
import { appWith, drawMarkdown, paragraph } from "../stream/obsidian-app-fixture";
import { actAsIos, dailyNotes } from "../stream/stream-fixture";

// The header names the note being read. While the stream moves to a place it
// was handed as it opened, the header names none (D-254, D-256).
describe("the header, with the real stream, on iOS", () => {
    const notes = dailyNotes(30);
    let view: DailyNotesStreamView;
    let layout: FakeLayout;
    let title: HTMLElement;
    /** Every title shown, in order. */
    let titles: string[];

    beforeEach(() => {
        vi.useFakeTimers();
        actAsIos();
        drawMarkdown([]);
        const app = appWith(notes, () => [paragraph(1000, "whole")]);
        view = makeView(app, makePlugin(), new DailyNoteService(() => notes, __mockSettings));
        document.body.append(view.containerEl);
        title = document.createElement("div");
        Object.assign(view, { titleEl: title });
        layout = new FakeLayout(view.contentEl);
        titles = [];
        layout.onPaint(() => {
            if (title.textContent !== (titles.at(-1) ?? "")) titles.push(title.textContent);
        });
    });

    afterEach(async () => {
        await view.onClose();
        view.unload();
        vi.clearAllTimers();
        document.body.empty();
        layout.restore();
        Platform.isIosApp = false;
        Platform.isMobile = false;
        vi.useRealTimers();
    });

    it("names only the note at the place it was handed", async () => {
        const opened = view.onOpen();
        view.setEphemeralState({ place: { path: notes[20]!.path, offset: 0 } });
        await vi.advanceTimersByTimeAsync(3_000);
        await opened;

        expect(titles).toEqual([notes[20]!.basename]);
    });

    it("names the newest note when it opens at the top, then follows the reader", async () => {
        const opened = view.onOpen();
        await vi.advanceTimersByTimeAsync(3_000);
        await opened;
        view.contentEl.scrollTop = 3_000;
        await vi.advanceTimersByTimeAsync(1_000);

        expect(titles).toEqual([notes[0]!.basename, notes[3]!.basename]);
    });
});
