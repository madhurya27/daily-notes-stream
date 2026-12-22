import { vi } from "vitest";
import { MarkdownRenderer, type TFile } from "../mocks/obsidian";
import { makeApp } from "../stream-view-fixture";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";
import { setHeight } from "./fake-layout";

// Obsidian's vault, cache and Markdown renderer, faked well enough for the
// plugin's real renderer to draw notes section by section (D-291).

/** How long Obsidian takes to draw one call's Markdown. */
const DRAW_MS = 10;

/** How long Bases takes to fill in a view. */
const BASE_FILLS_MS = 300;

/** The "0 results" bar a Base shows until it fills in. */
const EMPTY_BASE_PX = 40;

/** A paragraph drawn `px` tall, padded with dots to `chars` characters. */
export function paragraph(px: number, name: string, chars = 0): string {
    return `${px}px ${name}.`.padEnd(chars, ".");
}

/** A Base's code block, drawn `px` tall once filled in. */
export function base(px: number): string {
    return ["```base", `views: [{ type: cards, name: "${px}px" }]`, "```"].join("\n");
}

/** Where each of `sections` is in the note, as Obsidian's cache says. */
function cacheOf(sections: string[]) {
    let offset = 0;
    return {
        frontmatter: null,
        sections: sections.map((text) => {
            const start = offset;
            offset += text.length + 2;
            return {
                type: text.startsWith("```") ? "code" : "paragraph",
                position: { start: { offset: start }, end: { offset: start + text.length } },
            };
        }),
    };
}

/**
 * An app whose vault holds `files`, each made of the sections `textOf` gives.
 */
export function appWith(files: TFile[], textOf: (file: TFile) => string[]) {
    const app = makeApp();
    app.vault.cachedRead.mockImplementation((file) => Promise.resolve(textOf(file).join("\n\n")));
    app.vault.getFileByPath.mockImplementation((path) => files.find((file) => file.path === path) ?? null);
    app.metadataCache.getFileCache.mockImplementation((file: TFile) => cacheOf(textOf(file)));
    // What the renderer says its notes' sizes are, before it reads them.
    for (const file of files) file.stat.size = textOf(file).join("\n\n").length;
    return Object.assign(app, {
        metadataCache: Object.assign(app.metadataCache, { getFirstLinkpathDest: () => null }),
    });
}

/**
 * Draws each paragraph and Base at the height it names, and records each in
 * `drawn` as `<note> <paragraph>`.
 */
export function drawMarkdown(drawn: string[]): void {
    vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, markdown, el, sourcePath) => {
        await new Promise((resolve) => setTimeout(resolve, DRAW_MS));
        for (const section of markdown.split("\n\n")) {
            const height = Number(/(\d+)px/.exec(section)?.[1] ?? 0);
            if (section.startsWith("```base")) fillBaseIn(el, height);
            // A slot that a Base was taken out of.
            else if (section.startsWith("<")) el.createDiv({ cls: BASE_SLOT_CLASS });
            else {
                drawn.push(`${sourcePath} ${section.replace(/\.+$/, "")}`);
                setHeight(el.createEl("p", { text: section }), height);
            }
        }
    });
}

function fillBaseIn(slot: HTMLElement, height: number): void {
    const view = slot.createDiv({ cls: "is-loading" });
    setHeight(view, EMPTY_BASE_PX);
    setTimeout(() => {
        view.removeClass("is-loading");
        setHeight(view, height);
    }, BASE_FILLS_MS);
}
