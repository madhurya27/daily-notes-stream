import type { Locator } from "@playwright/test";
import { test, expect, clickInHeader, openStream } from "./obsidian";

// The pencil in the stream's header edits the note the header names (D-267).

const STREAM = '.workspace-leaf-content[data-type="daily-notes-stream-view"]';

/** Scrolls until `path`'s top stays a fifth of the way down the pane. */
async function scrollToNote(container: Locator, path: string) {
    const block = container.locator(`.daily-note-block[data-source-path="${path}"]`);
    await expect
        .poll(() =>
            block.evaluate((el) => {
                const pane = el.closest(".view-content")!;
                const off = el.getBoundingClientRect().top - window.visibleTop(pane) - pane.clientHeight * 0.2;
                pane.scrollTop += off;
                return Math.abs(off) < 2;
            })
        )
        .toBe(true);
}

test("opens the note the header names for editing, and Back returns to the stream", async ({ obsidian }) => {
    const { page } = obsidian;
    const container = await openStream(page);
    await scrollToNote(container, "Notes/2026-03-11.md");
    await expect(page.locator(`${STREAM} .view-header-title`)).toHaveText("2026-03-11");

    await clickInHeader(page, page.locator(`${STREAM} .view-action[aria-label="Edit current note"]`));

    const opened = () =>
        page.evaluate(() => {
            const view = window.app.workspace.getMostRecentLeaf()!.view;
            return { type: view.getViewType(), file: view.getState().file, mode: view.getState().mode };
        });
    await expect.poll(opened).toEqual({ type: "markdown", file: "Notes/2026-03-11.md", mode: "source" });
    await expect(page.locator(".workspace-leaf.mod-active .cm-editor")).toBeVisible();

    await page.evaluate(() => window.app.commands.executeCommandById("app:go-back"));
    await expect(page.locator(`${STREAM} .view-header-title`)).toHaveText("2026-03-11");
});

test("is the rightmost of the header's buttons, and leaves the title its room", async ({ obsidian }, testInfo) => {
    const { page } = obsidian;
    // At the top, where a phone's header shows (D-249).
    await openStream(page);
    const header = page.locator(`${STREAM} .view-header`);

    const labels = await header
        .locator(".view-action")
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    expect(labels.filter((l) => l !== "More options").at(-1)).toBe("Edit current note");
    // The title shows the whole date, not cut short.
    const title = header.locator(".view-header-title");
    await expect(title).toHaveText(/^\d{4}-\d\d-\d\d$/);
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await header.screenshot({ path: testInfo.outputPath("header.png") });
});

// On a phone, the header's buttons on the right are narrower than Obsidian's
// 44 px square, and its pills closer, to leave the title more room (D-269).
test("on a phone, has the buttons on the right 40 px wide", async ({ obsidian, mobileLayout }, testInfo) => {
    test.skip(!mobileLayout, "only a phone's header floats over the text");
    const { page } = obsidian;
    await openStream(page);
    const header = page.locator(`${STREAM} .view-header`);

    const widths = await header
        .locator(".view-actions .view-action:visible")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    expect(widths).toEqual([40, 40, 40, 40]);
    // The sidebar's toggle on the left keeps Obsidian's square.
    const toggle = await header.locator(".view-header-left .view-action").evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.width === box.height;
    });
    expect(toggle).toBe(true);

    await header.screenshot({ path: testInfo.outputPath("header.png") });
});

test("on a phone, keeps a title too long to fit 8 px from the pills beside it", async ({ obsidian, mobileLayout }) => {
    test.skip(!mobileLayout, "only a phone's header floats over the text");
    const { page } = obsidian;
    await openStream(page);

    // Measured as the title is set, before the stream names a note again.
    const gaps = await page.locator(`${STREAM} .view-header`).evaluate((header) => {
        header.querySelector(".view-header-title")!.textContent = "Wednesday, September 30, 2026";
        const pills = [".view-header-left", ".view-header-title-container", ".view-actions"].map((s) =>
            header.querySelector(s)!.getBoundingClientRect()
        );
        return [pills[1]!.left - pills[0]!.right, pills[2]!.left - pills[1]!.right];
    });
    expect(gaps).toEqual([8, 8]);
});
