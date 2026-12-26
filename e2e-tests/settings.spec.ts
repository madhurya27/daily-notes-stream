import type { Page } from "@playwright/test";
import {
    test,
    expect,
    openStream,
    seededDate,
    setDailyNotesConfig,
    setPluginSettings,
    untilSettingsSaved,
    untilSettled,
    DAILY_NOTES_CONFIG,
} from "./obsidian";

const JOURNAL_NOTE = "Journal/2026-06-05.md";

test.describe("Obsidian's daily-notes settings change under a live stream", () => {
    test.afterEach(async ({ obsidian }) => {
        await setDailyNotesConfig(obsidian, DAILY_NOTES_CONFIG);
        await obsidian.page.evaluate(async (path) => {
            const file = window.app.vault.getAbstractFileByPath(path);
            if (file) await window.app.vault.delete(file);
        }, JOURNAL_NOTE);
    });

    test("reloads the stream when the daily-notes folder changes", async ({ obsidian }) => {
        const { page, vaultPath } = obsidian;
        const container = await openStream(page);
        await expect(container.locator(".daily-note-title").first()).toHaveText("2026-03-14");

        await page.evaluate(async (path) => {
            await window.app.vault.createFolder("Journal").catch(() => {});
            await window.app.vault.create(path, "## From the journal folder\n\nMoved here.\n");
        }, JOURNAL_NOTE);

        await setDailyNotesConfig(obsidian, { folder: "Journal", format: "YYYY-MM-DD" });

        // The whole stream is replaced, and the old folder's notes are gone.
        await expect(container.locator(".daily-note-title")).toHaveText(["2026-06-05"]);
    });

    test("says so when the daily-notes folder is missing, and shows the notes once it points back", async ({
        obsidian,
    }) => {
        const { page, vaultPath } = obsidian;
        const container = await openStream(page);
        await expect(container.locator(".daily-note-title").first()).toHaveText("2026-03-14");

        await setDailyNotesConfig(obsidian, { folder: "Missing", format: "YYYY-MM-DD" });
        await expect(container.locator(".daily-notes-empty-state")).toBeVisible();
        await expect(container.locator(".daily-note-block")).toHaveCount(0);

        await setDailyNotesConfig(obsidian, DAILY_NOTES_CONFIG);
        await expect(container.locator(".daily-note-title").first()).toHaveText("2026-03-14");
        await expect(container.locator(".daily-notes-empty-state")).toHaveCount(0);
    });

    test("says so when the last daily note is deleted, and clears once one is back", async ({ obsidian }) => {
        const { page, vaultPath } = obsidian;
        const container = await openStream(page);

        await page.evaluate(async (path) => {
            await window.app.vault.createFolder("Journal").catch(() => {});
            await window.app.vault.create(path, "## The only note\n");
        }, JOURNAL_NOTE);
        await setDailyNotesConfig(obsidian, { folder: "Journal", format: "YYYY-MM-DD" });
        await expect(container.locator(".daily-note-title")).toHaveText(["2026-06-05"]);

        await page.evaluate(async (path) => {
            await window.app.vault.delete(window.app.vault.getAbstractFileByPath(path)!);
        }, JOURNAL_NOTE);
        await expect(container.locator(".daily-notes-empty-state")).toBeVisible();

        await page.evaluate(async (path) => {
            await window.app.vault.create(path, "## Back again\n");
        }, JOURNAL_NOTE);
        await expect(container.locator(".daily-note-title")).toHaveText(["2026-06-05"]);
        await expect(container.locator(".daily-notes-empty-state")).toHaveCount(0);
    });
});

/**
 * Opens the plugin's settings tab and returns the page that draws it, because
 * on desktop, settings have their own window.
 */
async function openPluginSettings(page: Page, mobileLayout: boolean): Promise<Page> {
    const settingsWindow = mobileLayout ? page : page.context().waitForEvent("page");
    await page.evaluate(() => {
        window.app.setting.open();
        window.app.setting.openTabById("daily-notes-stream");
    });
    return settingsWindow;
}

test.describe("The plugin's settings tab", () => {
    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(() => window.app.setting.close());
    });

    test("puts each section in a card under its heading, its collapse toggle there only while it shows", async ({
        obsidian,
        mobileLayout,
    }) => {
        const settings = await openPluginSettings(obsidian.page, mobileLayout);
        const groups = settings.locator(".vertical-tab-content .setting-group");
        const names = (group: number) => groups.nth(group).locator(".setting-item:visible .setting-item-name");
        const properties = ["Properties", "Show note properties", "Collapse properties by default"];
        await expect(groups).toHaveCount(4);
        await expect(names(0)).toHaveText([
            "Hide empty notes",
            "One card per row",
            "Line between notes",
            "Short dates in the header",
        ]);
        // Obsidian adds a hidden copy of the dropdown to measure its width.
        const line = groups
            .nth(0)
            .locator(".setting-item", { hasText: "Line between notes" })
            .locator("select:not(.is-measuring)");
        await expect(line.locator("option")).toHaveText(["Neutral", "Accent color"]);
        await expect(line).toHaveValue("neutral");
        await expect(names(1)).toHaveText(properties);
        await expect(names(2)).toHaveText([
            "Linked mentions",
            "Show linked mentions",
            "Collapse linked mentions by default",
        ]);
        await expect(names(3)).toHaveText(["User guide"]);
        await expect(groups.locator(".setting-item-heading")).toHaveText(["Properties", "Linked mentions"]);
        await expect(groups.locator(".setting-item:visible")).toHaveCount(11);

        const show = () => groups.nth(1).locator(".setting-item", { hasText: "Show note properties" });
        await show().locator(".checkbox-container").click();
        await expect(names(1)).toHaveText(properties.slice(0, 2));
        await show().locator(".checkbox-container").click();
        await expect(names(1)).toHaveText(properties);
    });

    test("opens the user guide on GitHub from the last row", async ({ obsidian, mobileLayout }, testInfo) => {
        const { page } = obsidian;
        const settings = await openPluginSettings(page, mobileLayout);
        const row = settings.locator(".vertical-tab-content .setting-item", { hasText: "User guide" });
        await row.scrollIntoViewIfNeeded();
        await settings.screenshot({ path: testInfo.outputPath("settings.png") });

        // Recorded, so that no browser opens on the machine running the tests.
        const opened = await page.evaluateHandle(() => {
            const urls: string[] = [];
            const open = window.open;
            window.open = (url) => {
                urls.push(String(url));
                return null;
            };
            return { urls, restore: () => (window.open = open) };
        });
        try {
            await row.click();
            expect(await opened.evaluate(({ urls }) => urls)).toEqual([
                "https://github.com/madhurya27/daily-notes-stream#use",
            ]);
        } finally {
            await opened.evaluate(({ restore }) => void restore());
        }
    });

    test("saves the line color picked in its dropdown", async ({ obsidian, mobileLayout }) => {
        const settings = await openPluginSettings(obsidian.page, mobileLayout);
        const lineColor = () =>
            obsidian.page.evaluate(() => window.app.plugins.plugins["daily-notes-stream"].settings.lineColor);
        const line = settings
            .locator(".setting-item", { hasText: "Line between notes" })
            .locator("select:not(.is-measuring)");

        const page = obsidian.page;
        await untilSettingsSaved(page, () => line.selectOption("accent"));
        try {
            expect(await lineColor()).toBe("accent");
        } finally {
            await untilSettingsSaved(page, () => line.selectOption("neutral"));
        }
        expect(await lineColor()).toBe("neutral");
    });

    test("lists its toggles in Obsidian's settings search", async ({ obsidian, mobileLayout }) => {
        const settings = await openPluginSettings(obsidian.page, mobileLayout);
        // A phone shows one page at a time, and the search is on the list of
        // tabs.
        if (mobileLayout) await settings.locator(".modal-setting-back-button").click();

        await settings.locator('input[type="search"][placeholder="Search settings..."]').fill("linked mentions");

        const ours = settings
            .locator(".setting-search-result-group")
            .filter({ has: settings.locator(".setting-search-result-tab-label", { hasText: "Daily Notes Stream" }) });
        await expect(ours.locator(".setting-search-result-item")).toHaveText([
            "Show linked mentions",
            "Collapse linked mentions by default",
        ]);
    });
});

test("redraws the stream on a setting's change, keeping the note being read at the top", async ({ obsidian }) => {
    const { page } = obsidian;
    const setShowProperties = (showProperties: boolean) => setPluginSettings(page, { showProperties });
    const container = await openStream(page);
    const reading = container.locator(`.daily-note-block[data-source-path="Notes/${seededDate(4)}.md"]`);
    /** How far below the top of what shows of the pane the note starts. */
    const offset = () =>
        reading.evaluate((el) => el.getBoundingClientRect().top - window.visibleTop(el.parentElement!.parentElement!));
    await reading.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
    await untilSettled(page);
    expect(await offset()).toBeCloseTo(0, 0);
    await expect(container.locator(".metadata-container").first()).toBeAttached();

    await setShowProperties(false);
    try {
        // Every note above lost its properties panel, and so its height
        // changed.
        await expect(container.locator(".metadata-container")).toHaveCount(0);
        // Within a pixel: the scroll to the note, the return to it, and
        // the anchor's correction for the notes above each land on a half
        // pixel.
        expect(Math.abs(await offset())).toBeLessThan(1);
    } finally {
        await setShowProperties(true);
    }
});
