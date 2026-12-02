import { describe, it, expect, vi } from "vitest";
import { TFile, moment } from "../mocks/obsidian";
import { JumpToDateModal } from "../../src/ui/jump-to-date-modal";
import { flushPromises, makeApp, makeStubbedView, makeViewSetup } from "../stream-view-fixture";

describe("DailyNotesStreamView — the jump action", () => {
    it("carries the date the modal returns into a jump", async () => {
        const { view, service } = await makeViewSetup();
        const opened: JumpToDateModal[] = [];
        vi.spyOn(JumpToDateModal.prototype, "open").mockImplementation(function (this: JumpToDateModal) {
            opened.push(this);
        });

        view.actions.find((a) => a.title === "Jump to date")!.callback(new MouseEvent("click"));
        opened[0]!["onSubmit"](moment("2025-01-05", "YYYY-MM-DD", true));

        expect(service.indexForDate).toHaveBeenCalledOnce();
        expect(vi.mocked(service.indexForDate).mock.calls[0]![0].format("YYYY-MM-DD")).toBe("2025-01-05");
    });
});

// Show in stream hands the view its note as it opens, as Back hands it a place.
describe("DailyNotesStreamView — opening at a note", () => {
    const file = new TFile("Notes/2025-01-05.md");

    function appWithNote() {
        const app = makeApp();
        app.vault.getFileByPath.mockImplementation((path) => (path === file.path ? file : null));
        return app;
    }

    it("looks the note up in this view's own list", async () => {
        const { view, service } = await makeViewSetup(appWithNote());

        view.setEphemeralState({ note: file.path });
        await flushPromises();

        expect(service.indexOf).toHaveBeenCalledWith(file.path);
    });

    it("waits until the notes are listed", async () => {
        const { view, service } = makeStubbedView(appWithNote());
        let listed!: () => void;
        vi.mocked(service.initialize).mockReturnValue(new Promise<void>((resolve) => (listed = resolve)));
        const opening = view.onOpen();
        const show = vi.spyOn(view["stream"], "show").mockResolvedValue();

        view.setEphemeralState({ note: file.path });
        await flushPromises();
        expect(show).not.toHaveBeenCalled();

        listed();
        await opening;
        await flushPromises();
        expect(show).toHaveBeenCalledWith(file);
    });

    it("shows nothing once closed before the notes were listed", async () => {
        const { view, service } = makeStubbedView(appWithNote());
        let listed!: () => void;
        vi.mocked(service.initialize).mockReturnValue(new Promise<void>((resolve) => (listed = resolve)));
        const opening = view.onOpen();
        const show = vi.spyOn(view["stream"], "show").mockResolvedValue();
        view.setEphemeralState({ note: file.path });

        await view.onClose();
        listed();
        await opening;
        await flushPromises();

        expect(show).not.toHaveBeenCalled();
    });

    it.each([{ note: "Notes/gone.md" }, { note: 3 }])("shows nothing for %o", async (state) => {
        const { view } = await makeViewSetup(appWithNote());
        const show = vi.spyOn(view["stream"], "show").mockResolvedValue();

        view.setEphemeralState(state);
        await flushPromises();

        expect(show).not.toHaveBeenCalled();
    });

    it("logs a note it could not show", async () => {
        const { view } = await makeViewSetup(appWithNote());
        const failure = new Error("gone");
        vi.spyOn(view["stream"], "show").mockRejectedValue(failure);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        view.setEphemeralState({ note: file.path });
        await flushPromises();

        expect(logged).toHaveBeenCalledWith("DailyNotesStream: Failed to move to a place", failure);
        logged.mockRestore();
    });
});

describe("DailyNotesStreamView — showing a day", () => {
    it("looks the day up in this view's own list, and says whether it found it", async () => {
        const { view, service } = await makeViewSetup();
        vi.mocked(service.indexOnDay).mockReturnValue(-1);

        const shown = await view.showDay(moment("2025-01-05", "YYYY-MM-DD", true));

        expect(shown).toBe(false);
        expect(vi.mocked(service.indexOnDay).mock.calls[0]![0].format("YYYY-MM-DD")).toBe("2025-01-05");
    });
});
