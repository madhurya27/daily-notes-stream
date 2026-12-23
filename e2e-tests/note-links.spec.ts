import type { Page } from "@playwright/test";
import { test, expect, openStream, untilOpened, withSetting } from "./obsidian";

/**
 * Where each open note is: its path, and whether its leaf is in the stream's
 * tab group.
 */
function openNotes(page: Page) {
    return page.evaluate(() => {
        const stream = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0];
        return window.app.workspace
            .getLeavesOfType("markdown")
            .map((leaf: { view: { file?: { path: string } }; parent: unknown }) => ({
                path: leaf.view.file?.path,
                besideStream: leaf.parent === stream?.parent,
            }));
    });
}

/**
 * The path of the note in the focused leaf. getActiveFile() would report the
 * last note that had focus.
 */
function activeNote(page: Page) {
    return page.evaluate(() => window.app.workspace.activeLeaf?.view?.file?.path);
}

async function streamIsOpen(page: Page) {
    return page.evaluate(() => window.app.workspace.getLeavesOfType("daily-notes-stream-view").length > 0);
}

async function firstLink(page: Page, text: string) {
    const container = await openStream(page);
    return container.locator(".internal-link", { hasText: text }).first();
}

test.describe("links in a note", () => {
    // Tests share the instance, so a note left open would cover the next test's
    // stream.
    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(() => window.app.workspace.detachLeavesOfType("markdown"));
    });

    test("open the linked note in the stream's tab, which Back returns to", async ({ obsidian }) => {
        const { page } = obsidian;
        const link = await firstLink(page, "Reading list");
        await untilOpened(page, "Reading list.md", () => link.click());

        expect((await openNotes(page)).map((n: { path?: string }) => n.path)).toEqual(["Reading list.md"]);
        expect(await streamIsOpen(page)).toBe(false);

        // What Back does, awaited.
        await page.evaluate(() => window.app.workspace.activeLeaf.history.back());
        expect(await streamIsOpen(page)).toBe(true);
    });

    test("create a missing note in the stream's tab", async ({ obsidian }) => {
        const { page } = obsidian;
        const link = await firstLink(page, "Someday");
        await untilOpened(page, "Someday.md", () => link.click());

        expect((await openNotes(page)).map((n: { path?: string }) => n.path)).toEqual(["Someday.md"]);
        expect(await streamIsOpen(page)).toBe(false);
        await page.evaluate(async () => {
            await window.app.vault.delete(window.app.vault.getFileByPath("Someday.md")!);
        });
    });

    test("open the linked note at the heading it names", async ({ obsidian }) => {
        const { page } = obsidian;
        const link = await firstLink(page, "what's next");
        await untilOpened(page, "Reading list.md", () => link.click());

        expect(await activeNote(page)).toBe("Reading list.md");
        const note = page.locator(".workspace-leaf.mod-active .markdown-source-view");
        await expect(note.getByText("Middlemarch")).toBeInViewport();
    });

    test("open in a split when mod-alt-clicked", async ({ obsidian, mobileLayout }) => {
        test.skip(mobileLayout, "a phone has no splits");
        const { page } = obsidian;
        const link = await firstLink(page, "Reading list");
        await untilOpened(page, "Reading list.md", () => link.click({ modifiers: ["ControlOrMeta", "Alt"] }));

        expect(await openNotes(page)).toEqual([{ path: "Reading list.md", besideStream: false }]);
    });

    test("open in a new tab when mod-clicked, keeping the stream", async ({ obsidian }) => {
        const { page } = obsidian;
        const link = await firstLink(page, "Reading list");
        await untilOpened(page, "Reading list.md", () => link.click({ modifiers: ["ControlOrMeta"] }));

        expect(await openNotes(page)).toEqual([{ path: "Reading list.md", besideStream: true }]);
    });

    test("open in a new tab when middle-clicked", async ({ obsidian }) => {
        const { page } = obsidian;
        const link = await firstLink(page, "Reading list");
        await untilOpened(page, "Reading list.md", () => link.click({ button: "middle" }));

        expect(await openNotes(page)).toEqual([{ path: "Reading list.md", besideStream: true }]);
    });

    test("offer the linked note's file menu on right-click", async ({ obsidian, mobileLayout }) => {
        const { page } = obsidian;
        // A native menu (the macOS default) is never in the DOM, so it cannot
        // be read.
        await withSetting(page, "nativeMenus", false, async () => {
            const link = await firstLink(page, "Reading list");
            // A phone opens it with a long press. A right-click leaves the
            // pointer over the sheet, and over "Copy path" it opens a second
            // sheet, whose background covers the first.
            if (mobileLayout) await link.dispatchEvent("contextmenu", { button: 2 });
            else await link.click({ button: "right" });

            const menu = page.locator(".menu");
            await expect(menu.getByText("Open in new tab")).toBeVisible();
            await expect(menu.getByText("Open in new window")).toHaveCount(mobileLayout ? 0 : 1);
            await expect(menu.getByText("Copy link")).toBeVisible();
            await expect(menu.getByText("Bookmark...")).toBeVisible();
            // Obsidian shows the menu at once, but listens for Escape only
            // from a timer it starts then. A timer started after it runs after
            // it.
            // eslint-disable-next-line no-restricted-syntax -- runs after Obsidian's timer, not a wait.
            await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));

            // A phone's menu is a sheet over a background, and ignores Escape.
            if (mobileLayout) await page.locator(".suggestion-bg").click({ position: { x: 5, y: 5 } });
            else await page.keyboard.press("Escape");
            await expect(menu).toBeHidden();
        });
    });

    test("offer only to create a missing note on right-click", async ({ obsidian }) => {
        const { page } = obsidian;
        await withSetting(page, "nativeMenus", false, async () => {
            await (await firstLink(page, "Someday")).click({ button: "right" });

            const menu = page.locator(".menu");
            await expect(menu.getByText("Create this file")).toBeVisible();
            // There is no file yet, so none of Obsidian's file menu items.
            await expect(menu.getByText("Bookmark...")).toHaveCount(0);
            await expect(menu.getByText("Rename...")).toHaveCount(0);

            await untilOpened(page, "Someday.md", () => menu.getByText("Create this file").click());

            expect((await openNotes(page)).map((n: { path?: string }) => n.path)).toEqual(["Someday.md"]);
        }).finally(() =>
            page.evaluate(async () => {
                window.app.workspace.detachLeavesOfType("markdown");
                const file = window.app.vault.getFileByPath("Someday.md");
                if (file) await window.app.vault.delete(file);
            })
        );
    });

    test("open the linked note at its heading from the menu", async ({ obsidian, mobileLayout }) => {
        test.skip(mobileLayout, "the menu is Obsidian's on both; one layout is enough");
        const { page } = obsidian;
        await withSetting(page, "nativeMenus", false, async () => {
            await (await firstLink(page, "what's next")).click({ button: "right" });
            await untilOpened(page, "Reading list.md", () =>
                page.locator(".menu").getByText("Open in new tab").click()
            );

            const note = page.locator(".workspace-leaf.mod-active .markdown-source-view");
            await expect(note.getByText("Middlemarch")).toBeInViewport();
        });
    });

    test("fade a link to a note that does not exist, as Obsidian does", async ({ obsidian }) => {
        const { page } = obsidian;
        const missing = await firstLink(page, "Someday");
        const existing = await firstLink(page, "Reading list");

        await expect(missing).toHaveClass(/\bis-unresolved\b/);
        await expect(existing).not.toHaveClass(/\bis-unresolved\b/);
        const { opacity, theme } = await missing.evaluate((el) => ({
            opacity: Number(getComputedStyle(el).opacity),
            theme: getComputedStyle(el).getPropertyValue("--link-unresolved-opacity").trim(),
        }));
        expect(theme).not.toBe("");
        expect(opacity).toBe(Number(theme));
    });

    test("unfade the link once its note is created", async ({ obsidian }) => {
        const { page } = obsidian;
        const missing = await firstLink(page, "Someday");
        await expect(missing).toHaveClass(/\bis-unresolved\b/);

        await page.evaluate(async () => {
            await window.app.vault.create("Someday.md", "");
        });

        await expect(missing).not.toHaveClass(/\bis-unresolved\b/);
        await page.evaluate(() => window.app.vault.delete(window.app.vault.getFileByPath("Someday.md")!));
        await expect(missing).toHaveClass(/\bis-unresolved\b/);
    });

    test("preview the linked note on mod-hover", async ({ obsidian, mobileLayout }) => {
        test.skip(mobileLayout, "a phone has no hover");
        const { page } = obsidian;
        const link = await firstLink(page, "Reading list");

        await page.keyboard.down("ControlOrMeta");
        await link.hover();

        await expect(page.locator(".hover-popover").getByText("Book 1", { exact: true })).toBeVisible();
        await page.keyboard.up("ControlOrMeta");
        await page.mouse.move(0, 0);
        await expect(page.locator(".hover-popover")).toHaveCount(0);
    });

    test("preview a note on mod-hover over its title", async ({ obsidian, mobileLayout }) => {
        test.skip(mobileLayout, "a phone has no hover");
        const { page } = obsidian;
        const note = (await openStream(page)).locator(".daily-note-block").first();
        const run = await note.getByText(/^Ran \d+ km/).innerText();

        await page.keyboard.down("ControlOrMeta");
        await note.locator(".daily-note-title").hover();

        await expect(page.locator(".hover-popover").getByText(run, { exact: true })).toBeVisible();
        await page.keyboard.up("ControlOrMeta");
        await page.mouse.move(0, 0);
        await expect(page.locator(".hover-popover")).toHaveCount(0);
    });

    test("preview the linked note on a plain hover once Page preview drops the Mod key", async ({
        obsidian,
        mobileLayout,
    }) => {
        test.skip(mobileLayout, "a phone has no hover");
        const { page } = obsidian;
        // Settings → Page preview: the stream's row. Its switch is on while
        // hovering needs Mod.
        const needsMod = async () => {
            const settings = page.context().waitForEvent("page");
            await page.evaluate(() => {
                window.app.setting.open();
                window.app.setting.openTabById("page-preview");
            });
            return (await settings)
                .locator(".vertical-tab-content .setting-item")
                .filter({ hasText: "Daily Notes Stream" })
                .locator(".checkbox-container");
        };
        let toggle = await needsMod();
        await expect(toggle).toHaveClass(/is-enabled/);
        await toggle.click();
        await expect(toggle).not.toHaveClass(/is-enabled/);
        await page.evaluate(() => window.app.setting.close());
        try {
            await (await firstLink(page, "Reading list")).hover();

            await expect(page.locator(".hover-popover").getByText("Book 1", { exact: true })).toBeVisible();
        } finally {
            await page.mouse.move(0, 0);
            toggle = await needsMod();
            await toggle.click();
            await expect(toggle).toHaveClass(/is-enabled/);
            await page.evaluate(() => window.app.setting.close());
        }
    });
});
