import { test, expect, openStream, untilSettled } from "./obsidian";

/**
 * What the stream measured, kept between sessions (ADR 0010), and the height it
 * uses where nothing was measured.
 */

// Leaning tall: scrolling up past notes taller than their estimate runs out of
// scroll before the top (D-092).
test("reserves a note never measured at what the vault's notes measured, erring tall", async ({ obsidian }) => {
    const container = await openStream(obsidian.page);
    const reserved = () =>
        container.evaluate((column) => {
            const layout = `${column.clientWidth}:${getComputedStyle(column).getPropertyValue("--font-preferred-size").trim()}`;
            const { notes } = window.app.plugins.plugins["daily-notes-stream"].layoutMemory;
            const unmeasured = [...column.querySelectorAll<HTMLElement>(".daily-note-block.is-unloaded")].find(
                (block) => notes.heightOf(layout, block.dataset.sourcePath) === undefined
            );
            // Never limited to less than two pane heights, the height a note
            // gets before anything is measured (D-135).
            const floor = 2 * column.parentElement!.clientHeight;
            return {
                estimate:
                    unmeasured && (notes.estimate(layout, unmeasured.dataset.sourcePath, floor) as number | undefined),
                placeholder: unmeasured?.style.getPropertyValue("--daily-note-placeholder-height"),
            };
        });
    await untilSettled(obsidian.page);
    const { estimate, placeholder } = await reserved();
    expect(estimate).toBeGreaterThan(0);

    // An empty block made before anything was measured gets the new height once
    // the notes on screen are measured (ADR 0014).
    expect(placeholder).toBe(`${estimate}px`);
});

// When a note is edited on another device, or while the plugin was off, its
// saved height is out of date (ADR 0017).
test("keeps each height with its note's mtime, and forgets it as the note is edited", async ({ obsidian }) => {
    const { page } = obsidian;
    const container = await openStream(page);
    const path = (await container.locator(".daily-note-block").first().getAttribute("data-source-path"))!;
    const stored = () =>
        page.evaluate((path) => {
            const { notes } = window.app.plugins.plugins["daily-notes-stream"].layoutMemory;
            const saved: { mtimes: [string, number][] } = notes.toJSON();
            return {
                heights: (notes.heightsOf(path) as unknown[]).length,
                mtime: saved.mtimes.find(([key]) => key === path)?.[1],
                now: window.app.vault.getFileByPath(path)!.stat.mtime,
            };
        }, path);
    await untilSettled(page);
    const before = await stored();
    expect(before.heights).toBeGreaterThan(0);
    expect(before.mtime).toBe(before.now);

    // Returns once Obsidian has indexed the edit, which the stream redraws on.
    const { original, forgotten } = await page.evaluate(async (path) => {
        const { metadataCache, vault } = window.app;
        const file = vault.getFileByPath(path)!;
        const text = await vault.read(file);
        const indexed = new Promise<void>((done) => {
            const ref = metadataCache.on("changed", (changed: { path: string }) => {
                if (changed.path !== path) return;
                metadataCache.offref(ref);
                done();
            });
        });
        await vault.modify(file, `${text}\n\nA line written later.\n`);
        const heights = window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes.heightsOf(path).length;
        await indexed;
        return { original: text, forgotten: heights === 0 };
    }, path);
    try {
        expect(forgotten).toBe(true);
        // When rendered, it is measured again, at the edit's change time.
        await untilSettled(page);
        const after = await stored();
        expect(after.heights).toBeGreaterThan(0);
        expect(after.mtime).toBe(after.now);
    } finally {
        await page.evaluate(
            ({ path, original }) => window.app.vault.modify(window.app.vault.getFileByPath(path)!, original),
            { path, original }
        );
    }
});

test("forgets every height on a device build's command", async ({ obsidian }) => {
    const container = await openStream(obsidian.page);
    const stored = () =>
        container.evaluate((column) => {
            const layout = `${column.clientWidth}:${getComputedStyle(column).getPropertyValue("--font-preferred-size").trim()}`;
            return window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes.entries(layout).length as number;
        });
    await untilSettled(obsidian.page);
    expect(await stored()).toBeGreaterThan(0);

    const forgotten = await obsidian.page.evaluate(() => {
        // A release build, which e2e uses, has no command, so call what the
        // command would run.
        const plugin = window.app.plugins.plugins["daily-notes-stream"];
        plugin.forgetNoteHeights();
        const { notes } = plugin.layoutMemory;
        return notes.layouts().flatMap((layout: string) => notes.entries(layout));
    });
    expect(forgotten).toEqual([]);
});
