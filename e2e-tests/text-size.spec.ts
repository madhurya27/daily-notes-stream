import type { Locator, Page } from "@playwright/test";
import { test, expect, atTextScale, openStream, restoreNote, writeNote, untilSettled } from "./obsidian";

/** Newer than every test note, so it is first in the stream. */
const NOTE = "Notes/2026-03-15.md";

const fontSizes = (note: Locator, title: string, body: string) =>
    note.evaluate(
        (el, { title, body }) => {
            const size = (selector: string) => getComputedStyle(el.querySelector(selector)!).fontSize;
            return { title: size(title), body: size(body), properties: size(".metadata-container") };
        },
        { title, body }
    );

/**
 * Minimal's rules for a note's text size, which leave out iOS's text size
 * setting.
 */
const THEME = `body {
        --font-adaptive-normal: var(--font-text-size, var(--editor-font-size));
    }
    .markdown-preview-view,
    .view-content > .cm-s-obsidian {
        font-size: var(--font-adaptive-normal);
    }`;

const addTheme = (page: Page) =>
    page.evaluate((css) => {
        const style = document.head.appendChild(document.createElement("style"));
        style.id = "text-size-theme";
        style.textContent = css;
    }, THEME);

const removeTheme = (page: Page) => page.evaluate(() => document.getElementById("text-size-theme")?.remove());

const openInEditor = (page: Page) =>
    page.evaluate(async (path) => {
        await window.app.workspace
            .getLeaf(false)
            .openFile(window.app.vault.getFileByPath(path)!, { state: { mode: "source" } });
    }, NOTE);

test.describe("text size", () => {
    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(() => window.app.workspace.detachLeavesOfType("markdown"));
    });

    // On a phone, Obsidian changes a note's text size with iOS's text size
    // setting.
    test("sizes a note's text as Obsidian's reading view does, iOS's text size included", async ({ obsidian }) => {
        const { page } = obsidian;
        const before = await writeNote(page, NOTE, "---\nmood: calm\n---\n- A walk before work\n");
        await atTextScale(page, 1.25, async () => {
            await page.evaluate(async (path) => {
                await window.app.workspace
                    .getLeaf(false)
                    .openFile(window.app.vault.getFileByPath(path)!, { state: { mode: "preview" } });
            }, NOTE);
            const reading = page.locator(".workspace-leaf.mod-active .markdown-reading-view");
            await expect(reading.locator("li").first()).toBeVisible();
            const native = await fontSizes(reading, ".inline-title", "li");

            const note = (await openStream(page)).locator(".daily-note-block").first();
            await expect(note.locator(".daily-note-content li").first()).toBeVisible();

            expect(await fontSizes(note, ".daily-note-title", ".daily-note-content li")).toEqual(native);
        }).finally(() => restoreNote(page, NOTE, before));
    });

    test("sizes a note's text as Minimal sizes it in editing view", async ({ obsidian }) => {
        const { page } = obsidian;
        const before = await writeNote(page, NOTE, "---\nmood: calm\n---\n- A walk before work\n");
        await addTheme(page);
        await atTextScale(page, 1.25, async () => {
            await openInEditor(page);
            const editing = page.locator(".workspace-leaf.mod-active .markdown-source-view");
            await expect(editing.locator(".HyperMD-list-line").first()).toBeVisible();
            const native = await fontSizes(editing, ".inline-title", ".HyperMD-list-line");

            const note = (await openStream(page)).locator(".daily-note-block").first();
            await expect(note.locator(".daily-note-content li").first()).toBeVisible();

            expect(await fontSizes(note, ".daily-note-title", ".daily-note-content li")).toEqual(native);
        }).finally(async () => {
            await removeTheme(page);
            await restoreNote(page, NOTE, before);
        });
    });

    test("sizes a note's text again when Minimal is turned on", async ({ obsidian }) => {
        const { page } = obsidian;
        const before = await writeNote(page, NOTE, "- A walk before work\n");
        await atTextScale(page, 1.25, async () => {
            const item = (await openStream(page)).locator(".daily-note-block .daily-note-content li").first();
            await expect(item).toBeVisible();
            const size = () => item.evaluate((el) => getComputedStyle(el).fontSize);
            const themed = await page.evaluate(() =>
                getComputedStyle(document.body).getPropertyValue("--font-text-size")
            );

            await addTheme(page);

            await untilSettled(page);
            expect(await size()).toBe(themed.trim());
        }).finally(async () => {
            await removeTheme(page);
            await restoreNote(page, NOTE, before);
        });
    });
});
