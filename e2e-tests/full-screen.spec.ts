import type { Locator, Page } from "@playwright/test";
import {
    test,
    expect,
    openStream,
    seededDate,
    SEEDED_DAYS,
    clickInHeader,
    phoneAs,
    untilAnimationsEnd,
    untilSettled,
} from "./obsidian";

// On a phone, Obsidian's Auto full screen hides the header and navbar while a
// note scrolls down, and shows them while it scrolls up. The stream does the
// same (D-249).

const HIDDEN = "is-hidden-nav";

/**
 * Where the active tab's header ends while it shows, even while it is hidden:
 * hiding only moves it up.
 */
function headerBottom(page: Page): Promise<number> {
    return page.locator(".workspace-leaf.mod-active .view-header").evaluate((header) => {
        const moved = new DOMMatrix(getComputedStyle(header).transform).m42;
        return header.getBoundingClientRect().bottom - moved;
    });
}

/**
 * How far below a phone's floating header a view's content starts. Obsidian's
 * `--view-top-spacing` leaves 8 px below the header's 44 px, and the header's
 * 1 px border reaches into that room.
 */
const GAP_BELOW_HEADER = 7;

/** How far below the header's end the stream puts its top. */
async function lineBelowHeader(page: Page, container: Locator): Promise<number> {
    const line = await container.evaluate((stream) => window.visibleTop(stream.parentElement!));
    return line - (await headerBottom(page));
}

/** Jumps the stream to `date` through its header's jump list. */
async function jumpTo(page: Page, date: string): Promise<void> {
    await clickInHeader(page, page.locator('.view-action[aria-label="Jump to date"]'));
    const prompt = page.locator(".prompt");
    await prompt.locator("input.prompt-input").fill(date);
    await prompt.locator(".suggestion-item").first().click();
    await expect(prompt).toBeHidden();
}

/** Records in `window.changes` each time the bars hide or show. */
function recordBars(page: Page): Promise<void> {
    return page.evaluate(() => {
        const changes: string[] = [];
        let hidden = document.body.classList.contains("is-hidden-nav");
        new MutationObserver(() => {
            if (document.body.classList.contains("is-hidden-nav") === hidden) return;
            hidden = !hidden;
            changes.push(hidden ? "hidden" : "shown");
        }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
        (window as unknown as { changes: string[] }).changes = changes;
    });
}

const barChanges = (page: Page) => page.evaluate(() => (window as unknown as { changes: string[] }).changes);

/**
 * Scrolls the stream's pane by `px`, a wheel step at a time, from inside the
 * pane: the stream's own top leaves the screen as it scrolls.
 */
async function wheel(page: Page, container: Locator, px: number): Promise<void> {
    const box = (await container.locator("xpath=..").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    const step = Math.sign(px) * 100;
    for (let moved = 0; Math.abs(moved) < Math.abs(px); moved += step) {
        await page.mouse.wheel(0, step);
        // eslint-disable-next-line no-restricted-syntax -- a wheel's pace, not a wait.
        await page.waitForTimeout(16);
    }
}

// The stream keeps the reader's place itself only on iOS (D-036), so each
// platform measures the reader's scrolling its own way.
for (const os of ["ios", "android"] as const) {
    test.describe(`Auto full screen, as ${os}`, () => {
        test.skip(({ mobileLayout }) => !mobileLayout, "only a phone hides its bars");
        let undo: () => Promise<void>;
        test.beforeEach(async ({ obsidian }) => {
            undo = await phoneAs(obsidian, os);
        });
        test.afterEach(() => undo());

        test("hides the bars while the stream scrolls down, and shows them while it scrolls up", async ({
            obsidian,
        }) => {
            const { page } = obsidian;
            const container = await openStream(page);

            await wheel(page, container, 600);
            await expect(page.locator("body")).toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
            await expect(page.locator(".mobile-navbar")).toHaveCSS("opacity", "0");

            await wheel(page, container, -200);
            await expect(page.locator("body")).not.toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
        });

        // A style they inherit would be worked out again for everything in
        // them, as the scroll starts (D-300).
        test("changes no style the notes inherit as it hides the bars", async ({ obsidian }) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const masks = () =>
                container
                    .locator(".daily-note-title")
                    .first()
                    .evaluate((title) => {
                        const style = getComputedStyle(title);
                        return ["--view-top-fade-mask", "--view-bottom-fade-mask"].map((name) =>
                            style.getPropertyValue(name)
                        );
                    });
            const shown = await masks();

            await wheel(page, container, 600);
            await expect(page.locator("body")).toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));

            expect(await masks()).toEqual(shown);
        });

        // Every other e2e test measures from this line, so this checks it
        // against the header itself.
        test("puts the stream's top just below the header, shown or hidden", async ({ obsidian }) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const shown = await lineBelowHeader(page, container);
            await wheel(page, container, 600);
            await expect(page.locator("body")).toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
            const hidden = await lineBelowHeader(page, container);

            expect(shown).toBeCloseTo(GAP_BELOW_HEADER, 1);
            expect(hidden).toBeCloseTo(GAP_BELOW_HEADER, 1);
        });

        // A note's text starts below the floating header, runs under it, and
        // moves up into its place when it hides. The stream's does the same
        // (D-249).
        test("starts the stream below the header, and fills the header's place once it hides", async ({
            obsidian,
        }, info) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const header = await headerBottom(page);
            const title = (await container.locator(".daily-note-title").first().boundingBox())!;
            expect(title.y, "the first note starts below the header").toBeGreaterThanOrEqual(header);

            await wheel(page, container, 600);
            await expect(page.locator("body")).toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
            await expect(page.locator(".workspace-leaf.mod-active .view-header")).toHaveCSS("opacity", "0");

            const pane = (await container.locator("xpath=..").boundingBox())!;
            const inStream = await page.evaluate(
                // Under the hidden header's tap area, which a note has too.
                ({ x, y }) =>
                    document.elementsFromPoint(x, y).some((el) => el.closest(".daily-notes-stream-container")),
                { x: pane.x + pane.width / 2, y: header / 2 }
            );
            await page.screenshot({ path: info.outputPath("hidden.png") });
            expect(inStream, "a note shows where the header was").toBe(true);
        });

        test("jumps to a date with its note just below the header", async ({ obsidian }) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const header = await headerBottom(page);
            const date = seededDate(SEEDED_DAYS - 3);

            await jumpTo(page, date);

            const note = container.locator(`.daily-note-block[data-source-path="Notes/${date}.md"]`);
            const below = () => note.evaluate((el) => el.getBoundingClientRect().top);
            await untilSettled(page);
            expect((await below()) - header, "note below the header").toBeCloseTo(GAP_BELOW_HEADER, 0);
        });

        // Through the header, the line looked like part of it (D-308).
        test("jumps to a date with the line above its note clear of the header", async ({ obsidian }, info) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const date = seededDate(SEEDED_DAYS - 3);

            await jumpTo(page, date);
            await untilSettled(page);

            const line = await container
                .locator(`.daily-note-block[data-source-path="Notes/${date}.md"]`)
                .evaluate((note) => note.previousElementSibling!.getBoundingClientRect().bottom);
            const title = page.locator(".workspace-leaf.mod-active .view-header-title-container");
            await page.screenshot({ path: info.outputPath("jumped.png") });
            expect((await title.boundingBox())!.y - line, "line above the header").toBeGreaterThanOrEqual(8);
        });

        // The text scrolls under the title, as under the buttons beside it.
        test("raises the title like the header's buttons", async ({ obsidian }) => {
            const { page } = obsidian;
            await openStream(page);
            const header = page.locator(".workspace-leaf.mod-active .view-header");
            const look = (el: Element) => {
                const style = getComputedStyle(el);
                return [
                    style.backgroundColor,
                    style.backgroundImage,
                    style.backdropFilter,
                    style.boxShadow,
                    style.height,
                ];
            };

            const title = await header.locator(".view-header-title-container").evaluate(look);

            expect(title).toEqual(await header.locator(".view-actions").evaluate(look));
            expect(title[0], "a background of its own").not.toBe("rgba(0, 0, 0, 0)");
        });

        // iOS and Android draw the header's buttons themselves then, too wide
        // for all of them to fit beside the title. They leave out a button that
        // is not displayed (D-302).
        test("keeps only the pencil beside the title with the native interface", async ({ obsidian }) => {
            const { page } = obsidian;
            await openStream(page);
            const shown = () =>
                page
                    .locator(".workspace-leaf.mod-active .view-actions .view-action")
                    .evaluateAll((buttons) =>
                        buttons.flatMap((el) =>
                            (el as HTMLElement).offsetParent === null ? [] : [el.getAttribute("aria-label")]
                        )
                    );
            expect(await shown()).toEqual(["Find in stream", "Jump to date", "Edit current note", "More options"]);

            await page.evaluate(() => document.body.classList.add("has-native-chrome"));
            try {
                expect(await shown()).toEqual(["Edit current note", "More options"]);
            } finally {
                await page.evaluate(() => document.body.classList.remove("has-native-chrome"));
            }
        });

        // iOS fades its own buttons where they are, and blurs them (D-306).
        test("fades the title where it is with the native interface", async ({ obsidian }) => {
            const { page } = obsidian;
            await openStream(page);
            const header = page.locator(".workspace-leaf.mod-active .view-header");
            type Look = { opacity: number; moved: number; blurred: boolean };
            type Recorder = { looks: Look[]; stopLooks: () => void };
            /** The header's look at each frame, until its animations end. */
            const fade = async (hide: boolean) => {
                await header.evaluate((el, hide) => {
                    const frames: Look[] = [];
                    const look = () => {
                        const style = getComputedStyle(el);
                        frames.push({
                            opacity: Number(style.opacity),
                            moved: new DOMMatrix(style.transform).m42,
                            blurred: style.filter !== "none" && style.filter !== "blur(0px)",
                        });
                    };
                    let next = 0;
                    const eachFrame = () => {
                        look();
                        next = requestAnimationFrame(eachFrame);
                    };
                    document.body.classList.toggle("is-hidden-nav", hide);
                    eachFrame();
                    Object.assign(window, {
                        looks: frames,
                        stopLooks: () => {
                            cancelAnimationFrame(next);
                            look();
                        },
                    });
                }, hide);
                await untilAnimationsEnd(page);
                return page.evaluate(() => {
                    const recorder = window as unknown as Recorder;
                    recorder.stopLooks();
                    return recorder.looks;
                });
            };

            await page.evaluate(() => document.body.classList.add("has-native-chrome"));
            try {
                for (const hide of [true, false]) {
                    const frames = await fade(hide);
                    const partly = frames.filter(({ opacity }) => opacity > 0 && opacity < 1);
                    expect(partly.length, "frames of the fade").toBeGreaterThan(0);
                    expect(partly.filter(({ moved }) => moved !== 0)).toEqual([]);
                    expect(partly.some(({ blurred }) => blurred)).toBe(true);
                    // Hidden, it leaves its tap area where Obsidian puts it.
                    const last = frames.at(-1)!;
                    expect([last.opacity, last.moved < 0]).toEqual(hide ? [0, true] : [1, false]);
                }
            } finally {
                await page.evaluate(() => document.body.classList.remove("has-native-chrome", "is-hidden-nav"));
            }
        });

        test("centers the title between the header's buttons", async ({ obsidian }) => {
            const { page } = obsidian;
            await openStream(page);
            const header = page.locator(".workspace-leaf.mod-active .view-header");
            const box = (selector: string) =>
                header.locator(selector).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
            const left = await box(".view-header-left");
            const title = await box(".view-header-title-container");
            const actions = await box(".view-actions");

            const before = title.left - left.right;
            const after = actions.left - title.right;

            expect(after - before).toBeCloseTo(0, 0);
        });

        // The stream moves its own scroll as notes draw and load. A move it
        // makes itself must not bring the bars back while the reader scrolls
        // down.
        test("keeps the bars hidden while notes load during a long scroll down", async ({ obsidian }) => {
            const { page } = obsidian;
            const container = await openStream(page);
            await wheel(page, container, 300);
            await expect(page.locator("body")).toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
            await recordBars(page);

            await wheel(page, container, 6000);
            // Notes go on drawing after the last wheel step.
            await untilSettled(page);

            expect(await barChanges(page)).toEqual([]);
        });

        // Scrolling up from a date jumped to draws the notes above, and the
        // stream moves its scroll down to keep the reader's place. That move
        // must not hide the bars while the reader scrolls up.
        test("keeps the bars shown while notes draw above during a scroll up", async ({ obsidian }) => {
            const { page } = obsidian;
            await page.evaluate(() => window.app.plugins.plugins["daily-notes-stream"].layoutMemory.forgetAll());
            const container = await openStream(page);
            await jumpTo(page, seededDate(SEEDED_DAYS - 1));
            await wheel(page, container, -100);
            await expect(page.locator("body")).not.toHaveClass(new RegExp(`\\b${HIDDEN}\\b`));
            await recordBars(page);

            await wheel(page, container, -6000);
            // Notes go on drawing after the last wheel step.
            await untilSettled(page);

            expect(await barChanges(page)).toEqual([]);
        });
    });
}
