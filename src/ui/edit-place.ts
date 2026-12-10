import { Component, type MarkdownView } from "obsidian";
import { embedEnd, offsetInSource, type ReadingSpot } from "../stream/reading-spot";

/**
 * How long the note's height must stay the same before the spot is left where
 * it is.
 */
export const STILL_MS = 1000;

/**
 * What the reader does to scroll or type, after which the spot is theirs. A
 * touch fires `pointerdown` as it starts, even one that scrolls.
 */
const READER_INPUT = ["wheel", "pointerdown", "keydown"] as const;

/**
 * Centers `spot` in a note just opened from the stream in editing view, as the
 * stream's reading line is the pane's middle (D-268).
 */
export function centerSpot(view: MarkdownView, spot: ReadingSpot): void {
    const { editor } = view;
    const offset = offsetInSource(editor.getValue(), spot);
    const at = editor.offsetToPos(offset);
    placeCursor(view, offset, spot.embeds > 0);
    const center = () => editor.scrollIntoView({ from: at, to: at }, true);
    center();
    const sizer = view.contentEl.querySelector(".cm-sizer");
    if (sizer) keepCentered(view, sizer, center);
}

/**
 * Puts the cursor after what is being read, so typing adds to it; otherwise
 * it is at the note's start, and typing jumps there. After text, at the end of
 * its block. After an embed, at the start of the next line: on one of the
 * embed's own lines, the editor shows a code block's source, or a link's text.
 * When another embed starts that line, or the note ends, typing waits for a
 * click.
 */
function placeCursor(view: MarkdownView, offset: number, onEmbed: boolean): void {
    const { editor } = view;
    if (!onEmbed) return editor.setCursor(editor.offsetToPos(blockEnd(view, offset) ?? offset));
    const source = editor.getValue();
    const end = embedEnd(source, offset);
    const next = end === null ? -1 : source.indexOf("\n", end) + 1;
    if (next > 0 && embedEnd(source, next) === null) editor.setCursor(editor.offsetToPos(next));
    else editor.blur();
}

/**
 * The end of the block holding `offset`, as Obsidian's cache has the note's
 * blocks: a paragraph, a whole list, a quote. Null if none does.
 */
function blockEnd(view: MarkdownView, offset: number): number | null {
    const sections = view.app.metadataCache.getFileCache(view.file!)?.sections ?? [];
    // The cache lists blocks in order, so the first to end at or after
    // `offset` holds it, unless `offset` is between blocks.
    // Stryker disable next-line EqualityOperator: at a block's last character, `offset` is its end already.
    const block = sections.find(({ position }) => offset <= position.end.offset);
    return block && block.position.start.offset <= offset ? block.position.end.offset : null;
}

/**
 * Centers the spot again each time the note's height changes: embeds above it
 * draw after the text, and push it down. `sizer` is CodeMirror's element as
 * tall as the note. Centering is a child of the note's view, so it ends with
 * it. Its one other end is removing it: at the reader's first scroll, tap,
 * click or key, or once the height has been still for `STILL_MS`.
 */
function keepCentered(view: MarkdownView, sizer: Element, center: () => void): void {
    const centering = view.addChild(new Component());
    const stop = () => view.removeChild(centering);
    const win = view.contentEl.win;
    let still = 0;
    const wait = () => {
        win.clearTimeout(still);
        still = win.setTimeout(stop, STILL_MS);
    };
    const observer = new ResizeObserver(() => {
        center();
        wait();
    });
    observer.observe(sizer);
    centering.register(() => {
        observer.disconnect();
        win.clearTimeout(still);
    });
    wait();
    // Heard on the way down, before CodeMirror inside the note can stop it.
    // Passive, so a touch never waits on it to start scrolling.
    for (const type of READER_INPUT) {
        // Stryker disable next-line BooleanLiteral: only a real browser's scrolling can tell, and jsdom does not scroll.
        centering.registerDomEvent(view.contentEl, type, stop, { capture: true, passive: true });
    }
}
