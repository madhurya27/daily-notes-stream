import type { Locator, Page } from "@playwright/test";
import { test, expect, landScroll, openStream, withSetting, untilSettled } from "./obsidian";

// Editing opens a note at the spot being read in the stream (D-268).

/** Newer than every seeded note, so it is first in the stream. */
const NOTE = "Notes/2026-03-15.md";

/**
 * Forty parts, each with a unique paragraph and the same list, so an item's
 * text alone does not say which part it is in.
 */
const LINES = Array.from({ length: 40 }, (_, i) => [
    `## Part ${i + 1}`,
    "",
    `Paragraph ${i + 1} of the day, long enough to say something about part ${i + 1}.`,
    "",
    "- Walked the dog",
    "- Fed the cat",
    "",
]).flat();

/**
 * Scrolls the stream so the middle of `el` is at the middle of what shows of
 * the pane, the reading line (D-241).
 */
async function readAt(el: Locator) {
    await landScroll(el, () =>
        el.evaluate((el) => {
            const pane = el.closest(".daily-notes-stream-container")!.parentElement!;
            const middle = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
            const own = el.getBoundingClientRect();
            return (own.top + own.bottom) / 2 - middle;
        })
    );
}

/**
 * Does what Edit current note does, and waits until it is done and the
 * editor has scrolled: CodeMirror scrolls in its next measure.
 */
async function editCurrentNote(page: Page) {
    await page.evaluate(async () => {
        const stream = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view;
        await stream.editCurrentNote();
        const { cm } = window.app.workspace.activeEditor!.editor!;
        await new Promise((measured) => cm.requestMeasure({ read: () => null, write: measured }));
    });
}

/**
 * Waits until each embed the open editor holds shows what it embeds, and
 * CodeMirror has measured the heights they took. Embeds far from the screen are
 * not in the page, so there is nothing to wait for.
 */
async function untilEmbedsDrawn(page: Page) {
    await page.locator(".workspace-leaf.mod-active .cm-editor").evaluate(async (editor) => {
        const shown = (embed: Element) =>
            embed.matches(".image-embed")
                ? !!embed.querySelector("img")
                : embed.matches(".markdown-embed")
                  ? !!embed.querySelector(".markdown-embed-content *")
                  : !!embed.querySelector(".bases-td");
        const embeds = () => editor.querySelectorAll(".internal-embed, .bases-view");
        await new Promise<void>((drawn) => {
            const check = () => Array.from(embeds()).every(shown);
            if (check()) return drawn();
            const observer = new MutationObserver(() => {
                if (!check()) return;
                observer.disconnect();
                drawn();
            });
            observer.observe(editor, { childList: true, subtree: true });
        });
        await Promise.all(Array.from(editor.querySelectorAll("img"), (img) => img.decode().catch(() => undefined)));
        const { cm } = window.app.workspace.activeEditor!.editor!;
        await new Promise((measured) => cm.requestMeasure({ read: () => null, write: measured }));
    });
}

/** The number of the source line at the middle of the open editor. */
function lineAtEditorMiddle(page: Page) {
    return page.evaluate(() => {
        const view = window.app.workspace.getMostRecentLeaf()?.view as unknown as {
            editor?: {
                cm: { posAtCoords(point: { x: number; y: number }): number | null };
                offsetToPos(offset: number): { line: number };
            };
        };
        const scroller = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .cm-scroller");
        if (!view.editor || !scroller) return null;
        const box = scroller.getBoundingClientRect();
        const offset = view.editor.cm.posAtCoords({ x: box.left + box.width / 2, y: (box.top + box.bottom) / 2 });
        return offset === null ? null : view.editor.offsetToPos(offset).line;
    });
}

/** Wider than a phone, so on mobile it is drawn as cards (D-033). */
const BASE = [
    "```base",
    "views:",
    "  - type: table",
    "    name: Wide",
    "    order:",
    ...["file.name", "file.path", "file.folder", "file.ext", "file.size", "file.ctime", "file.mtime"].map(
        (column) => `      - ${column}`
    ),
    "```",
];

const WITH_BASE = [
    ...Array.from({ length: 20 }, (_, i) => [`Paragraph ${i + 1} before the Base.`, ""]).flat(),
    ...BASE,
    "",
    ...Array.from({ length: 20 }, (_, i) => [`Paragraph ${i + 1} after the Base.`, ""]).flat(),
];

/** 900 px tall, so the editor's line for it grows once it loads. */
const TALL_IMAGE = "Tall.svg";
const TALL_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"><rect width="300" height="900" fill="#ccc"/></svg>';

/**
 * Three kinds of embed, each drawn after the text around it, above the text
 * being read.
 */
const BELOW_EMBEDS = [
    ...Array.from({ length: 5 }, (_, i) => [`Paragraph ${i + 1} before the embeds.`, ""]).flat(),
    "![[Reading list]]",
    "",
    ...BASE,
    "",
    `![[${TALL_IMAGE}]]`,
    "",
    ...Array.from({ length: 40 }, (_, i) => [`Paragraph ${i + 1} after the embeds.`, ""]).flat(),
];

test.describe("editing the note being read", () => {
    test.beforeEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(
            async (p) => {
                await window.app.vault.create(p.note, p.text);
            },
            {
                note: NOTE,
                text: LINES.join("\n"),
            }
        );
    });
    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(async (note) => {
            // Saved first: an edit still to save is saved as its view closes,
            // which would write the note back after it is deleted.
            const { workspace } = window.app;
            const leaves: { view: { save(): Promise<void> } }[] = workspace.getLeavesOfType("markdown");
            await Promise.all(leaves.map((leaf) => leaf.view.save()));
            workspace.detachLeavesOfType("markdown");
            await window.app.vault.delete(window.app.vault.getFileByPath(note)!);
        }, NOTE);
    });

    test("opens the editor with the paragraph being read at its middle", async ({ obsidian }, info) => {
        const { page } = obsidian;
        const container = await openStream(page);
        const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
        await readAt(content.locator("p", { hasText: "Paragraph 25 of the day" }));
        await page.screenshot({ path: info.outputPath("stream.png") });

        await editCurrentNote(page);

        await expect(container).toHaveCount(0);
        const line = LINES.findIndex((l) => l.startsWith("Paragraph 25 "));
        expect(await lineAtEditorMiddle(page)).toBe(line);
        await page.screenshot({ path: info.outputPath("editor.png") });
    });

    // On mobile the editor has no focus until a tap, which places the cursor.
    for (const { block, read, readLine, endLine } of [
        {
            block: "paragraph",
            read: (content: Locator) => content.locator("p", { hasText: "Paragraph 25 of the day" }),
            readLine: LINES.findIndex((l) => l.startsWith("Paragraph 25 ")),
            endLine: LINES.findIndex((l) => l.startsWith("Paragraph 25 ")),
        },
        {
            block: "whole list",
            read: (content: Locator) => content.locator("li", { hasText: "Walked the dog" }).nth(24),
            readLine: LINES.indexOf("## Part 25") + 4,
            endLine: LINES.indexOf("## Part 25") + 5,
        },
    ])
        test(`types at the end of the ${block} being read`, async ({ obsidian, mobileLayout }) => {
            test.skip(mobileLayout, "the keyboard needs a tap in the editor first");
            const { page } = obsidian;
            const container = await openStream(page);
            const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
            await readAt(read(content));
            await editCurrentNote(page);
            expect(await lineAtEditorMiddle(page)).toBe(readLine);

            await page.keyboard.type("X");

            expect(await page.evaluate((n) => window.app.workspace.activeEditor!.editor!.getLine(n), endLine)).toMatch(
                /X$/
            );
            expect(await lineAtEditorMiddle(page)).toBe(readLine);
        });

    test("tells apart text that repeats by where it is in the note", async ({ obsidian }) => {
        const { page } = obsidian;
        const container = await openStream(page);
        const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
        await readAt(content.locator("li", { hasText: "Walked the dog" }).nth(29));

        await editCurrentNote(page);

        await expect(container).toHaveCount(0);
        const line = LINES.map((l, i) => (l === "- Walked the dog" ? i : -1)).filter((i) => i >= 0)[29];
        expect(await lineAtEditorMiddle(page)).toBe(line);
    });

    // The editor draws the Base as one block over all its lines.
    test("opens at the Base when the line crosses the Base", async ({ obsidian }, info) => {
        const { page } = obsidian;
        await page.evaluate(
            async (p) => {
                await window.app.vault.modify(window.app.vault.getFileByPath(p.note)!, p.text);
            },
            { note: NOTE, text: WITH_BASE.join("\n") }
        );
        const container = await openStream(page);
        const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
        const base = content.locator(".daily-note-base, .block-language-base").first();
        // A Base fills in once it is near the screen, which changes its height.
        await readAt(base);
        await expect(base.locator(".bases-cards-item[draggable], .bases-tr").first()).toBeVisible();
        await readAt(base);

        await editCurrentNote(page);

        await expect(container).toHaveCount(0);
        const start = WITH_BASE.indexOf("```base");
        expect(await lineAtEditorMiddle(page)).toBeGreaterThanOrEqual(start);
        expect(await lineAtEditorMiddle(page)).toBeLessThan(start + BASE.length);
        // Drawn, not shown as its source, as it would be with the cursor in it.
        await expect(page.locator(".workspace-leaf.mod-active .cm-editor .bases-view")).toBeVisible();
        await page.screenshot({ path: info.outputPath("editor.png") });
    });

    // The line is in the space at the block's foot, where linked mentions
    // would be.
    test("opens at the note's end when the line is past its text", async ({ obsidian }, info) => {
        const { page } = obsidian;
        const container = await openStream(page);
        const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
        await landScroll(content, () =>
            content.evaluate((content) => {
                const pane = content.closest(".daily-notes-stream-container")!.parentElement!;
                const middle = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
                const below =
                    (content.getBoundingClientRect().bottom + content.parentElement!.getBoundingClientRect().bottom) /
                    2;
                return below - middle;
            })
        );
        await page.screenshot({ path: info.outputPath("stream.png") });

        await editCurrentNote(page);

        await expect(container).toHaveCount(0);
        const lines = page.locator(".workspace-leaf.mod-active .cm-line");
        await expect(lines.filter({ hasText: "Paragraph 40 of the day" })).toBeInViewport();
        await expect(lines.filter({ hasText: "Fed the cat" }).last()).toBeInViewport();
        const cursor = await page.evaluate(() => window.app.workspace.activeEditor!.editor!.getCursor().line);
        expect(cursor).toBe(LINES.length - 1);
        await page.screenshot({ path: info.outputPath("editor.png") });
    });

    test("opens in editing view when new tabs open in reading view", async ({ obsidian }) => {
        const { page } = obsidian;
        await withSetting(page, "defaultViewMode", "preview", async () => {
            const container = await openStream(page);
            const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
            await readAt(content.locator("p", { hasText: "Paragraph 25 of the day" }));

            await editCurrentNote(page);

            await expect(container).toHaveCount(0);
            expect(await page.evaluate(() => window.app.workspace.getMostRecentLeaf()?.view.getMode())).toBe("source");
            const line = LINES.findIndex((l) => l.startsWith("Paragraph 25 "));
            expect(await lineAtEditorMiddle(page)).toBe(line);
        });
    });

    // The image is the last of three embeds in a row (D-268).
    for (const { what, read, line } of [
        {
            what: "the paragraph being read just",
            read: (content: Locator) => content.locator("p", { hasText: "Paragraph 3 after the embeds." }),
            line: "Paragraph 3 after the embeds.",
        },
        {
            what: "the paragraph being read far",
            read: (content: Locator) => content.locator("p", { hasText: "Paragraph 30 after the embeds." }),
            line: "Paragraph 30 after the embeds.",
        },
        {
            what: "the image being read, the last of the embeds,",
            read: (content: Locator) => content.locator(`.internal-embed[src="${TALL_IMAGE}"]`),
            line: `![[${TALL_IMAGE}]]`,
        },
    ])
        test(`opens at ${what} below a note embed, a Base and an image`, async ({ obsidian }, info) => {
            const { page } = obsidian;
            await page.evaluate(
                async (p) => {
                    const { vault } = window.app;
                    await vault.create(p.image, p.svg);
                    await vault.modify(vault.getFileByPath(p.note)!, p.text);
                },
                { note: NOTE, text: BELOW_EMBEDS.join("\n"), image: TALL_IMAGE, svg: TALL_SVG }
            );
            try {
                const container = await openStream(page);
                const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
                await readAt(read(content));
                await page.screenshot({ path: info.outputPath("stream.png") });

                await editCurrentNote(page);

                await expect(container).toHaveCount(0);
                const at = BELOW_EMBEDS.indexOf(line);
                expect(await lineAtEditorMiddle(page)).toBe(at);
                // Still there once the embeds have drawn.
                await untilEmbedsDrawn(page);
                expect(await lineAtEditorMiddle(page)).toBe(at);
                await page.screenshot({ path: info.outputPath("editor.png") });
            } finally {
                await page.evaluate(async (image) => {
                    await window.app.vault.delete(window.app.vault.getFileByPath(image)!);
                }, TALL_IMAGE);
            }
        });
});

/** Only the note "Short", so a Base is one row tall. */
const ONE_ROW = ["filters:", "  and:", '    - file.name == "Short"'];
const SMALL_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="#c88"/></svg>';
const PAD = Array.from({ length: 20 }, (_, i) => [`Padding paragraph ${i + 1}.`, ""]).flat();

/**
 * Each kind of embed with a blank line after it, then an image with text
 * straight after, and one with another embed straight after.
 */
const EMBEDS = [
    ...PAD,
    "![[Short]]",
    "",
    "![[Small.svg]]",
    "",
    // The same words as the link below, which is not drawn as text.
    "## Small",
    "",
    "![[Small.base]]",
    "",
    "```base",
    ...ONE_ROW,
    "views:",
    "  - type: table",
    "    name: BlockView",
    "```",
    "",
    "![[Other.svg]]",
    "Text straight after.",
    "",
    "![[Third.svg]]",
    "![[Fourth.svg]]",
    "",
    ...PAD,
];

/**
 * What each embed shows only as its source: a link's text, or a code block's
 * lines.
 */
const SOURCES = [
    "![[Short]]",
    "![[Small.svg]]",
    "![[Small.base]]",
    "name: BlockView",
    "![[Other.svg]]",
    "![[Third.svg]]",
    "![[Fourth.svg]]",
];
const IMAGES = ["Small.svg", "Other.svg", "Third.svg", "Fourth.svg"];

test.describe("editing the note at an embed being read", () => {
    test.beforeEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(
            async (p) => {
                const { vault } = window.app;
                await vault.create("Short.md", "A short embedded note.");
                for (const image of p.images) await vault.create(image, p.svg);
                await vault.create("Small.base", `${p.oneRow}\nviews:\n  - type: table\n    name: FileView\n`);
                await vault.create(p.note, p.text);
            },
            { note: NOTE, text: EMBEDS.join("\n"), svg: SMALL_SVG, oneRow: ONE_ROW.join("\n"), images: IMAGES }
        );
    });
    test.afterEach(async ({ obsidian }) => {
        await obsidian.page.evaluate(
            async (p) => {
                // Saved first: an edit still to save is saved as its view
                // closes, which would write the note back after it is deleted.
                const { workspace, vault } = window.app;
                const leaves: { view: { save(): Promise<void> } }[] = workspace.getLeavesOfType("markdown");
                await Promise.all(leaves.map((leaf) => leaf.view.save()));
                workspace.detachLeavesOfType("markdown");
                for (const path of [p.note, "Short.md", "Small.base", ...p.images])
                    await vault.delete(vault.getFileByPath(path)!);
            },
            { note: NOTE, images: IMAGES }
        );
    });

    // On mobile, a Base is drawn as cards, in a slot of its own (D-033).
    for (const { what, read, typed } of [
        {
            what: "a note embed",
            read: (content: Locator) => content.locator('.internal-embed[src="Short"]'),
            typed: EMBEDS.indexOf("![[Short]]") + 1,
        },
        {
            what: "an image",
            read: (content: Locator) => content.locator('.internal-embed[src="Small.svg"]'),
            typed: EMBEDS.indexOf("![[Small.svg]]") + 1,
        },
        {
            what: "a Base file",
            read: (content: Locator) => content.locator('.internal-embed[src="Small.base"], .daily-note-base').first(),
            typed: EMBEDS.indexOf("![[Small.base]]") + 1,
        },
        {
            what: "a Base code block",
            read: (content: Locator) => content.locator(".block-language-base, .daily-note-base").last(),
            typed: EMBEDS.indexOf("    name: BlockView") + 2,
        },
        {
            what: "an image with text straight after",
            read: (content: Locator) => content.locator('.internal-embed[src="Other.svg"]'),
            typed: EMBEDS.indexOf("Text straight after."),
        },
        {
            what: "an image with another embed straight after",
            read: (content: Locator) => content.locator('.internal-embed[src="Third.svg"]'),
            typed: null,
        },
    ])
        test(`opens at ${what} with every embed drawn, and types ${typed === null ? "only after a click" : "just after it"}`, async ({
            obsidian,
            mobileLayout,
        }, info) => {
            const { page } = obsidian;
            const container = await openStream(page);
            const content = container.locator(`.daily-note-block[data-source-path="${NOTE}"] .daily-note-content`);
            const embed = read(content);
            // A Base fills in once it is near the screen, which changes its
            // height.
            await readAt(embed);
            await untilSettled(page);
            await readAt(embed);

            await editCurrentNote(page);

            await expect(container).toHaveCount(0);
            const editor = page.locator(".workspace-leaf.mod-active .cm-editor");
            await expect(editor.locator(".markdown-embed")).toBeVisible();
            await expect(editor.locator('img[src*="Small"]')).toBeVisible();
            await expect(editor.locator(".bases-view")).toHaveCount(2);
            for (const source of SOURCES) await expect(editor.locator(".cm-line", { hasText: source })).toHaveCount(0);
            await page.screenshot({ path: info.outputPath("editor.png") });
            // On mobile, typing waits for a tap, which places the cursor.
            if (mobileLayout) return;

            await page.keyboard.type("X");

            const text = await page.evaluate(() => window.app.workspace.activeEditor!.editor!.getValue());
            const expected = [...EMBEDS];
            if (typed !== null) expected[typed] = `X${expected[typed]}`;
            expect(text).toBe(expected.join("\n"));
            for (const source of SOURCES) await expect(editor.locator(".cm-line", { hasText: source })).toHaveCount(0);
        });
});
