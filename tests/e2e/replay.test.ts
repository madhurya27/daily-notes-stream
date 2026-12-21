import { describe, it, expect, beforeEach } from "vitest";
import { applyChange, dueChanges, type Change } from "../../e2e-tests/ios/replay/replay";

const block = (path: string, text: string) =>
    `<div class="daily-note-block" data-source-path="${path}"><p>${text}</p></div>`;

beforeEach(() => {
    document.body.innerHTML = `<div data-replay-pane><div class="daily-notes-stream-container">${block("a.md", "A")}${block("b.md", "B")}</div></div>`;
});

const stream = () => document.querySelector(".daily-notes-stream-container")!;

describe("applyChange", () => {
    it("replaces a note's block with what it became", () => {
        applyChange(document, { at: 0, top: 0, kind: "block", path: "b.md", html: block("b.md", "B, drawn") });
        expect([...stream().children].map((el) => el.textContent)).toEqual(["A", "B, drawn"]);
    });

    it("leaves the page as it is when the block is not in it", () => {
        const before = stream().innerHTML;
        applyChange(document, { at: 0, top: 0, kind: "block", path: "c.md", html: block("c.md", "C") });
        expect(stream().innerHTML).toBe(before);
    });

    it("replaces the stream's blocks when notes were added or removed", () => {
        applyChange(document, {
            at: 0,
            top: 0,
            kind: "blocks",
            html: block("a.md", "A") + block("b.md", "B") + block("c.md", "C"),
        });
        expect([...stream().children].map((el) => el.textContent)).toEqual(["A", "B", "C"]);
    });

    it("sets an attribute of the stream or the pane", () => {
        applyChange(document, {
            at: 0,
            top: 0,
            kind: "attribute",
            on: "stream",
            name: "style",
            value: "--shift: 4px;",
        });
        applyChange(document, {
            at: 0,
            top: 0,
            kind: "attribute",
            on: "pane",
            name: "class",
            value: "view-content is-frozen",
        });
        expect(stream().getAttribute("style")).toBe("--shift: 4px;");
        expect(document.querySelector("[data-replay-pane]")!.getAttribute("class")).toBe("view-content is-frozen");
    });

    it("removes an attribute recorded as gone", () => {
        stream().setAttribute("style", "--shift: 4px;");
        applyChange(document, { at: 0, top: 0, kind: "attribute", on: "stream", name: "style", value: null });
        expect(stream().hasAttribute("style")).toBe(false);
    });
});

describe("dueChanges", () => {
    const changes: Change[] = [100, 200, 300].map((top) => ({ at: 0, top, kind: "blocks", html: "" }));

    it("returns the changes made by the time the pane had scrolled to `top`, from `next` on", () => {
        expect(dueChanges(changes, 0, 200)).toEqual({ due: changes.slice(0, 2), next: 2 });
    });

    it("returns none before the pane reaches the next", () => {
        expect(dueChanges(changes, 2, 250)).toEqual({ due: [], next: 2 });
    });

    it("returns none once all are played", () => {
        expect(dueChanges(changes, 3, 1000)).toEqual({ due: [], next: 3 });
    });
});
