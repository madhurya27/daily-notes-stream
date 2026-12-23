import { vi } from "vitest";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";

// The layout of a pane that shows the stream, for the integration tests
// (D-291): jsdom has none. Boxes stack from the top down, with the heights
// styles.css gives them, and a browser's observers and scroll events report
// what each frame's layout changed.

/** How often a frame is drawn. */
export const FRAME_MS = 16;

/** The pane's height. */
export const PANE_PX = 800;

const WIDTH_PX = 400;

/** Gives `el` a height of its own, instead of the sum of its children's. */
export function setHeight(el: HTMLElement, px: number): void {
    el.dataset.px = String(px);
}

/** The pixels in the custom property `name` of `el`, or undefined. */
function pixels(el: HTMLElement, name: string): number | undefined {
    const value = parseFloat(el.style.getPropertyValue(name));
    return Number.isNaN(value) ? undefined : value;
}

/** Whether styles.css takes `el` itself out of the layout. */
function isTakenOut(el: Element): boolean {
    const isBlock = el.classList.contains("daily-note-block");
    if (!isBlock && (el.classList.contains("is-far") || el.classList.contains("is-hidden"))) return true;
    return el.parentElement?.matches(".daily-note-block.is-far") ?? false;
}

function isInLayout(el: Element): boolean {
    for (let at: Element | null = el; at; at = at.parentElement) if (isTakenOut(at)) return false;
    return el.isConnected;
}

/**
 * The boxes in `root`, stacked from the top down. As in a browser, a box is
 * measured once, and again only after the document changed.
 */
class Boxes {
    private readonly heights = new Map<Element, number>();
    private readonly tops = new Map<Element, number>();
    private readonly changes = new MutationObserver(() => this.forget());

    constructor(private readonly root: HTMLElement) {
        this.changes.observe(root, { subtree: true, childList: true, attributes: true });
    }

    height(el: Element): number {
        this.forgetIfChanged();
        return this.heightOf(el);
    }

    /** How far `el`'s top is below the root's first child's. */
    top(el: Element): number {
        this.forgetIfChanged();
        return this.topOf(el);
    }

    /** The height of what `el` holds. */
    content(el: Element): number {
        this.forgetIfChanged();
        return this.contentOf(el);
    }

    private forgetIfChanged(): void {
        if (this.changes.takeRecords().length > 0) this.forget();
    }

    private forget(): void {
        this.heights.clear();
        this.tops.clear();
    }

    private contentOf(el: Element): number {
        return Array.from(el.children).reduce((total, child) => total + this.heightOf(child), 0);
    }

    private heightOf(el: Element): number {
        const known = this.heights.get(el);
        if (known !== undefined) return known;
        const height = el instanceof HTMLElement && !isTakenOut(el) ? this.styledHeight(el) : 0;
        this.heights.set(el, height);
        return height;
    }

    /** The height styles.css and `setHeight` give `el`. */
    private styledHeight(el: HTMLElement): number {
        const { classList } = el;
        const own = () => (el.dataset.px === undefined ? this.contentOf(el) : Number(el.dataset.px));
        if (classList.contains("daily-note-far-run")) return pixels(el, "--daily-note-far-height")!;
        if (classList.contains(BASE_SLOT_CLASS)) return pixels(el, "--daily-note-held-height") ?? own();
        if (!classList.contains("daily-note-block")) return own();
        const fixed =
            (classList.contains("is-pinned") ? pixels(el, "--daily-note-pinned-height") : undefined) ??
            (classList.contains("is-unloaded") ? pixels(el, "--daily-note-placeholder-height") : undefined);
        return Math.max(fixed ?? own(), pixels(el, "--daily-note-held-height") ?? 0);
    }

    private topOf(el: Element): number {
        const known = this.tops.get(el);
        if (known !== undefined) return known;
        const top = this.measureTop(el);
        this.tops.set(el, top);
        return top;
    }

    private measureTop(el: Element): number {
        const above = el.previousElementSibling;
        if (above) return this.topOf(above) + this.heightOf(above);
        const parent = el.parentElement!;
        if (parent === this.root) return 0;
        // A note drawn from its end sits at its block's bottom.
        const start = parent.classList.contains("is-drawing-from-end")
            ? this.heightOf(parent) - this.contentOf(parent)
            : 0;
        return this.topOf(parent) + start;
    }
}

/**
 * Stands in for the browser's IntersectionObserver: each frame it measures
 * every observed element against the pane, grown by the observer's margin, and
 * reports only the elements whose answer changed.
 */
class LayoutObserver {
    private readonly seen = new Map<Element, boolean | undefined>();
    private readonly margin: number;

    constructor(
        observers: Set<LayoutObserver>,
        private readonly report: IntersectionObserverCallback,
        init?: IntersectionObserverInit
    ) {
        const margin = init?.rootMargin ?? "0px";
        this.margin = margin.includes("%") ? (parseFloat(margin) / 100) * PANE_PX : parseFloat(margin);
        observers.add(this);
    }

    observe(el: Element): void {
        if (!this.seen.has(el)) this.seen.set(el, undefined);
    }

    unobserve(el: Element): void {
        this.seen.delete(el);
    }

    disconnect(): void {
        this.seen.clear();
    }

    /** What one frame's layout would report. */
    deliver(): void {
        const rootBounds = { top: -this.margin, bottom: PANE_PX + this.margin } as DOMRect;
        const entries: IntersectionObserverEntry[] = [];
        for (const [target, was] of this.seen) {
            const boundingClientRect = target.getBoundingClientRect();
            const isIntersecting =
                isInLayout(target) &&
                boundingClientRect.bottom > rootBounds.top &&
                boundingClientRect.top < rootBounds.bottom;
            if (isIntersecting === was) continue;
            this.seen.set(target, isIntersecting);
            entries.push({ target, isIntersecting, boundingClientRect, rootBounds } as IntersectionObserverEntry);
        }
        if (entries.length > 0) this.report(entries, this as unknown as IntersectionObserver);
    }
}

/**
 * Stands in for the browser's ResizeObserver: it reports each element in the
 * frame after it starts watching it, then whenever its height changed.
 */
class HeightObserver {
    private readonly heights = new Map<Element, number | undefined>();

    constructor(
        observers: Set<HeightObserver>,
        private readonly report: ResizeObserverCallback
    ) {
        observers.add(this);
    }

    observe(el: Element): void {
        this.heights.set(el, undefined);
    }

    unobserve(el: Element): void {
        this.heights.delete(el);
    }

    disconnect(): void {
        this.heights.clear();
    }

    /**
     * What changed size since it was last reported, and is nested deeper than
     * `depth`.
     */
    changedBelow(depth: number): Element[] {
        return [...this.heights]
            .filter(([el, was]) => depthOf(el) > depth && el.getBoundingClientRect().height !== was)
            .map(([el]) => el);
    }

    deliver(changed: Element[]): void {
        for (const el of changed) this.heights.set(el, el.getBoundingClientRect().height);
        this.report(
            changed.map((target) => ({ target }) as ResizeObserverEntry),
            this
        );
    }
}

function depthOf(el: Element): number {
    let depth = 0;
    for (let at = el.parentElement; at; at = at.parentElement) depth++;
    return depth;
}

/** A pane in the document, laid out and drawn while fake timers run. */
export class FakeLayout {
    private readonly intersections = new Set<LayoutObserver>();
    private readonly resizes = new Set<HeightObserver>();
    private readonly boxes: Boxes;
    private scrolledTo = 0;
    /** The scroll changed since the last frame, which has not said so yet. */
    private scrollUnheard = false;
    private readonly painted: (() => void)[] = [];
    /**
     * In how many frames a resize was left for the next one, which WebKit logs
     * as an error.
     */
    lateFrames = 0;

    /** `scrolled` hears each scroll set, by the stream or by the reader. */
    constructor(
        readonly pane: HTMLElement,
        private readonly scrolled: (scrollTop: number) => void = () => {}
    ) {
        this.boxes = new Boxes(pane);
        const { intersections, resizes } = this;
        const rectOf = (el: Element) => this.rectOf(el);
        Object.defineProperties(pane, {
            clientHeight: { value: PANE_PX },
            clientWidth: { value: WIDTH_PX },
            // On iOS, a stream shifted down can be scrolled that much further,
            // and one shifted up, no less far.
            scrollHeight: { get: () => Math.max(this.boxes.content(pane) + Math.max(this.shift(), 0), PANE_PX) },
            scrollTop: { get: () => this.scrollTop(), set: (value: number) => this.scrollTo(value) },
        });
        pane.scrollTo = ((to: ScrollToOptions) => this.scrollTo(to.top!)) as typeof pane.scrollTo;
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
            return rectOf(this);
        });
        vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
            return (isInLayout(this) ? [rectOf(this)] : []) as unknown as DOMRectList;
        });
        // jsdom's ranges have neither. A text is as tall as its element.
        Range.prototype.getBoundingClientRect = function (this: Range) {
            return rectOf(this.startContainer.parentElement!);
        };
        Range.prototype.getClientRects = function (this: Range) {
            return this.startContainer.parentElement!.getClientRects();
        };
        vi.stubGlobal(
            "IntersectionObserver",
            class extends LayoutObserver {
                constructor(report: IntersectionObserverCallback, init?: IntersectionObserverInit) {
                    super(intersections, report, init);
                }
            }
        );
        vi.stubGlobal(
            "ResizeObserver",
            class extends HeightObserver {
                constructor(report: ResizeObserverCallback) {
                    super(resizes, report);
                }
            }
        );
        setInterval(() => this.frame(), FRAME_MS);
    }

    /** Runs `read` on what each frame from now on shows. */
    onPaint(read: () => void): void {
        this.painted.push(read);
    }

    /** Undoes what the constructor replaced outside the pane. */
    restore(): void {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        const range = Range.prototype as Partial<Range>;
        delete range.getBoundingClientRect;
        delete range.getClientRects;
    }

    /** In the order a browser draws a frame in. */
    private frame(): void {
        if (this.scrollUnheard) {
            this.scrollUnheard = false;
            this.pane.dispatchEvent(new Event("scroll"));
        }
        this.deliverResizes();
        for (const read of this.painted) read();
        for (const observer of [...this.intersections]) observer.deliver();
    }

    /**
     * As a browser does: each round reports only what is nested deeper than
     * everything the round before reported, so the rounds end.
     */
    private deliverResizes(): void {
        const changedBelow = (depth: number) =>
            [...this.resizes]
                .map((observer) => ({ observer, changed: observer.changedBelow(depth) }))
                .filter(({ changed }) => changed.length > 0);
        let depth = -1;
        for (let round = changedBelow(depth); round.length > 0; round = changedBelow(depth)) {
            depth = Math.min(...round.flatMap(({ changed }) => changed.map(depthOf)));
            for (const { observer, changed } of round) observer.deliver(changed);
        }
        if (changedBelow(-1).length > 0) this.lateFrames++;
    }

    /** A stream that got shorter pulls the scroll back to its end. */
    private scrollTop(): number {
        const end = this.pane.scrollHeight - PANE_PX;
        if (this.scrolledTo > end) this.moveTo(end);
        return this.scrolledTo;
    }

    private scrollTo(value: number): void {
        const { scrollHeight } = this.pane;
        this.moveTo(Math.min(Math.max(value, 0), scrollHeight - PANE_PX));
        this.scrolled(this.scrolledTo);
    }

    private moveTo(scrollTop: number): void {
        if (scrollTop === this.scrolledTo) return;
        this.scrolledTo = scrollTop;
        this.scrollUnheard = true;
    }

    private rectOf(el: Element): DOMRect {
        if (el === this.pane) return rect(0, PANE_PX);
        if (!this.pane.contains(el) || !isInLayout(el)) return { ...rect(0, 0), width: 0 };
        return rect(this.boxes.top(el) + this.shift() - this.scrollTop(), this.boxes.height(el));
    }

    /** How far down styles.css draws the stream from its place. */
    private shift(): number {
        const stream = this.pane.firstElementChild;
        return stream ? (pixels(stream as HTMLElement, "--daily-notes-scroll-shift") ?? 0) : 0;
    }
}

function rect(top: number, height: number): DOMRect {
    return { top, bottom: top + height, height, left: 0, right: WIDTH_PX, width: WIDTH_PX } as DOMRect;
}
