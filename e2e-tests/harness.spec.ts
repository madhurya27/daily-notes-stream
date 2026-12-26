import {
    test,
    expect,
    HIDES_WINDOW,
    LAYOUT_VIEWPORT,
    openStream,
    openWindow,
    restoreScrollAnchoring,
    untilAnimationsEnd,
} from "./obsidian";
import { watchForFreeze } from "./freeze-watch";

test("the test window follows the system color scheme", async ({ obsidian }) => {
    const { page } = obsidian;
    const prefersDark = await page.evaluate(() => window.matchMedia("(prefers-color-scheme: dark)").matches);

    // Playwright switches to light mode when it attaches, unless the test setup
    // clears it. On a busy machine the mobile layout's rebuild sets Obsidian's
    // class late.
    await expect(page.locator("body")).toHaveClass(prefersDark ? /\btheme-dark\b/ : /\btheme-light\b/);
});

test("the test window draws on screen, but nothing of it shows", async ({ obsidian }) => {
    test.skip(!HIDES_WINDOW, "the window is only hidden on macOS, and not while watched");

    // Asked of macOS, because Electron says a window is visible while its app
    // is hidden.
    const windows = obsidian.windowsOnScreen();
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.map(({ alpha }) => alpha)).toEqual(windows.map(() => 0));
});

test("shows nothing of a window Obsidian opens beside it", async ({ obsidian, mobileLayout }) => {
    test.skip(!HIDES_WINDOW, "the window is only hidden on macOS, and not while watched");
    test.skip(mobileLayout, "a phone opens its settings in the same window");
    const { page } = obsidian;

    const settingsWindow = page.context().waitForEvent("page");
    await page.evaluate(() => window.app.setting.open());
    await settingsWindow;
    try {
        // macOS lists a new window a moment after it opens, and says nothing.
        // eslint-disable-next-line no-restricted-syntax -- macOS's window list has no event.
        await expect.poll(() => obsidian.windowsOnScreen().length).toBe(2);
        expect(obsidian.windowsOnScreen().map(({ alpha }) => alpha)).toEqual([0, 0]);
    } finally {
        await page.evaluate(() => window.app.setting.close());
    }
});

test("the test run never leaves Obsidian in front of the user's work", async ({ obsidian }) => {
    test.skip(!HIDES_WINDOW, "the window is only hidden on macOS, and not while watched");

    // Obsidian takes the focus for its own window twice while starting, so the
    // test setup hides it and gives the focus back. By the time a test runs,
    // neither may still have the focus.
    expect(obsidian.isFrontmost()).toBe(false);
});

test("shrinks the window to Obsidian's minimum", async ({ obsidian }) => {
    test.skip(!HIDES_WINDOW, "the window is only hidden on macOS, and not while watched");

    // Window bounds that are on no display at all are refused, and Obsidian
    // uses a centered full-size window instead, which then flashes over the
    // user's screen before it is hidden. An extended desktop makes that easy to
    // happen, so the corner must be on a real display.
    // Asks Electron: macOS's window list can report another size (D-183).
    const size = await obsidian.page.evaluate(() => {
        const { width, height } = window.electron.remote.getCurrentWindow().getBounds();
        return { width, height };
    });
    expect(size).toEqual({ width: 300, height: 200 });
});

test("lays the page out at a normal size despite the small window", async ({ obsidian }) => {
    test.skip(process.env.E2E_SHOW_WINDOW === "1", "the window is a normal one");

    // The window itself is shrunk to Obsidian's 300x200 minimum and put in a
    // corner, so the flash before it is hidden is small. The page is laid out
    // at a normal size, so the stream's loading works as it would for a reader.
    // Each project lays out at its own size: a desktop window, or a phone.
    const expected = LAYOUT_VIEWPORT[test.info().project.name === "mobile" ? "mobile" : "desktop"];
    const inner = await obsidian.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(inner).toEqual({ w: expected.width, h: expected.height });
});

// Tests share a window. A test that measures the pane before it opens a stream
// passed only after another test had opened one.
test.describe("after a test without the pane's top", () => {
    test.describe.configure({ mode: "serial" });

    test("a test leaves the window without it", async ({ obsidian }) => {
        await obsidian.page.evaluate(() => delete (window as Partial<Window>).visibleTop);
    });

    test("the next test has it before opening a stream", async ({ obsidian }) => {
        expect(await obsidian.page.evaluate(() => typeof window.visibleTop)).toBe("function");
    });
});

// A test that skips before turning scroll anchoring off still restores it in
// its afterEach. In a window that never turned it off, as one opened for a
// new worker, that must leave CSS.supports as it is: the next stream to open
// calls it.
test("restoring scroll anchoring that was never turned off leaves it on", async ({ obsidian }) => {
    const { page } = obsidian;
    await page.evaluate(() => delete (window as { realSupports?: unknown }).realSupports);

    await restoreScrollAnchoring(page);

    expect(await page.evaluate(() => CSS.supports("overflow-anchor", "auto"))).toBe(true);
});

// When a session is detached, its viewport setting goes with it, and the page
// uses the 300x200 window the next time it lays out, for example when the
// settings open.
test.describe("after a test's own viewport session ends", () => {
    test.describe.configure({ mode: "serial" });

    test("a test sets the viewport from its own session", async ({ obsidian }) => {
        const { page } = obsidian;
        const viewport = LAYOUT_VIEWPORT[test.info().project.name === "mobile" ? "mobile" : "desktop"];
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
        await cdp.detach();
    });

    test("the next test still lays out at its project's size", async ({ obsidian, mobileLayout }) => {
        test.skip(process.env.E2E_SHOW_WINDOW === "1", "the window is a normal one");
        test.skip(mobileLayout, "a phone opens its settings in the same window");
        const { page } = obsidian;
        const settingsWindow = page.context().waitForEvent("page");
        await page.evaluate(() => window.app.setting.open());
        await settingsWindow;
        try {
            const inner = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
            expect(inner).toEqual({ w: LAYOUT_VIEWPORT.desktop.width, h: LAYOUT_VIEWPORT.desktop.height });
        } finally {
            await page.evaluate(() => window.app.setting.close());
        }
    });
});

// On a phone, notices show at the top, over the first note. A click on
// something under one retries, scrolling the stream each time, so the test
// measures a page that moved.
test.describe("after a test leaves a notice on screen", () => {
    test.describe.configure({ mode: "serial" });

    test("a test shows a notice", async ({ obsidian }) => {
        await obsidian.page.evaluate(() => new window.Notice("Left by an earlier test", 60_000));
    });

    test("the next test starts with no notice", async ({ obsidian }) => {
        await expect(obsidian.page.locator(".notice")).toHaveCount(0);
    });
});

test("keeps drawing frames after a test changes the viewport", async ({ obsidian }) => {
    const { page } = obsidian;
    const viewport = LAYOUT_VIEWPORT[test.info().project.name === "mobile" ? "mobile" : "desktop"];
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
    await cdp.detach();
    // A hidden window whose viewport was set again drew two frames a second,
    // from the next time a tab opened until the window closed.
    await page.evaluate(async () => {
        const note = window.app.vault.getMarkdownFiles()[0]!;
        await window.app.workspace.getLeaf("tab").openFile(note);
    });

    const framesInASecond = await page.evaluate(
        () =>
            new Promise<number>((resolve) => {
                let frames = 0;
                const start = performance.now();
                const count = () => {
                    frames++;
                    if (performance.now() - start < 1000) requestAnimationFrame(count);
                    else resolve(frames);
                };
                requestAnimationFrame(count);
            })
    );

    // Far above the two frames a second this is about. A busy 2-CPU Linux
    // runner draws as few as 30.
    expect(framesInASecond).toBeGreaterThan(10);
    await page.evaluate(() => window.app.workspace.getLeaf(false).detach());
});

test("a new worker uses the window of the one before", async ({ obsidian }, testInfo) => {
    const { app, leave } = await openWindow(`${testInfo.parallelIndex}`);
    try {
        expect(app.vaultPath).toBe(obsidian.vaultPath);
        expect(await app.page.evaluate(() => window.app.workspace.layoutReady)).toBe(true);
    } finally {
        await leave();
    }
});

test("names where the page's JavaScript is when the page stops answering", async ({ obsidian }) => {
    const reports: string[] = [];
    let reported!: () => void;
    const firstReport = new Promise<void>((resolve) => (reported = resolve));
    const report = (text: string) => {
        reports.push(text);
        reported();
    };
    const stop = await watchForFreeze(obsidian.page, report, { everyMs: 200, withinMs: 1_000 });
    try {
        await obsidian.page.evaluate(() => {
            function spinForThreeSeconds() {
                const end = Date.now() + 3_000;
                while (Date.now() < end);
            }
            spinForThreeSeconds();
        });

        await firstReport;
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain("at spinForThreeSeconds");
        expect(reports[0]).toContain(">>>");
    } finally {
        await stop();
    }
});

test("waits for a phone's sheet that has not begun to slide up", async ({ obsidian, mobileLayout }) => {
    test.skip(!mobileLayout, "only a phone's prompt slides up");
    const { page } = obsidian;
    await openStream(page);

    // Sent together, so the wait starts before the slide does.
    await Promise.all([
        page.evaluate(() => void window.app.commands.executeCommandById("daily-notes-stream:jump-to-date")),
        untilAnimationsEnd(page),
    ]);

    const prompt = page.locator(".prompt");
    expect(await prompt.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    await page.keyboard.press("Escape");
});
