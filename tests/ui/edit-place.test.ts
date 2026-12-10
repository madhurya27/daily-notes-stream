import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MarkdownView } from "../mocks/obsidian";
import { centerSpot, STILL_MS } from "../../src/ui/edit-place";

/** Reports a change in size of what it observes when a test says so. */
class FakeResizeObserver {
    static made: FakeResizeObserver[] = [];
    readonly observed = new Set<Element>();
    constructor(readonly callback: ResizeObserverCallback) {
        FakeResizeObserver.made.push(this);
    }
    observe(el: Element) {
        this.observed.add(el);
    }
    disconnect() {
        this.observed.clear();
    }
}

/**
 * Where each block of `source` starts and ends, as Obsidian's cache has them:
 * runs of lines between blank lines, or lines of only spaces.
 */
function sectionsOf(source: string) {
    return [...source.matchAll(/[^\n]*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/g)].map((block) => ({
        position: { start: { offset: block.index }, end: { offset: block.index + block[0].length } },
    }));
}

/**
 * A note's view showing `source` in editing view, with CodeMirror's element as
 * tall as the note unless `sizer` is false, and the note's blocks in Obsidian's
 * cache unless `cached` is false.
 */
function markdownView(source: string, { sizer = true, cached = true } = {}) {
    const editor = {
        getValue: () => source,
        offsetToPos: (offset: number) => {
            const before = source.slice(0, offset).split("\n");
            return { line: before.length - 1, ch: before.at(-1)!.length };
        },
        scrollIntoView: vi.fn(),
        setCursor: vi.fn(),
        blur: vi.fn(),
    };
    const file = {};
    const getFileCache = (of: unknown) => (cached && of === file ? { sections: sectionsOf(source) } : null);
    const view = Object.assign(new MarkdownView(), { editor, file, app: { metadataCache: { getFileCache } } });
    view.load();
    const sizerEl = sizer ? view.contentEl.createDiv({ cls: "cm-sizer" }) : null;
    /** The note's height changes, as when an embed above the spot draws. */
    const grow = () => {
        for (const observer of FakeResizeObserver.made) {
            if (sizerEl && observer.observed.has(sizerEl)) observer.callback([], observer as unknown as ResizeObserver);
        }
    };
    return { view, editor, grow };
}

const SOURCE = "## Morning\n\nWalked to the river.\n";
const SPOT = { text: "Walked to the river.", offset: 10, fraction: 0.5, embeds: 0 };
const AT = { line: 2, ch: 10 };

describe("centerSpot", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        FakeResizeObserver.made = [];
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("centers the spot in editing view", () => {
        const { view, editor } = markdownView(SOURCE);

        centerSpot(view, SPOT);

        expect(editor.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ from: AT, to: AT }, true);
    });

    // Otherwise it is at the note's start, and typing jumps there.
    it("puts the cursor at the end of the paragraph being read, past its line breaks", () => {
        const source = "Line one of it\nline two of it.\n\nNext.\n";
        const { view, editor } = markdownView(source);

        centerSpot(view, { text: "Line one of it", offset: 3, fraction: 0.2, embeds: 0 });

        expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: 1, ch: "line two of it.".length });
    });

    it.each([
        ["first", 0],
        ["middle", 10],
        ["last", 20],
    ])(
        "puts the cursor at the end of the block when reading its %s character, past the blocks before",
        (_label, offset) => {
            const { view, editor } = markdownView(SOURCE);

            centerSpot(view, { ...SPOT, offset });

            expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: 2, ch: "Walked to the river.".length });
        }
    );

    it("puts the cursor at the spot when it falls between blocks", () => {
        const { view, editor } = markdownView(SOURCE);

        centerSpot(view, {
            text: "Not written",
            offset: 0,
            fraction: 11 / SOURCE.length,
            embeds: 0,
        });

        expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: 1, ch: 0 });
    });

    it("puts the cursor at the end of the whole list being read", () => {
        const { view, editor } = markdownView("- one\n- two\n- three\n\nAfter.\n");

        centerSpot(view, { text: "one", offset: 1, fraction: 0.1, embeds: 0 });

        expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: 2, ch: "- three".length });
    });

    // Next to an embed, where typing lands depends on its kind and what is
    // around it; inside one, the editor shows its source.
    describe("on an embed", () => {
        /** Reading the `embeds`th embed after "Before.". */
        const onEmbed = (embeds: number) => ({ text: "Before.", offset: 7, fraction: 0.5, embeds });

        const BASE = "```base\nviews: []\n```";

        it.each([
            ["a blank line after a link", "![[a.png]]\n\nAfter.", 3],
            ["a blank line after a code block's closing fence", `${BASE}\n\nAfter.`, 5],
            ["text straight after a link", "![[a.png]]\nAfter.", 3],
            ["text straight after a code block", `${BASE}\nAfter.`, 5],
            ["a line of only spaces", "![[a.png]]\n  \nAfter.", 3],
            ["the line after a code block indented in a list", "    ```base\n    views: []\n    ```\nAfter.", 5],
        ])("puts the cursor at the start of %s, where the editor still draws it", (_label, rest, below) => {
            const { view, editor } = markdownView(`Before.\n\n${rest}\n`);

            centerSpot(view, onEmbed(1));

            expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: below, ch: 0 });
            expect(editor.blur).not.toHaveBeenCalled();
            const start = { line: 2, ch: 0 };
            expect(editor.scrollIntoView).toHaveBeenCalledWith({ from: start, to: start }, true);
        });

        it("puts the cursor after the last of embeds on back-to-back lines, when that one is read", () => {
            const { view, editor } = markdownView("Before.\n\n![[a.png]]\n![[b.png]]\n\nAfter.\n");

            centerSpot(view, onEmbed(2));

            expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith({ line: 4, ch: 0 });
        });

        // On a code block's lines, the cursor shows its source; on a link's,
        // the link.
        it.each([
            ["another embed", "Before.\n\n![[a.png]]\n![[b.png]]\n\nAfter.\n"],
            ["a code block", `Before.\n\n![[a.png]]\n${BASE}\n`],
            ["the note's end", "Before.\n\n![[a.png]]"],
        ])("leaves typing for a click when %s follows straight after", (_label, source) => {
            const { view, editor } = markdownView(source);

            centerSpot(view, onEmbed(1));

            expect(editor.blur).toHaveBeenCalledOnce();
            expect(editor.setCursor).not.toHaveBeenCalled();
        });

        it("leaves typing for a click when the source has no embed where the stream drew one", () => {
            const { view, editor } = markdownView("Before.\n\nAfter.\n");

            centerSpot(view, onEmbed(1));

            expect(editor.blur).toHaveBeenCalledOnce();
            expect(editor.setCursor).not.toHaveBeenCalled();
        });
    });

    it("keeps the editor's focus on text", () => {
        const { view, editor } = markdownView(SOURCE);

        centerSpot(view, SPOT);

        expect(editor.blur).not.toHaveBeenCalled();
    });

    it("puts the cursor at the spot when Obsidian has not read the note's blocks", () => {
        const { view, editor } = markdownView(SOURCE, { cached: false });

        centerSpot(view, SPOT);

        expect(editor.setCursor).toHaveBeenCalledExactlyOnceWith(AT);
    });

    // Embeds above the spot draw after the text, and push it down.
    it("centers the spot again each time the note's height changes", () => {
        const { view, editor, grow } = markdownView(SOURCE);
        centerSpot(view, SPOT);

        grow();
        grow();

        expect(editor.scrollIntoView).toHaveBeenCalledTimes(3);
        expect(editor.scrollIntoView).toHaveBeenLastCalledWith({ from: AT, to: AT }, true);
    });

    it.each(["wheel", "pointerdown", "keydown"])("leaves the scrolling to the reader after a %s", (type) => {
        const { view, editor, grow } = markdownView(SOURCE);
        centerSpot(view, SPOT);

        view.contentEl.dispatchEvent(new Event(type));
        grow();

        expect(editor.scrollIntoView).toHaveBeenCalledOnce();
        expect(FakeResizeObserver.made[0]!.observed.size).toBe(0);
    });

    it("leaves no timer behind once the reader takes over", () => {
        const { view } = markdownView(SOURCE);
        centerSpot(view, SPOT);

        view.contentEl.dispatchEvent(new Event("keydown"));

        expect(vi.getTimerCount()).toBe(0);
    });

    it("stops once the note's height has been still for a while", () => {
        const { view, editor, grow } = markdownView(SOURCE);
        centerSpot(view, SPOT);
        vi.advanceTimersByTime(STILL_MS - 1);
        grow();
        vi.advanceTimersByTime(STILL_MS - 1);
        grow();
        expect(editor.scrollIntoView).toHaveBeenCalledTimes(3);

        vi.advanceTimersByTime(STILL_MS);
        grow();

        expect(editor.scrollIntoView).toHaveBeenCalledTimes(3);
        expect(FakeResizeObserver.made[0]!.observed.size).toBe(0);
    });

    it("stops hearing the reader once it has stopped", () => {
        const { view } = markdownView(SOURCE);
        centerSpot(view, SPOT);
        vi.advanceTimersByTime(STILL_MS);
        const disconnect = vi.spyOn(FakeResizeObserver.made[0]!, "disconnect");

        for (const type of ["wheel", "pointerdown", "keydown"]) view.contentEl.dispatchEvent(new Event(type));

        expect(disconnect).not.toHaveBeenCalled();
    });

    it("stops a while after opening, though the note's height never changes", () => {
        const { view, editor, grow } = markdownView(SOURCE);
        centerSpot(view, SPOT);

        vi.advanceTimersByTime(STILL_MS);
        grow();

        expect(editor.scrollIntoView).toHaveBeenCalledOnce();
    });

    // CodeMirror handles keys inside the note, and may stop them there.
    it("hears the reader's input before the editor inside the note can stop it", () => {
        const { view, editor, grow } = markdownView(SOURCE);
        const inside = view.contentEl.createDiv();
        inside.addEventListener("keydown", (e) => e.stopPropagation());
        centerSpot(view, SPOT);

        inside.dispatchEvent(new Event("keydown", { bubbles: true }));
        grow();

        expect(editor.scrollIntoView).toHaveBeenCalledOnce();
    });

    it("stops when the note's view closes", () => {
        const { view } = markdownView(SOURCE);
        centerSpot(view, SPOT);

        view.unload();

        expect(FakeResizeObserver.made[0]!.observed.size).toBe(0);
    });

    it("centers once in an editor without CodeMirror's sizer", () => {
        const { view, editor } = markdownView(SOURCE, { sizer: false });

        centerSpot(view, SPOT);

        expect(editor.scrollIntoView).toHaveBeenCalledOnce();
        expect(FakeResizeObserver.made).toEqual([]);
    });
});
