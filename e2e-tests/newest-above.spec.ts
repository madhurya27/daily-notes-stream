import type { Page } from "@playwright/test";
import {
    test,
    expect,
    openStream,
    restoreNote,
    untilSettled,
    writeNote,
    untilScrollEnds,
    untilAnimationsEnd,
} from "./obsidian";

const LEAF = '.workspace-leaf-content[data-type="daily-notes-stream-view"]';
/** A dot on Scroll to top, or an arrow before a phone's title. */
const CUE = `${LEAF} .daily-notes-stream-newest-above`;

/** The path of a note dated the day after the newest one. */
async function dayAfterNewest(page: Page): Promise<string> {
    const newest = await page.locator(`${LEAF} .daily-note-block`).first().getAttribute("data-source-path");
    const [, folder, date] = /^(.*\/)?(\d{4}-\d{2}-\d{2})\.md$/.exec(newest!)!;
    const next = new Date(Date.parse(date!) + 86_400_000).toISOString().slice(0, 10);
    return `${folder ?? ""}${next}.md`;
}

/**
 * Whether any of the note at `path` shows in the pane, below what a phone's
 * floating header covers.
 */
const inSight = (page: Page, path: string) =>
    page.locator(`${LEAF} .daily-note-block[data-source-path="${path}"]`).evaluate((block) => {
        const scroller = block.closest(".daily-notes-stream-container")!.parentElement!;
        const pane = scroller.getBoundingClientRect();
        const covered = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
        const box = block.getBoundingClientRect();
        return box.bottom > pane.top + covered && box.top < pane.bottom;
    });

/**
 * Runs `scene` once a note dated after the newest arrives, as from a sync,
 * while the newest note is just out of sight: at the very top, Chromium shows a
 * note added above, where iOS keeps the place. Deletes the note after.
 */
async function withNewNoteAbove(page: Page, scene: (path: string) => Promise<void>): Promise<void> {
    await openStream(page);
    await page.locator(`${LEAF} .view-content`).evaluate((pane) => {
        const newest = pane.querySelector<HTMLElement>(".daily-note-block")!;
        pane.scrollTop = newest.offsetHeight + 100;
    });
    await untilSettled(page);
    await expect(page.locator(CUE)).toBeHidden();

    const path = await dayAfterNewest(page);
    const before = await writeNote(page, path, "## Morning\n\nSynced from another device.\n");
    try {
        await scene(path);
    } finally {
        await restoreNote(page, path, before);
    }
}

test("a new newest note out of sight shows a cue until Scroll to top brings it into sight", async ({ obsidian }) => {
    const { page } = obsidian;
    await withNewNoteAbove(page, async (path) => {
        await expect(page.locator(CUE)).toBeVisible();
        expect(await inSight(page, path), "the new note, kept out of sight").toBe(false);

        await untilScrollEnds(page.locator(`${LEAF} .view-content`), () =>
            page.evaluate(() => window.app.commands.executeCommandById("daily-notes-stream:scroll-to-top"))
        );
        expect(await inSight(page, path)).toBe(true);
        await expect(page.locator(CUE)).toBeHidden();
    });
});

test("on a phone, the arrow fits in the title's box, before the title", async ({ obsidian, mobileLayout }, info) => {
    test.skip(!mobileLayout, "only a phone has the arrow");
    const { page } = obsidian;
    await withNewNoteAbove(page, async () => {
        // Scrolled down, a phone's header slides away; a scroll up brings it
        // back, with the arrow.
        await page.locator(`${LEAF} .view-content`).evaluate((pane) => (pane.scrollTop -= 60));
        // The stream hears the scroll in the next frame, and the header then
        // slides in.
        await untilSettled(page);
        await untilAnimationsEnd(page);
        expect(
            await page.locator(`${LEAF} .view-header`).evaluate((el) => el.getBoundingClientRect().top)
        ).toBeGreaterThanOrEqual(0);
        await expect(page.locator(CUE)).toBeVisible();
        const box = (selector: string) =>
            page.locator(`${LEAF} ${selector}`).evaluate((el) => el.getBoundingClientRect());
        const container = await box(".view-header-title-container");
        const arrow = await box(".daily-notes-stream-newest-above");
        const title = await box(".view-header-title");
        await page.locator(`${LEAF} .view-header`).screenshot({ path: info.outputPath("header.png") });

        expect(arrow.left, "inside the box's left edge").toBeGreaterThan(container.left);
        expect(arrow.right, "before the title").toBeLessThanOrEqual(title.left);
        expect(title.right, "the title inside the box's right edge").toBeLessThan(container.right);
        const clipped = await page
            .locator(`${LEAF} .view-header-title`)
            .evaluate((el) => el.scrollWidth > el.clientWidth);
        expect(clipped, "the title cut off").toBe(false);
    });
});

// At a scroll of exactly 0, Chromium lets a note added above push the text
// down; anywhere else it keeps the place. The reader is never moved (D-274).
test("at the very top, a new newest note lands above, leaving the note being read in place", async ({ obsidian }) => {
    const { page } = obsidian;
    await openStream(page);
    await page.locator(`${LEAF} .view-content`).evaluate((pane) => (pane.scrollTop = 0));
    await untilSettled(page);
    const reading = await page.locator(`${LEAF} .daily-note-block`).first().getAttribute("data-source-path");
    const top = () =>
        page
            .locator(`${LEAF} .daily-note-block[data-source-path="${reading}"]`)
            .evaluate((block) => block.getBoundingClientRect().top);
    const title = page.locator(`${LEAF} .view-header-title`);
    const before = { top: await top(), title: await title.textContent() };

    const path = await dayAfterNewest(page);
    const written = await writeNote(page, path, "## Morning\n\nSynced from another device.\n");
    try {
        await expect(page.locator(CUE)).toBeVisible();
        await untilSettled(page);
        expect(await top(), "where the note being read is").toBeCloseTo(before.top, 0);
        expect(await inSight(page, path), "the new note").toBe(false);
        await expect(title).toHaveText(before.title!);
    } finally {
        await restoreNote(page, path, written);
    }
});
