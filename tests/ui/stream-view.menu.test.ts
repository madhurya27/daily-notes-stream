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

    it.each([
        ["a phone", true],
        ["desktop and tablets", false],
    ])("offers what the header can do, in its order, above Obsidian's own items on %s", async (_, isPhone) => {
        Platform.isPhone = isPhone;

        const { titles, item } = await openMenu();

        const ours = ["Scroll to top", "Find in stream", "Jump to date", "Edit current note"];
        expect(titles).toEqual([...ours, OBSIDIANS]);
        expect(ours.map((title) => [item(title).icon, item(title).section])).toEqual([
            ["arrow-up-to-line", "action"],
            ["file-search", "action"],
            ["calendar-1", "action"],
            ["pencil", "action"],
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

    it("scrolls to the top from Scroll to top", async () => {
        const { view, item } = await openMenu();
        const toTop = vi.spyOn(view, "scrollToTop").mockImplementation(() => {});

        item("Scroll to top").click();

        expect(toTop).toHaveBeenCalledOnce();
    });

    it("leaves the stream's other menus as Obsidian fills them", async () => {
        expect((await openMenu("tab-header")).titles).toEqual(["Obsidian's items for tab-header"]);
    });
});
