import { test, expect, clickInHeader, openStream, untilAnimationsEnd, withSetting } from "./obsidian";

// The stream's More options lists the header's buttons by name (D-302, D-311).

const STREAM = '.workspace-leaf-content[data-type="daily-notes-stream-view"]';

test("lists the header's buttons by name, in its order, and runs the one clicked", async ({ obsidian }, testInfo) => {
    const { page } = obsidian;
    await openStream(page);
    // A native menu (the macOS default) is never in the DOM, so it cannot
    // be read.
    await withSetting(page, "nativeMenus", false, async () => {
        await clickInHeader(page, page.locator(`${STREAM} .view-action[aria-label="More options"]`));
        const menu = page.locator(".menu");
        await expect(menu).toBeVisible();
        await untilAnimationsEnd(page);
        await page.screenshot({ path: testInfo.outputPath("menu.png") });

        const ours = ["Scroll to top", "Find in stream", "Jump to date", "Edit current note"];
        const titles = await menu.locator(".menu-item-title").allTextContents();
        expect(titles.slice(0, ours.length)).toEqual(ours);

        await menu.getByText("Find in stream").click();
        await expect(page.locator(".daily-notes-search input")).toBeVisible();
        await page.keyboard.press("Escape");
    });
});
