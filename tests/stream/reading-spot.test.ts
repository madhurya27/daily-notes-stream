import { describe, it, expect, afterEach } from "vitest";
import { offsetInSource, spotIn, type ReadingSpot } from "../../src/stream/reading-spot";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";
import { PDF_SLOT_CLASS } from "../../src/render/pdf-embeds";

describe("offsetInSource", () => {
    const spot = (text: string | null, offset: number, fraction: number, embeds = 0): ReadingSpot => ({
        text,
        offset,
        fraction,
        embeds,
    });

    it("finds the character being read where the source holds its text", () => {
        const source = "## Morning\n\nWalked to the river before breakfast.\n";

        expect(offsetInSource(source, spot("Walked to the river before breakfast.", 14, 0.5))).toBe(
            source.indexOf("river")
        );
    });

    it("takes the copy nearest the share of the note above the line, when the text repeats", () => {
        const source = "- Walked the dog\n".repeat(10);
        const line = "- Walked the dog\n".length;

        expect(offsetInSource(source, spot("Walked the dog", 0, 0.72))).toBe(7 * line + 2);
        expect(offsetInSource(source, spot("Walked the dog", 0, 0.08))).toBe(1 * line + 2);
    });

    it("takes the earlier copy when two are equally near", () => {
        expect(offsetInSource("ab----ab", spot("ab", 0, 0.375))).toBe(0);
    });

    it("measures each copy from the character being read, not from where the copy starts", () => {
        const text = "abcdefghij".repeat(6);
        const source = `${text}${"-".repeat(40)}${text}${"-".repeat(40)}`;

        expect(offsetInSource(source, spot(text, 30, 0.375))).toBe(30);
    });

    it("tells apart paragraphs that share sentences by the rest of their text", () => {
        const shared = "The same sentence runs on to fill a few lines. ".repeat(3).trim();
        const paragraphs = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}. ${shared}`);
        const source = paragraphs.join("\n\n");
        const text = paragraphs[1]!;
        const offset = text.length - 10;

        expect(offsetInSource(source, spot(text, offset, 0.85))).toBe(source.indexOf(text) + offset);
    });

    it("looks only near the character, so markup far from it in the same text does not stop a match", () => {
        const words = "word ".repeat(20);
        const source = `one\\*${words}tail of the line`;
        const text = `one*${words}tail of the line`;

        expect(offsetInSource(source, spot(text, text.indexOf("tail"), 0))).toBe(source.indexOf("tail"));
    });

    describe("on an embed", () => {
        const source = [
            "Before.",
            "![[A note]]",
            "```base\nviews: []\n```",
            "![[b.svg]] and ![[c.svg]]",
            "After.",
        ].join("\n\n");

        it.each([
            [1, "![[A note]]"],
            [2, "```base"],
            [3, "![[b.svg]]"],
            [4, "![[c.svg]]"],
        ])("goes to embed %i after the text above, counting a code block once", (embeds, start) => {
            expect(offsetInSource(source, spot("Before.", 7, 0.5, embeds))).toBe(source.indexOf(start));
        });

        it("does not take the text above for its copy inside an embed's link, which is not drawn as text", () => {
            const source = "### Reading\n\n![[Reading.base]]\n\nAfter.";

            expect(offsetInSource(source, spot("Reading", 7, 0.6, 1))).toBe(source.indexOf("![[Reading.base]]"));
            expect(offsetInSource(source, spot("Reading", 0, 0.6))).toBe(source.indexOf("Reading"));
        });

        it("counts from the note's start when no text is above", () => {
            expect(offsetInSource("![[A]]\n\n![[B]]\n\nText", spot(null, 0, 0.9, 2))).toBe(8);
        });

        it("counts from the share of the note when the source does not hold the text", () => {
            expect(offsetInSource(source, spot("Not written", 0, 0.5, 1))).toBe(source.indexOf("![[b.svg]]"));
        });

        // A plain code block is the note's own text, so it can be the text
        // above. Its closing fence does not start an embed.
        it("counts from text inside a code block, after that block", () => {
            const source = "```js\nconst x = 1;\n```\n\n```dataview\nLIST\n```\n\nAfter.";
            const text = "const x = 1;";

            expect(offsetInSource(source, spot(text, text.length, 0.5, 1))).toBe(source.indexOf("```dataview"));
        });

        it("counts an embed straight after the text", () => {
            const source = "Before.![[a.png]]![[b.png]]![[c.png]]";

            expect(offsetInSource(source, spot("Before.", 7, 0.5, 2))).toBe(source.indexOf("![[b.png]]"));
        });

        it("counts a code block indented in a list", () => {
            const source = "- Item\n\n    ```dataview\n    LIST\n    ```\n\nAfter.";

            expect(offsetInSource(source, spot("Item", 4, 0.3, 1))).toBe(source.indexOf("    ```dataview"));
        });

        it("stops at the last embed when the source has fewer", () => {
            expect(offsetInSource(source, spot("Before.", 7, 0.5, 9))).toBe(source.indexOf("![[c.svg]]"));
        });

        it("stays after the text when the source has no embed after it", () => {
            expect(offsetInSource(source, spot("After.", 6, 1, 1))).toBe(source.length);
        });
    });

    it("falls back to the share of the note when the source does not hold the text", () => {
        expect(offsetInSource("a".repeat(200), spot("Note", 0, 0.25))).toBe(50);
    });

    it("falls back to the share of the note when there is no text, or only spaces", () => {
        expect(offsetInSource("a".repeat(200), spot(null, 0, 1))).toBe(200);
        expect(offsetInSource(`${"a".repeat(100)}   `, spot("   ", 1, 0.5))).toBe(52);
    });
});

describe("spotIn", () => {
    afterEach(() => {
        delete (document as Partial<Document>).caretPositionFromPoint;
        delete (document as Partial<Document>).caretRangeFromPoint;
        document.body.empty();
    });

    /** Note content from 100 to 500, as wide as 0 to 600. */
    function contentOf(html: string): HTMLElement {
        const content = document.body.createDiv();
        content.innerHTML = html;
        content.getBoundingClientRect = () =>
            ({ top: 100, bottom: 500, left: 0, right: 600, width: 600, height: 400 }) as DOMRect;
        return content;
    }

    /** Makes the browser's caret at any point land at `node`, `offset`. */
    function caretAt(node: Node | null, offset = 0): { x: number; y: number }[] {
        const asked: { x: number; y: number }[] = [];
        document.caretPositionFromPoint = (x: number, y: number) => {
            asked.push({ x, y });
            return node && ({ offsetNode: node, offset } as CaretPosition);
        };
        return asked;
    }

    /** The same, from the older call, for browsers without the standard one. */
    function oldCaretAt(node: Node, offset: number): void {
        document.caretRangeFromPoint = () => {
            const range = document.createRange();
            range.setStart(node, offset);
            return range;
        };
    }

    it("is the text and character under the line, asked at the middle of the note's width", () => {
        const content = contentOf("<p>First paragraph</p><p>Second paragraph</p>");
        const text = content.lastChild!.firstChild!;
        const asked = caretAt(text, 3);

        expect(spotIn(content, 200)).toEqual({ text: "Second paragraph", offset: 3, fraction: 0.25, embeds: 0 });
        expect(asked).toEqual([{ x: 300, y: 200 }]);
    });

    it.each([
        ["a note embed", `<div class="internal-embed"><p>Embedded text</p></div>`],
        ["a Base drawn as cards", `<div class="${BASE_SLOT_CLASS}"><p>A card</p></div>`],
        ["a PDF", `<div class="${PDF_SLOT_CLASS}"><p>Page one</p></div>`],
        [
            "a code block a plugin draws, such as a Base or Dataview",
            `<div class="block-language-base"><p>A row</p></div>`,
        ],
    ])("is the end of the note's own text above, inside %s", (_label, embed) => {
        const content = contentOf(`<p>Before</p><p>Just above</p><p> </p>${embed}<p>After</p>`);
        caretAt(content.children[3]!.querySelector("p")!.firstChild, 2);

        expect(spotIn(content, 300)).toEqual({ text: "Just above", offset: 10, fraction: 0.5, embeds: 1 });
    });

    /** Gives `el` a box from `top` down 100 px. */
    function at(el: Element, top: number) {
        el.getBoundingClientRect = () => ({ top, bottom: top + 100 }) as DOMRect;
    }

    it("counts the embeds after the text above that start above the line, not those inside one", () => {
        const content = contentOf(
            `<div class="internal-embed">Earlier</div><p>Above</p>` +
                `<div class="internal-embed"><div class="internal-embed">Nested</div></div>` +
                `<div class="${BASE_SLOT_CLASS}"><p>A card</p></div>` +
                `<div class="internal-embed">Later</div><p>After</p>`
        );
        const [earlier, first, nested, base, later] = content.querySelectorAll(`.internal-embed, .${BASE_SLOT_CLASS}`);
        [earlier, first, nested, base, later].forEach((el, i) => at(el!, 100 + i * 60));
        caretAt(base!.querySelector("p")!.firstChild, 1);

        expect(spotIn(content, 300)).toMatchObject({ text: "Above", offset: 5, embeds: 2 });
    });

    it("counts an embed whose top is on the line", () => {
        const content = contentOf(`<p>Above</p><div class="internal-embed">Image</div>`);
        at(content.lastElementChild!, 300);
        caretAt(content, 1);

        expect(spotIn(content, 300).embeds).toBe(1);
    });

    it("is the end of the text above, between two elements", () => {
        const content = contentOf("<p>Above</p><hr><p>Below</p>");
        caretAt(content, 2);

        expect(spotIn(content, 300)).toMatchObject({ text: "Above", offset: 5, embeds: 0 });
    });

    it("has no text when no text is above the caret", () => {
        const content = contentOf(`<div class="internal-embed"><p>Embedded</p></div><p>After</p>`);
        caretAt(content.querySelector("p")!.firstChild, 1);

        expect(spotIn(content, 300)).toMatchObject({ text: null, embeds: 1 });
    });

    it("has no text or embeds when the caret is outside the note, or the browser finds none", () => {
        const content = contentOf(`<p>Text</p><div class="internal-embed">Image</div>`);
        const none = { text: null, offset: 0, fraction: 0.5, embeds: 0 };
        caretAt(document.body.createDiv({ text: "Elsewhere" }).firstChild, 1);
        expect(spotIn(content, 300)).toEqual(none);

        caretAt(null);
        expect(spotIn(content, 300)).toEqual(none);

        delete (document as Partial<Document>).caretPositionFromPoint;
        expect(spotIn(content, 300)).toEqual(none);
    });

    it("asks the older call when the browser lacks the standard one, as before iOS 26.2", () => {
        const content = contentOf("<p>Above</p><hr><p>Below</p>");
        oldCaretAt(content.lastChild!.firstChild!, 2);
        expect(spotIn(content, 300)).toMatchObject({ text: "Below", offset: 2 });

        oldCaretAt(content, 2);
        expect(spotIn(content, 300)).toMatchObject({ text: "Above", offset: 5 });
    });

    it("prefers the standard call to the older one", () => {
        const content = contentOf("<p>First</p><p>Second</p>");
        oldCaretAt(content.firstChild!.firstChild!, 1);
        caretAt(content.lastChild!.firstChild, 3);

        expect(spotIn(content, 300)).toMatchObject({ text: "Second", offset: 3 });
    });

    it.each([
        ["top", 100, 0],
        ["bottom", 500, 1],
    ])("reads the text when the line is on the text's %s edge", (_label, y, fraction) => {
        const content = contentOf("<p>Text</p>");
        caretAt(content.firstChild!.firstChild, 1);

        expect(spotIn(content, y)).toEqual({ text: "Text", offset: 1, fraction, embeds: 0 });
    });

    it.each([
        ["above the note's text, as on its title", 50, 0],
        ["below it, as on its linked mentions", 600, 1],
    ])("is the note's start or end, with no text, when the line is %s", (_label, y, fraction) => {
        const content = contentOf("<p>Text</p>");
        const asked = caretAt(content.firstChild!.firstChild, 1);

        expect(spotIn(content, y)).toEqual({ text: null, offset: 0, fraction, embeds: 0 });
        expect(asked).toEqual([]);
    });

    it("is the note's start when its text has no height", () => {
        const content = contentOf("");
        content.getBoundingClientRect = () => ({ top: 100, bottom: 100, left: 0, width: 600, height: 0 }) as DOMRect;
        caretAt(null);

        expect(spotIn(content, 100)).toEqual({ text: null, offset: 0, fraction: 0, embeds: 0 });
    });
});
