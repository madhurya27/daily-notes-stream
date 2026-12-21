import { BASE_SLOT_CLASS } from "../render/bases/bases-as-cards";
import { NOTE_CONTENT_CLASS } from "../render/note-renderer";
import { blockAt, visibleRect, type VisibleRect } from "./stream-blocks";

/**
 * How far below the pane's top the place is read, so the element found shows
 * at least a pixel. An element that ends above that line counts as ended.
 */
const READ_BELOW = 1;

/**
 * The elements from a block down to one inside it, each with its position in
 * the pane and its height.
 */
export type Place = { el: Element; top: number; height: number }[];

/**
 * The place, and the one kept instead once the pane's width changes: the first
 * element that starts inside the pane (D-057).
 */
export type Places = { place: Place; reflowPlace: Place };

/**
 * Where `el` is drawn. A Base is measured by what it draws, not by its box:
 * Bases draws new rows before the note re-pins the box to fit them.
 */
export function drawnRect(el: Element): DOMRect {
    const drawn = el.hasClass(BASE_SLOT_CLASS) ? (el.lastElementChild ?? el) : el;
    return drawn.getBoundingClientRect();
}

/**
 * Measured from the top of what shows of `pane`, not the window. A phone
 * turned on its side hides the status bar, which moves the pane and everything
 * in it, and the header's space above the text (D-249).
 */
export function topInPane(pane: HTMLElement, el: Element): number {
    return drawnRect(el).top - visibleRect(pane).top;
}

/** Whether `place` is kept inside a Base. */
export function inBase(place: Place): Element | undefined {
    return place.find(({ el }) => el.hasClass(BASE_SLOT_CLASS))?.el;
}

/**
 * Finds the reader's place in `stream`, which scrolls in `pane`: the element
 * at the top of the pane, and the elements up to its block.
 */
export class PlacePicker {
    constructor(
        private readonly pane: HTMLElement,
        private readonly stream: HTMLElement,
        /**
         * Whether the reader scrolled since the stream last set the scroll.
         * If not, a place stops at a note still held (D-053, D-197).
         */
        private readonly readerScrolled: () => boolean
    ) {}

    /**
     * Reads the place: the element rendered at the top of what shows of the
     * pane, below a phone's header (D-249), ignoring anything on top of the
     * stream, and the elements up to its block. It stops at an element whose
     * height is held, because its text is not yet where it will be, and at a
     * Base, because a Base reflows and is re-rendered as a whole. `last` is
     * the place read before. Null where nothing is at the pane's top.
     */
    pick(last: Place): Places | null {
        const stream = this.stream;
        const pane = visibleRect(this.pane);
        const base = this.baseStillAt(last, pane.top);
        const drawn = this.pane.ownerDocument
            .elementsFromPoint(pane.left + pane.width / 2, pane.top + READ_BELOW)
            .find((el) => el !== stream && stream.contains(el));
        const hit = drawn ?? blockAt(stream, pane.top);
        if (!hit) return null;
        const crossing = base ?? this.belowGap(hit, pane.top);

        const place = this.placeOf(crossing);
        // A Base is kept by how far down it the top of the pane is, whether the
        // text reflows or not.
        if (inBase(place)) return { place, reflowPlace: place };
        const starting = this.startingIn(pane, crossing);
        // Stryker disable next-line ConditionalExpression: reading it again gives the same place.
        return { place, reflowPlace: starting === crossing ? place : this.placeOf(starting) };
    }

    /**
     * The text at the top of `block`, a note rendered from its end, if the
     * block's top is in the upper half of the pane (ADR 0022).
     */
    pickIn(block: HTMLElement): Place | null {
        const { top } = drawnRect(block);
        const pane = visibleRect(this.pane);
        const content = block.querySelector(`:scope > .${NOTE_CONTENT_CLASS}`);
        if (top <= pane.top || top > pane.top + pane.height / 2 || !content) return null;
        return this.placeOf(this.belowGap(content, top));
    }

    /**
     * The elements from `el`'s block down to `el`, with their positions. Stops
     * at an element whose height is held, or at a Base.
     */
    placeOf(el: Element): Place {
        const path: Element[] = [];
        // Stryker disable next-line ConditionalExpression: above the stream, elements only move with the scroll and the shift, which are subtracted.
        for (let at: Element | null = el; at && at !== this.stream; at = at.parentElement) path.unshift(at);
        const place: Place = [];
        for (const at of path) {
            place.push({ el: at, top: topInPane(this.pane, at), height: drawnRect(at).height });
            if (at.hasClass(BASE_SLOT_CLASS)) break;
            if (!this.readerScrolled() && (at as HTMLElement).style.getPropertyValue("--daily-note-held-height")) break;
        }
        return place;
    }

    /**
     * The Base `last` is in, if what it draws still crosses `paneTop`. Bases
     * draws new rows before the note re-pins the box taller, so for that
     * moment the rows reach below the box. Read from the box, the place would
     * be what follows the Base, which then moves by the same growth again.
     */
    private baseStillAt(last: Place, paneTop: number): Element | undefined {
        const base = inBase(last);
        const drawn = base && drawnRect(base);
        // Stryker disable next-line EqualityOperator: a Base starting at the pane's top is hit 1 px below it, inside the Base, so it is the place either way.
        return drawn && drawn.top <= paneTop && drawn.bottom > paneTop ? base : undefined;
    }

    /**
     * If the top of the pane is in a gap in a note's content, the text below
     * it. The content element's own top rises as a note rendered from its end
     * grows above it (ADR 0022), but its text does not move. If the top of the
     * pane is in the gap at a note's end, the next note: a Base filling in
     * above moves the next note, not the top of this one. In a gap between a
     * note's parts, as between its properties and its content, the part below.
     * In the gap at the end of a note's content, what follows the content.
     */
    private belowGap(el: Element, paneTop: number): Element {
        if (el.parentElement === this.stream && this.endsAbove(el, paneTop)) return el.nextElementSibling ?? el;
        if (el.parentElement === this.stream) return this.partBelow(el, paneTop) ?? el;
        if (!el.hasClass(NOTE_CONTENT_CLASS)) return el;
        const below = Array.from(el.children).find((child) => this.reachesPast(child, paneTop));
        return below ?? this.after(el) ?? el;
    }

    /**
     * The first element after `el` that takes up space: its next sibling, or
     * the next sibling of one of its parents.
     */
    private after(el: Element): Element | undefined {
        for (let at: Element | null = el; at && at !== this.stream; at = at.parentElement) {
            const next = this.nextDrawn(at);
            if (next) return next;
        }
        return undefined;
    }

    /**
     * The first part of `block` that starts at or below `paneTop`, if nothing
     * above it reaches past the line the place is read on. A part that crosses
     * `paneTop` without being drawn there is the hidden title of a note drawn
     * from its end (ADR 0022). Its content's text is then the place: it stays
     * put as slices are drawn above it, and lands next to the title.
     */
    private partBelow(block: Element, paneTop: number): Element | undefined {
        const next = Array.from(block.children).find((child) => this.reachesPast(child, paneTop));
        if (next && drawnRect(next).top >= paneTop) return this.belowGap(next, paneTop);
        const content = block.querySelector(`:scope > .${NOTE_CONTENT_CLASS}`);
        return next && content ? this.belowGap(content, paneTop) : undefined;
    }

    /**
     * Whether everything rendered in `block` ends above the line the place is
     * read on. An empty block has nothing rendered, so it doesn't.
     */
    private endsAbove(block: Element, paneTop: number): boolean {
        const drawn = Array.from(block.children);
        return drawn.length > 0 && drawn.every((child) => !this.reachesPast(child, paneTop));
    }

    /**
     * Whether `el` reaches past the line the place is read on, `READ_BELOW`
     * under `paneTop`. One that ends between the two is not hit there.
     */
    private reachesPast(el: Element, paneTop: number): boolean {
        return drawnRect(el).bottom > paneTop + READ_BELOW;
    }

    /**
     * The first block element that starts inside the pane: the one at the top,
     * if it starts at or below the pane's top, or else the first after it, or
     * after one of its parents, as the paragraph or note title below the text
     * at the top. Not a span inside text, which reflows with the text. Returns
     * `crossing` when the next element starts below the pane.
     */
    private startingIn(pane: VisibleRect, crossing: Element): Element {
        // Stryker disable next-line ConditionalExpression: nothing above the stream starts inside the pane.
        for (let el: Element | null = crossing; el && el !== this.stream; el = el.parentElement) {
            if (getComputedStyle(el).display.startsWith("inline")) continue;
            if (drawnRect(el).top >= pane.top) return el;
            const next = this.nextDrawn(el);
            if (!next) continue;
            const { top } = drawnRect(next);
            if (top >= pane.bottom) return crossing;
            // Stryker disable next-line EqualityOperator: what follows an element crossing the line the place is read on starts below that line.
            if (top >= pane.top) return next;
        }
        return crossing;
    }

    /**
     * The next sibling that takes up space. A collapsed section takes up none.
     */
    private nextDrawn(el: Element): Element | null {
        let next = el.nextElementSibling;
        while (next && drawnRect(next).height === 0) next = next.nextElementSibling;
        return next;
    }
}
