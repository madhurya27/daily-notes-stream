import type { Locator, Page } from "@playwright/test";
import { test, expect, clickInHeader, openStream, restoreNote, untilSettled, writeNote } from "./obsidian";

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

// The year shows only outside the current year (D-266).
test("shows the date short with Short dates in the header", async ({ obsidian }) => {
    const { page } = obsidian;
    const container = await openStream(page);
    await scrollToNote(container, "Notes/2026-03-11.md");
    const title = page.locator(`${STREAM} .view-header-title`);
    await expect(title).toHaveText("2026-03-11");

    const shortDates = (on: boolean) =>
        page.evaluate(async (on) => {
            const plugin = window.app.plugins.plugins["daily-notes-stream"];
            plugin.settings.shortHeaderDates = on;
            await plugin.saveSettings();
        }, on);
    await shortDates(true);
    await expect(title).toHaveText(/^11 Mar( 2026)?$/);

    await shortDates(false);
    await expect(title).toHaveText("2026-03-11");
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

// The reader didn't move, so the header doesn't either, even once another note
// is under the middle. A resize is the reader's own (D-273).
test.describe("when the layout moves without a scroll", () => {
    let before: string | null;
    test.beforeEach(async ({ obsidian }) => {
        before = await writeNote(obsidian.page, ABOVE, ["## Tall", "", ...LONG.map((l) => `${l}\n`)].join("\n"));
    });
    test.afterEach(async ({ obsidian }) => {
        await restoreNote(obsidian.page, ABOVE, before);
        await obsidian.page.evaluate(() => window.app.workspace.rightSplit.collapse());
    });

    test("keeps its note as a note above grows", async ({ obsidian }) => {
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

        await untilSettled(page);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-11", middle: "2026-03-12" });
    });

    test("keeps its note as a section above is folded", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        await scrollToNote(container, BELOW);
        await scrollTitleToMiddle(container, BELOW, 40);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-12", middle: "2026-03-12" });

        const tall = container.locator(`.daily-note-block[data-source-path="${ABOVE}"] h2`, { hasText: "Tall" });
        // On a phone the arrow is above the screen. A click from Playwright
        // would scroll it into view first, a scroll that is the reader's.
        const fold = () =>
            tall
                .locator(".collapse-indicator")
                .first()
                .evaluate((el: HTMLElement) => el.click());
        await fold();

        // A tap that scrolls nothing keeps the note (D-256).
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-12", middle: "2026-03-11" });
        await fold();
    });

    test("follows the middle once the pane narrows", async ({ obsidian }, testInfo) => {
        test.skip(testInfo.project.name !== "desktop", "The phone's sidebar covers the stream without resizing it.");
        const { page } = obsidian;
        const container = await openStream(page);
        await page.evaluate(() => window.app.workspace.rightSplit.collapse());
        await scrollToNote(container, BELOW);
        await scrollTitleToMiddle(container, BELOW, -40);
        expect(await titleAndMiddle(page)).toEqual({ title: "2026-03-11", middle: "2026-03-11" });

        await page.evaluate(() => window.app.workspace.rightSplit.expand());

        // Resizing is the reader's own action, so the header follows (D-273).
        // The text above rewraps taller, and the note above reaches the middle
        // once the sidebar is open.
        await expect.poll(() => titleAndMiddle(page)).toEqual({ title: "2026-03-12", middle: "2026-03-12" });
    });
});

test("keeps its note when a new note is added above at the top of the stream", async ({ obsidian }) => {
    const { page } = obsidian;
    const path = "Notes/2026-12-31.md";
    await openStream(page);
    await page.locator(`${STREAM} .view-content`).evaluate((pane) => (pane.scrollTop = 0));
    const { title: named } = await titleAndMiddle(page);

    const before = await writeNote(page, path, "## Morning\n\nA new day.\n");
    try {
        await expect(page.locator(`${STREAM} .daily-note-block`).first()).toHaveAttribute("data-source-path", path);
        expect((await titleAndMiddle(page)).title).toBe(named);
    } finally {
        await restoreNote(page, path, before);
    }
});

/** One frame: the header's title, and the note under the pane's middle. */
interface Frame {
    title: string;
    middle: string;
}

/**
 * Every frame from running `command` until nothing has changed for 60 frames.
 * The middle is found as `titleAndMiddle` finds it.
 */
function framesAfter(page: Page, command: string): Promise<Frame[]> {
    return page.evaluate(async (command) => {
        const frames: Frame[] = [];
        const read = (): Frame => {
            const leaf = document.querySelector(".workspace-leaf.mod-active")!;
            const title = leaf.querySelector(".view-header-title")?.textContent ?? "";
            const pane = leaf.querySelector(".daily-notes-stream-container")?.parentElement;
            const blocks = pane ? [...pane.querySelectorAll<HTMLElement>(".daily-note-block")] : [];
            if (!pane || blocks.length === 0) return { title, middle: "" };
            // As `window.visibleTop`, which only `openStream` defines.
            const { top: paneTop, bottom } = pane.getBoundingClientRect();
            const middle = (paneTop + (parseFloat(getComputedStyle(pane).scrollPaddingTop) || 0) + bottom) / 2;
            const top = (b: HTMLElement) => (b.querySelector(".daily-note-header") ?? b).getBoundingClientRect().top;
            const under =
                pane.scrollTop === 0 ? blocks[0]! : (blocks.filter((b) => top(b) <= middle).pop() ?? blocks[0]!);
            return { title, middle: under.dataset.sourcePath!.split("/").pop()!.replace(/\.md$/, "") };
        };
        window.app.commands.executeCommandById(command);
        for (let quiet = 0; quiet < 60; quiet++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const frame = read();
            const last = frames.at(-1);
            if (last?.title !== frame.title || last.middle !== frame.middle) quiet = 0;
            frames.push(frame);
        }
        return frames;
    }, command);
}

/**
 * The frames whose header names a note other than the one in the middle. A
 * frame is read before its layout, so the header may name the last frame's.
 */
function namedWrongly(frames: Frame[]): Frame[] {
    return frames.filter(
        ({ title }, i) =>
            title !== "" &&
            title !== "Daily Notes Stream" &&
            title !== frames[i]!.middle &&
            title !== frames[i - 1]?.middle
    );
}

// The stream starts at the top, then moves to its place, and its notes settle.
// The header names only a note a frame shows in the middle, and ends on the
// place's note.
test.describe("opened at a place, names only the note in the middle", () => {
    const note = "Notes/2026-03-06.md";

    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(() => window.app.workspace.detachLeavesOfType("markdown"));
    });

    test("from Show in stream", async ({ obsidian }) => {
        const { page } = obsidian;
        await page.evaluate(async (path) => {
            await window.app.workspace.getLeaf(false).openFile(window.app.vault.getFileByPath(path)!);
        }, note);

        const frames = await framesAfter(page, "daily-notes-stream:show-in-stream");

        expect(namedWrongly(frames)).toEqual([]);
        expect(frames.at(-1)!.title).toBe("2026-03-06");
    });

    test("from Back", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        await scrollToNote(container, note);
        await expect(page.locator(`${STREAM} .view-header-title`)).toHaveText("2026-03-06");
        await page.evaluate(async () => {
            await window.app.workspace.getLeaf(false).openFile(window.app.vault.getFileByPath("Reading list.md")!);
        });
        await expect(container).toHaveCount(0);

        const frames = await framesAfter(page, "app:go-back");

        expect(namedWrongly(frames)).toEqual([]);
        expect(frames.at(-1)!.title).toBe("2026-03-06");
    });
});

// A short note never reaches the middle, but a jump or a search step asked for
// it. It stays the note being read until the reader scrolls (D-256).
test.describe("names the note a jump or a search step goes to", () => {
    const short = "Notes/2026-03-08.md";
    let before: string | null;

    test.beforeEach(async ({ obsidian }) => {
        before = await writeNote(obsidian.page, short, "A short day with a quagga in it.\n");
    });
    test.afterEach(async ({ obsidian }) => {
        await restoreNote(obsidian.page, short, before);
    });

    test("from Jump to date, until the reader scrolls", async ({ obsidian }) => {
        const { page } = obsidian;
        await openStream(page);
        await clickInHeader(page, page.locator('.view-action[aria-label="Jump to date"]'));
        const prompt = page.locator(".prompt");
        await prompt.locator("input.prompt-input").fill("2026-03-08");
        await prompt.locator(".suggestion-item").first().click();

        const jumped = await titleAndMiddle(page);
        expect(jumped.title).toBe("2026-03-08");
        expect(jumped.middle, "a short note, below the middle").not.toBe("2026-03-08");

        const pane = page.locator(`${STREAM} .view-content`);
        const scrollTop = () => pane.evaluate((el) => el.scrollTop);
        const before = await scrollTop();
        const box = (await pane.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 40);
        await expect.poll(scrollTop).not.toBe(before);
        const scrolled = await titleAndMiddle(page);
        expect(scrolled.title).toBe(scrolled.middle);
    });

    test("from a search step", async ({ obsidian }) => {
        const { page } = obsidian;
        await openStream(page);
        await clickInHeader(page, page.locator('.view-action[aria-label="Search"]'));
        const bar = page.locator(".daily-notes-search");
        await bar.locator("input").fill("quagga");
        await expect(bar.locator(".document-search-count")).toHaveText("1 note");
        await page.keyboard.press("Enter");
        await expect(bar.locator(".document-search-count")).toHaveText("1 / 1");

        expect((await titleAndMiddle(page)).title).toBe("2026-03-08");
    });

    // A match near the stream's top can't be centered, so the pane stays at
    // the top, where the first note is the one being read.
    test("from a search step to the second note, at the stream's top", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        const [first, second] = await container
            .locator(".daily-note-block")
            .evaluateAll((blocks) => blocks.slice(0, 2).map((b) => (b as HTMLElement).dataset.sourcePath!));
        const shortFirst = await writeNote(page, first!, "A short day.\n");
        const okapi = await writeNote(page, second!, "An okapi, first thing.\n");
        try {
            await clickInHeader(page, page.locator('.view-action[aria-label="Search"]'));
            const bar = page.locator(".daily-notes-search");
            await bar.locator("input").fill("okapi");
            await expect(bar.locator(".document-search-count")).toHaveText("1 note");
            await page.keyboard.press("Enter");
            await expect(bar.locator(".document-search-count")).toHaveText("1 / 1");

            const { title, middle } = await titleAndMiddle(page);
            expect(middle, "the pane at the top names the first note").toBe(name(first!));
            expect(title).toBe(name(second!));
        } finally {
            await restoreNote(page, second!, okapi);
            await restoreNote(page, first!, shortFirst);
        }
    });
});

/** A note's name, as the header shows it in the seeded vault. */
const name = (path: string) => path.split("/").pop()!.replace(/\.md$/, "");
