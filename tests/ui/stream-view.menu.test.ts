import { describe, it, expect, afterEach, vi } from "vitest";
import { Menu, Platform } from "../mocks/obsidian";
import { JumpToDateModal } from "../../src/ui/jump-to-date-modal";
import { makeViewSetup } from "../stream-view-fixture";

const OBSIDIANS = "Obsidian's items for more-options";

describe("DailyNotesStreamView — More options", () => {
    afterEach(() => {
        Platform.isPhone = false;
        vi.restoreAllMocks();
    });

    async function openMenu(source = "more-options") {
        const { view } = await makeViewSetup();
        const menu = new Menu();
        view.onPaneMenu(menu, source);
        const item = (title: string) => menu.items.find((i) => i.title === title)!;
        return { view, item, titles: menu.items.map((i) => i.title) };
    }

    it("offers what the header can do on a phone, above Obsidian's own items", async () => {
        Platform.isPhone = true;

        const { titles, item } = await openMenu();

        expect(titles).toEqual(["Edit current note", "Find in stream", "Jump to date", OBSIDIANS]);
        expect(
            ["Edit current note", "Find in stream", "Jump to date"].map((title) => [
                item(title).icon,
                item(title).section,
            ])
        ).toEqual([
            ["pencil", "action"],
            ["file-search", "action"],
            ["calendar-1", "action"],
        ]);
    });

    it("edits the current note from Edit current note, in a new tab with Ctrl/Cmd", async () => {
        Platform.isPhone = true;
        const { view, item } = await openMenu();
        const edit = vi.spyOn(view, "editCurrentNote").mockResolvedValue();

        item("Edit current note").click();
        item("Edit current note").click(new MouseEvent("click", { metaKey: true }));

        expect(edit.mock.calls).toEqual([[false], ["tab"]]);
    });

    it("opens the search bar from Find in stream", async () => {
        vi.stubGlobal(
            "ResizeObserver",
            vi.fn(function () {
                return { observe: vi.fn(), disconnect: vi.fn() };
            })
        );
        Platform.isPhone = true;
        const { view, item } = await openMenu();

        item("Find in stream").click();

        expect(view.containerEl.querySelector(".daily-notes-search")!.classList.contains("is-closed")).toBe(false);
        vi.unstubAllGlobals();
    });

    it("opens the list of dates from Jump to date", async () => {
        const open = vi.spyOn(JumpToDateModal.prototype, "open").mockImplementation(() => {});
        Platform.isPhone = true;
        const { item } = await openMenu();

        item("Jump to date").click();

        expect(open).toHaveBeenCalledOnce();
    });

    it("leaves the menu as Obsidian fills it where the header has the buttons", async () => {
        expect((await openMenu()).titles).toEqual([OBSIDIANS]);
    });

    it("leaves a phone's other menus as Obsidian fills them", async () => {
        Platform.isPhone = true;

        expect((await openMenu("tab-header")).titles).toEqual(["Obsidian's items for tab-header"]);
    });
});
