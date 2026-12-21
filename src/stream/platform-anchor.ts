import { drawnRect } from "./place-picker";
import { blockAt, visibleRect } from "./stream-blocks";

/**
 * Where the platform keeps the reader's place itself, as Chromium does: tells
 * the reader's steps from the platform's own corrections, and keeps the top
 * note where it is as a note is added above it.
 */
export class PlatformAnchor {
    /**
     * The block at the top of the pane, and its top on screen at the last
     * scroll. A reader's step moves it on screen; the platform's own
     * corrections fire scroll events too, but keep it still (D-256).
     */
    private mark: { block: Element; top: number } | null = null;

    /** `stream`'s blocks scroll in `pane`. */
    constructor(
        private readonly pane: HTMLElement,
        private readonly stream: HTMLElement
    ) {
        this.markTop();
    }

    /**
     * The reader's step in a scroll: how far the text moved on screen, as the
     * block marked at the last scroll shows. In whole pixels: a correction
     * leaves the text a fraction of a pixel off. `top` is the block at the
     * pane's top now, marked for the next scroll; `from` is the scroll the
     * last one left.
     */
    step(top: Element | null, from: number): number {
        const mark = this.mark;
        // With no block marked, as on the first scroll after the stream opened
        // empty, the scroll's own move: at the top, nothing was corrected
        // (D-273). A marked block that left the stream was corrected for.
        const moved = !mark
            ? top
                ? this.pane.scrollTop - from
                : 0
            : this.stream.contains(mark.block)
              ? mark.top - drawnRect(mark.block).top
              : 0;
        this.markBlock(top);
        return Math.abs(moved) < 1 ? 0 : Math.trunc(moved);
    }

    /**
     * Marks the block at the top of the pane after a scroll the stream set.
     * On a scroll event, `step` is handed it instead.
     */
    markTop(): void {
        this.markBlock(blockAt(this.stream, visibleRect(this.pane).top));
    }

    /**
     * Runs `add`, which adds a note. The platform does not keep the place at a
     * scroll of exactly 0: there a note added above would push the text down,
     * so the scroll follows the note that was at the top. The reader is never
     * moved (D-274).
     */
    keepingTop(add: () => void): void {
        const top = this.pane.scrollTop === 0 ? this.stream.firstElementChild : null;
        const before = top && drawnRect(top).top;
        add();
        if (top) this.pane.scrollTop += drawnRect(top).top - before!;
    }

    private markBlock(block: Element | null): void {
        this.mark = block && { block, top: drawnRect(block).top };
    }
}
