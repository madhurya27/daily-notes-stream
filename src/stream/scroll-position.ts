import { SETTLE_MS } from "./height-hold";
import { blockAt, visibleRect } from "./stream-blocks";
import type { ViewTimers } from "./view-timers";

/**
 * Where the stream is scrolled to, in a form Obsidian's history can keep: the
 * first note that is at least partly in the pane, and how far its top is from
 * the pane's top.
 */
export interface StreamPlace {
    path: string;
    offset: number;
}

export function isStreamPlace(value: unknown): value is StreamPlace {
    if (typeof value !== "object" || value === null) return false;
    const { path, offset } = value as Partial<StreamPlace>;
    return typeof path === "string" && typeof offset === "number";
}

/**
 * Where `stream` is scrolled to in `scrollEl`, or null if no note is in the
 * pane.
 */
export function readPlace(stream: HTMLElement, scrollEl: HTMLElement): StreamPlace | null {
    const paneTop = visibleRect(scrollEl).top;
    const block = blockAt(stream, paneTop);
    // Below the last note is the empty element that loads more notes; it is not
    // a note.
    const path = block?.instanceOf(HTMLElement) ? block.dataset.sourcePath : undefined;
    if (path === undefined) return null;
    return { path, offset: block!.getBoundingClientRect().top - paneTop };
}

/**
 * The height of the reading line in `scrollEl` (D-241): the middle of what
 * shows of the pane, or its top at the stream's top.
 */
export function readingLine(scrollEl: HTMLElement): number {
    const pane = visibleRect(scrollEl);
    return scrollEl.scrollTop <= 0 ? pane.top : (pane.top + pane.bottom) / 2;
}

/**
 * The path of the note being read in `scrollEl` (D-220, D-241): the one
 * crossing the middle of what shows of the pane, where a drawn note starts at
 * the top of its title, so the note above keeps the gap above a title. At the
 * stream's top, the first note; at its end or past every note, the last one.
 * In an empty stream, null.
 */
export function readingPathAt(stream: HTMLElement, scrollEl: HTMLElement): string | null {
    // A stream that fits in the pane is at its top and its end; the top wins.
    const atEnd = scrollEl.scrollTop > 0 && scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1;
    const line = readingLine(scrollEl);
    const crossing = atEnd ? null : blockAt(stream, line);
    const startsBelow = crossing !== null && titleBelow(crossing, line);
    const block = ((startsBelow ? (crossing.previousElementSibling ?? crossing) : crossing) ??
        stream.lastElementChild) as HTMLElement | null;
    // Below the last note is the empty element that loads more notes.
    const note = block?.dataset.sourcePath === undefined ? block?.previousElementSibling : block;
    return (note as HTMLElement | null | undefined)?.dataset.sourcePath ?? null;
}

/** Whether `block` is drawn, and its title starts below `line`. */
function titleBelow(block: Element, line: number): boolean {
    const title = block.querySelector(":scope > .daily-note-header");
    return title !== null && title.getBoundingClientRect().top > line;
}

/**
 * Scrolls `scrollEl` so that `block`'s top is `offset` below the pane's top.
 */
export function scrollBlockTo(block: HTMLElement, offset: number, scrollEl: HTMLElement): void {
    scrollEl.scrollTop += block.getBoundingClientRect().top - visibleRect(scrollEl).top - offset;
}

/** How many times to try the scroll before leaving it where it is. */
const MAX_SCROLL_PASSES = 8;

/** How close to its place in the pane counts as arrived. */
const SCROLL_TOLERANCE_PX = 2;

/**
 * Waits two frames. In the first, the scroll is painted. By the second, the
 * IntersectionObserver's callback for it has run.
 */
async function observersDelivered(): Promise<void> {
    for (let frame = 0; frame < 2; frame++) {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    }
}

/** What can move a block after it has been scrolled to. */
export interface StreamLayout {
    /**
     * How many notes were rendered or unloaded so far. If it does not change
     * during a try, the stream has stopped changing.
     */
    layoutChanges(): number;
    /** Resolves once the renders already queued have run. */
    drain(): Promise<void>;
    /**
     * Sets the scroll with `move`. What the scroll anchor owes moves into the
     * scroll first: while the stream is shifted, its notes are drawn away from
     * where the scroll puts them. The anchor keeps its place from there on, not
     * from where the reader was (D-180).
     */
    moveScroll(move: () => void): void;
    /**
     * The scroll just moved to keep something in place. The reader did not move
     * it, and the scroll anchor's place still holds.
     */
    streamScrolled(): void;
    /**
     * `listener` hears each change in a note's height, in the task that made
     * it. Returns a function that stops it.
     */
    onLayoutMoved(listener: () => void): () => void;
}

/**
 * How far `match`'s center is from the center of what shows of `scrollEl`
 * (`visibleRect`).
 */
function offsetFromCenter(match: Range, scrollEl: HTMLElement): number {
    const rect = match.getBoundingClientRect();
    const pane = visibleRect(scrollEl);
    return (rect.top + rect.bottom - pane.top - pane.bottom) / 2;
}

/** Centers `match`. A range has no `scrollIntoView`, so the pane is moved. */
function center(match: Range, scrollEl: HTMLElement): void {
    scrollEl.scrollTop += offsetFromCenter(match, scrollEl);
}

/**
 * Centers a search `match` in `scrollEl` and keeps it there. Scrolling to it
 * makes the window manager render the notes around it. A note rendered *above*
 * it can grow taller than its estimated height and push it down (ADR 0006). So
 * the scroll is set again until `match` is centered and the stream has stopped
 * rendering, or until `stopped` says the reader or another move went elsewhere.
 */
export async function scrollIntoPlace(
    match: Range,
    scrollEl: HTMLElement,
    layout: StreamLayout,
    // Stryker disable next-line ArrowFunction: undefined stops nothing, as false does.
    stopped: () => boolean = () => false
): Promise<void> {
    /**
     * The number of changes when the last try ended. Null before the first try.
     */
    let settled: number | null = null;
    for (let pass = 0; pass < MAX_SCROLL_PASSES; pass++) {
        if (stopped()) return;
        const changes = layout.layoutChanges();
        let scrollTop = 0;
        layout.moveScroll(() => {
            scrollTop = scrollEl.scrollTop;
            center(match, scrollEl);
        });
        // If the scroll moved nothing, and the stream has not changed since the
        // last try, it cannot get any closer. No observer will report anything,
        // and waiting a frame for one could wait forever when no frame is
        // drawn.
        if (scrollEl.scrollTop === scrollTop && changes === settled) return;
        await observersDelivered();
        await layout.drain();

        // It is in place the moment it is scrolled to; the renders that will
        // push it down finish later. So it has only arrived when it is in place
        // *and* nothing was rendered or unloaded during this try.
        const offset = offsetFromCenter(match, scrollEl);
        settled = layout.layoutChanges();
        if (Math.abs(offset) <= SCROLL_TOLERANCE_PX && settled === changes) return;
    }
    // No tries left: something kept pushing it away.
}

/**
 * Keeps `match` centered in `scrollEl` while what is above it changes size,
 * until nothing changes for `SETTLE_MS`. Returns a function that stops sooner,
 * which the reader moving the pane must call. A Base fills in after it is
 * drawn, which `scrollIntoPlace` does not count, and a Base above `match`
 * pushes it off screen. It is put back in the same frame it moved: the note
 * window tells of a note's new height as it sets it, and a resize is reported
 * before the frame is painted. The stream itself is not observed: a note
 * re-pinned in a resize report would resize it too late for that frame, which
 * WebKit logs as an error (D-297).
 */
export function keepInPlace(
    match: Range,
    scrollEl: HTMLElement,
    stream: HTMLElement,
    timers: ViewTimers,
    layout: Pick<StreamLayout, "streamScrolled" | "onLayoutMoved">
): () => void {
    // A match's text is always in an element.
    const holder = match.startContainer.parentElement!;
    let settle = 0;
    const waitForStill = () => {
        timers.cancel(settle);
        settle = timers.start(letGo, SETTLE_MS);
    };
    const recenter = () => {
        if (!holder.isConnected) return letGo();
        if (Math.abs(offsetFromCenter(match, scrollEl)) > SCROLL_TOLERANCE_PX) {
            center(match, scrollEl);
            layout.streamScrolled();
        }
        waitForStill();
    };
    const observer = new ResizeObserver(recenter);
    const stopListening = layout.onLayoutMoved(recenter);
    function letGo(): void {
        timers.cancel(settle);
        observer.disconnect();
        stopListening();
    }
    for (const above of aboveInBlock(holder, stream)) observer.observe(above);
    waitForStill();
    return letGo;
}

/**
 * The elements above `el` inside its block. While a note's height is held, a
 * Base filling in inside it changes nothing outside the note, so these are
 * watched. The note window tells of the blocks above.
 */
function aboveInBlock(el: Element, stream: HTMLElement): Element[] {
    const above: Element[] = [];
    for (let at = el; at.parentElement && at.parentElement !== stream; at = at.parentElement) {
        for (let sibling = at.previousElementSibling; sibling; sibling = sibling.previousElementSibling)
            above.push(sibling);
    }
    return above;
}
