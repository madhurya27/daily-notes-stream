import type { Page } from "@playwright/test";
import { test, expect, openStream, SEEDED_DAYS, untilIdleReadsDone } from "./obsidian";

/** How many notes the stream's idle reader has still to read. */
const unread = (page: Page) =>
    page.evaluate(
        () =>
            (
                window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0].view.idleReads as {
                    unread: unknown[];
                }
            ).unread.length
    );

// The first search reads every note, which a Windows desktop took about 10 s
// to do from disk (D-263).
test.describe("reading notes while idle", () => {
    test("pauses while the reader scrolls, and reads every note once they stop", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        const box = (await container.locator("xpath=..").boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 200);
        // Starts it again, so the idle time is counted from here.
        await page.evaluate(() =>
            (
                window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0].view.idleReads as {
                    start(): void;
                }
            ).start()
        );

        // Two seconds of wheel steps, twice the idle time.
        for (let step = 0; step < 20; step++) {
            await page.mouse.wheel(0, step % 2 === 0 ? 100 : -100);
            // eslint-disable-next-line no-restricted-syntax -- a reader's pace, not a wait.
            await page.waitForTimeout(100);
        }
        expect(await unread(page)).toBe(SEEDED_DAYS);

        await untilIdleReadsDone(page);
        expect(await unread(page)).toBe(0);
    });
});
