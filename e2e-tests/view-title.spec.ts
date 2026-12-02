import type { Locator, Page } from "@playwright/test";
import { test, expect, openStream, restoreNote, untilSettled, writeNote } from "./obsidian";

// The stream's header shows the note being read; its tab keeps the stream's
// name (D-254).

const STREAM = '.workspace-leaf-content[data-type="daily-notes-stream-view"]';

/**
 * Scrolls until `path`'s top stays a fifth of the way down, below the note
 * above. Notes above change height as they render, so one scroll may not land.
 */
async function scrollToNote(container: Locator, path: string) {
    const block = container.locator(`.daily-note-block[data-source-path="${path}"]`);
    await expect
        .poll(() =>
            block.evaluate((el) => {
                const pane = el.closest(".view-content")!;
                const offset = el.getBoundingClientRect().top - window.visibleTop(pane);
                const off = offset - pane.clientHeight * 0.2;
                pane.scrollTop += off;
                return Math.abs(off) < 2;
            })
        )
        .toBe(true);
}

test("shows the note being read in the header, and follows the scroll", async ({ obsidian }) => {
    const { page } = obsidian;
    const container = await openStream(page);
    const title = page.locator(`${STREAM} .view-header-title`);

    await scrollToNote(container, "Notes/2026-03-11.md");
    await expect(title).toHaveText("2026-03-11");

    await scrollToNote(container, "Notes/2026-03-09.md");
    await expect(title).toHaveText("2026-03-09");
});

test("keeps the stream's name in its tab", async ({ obsidian }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "The phone layout shows no tabs.");
    const { page } = obsidian;
    const container = await openStream(page);

    await scrollToNote(container, "Notes/2026-03-11.md");

    const tab = page.locator('.workspace-tab-header[data-type="daily-notes-stream-view"]');
    await expect(page.locator(`${STREAM} .view-header-title`)).toHaveText("2026-03-11");
    await expect(tab.locator(".workspace-tab-header-inner-title")).toHaveText("Daily Notes Stream");
});

/**
 * Scrolls until the top of `path`'s title stays `by` px below the middle of
 * what shows of the pane, or above it for a negative `by`.
 */
async function scrollTitleToMiddle(container: Locator, path: string, by: number) {
    const title = container.locator(`.daily-note-block[data-source-path="${path}"] > .daily-note-header`);
    await expect
        .poll(() =>
            title.evaluate((el, by) => {
                const pane = el.closest(".view-content")!;
                const middle = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
                const off = el.getBoundingClientRect().top - middle - by;
                pane.scrollTop += off;
                return Math.abs(off) < 2;
            }, by)
        )
        .toBe(true);
}

/**
 * Once the stream settles: the header's title, and the name of the note under
 * the middle of what shows of the pane (D-220, D-241).
 */
async function titleAndMiddle(page: Page) {
    await untilSettled(page);
    return page.locator(STREAM).evaluate((leaf) => {
        const pane = leaf.querySelector(".view-content")!;
        const middle = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
        const blocks = [...pane.querySelectorAll<HTMLElement>(".daily-note-block")];
        // A note is read from the top of its title down (D-241).
        const top = (b: HTMLElement) => (b.querySelector(".daily-note-header") ?? b).getBoundingClientRect().top;
        const under = blocks.filter((b) => top(b) <= middle).pop() ?? blocks[0]!;
        const path = pane.scrollTop === 0 ? blocks[0]!.dataset.sourcePath! : under.dataset.sourcePath!;
        return {
            title: leaf.querySelector(".view-header-title")!.textContent,
            middle: path.split("/").pop()!.replace(/\.md$/, ""),
        };
    });
}

const ABOVE = "Notes/2026-03-12.md";
const BELOW = "Notes/2026-03-11.md";
const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a section tall enough to move the note below.`);

test.describe("follows the note in the middle when the layout moves without a scroll", () => {
    let before: string | null;
    test.beforeEach(async ({ obsidian }) => {
        before = await writeNote(obsidian.page, ABOVE, ["## Tall", "", ...LONG.map((l) => `${l}\n`)].join("\n"));
    });
    test.afterEach(async ({ obsidian }) => {
        await restoreNote(obsidian.page, ABOVE, before);
        await obsidian.page.evaluate(() => window.app.workspace.rightSplit.collapse());
    });

    test("a note above grows", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        await scrollToNote(container, BELOW);
        await scrollTitleToMiddle(container, BELOW, -40);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-11", middle: "2026-03-11" });

        await writeNote(
            page,
            ABOVE,
            ["## Tall", "", ...LONG.map((l) => `${l}\n`), ...LONG.map((l) => `${l}\n`)].join("\n")
        );

        const { title, middle } = await titleAndMiddle(page);
        expect(title).toBe(middle);
    });

    test("a section above is folded", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        await scrollToNote(container, BELOW);
        await scrollTitleToMiddle(container, BELOW, 40);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-12", middle: "2026-03-12" });

        const tall = container.locator(`.daily-note-block[data-source-path="${ABOVE}"] h2`, { hasText: "Tall" });
        await tall.locator(".collapse-indicator").first().click();

        const { title, middle } = await titleAndMiddle(page);
        expect(title).toBe(middle);
        await tall.locator(".collapse-indicator").first().click();
    });

    test("the pane narrows", async ({ obsidian }, testInfo) => {
        test.skip(testInfo.project.name !== "desktop", "The phone's sidebar covers the stream without resizing it.");
        const { page } = obsidian;
        const container = await openStream(page);
        await page.evaluate(() => window.app.workspace.rightSplit.collapse());
        await scrollToNote(container, BELOW);
        await scrollTitleToMiddle(container, BELOW, -40);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-11", middle: "2026-03-11" });

        await page.evaluate(() => window.app.workspace.rightSplit.expand());

        const { title, middle } = await titleAndMiddle(page);
        expect(title).toBe(middle);
    });
});

test("follows a new note added above at the top of the stream", async ({ obsidian }) => {
    const { page } = obsidian;
    const path = "Notes/2026-12-31.md";
    await openStream(page);
    await page.locator(`${STREAM} .view-content`).evaluate((pane) => (pane.scrollTop = 0));
    await titleAndMiddle(page);

    const before = await writeNote(page, path, "## Morning\n\nA new day.\n");
    try {
        const { title, middle } = await titleAndMiddle(page);
        expect(title).toBe(middle);
    } finally {
        await restoreNote(page, path, before);
    }
});
