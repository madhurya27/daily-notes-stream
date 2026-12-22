import { Component, Platform, TFile, type Debouncer } from "obsidian";
import { DRAWING_FROM_END, type DrawOrder, type NoteRenderer, type RenderedNote } from "../render/note-renderer";
import type { NoteHeights } from "./note-heights";
import { SCROLL_IDLE_MS, ScrollAnchor } from "./scroll-anchor";
import { StillClock } from "./still-clock";
import { goesBefore, isOnScreen, nextToDraw, type ScrollDirection } from "./draw-order";
import { HeightHold, SETTLE_MS } from "./height-hold";
import { Reservations, type Reserving } from "./reservations";
import { FarRunWatch } from "./far-run-watch";
import { blockAt, visibleRect } from "./stream-blocks";
import { warnIfStalled } from "./stall-warning";
import type { ViewTimers } from "./view-timers";

/**
 * The height a block keeps, in pane heights, before anything has been measured
 * in this layout. Too tall is safe (D-092), and the notes on screen are
 * measured within moments.
 */
export const UNMEASURED_PANES = 2;

/**
 * The distances are in viewports, not pixels, so the stream works the same
 * distance ahead of the reader on a phone and on a tall monitor.
 */
const RENDER_VIEWPORTS = 1.5;
/**
 * Well past the distance at which notes are rendered, so a block near that edge
 * cannot thrash.
 */
const HIDE_VIEWPORTS = 4;
/**
 * How far away a hidden note stays rendered. Further away, it is unloaded at
 * once while the pane scrolls, except in the iOS app (D-228).
 */
const UNLOAD_VIEWPORTS = 12;
/**
 * A rendered note taken out of the layout: its content gets `display: none`,
 * and the block keeps its pinned height (ADR 0023).
 */
const FAR = "is-far";
/**
 * A pane dragged to zero height, or not laid out yet, still gets distances to
 * work with.
 */
const MIN_VIEWPORT_PX = 400;

/**
 * Where a block's note is in being drawn. `unloadWanted`: the block went out
 * of range while its render was queued or running. An observer only reports
 * changes, so this is the only request to unload it until it comes back into
 * view. Doing it later is what stops a fast scroll from leaving rendered notes
 * behind.
 */
type Draw =
    | { state: "empty" }
    /** Queued or running. Stops a second render from starting meanwhile. */
    | { state: "drawing"; unloadWanted: boolean }
    /** Drawn, and drawing again only what a save changed (ADR 0019). */
    | { state: "updating"; component: Component; unloadWanted: boolean }
    | { state: "drawn"; component: Component };

interface NoteWindow extends Reserving {
    draw: Draw;
    /**
     * Render from the start, where a jump lands. Null renders it in the order
     * the reader reaches it.
     */
    order: DrawOrder | null;
    /**
     * Keeps the rendered note at `height` until it settles. Null once released.
     */
    hold: HeightHold | null;
    /**
     * What was rendered in the block.
     */
    watched: Element[];
    /**
     * Remembers the height once the rendered note stops changing size. Null
     * while the block is empty.
     */
    keepOnceSettled: Debouncer<[], void> | null;
}

/** The note's rendered content, while the block holds it. */
function componentOf({ draw }: NoteWindow): Component | null {
    // Stryker disable next-line ConditionalExpression: another state has no
    // component, which reads as undefined, and every caller treats it as null.
    return draw.state === "drawn" || draw.state === "updating" ? draw.component : null;
}

/**
 * The draw state while a render is queued or running, when a second one must
 * not start. Null otherwise.
 */
function busyDraw({ draw }: NoteWindow): Extract<Draw, { unloadWanted: boolean }> | null {
    return draw.state === "drawing" || draw.state === "updating" ? draw : null;
}

/** Only asked while its render runs. */
function isUnloadWanted(window: NoteWindow): boolean {
    return busyDraw(window)!.unloadWanted;
}

/**
 * Each target's last report, in the order they were first reported. A busy
 * page delivers several frames' reports in one call, and only the last says
 * where the target is now (D-236).
 */
function latestReports(entries: IntersectionObserverEntry[]): IntersectionObserverEntry[] {
    return [...new Map(entries.map((entry) => [entry.target, entry])).values()];
}

/** A render ended. Content it filled in stays drawn. */
function endDrawing(window: NoteWindow): void {
    if (window.draw.state === "drawing") window.draw = { state: "empty" };
}

/**
 * Limits how much of the stream is rendered. Every loaded note has a block, but
 * only blocks near the viewport hold content. An empty block keeps its height,
 * so the scroll position stays the same when it is unloaded and re-rendered.
 */
export class NoteWindowManager {
    private readonly windows = new Map<HTMLElement, NoteWindow>();

    /**
     * How many notes were rendered or unloaded since loading. Both move
     * everything below them, so code that keeps a scroll position watches this
     * to know when the stream has stopped changing.
     */
    private changes = 0;
    private renderObserver: IntersectionObserver | null = null;
    private hideObserver: IntersectionObserver | null = null;
    private unloadObserver: IntersectionObserver | null = null;
    /**
     * For each pinned block: how far below its top its content ended when it
     * was pinned.
     */
    private readonly pinnedEnds = new WeakMap<HTMLElement, number>();
    /**
     * Renders queued but not started. Each turn in the queue draws the one the
     * reader needs next (D-201).
     */
    private readonly waiting = new Map<HTMLElement, NoteWindow>();
    /**
     * Rendering or unloading a note moves everything below it. Above the pane,
     * that would move the reader's place.
     */
    private readonly anchor = new ScrollAnchor(this.timers, () => this.tellListeners());
    /**
     * Told whenever the anchor is told that heights moved, and when it hands
     * its shift to the scroll.
     */
    private readonly layoutListeners = new Set<() => void>();
    private scrollRoot: HTMLElement | null = null;
    private stream: HTMLElement | null = null;
    /** The scroll position last heard, and which way it last moved. */
    private lastScrollTop = 0;
    private lastDirection: ScrollDirection = 0;
    /**
     * The pane is scrolling to its top, so a note drawn on the way is read from
     * its start. Ends on arrival, or when a finger or a scroll down takes over.
     */
    // Stryker disable next-line BooleanLiteral: attach resets it before any note asks for its order.
    private headedForTop = false;
    /**
     * The layout that heights are read and saved for. It is read once and kept
     * until the current task ends.
     */
    private currentLayout: string | null = null;
    /** The pane height the current distances were computed from. */
    private rootHeight = 0;
    /**
     * Rendered blocks past the distance at which they are unloaded, waiting for
     * scrolling to stop.
     */
    private readonly leaving = new Set<HTMLElement>();
    /**
     * The block a search step draws and waits for, far from the pane, which is
     * not unloaded meanwhile (D-296).
     */
    private awaited: HTMLElement | null = null;
    /**
     * Every block past the distance at which blocks are unloaded, as last
     * reported. A note that finishes rendering there is unloaded too.
     */
    private readonly beyond = new Set<HTMLElement>();
    /**
     * When the pane last scrolled or resized. What waits for that to stop
     * waits on it, in this file and in the stream.
     */
    readonly clock = new StillClock(this.timers, () => this.scrollRoot?.scrollTop ?? 0);
    /**
     * Not on the clock: its wait starts when a note leaves. A jump draws its
     * note far away, then scrolls to it, and the pane is still in between.
     */
    private readonly unloadOnceStill = this.timers.debounce(() => this.unloadLeaving(), SCROLL_IDLE_MS, true);
    private readonly reserveOnceStill = () => this.clock.whenStill(this.reserveNow);
    private readonly reserveNow = () => this.reserve();
    /**
     * A safety net: once the pane is still, shows every hidden note inside the
     * hiding distance. An observer reports only changes, so a note hidden by a
     * wrong report would stay blank until scrolled away and back (D-236).
     * While the tab is hidden, every note measures nothing and seems on
     * screen.
     */
    private readonly showNearHidden = () => {
        if (this.isHidden()) return;
        for (const block of this.windows.keys())
            if (block.hasClass(FAR) && !this.pastHiding(block)) block.removeClass(FAR);
    };
    /**
     * The anchor keeps the place read before a turn until it is still itself,
     * which the clock does not know. Asking the clock again would ask at once.
     */
    private readonly reserveAfterReflow = this.timers.debounce(() => this.reserveOnceStill(), SCROLL_IDLE_MS);
    /**
     * Parts of long notes, hidden when they are further away than the hiding
     * distance (ADR 0023).
     */
    private readonly runs: FarRunWatch;
    private readonly reservations: Reservations;
    /**
     * Watches rendered notes: a Base that is filling in, or an image that is
     * loading, is too short until it is done.
     */
    private resizes: ResizeObserver | null = null;

    constructor(
        private readonly renderer: NoteRenderer,
        /**
         * Renders run through the stream's queue, like every other change (ADR
         * 0004). The view chains its promise; nothing here waits for it.
         */
        private readonly enqueue: (task: () => Promise<void>) => unknown,
        /** The view's timers, which it cancels as it closes. */
        private readonly timers: ViewTimers,
        /** Every height measured, kept between sessions (ADR 0010). */
        private readonly heights: NoteHeights,
        /**
         * The stream's current layout. A height is only correct in the layout
         * it was measured in.
         */
        private readonly layoutOf: () => string,
        /** jsdom has no layout, so tests replace this function to measure. */
        private readonly measure: (el: HTMLElement) => number = (el) => el.getBoundingClientRect().height,
        /**
         * The height for a note not measured in a layout. By default, based on
         * what the vault's notes measured (D-092).
         */
        estimate: (layout: string, path: string) => number | undefined = (layout, path) =>
            heights.estimate(layout, path, this.unmeasured())
    ) {
        this.reservations = new Reservations(heights, estimate);
        // Only asked about a part shown in one of the stream's blocks.
        this.runs = new FarRunWatch(renderer, (block) => !!componentOf(this.windows.get(block)!));
    }

    /**
     * `stream` holds the blocks. `loadedToEnd` says whether every note is
     * loaded, so nothing more comes below the end.
     */
    attach(scrollRoot: HTMLElement, stream: HTMLElement, loadedToEnd: () => boolean): void {
        this.detachObservers();
        this.scrollRoot = scrollRoot;
        this.lastScrollTop = scrollRoot.scrollTop;
        this.lastDirection = 0;
        this.headedForTop = false;
        this.stream = stream;
        this.observeMargins(scrollRoot);
        // The anchor needs these reports too. A pinned note hides changes
        // inside it from anything watching the note's size. Told only after the
        // re-pin, the anchor would read the note already grown.
        this.resizes = new ResizeObserver((entries) => {
            const { heard, told } = this.contentResized(entries.map(({ target }) => target));
            if (heard && !told) this.heightsMoved();
        });
        this.anchor.attach(scrollRoot, stream, loadedToEnd);

        for (const [block, window] of this.windows) {
            this.observe(block);
            if (block.hasClass("is-pinned")) this.anchor.pinned(block);
            this.watch(window.watched);
        }
    }

    /** The distances are multiples of the pane's height, measured now. */
    private observeMargins(scrollRoot: HTMLElement): void {
        this.rootHeight = Math.max(scrollRoot.clientHeight, MIN_VIEWPORT_PX);

        this.renderObserver = new IntersectionObserver(
            (entries) => {
                for (const entry of latestReports(entries)) {
                    if (!entry.isIntersecting) continue;
                    const target = entry.target as HTMLElement;
                    if (this.windows.has(target)) this.queue(target, null);
                    else this.runs.show(target);
                }
            },
            { root: scrollRoot, rootMargin: `${Math.round(this.rootHeight * RENDER_VIEWPORTS)}px` }
        );

        this.hideObserver = new IntersectionObserver(
            (entries) => {
                if (this.isHidden()) return;
                const left = latestReports(entries).filter(({ isIntersecting }) => !isIntersecting);
                for (const { target } of left) {
                    const window = this.windows.get(target as HTMLElement);
                    if (window) this.hide(target as HTMLElement, window);
                }
                this.runs.reported(left);
            },
            { root: scrollRoot, rootMargin: `${Math.round(this.rootHeight * HIDE_VIEWPORTS)}px` }
        );

        this.unloadObserver = new IntersectionObserver(
            (entries) => {
                if (this.isHidden()) return;
                for (const entry of latestReports(entries)) {
                    const block = entry.target as HTMLElement;
                    if (entry.isIntersecting) {
                        this.leaving.delete(block);
                        this.beyond.delete(block);
                    } else {
                        this.beyond.add(block);
                        this.unload(block);
                    }
                }
            },
            { root: scrollRoot, rootMargin: `${Math.round(this.rootHeight * UNLOAD_VIEWPORTS)}px` }
        );
        this.runs.observeWith(this.renderObserver, this.hideObserver);
    }

    /** Obsidian reports that a pane was resized or the device was turned. */
    onResize(): void {
        if (this.isHidden()) return;
        this.clock.moved();
        this.refreshMargins();
        this.expectLayout();
        this.reserveOnceStill();
    }

    /**
     * The stream's tab is hidden, so its pane has no size. Every note then
     * seems out of range, and the layout seems to have changed. Neither is
     * true of the stream the reader comes back to.
     */
    private isHidden(): boolean {
        return this.scrollRoot?.clientHeight === 0;
    }

    /**
     * Computes the distances again for the pane's new height. Does nothing when
     * the height did not change, so dragging a split costs nothing. The anchor
     * is kept (D-055).
     */
    private refreshMargins(): void {
        if (!this.scrollRoot) return;
        if (Math.max(this.scrollRoot.clientHeight, MIN_VIEWPORT_PX) === this.rootHeight) return;
        this.renderObserver!.disconnect();
        this.hideObserver!.disconnect();
        this.unloadObserver!.disconnect();
        this.observeMargins(this.scrollRoot);
        for (const block of this.windows.keys()) {
            this.renderObserver!.observe(block);
            this.hideObserver!.observe(block);
            this.unloadObserver!.observe(block);
        }
    }

    /**
     * The saved heights were cleared. Once scrolling stops, every empty note,
     * measured or not, gets the height it would have in a session that never
     * measured anything.
     */
    forgetHeights(): void {
        const layout = this.layout();
        for (const window of this.windows.values()) {
            if (componentOf(window)) continue;
            window.height = this.unmeasured();
            this.reservations.expect(window, layout);
        }
        this.reserveOnceStill();
    }

    private unmeasured(): number {
        return UNMEASURED_PANES * Math.max(this.rootHeight, MIN_VIEWPORT_PX);
    }

    /** A scroll restarts the wait for blocks that went out of range. */
    onScroll(): void {
        this.clock.moved();
        this.noteDirection();
        // A scroll queued while the view closed arrives after detach.
        const top = this.scrollRoot && blockAt(this.stream!, visibleRect(this.scrollRoot).top);
        // Stryker disable next-line ConditionalExpression: no block has no pinned end, so nothing is re-pinned.
        if (top) this.repinAtTop(top as HTMLElement);
        this.anchor.onScroll(top);
        if (this.leaving.size > 0) this.unloadOnceStill();
        if (this.reservations.owed) this.reserveOnceStill();
    }

    /**
     * Re-pins the note at the top of the pane, if its content moved inside the
     * pin, as when a Base filling in moves what is below it. Its resize report
     * would come after this scroll, and the anchor would read its place in the
     * moved text first (D-145).
     */
    private repinAtTop(block: HTMLElement): void {
        const end = this.pinnedEnds.get(block);
        if (end !== undefined && end !== this.contentEnd(block)) this.repin(block);
    }

    private noteDirection(): void {
        // A scroll queued while the view closed arrives after detach.
        if (!this.scrollRoot) return;
        const { scrollTop } = this.scrollRoot;
        this.lastDirection = (Math.sign(scrollTop - this.lastScrollTop) || this.lastDirection) as ScrollDirection;
        this.lastScrollTop = scrollTop;
        if (scrollTop <= 0 || this.lastDirection > 0) this.headedForTop = false;
    }

    /**
     * How far below the top of `block`, which is pinned, its rendered content
     * ends.
     */
    private contentEnd(block: HTMLElement): number {
        return block.lastElementChild!.getBoundingClientRect().bottom - block.getBoundingClientRect().top;
    }

    /**
     * A Base in a note set its height, so the note re-pins in this task
     * (D-108).
     */
    onBaseResized(target: EventTarget | null): void {
        const { heard, told } = this.contentResized([target]);
        // Held at its remembered height, the note kept its height, but what is
        // below the Base moved in this task (ADR 0013).
        if (heard && !told) this.heightsMoved();
    }

    /**
     * A touch is the reader's own change, such as folding a section, so no held
     * height may hide it.
     */
    onTouch(target: EventTarget | null): void {
        const window = this.windowOf(target);
        if (window) this.releaseHold(window);
    }

    onFingerDown(): void {
        this.headedForTop = false;
        this.anchor.fingerDown();
    }

    onFingerUp(): void {
        this.anchor.fingerUp();
    }

    onWheel(): void {
        this.anchor.wheeled();
    }

    /** Scrolls the pane smoothly to its top, the newest note. */
    scrollToTop(): void {
        this.headedForTop = true;
        this.anchor.headForTop();
        this.scrollRoot?.scrollTo({ top: 0, behavior: "smooth" });
    }

    /**
     * Creates an empty block for `file`, with the height it last measured, or
     * the estimate.
     */
    add(file: TFile): HTMLElement {
        const block = this.renderer.createBlock(file);
        const window: NoteWindow = {
            file,
            draw: { state: "empty" },
            order: null,
            height: this.unmeasured(),
            // Stryker disable next-line BooleanLiteral: reservations.add sets it.
            measured: false,
            hold: null,
            watched: [],
            keepOnceSettled: null,
        };
        this.windows.set(block, window);
        this.reservations.add(window, this.layout());
        this.markUnloaded(block, window.height);
        this.observe(block);
        return block;
    }

    /**
     * Read once per task. Reading it lays the stream out, and a batch adds a
     * block between one call and the next.
     */
    private layout(): string {
        if (this.currentLayout === null) {
            this.currentLayout = this.layoutOf();
            queueMicrotask(() => (this.currentLayout = null));
        }
        return this.currentLayout;
    }

    /**
     * `listener` hears each change in a note's height, in the task the anchor
     * hears it, and the anchor handing its shift to the scroll, which can move
     * what shows with no scroll event. Returns a function that stops it.
     */
    onLayoutMoved(listener: () => void): () => void {
        this.layoutListeners.add(listener);
        return () => void this.layoutListeners.delete(listener);
    }

    private heightsMoved(): void {
        this.anchor.resized();
        this.tellListeners();
    }

    private tellListeners(): void {
        for (const listener of this.layoutListeners) listener();
    }

    get layoutChanges(): number {
        return this.changes;
    }

    /**
     * Sets the scroll with `move`, measured with nothing owed, and keeps the
     * place found there.
     */
    moveScroll(move: () => void): void {
        this.anchor.moveScroll(move);
    }

    /** How far the reader's last scroll moved the pane down the stream. */
    readerStep(): number {
        return this.anchor.readerStep();
    }

    /** The stream just moved the scroll to keep something in place. */
    streamScrolled(): void {
        this.anchor.streamScrolled();
    }

    /**
     * Moves what the anchor owes into the scroll now, and draws the notes where
     * it puts them.
     */
    handOver(): void {
        this.anchor.handOver();
    }

    /**
     * Runs `add`, which adds a note, keeping the note at the pane's very top in
     * place where the platform would not (D-274). What is below the new note
     * moved, which nothing else tells the listeners.
     */
    keepingTop(add: () => void): void {
        this.anchor.keepingTop(add);
        this.heightsMoved();
    }

    /**
     * Re-renders a rendered block's content. An empty block is rendered when it
     * comes back near the screen. Until then, once scrolling stops, its height
     * is estimated again, because the edit removed its saved height (ADR 0017).
     */
    async refresh(block: HTMLElement): Promise<void> {
        const window = this.windows.get(block);
        if (!window) return;
        // A hidden note is not drawn again while nobody can see it. It is
        // unloaded, keeping its height, and drawn when it comes back.
        if (block.hasClass(FAR)) this.empty(block, window);
        const component = componentOf(window);
        if (!component) {
            if (busyDraw(window)) return;
            this.reservations.expect(window, this.layout());
            this.reserveOnceStill();
            return;
        }
        if (await this.updateInPlace(block, window, component)) return;

        this.measureInto(block, window);
        this.stopSettling(window);
        // From updating to drawing: there is no component until the render
        // finishes, so without this state a note coming into view would be
        // drawn twice. A request to unload made during the update is kept.
        this.discard(block, window);
        block.empty();
        try {
            const rendered = await this.renderer.renderInto(block, window.file);
            if (!rendered) return;
            // Its note was deleted, or the view closed, while it rendered.
            if (!this.windows.has(block)) {
                this.renderer.discard(rendered.component);
                return;
            }
            this.holdAtMeasuredHeight(block, window);
            this.filled(block, window, rendered);
        } finally {
            this.changes++;
            endDrawing(window);
        }
    }

    /**
     * Draws again only what the save changed (ADR 0019), while the rest stays
     * drawn. Returns false when the whole note must be drawn again. A request
     * to unload the note made in the meantime waits for the result.
     */
    private async updateInPlace(block: HTMLElement, window: NoteWindow, component: Component): Promise<boolean> {
        window.draw = { state: "updating", component, unloadWanted: false };
        let updated: boolean;
        try {
            updated = await this.renderer.update(block, window.file, component);
        } catch (error) {
            window.draw = { state: "drawn", component };
            throw error;
        }
        // Its note was deleted, or the view closed, meanwhile: what it drew
        // went with it.
        if (!this.windows.has(block)) return true;
        // Still updating: `refresh` draws the whole note again from here.
        if (!updated) return false;
        const unloadWanted = isUnloadWanted(window);
        // Nothing empties a busy block but `remove` and `detach`, above.
        window.draw = { state: "drawn", component };
        this.changes++;
        this.runs.updated(block);
        window.keepOnceSettled?.();
        this.landed(block, component, unloadWanted);
        return true;
    }

    /**
     * `block` left the stream. No observer reports that, so the anchor is told
     * here, in the same task.
     */
    remove(block: HTMLElement): void {
        const window = this.windows.get(block);
        if (!window) return;
        this.unobserve(block);
        // Its render waiting in the queue would draw a note nobody can see.
        this.waiting.delete(block);
        this.leaving.delete(block);
        // Stryker disable next-line CallExpression: only frees memory; a block
        // removed from the stream never finishes re-rendering.
        this.beyond.delete(block);
        this.stopSettling(window);
        this.discard(block, window);
        this.windows.delete(block);
        this.heightsMoved();
    }

    detach(): void {
        this.detachObservers();
        this.unloadOnceStill.cancel();
        this.clock.cancel(this.reserveNow);
        this.reserveAfterReflow.cancel();
        this.leaving.clear();
        // Stryker disable next-line CallExpression: only frees memory; the blocks are removed with the windows below.
        this.beyond.clear();
        this.waiting.clear();
        this.scrollRoot = null;
        for (const [block, window] of this.windows) {
            this.stopSettling(window);
            this.discard(block, window);
        }
        this.windows.clear();
    }

    /**
     * Draws `block` for a jump, which goes to the note's start, so it is drawn
     * from there (ADR 0022). A caller that needs the content at once must wait
     * for the queue to empty.
     */
    render(block: HTMLElement): void {
        this.queue(block, "from-start");
    }

    /**
     * Keeps `block`'s note drawn, however far it is, until the function it
     * returns is called. If it is still far away then, it is unloaded once
     * scrolling stops. Only one block at a time: search steps run in turn.
     */
    keepDrawn(block: HTMLElement): () => void {
        this.awaited = block;
        return () => {
            this.awaited = null;
            if (this.leaving.size > 0) this.unloadOnceStill();
        };
    }

    /** Whether `block` holds its drawn note. */
    isDrawn(block: HTMLElement): boolean {
        const window = this.windows.get(block);
        return window !== undefined && componentOf(window) !== null;
    }

    /**
     * Queues a render of `block` in `order`, or in the order the reader reaches
     * it. If it already holds content, shows it if hidden instead. If it is
     * already rendering, does nothing. The observer calls this when the block
     * comes into range.
     */
    private queue(block: HTMLElement, order: DrawOrder | null): void {
        const window = this.windows.get(block);
        if (!window) return;
        const busy = busyDraw(window);
        if (busy) {
            // It came back into view before its render or update finished.
            // Unloading it as asked would leave it blank or hidden, and an
            // observer only reports changes, so no second event would come to
            // show it.
            busy.unloadWanted = false;
            // A jump's render draws from where the jump goes, if it has not
            // started yet.
            if (order) window.order = order;
            return;
        }
        if (componentOf(window)) {
            block.removeClass(FAR);
            return;
        }
        window.order = order;
        window.draw = { state: "drawing", unloadWanted: false };
        this.waiting.set(block, window);
        this.enqueue(() => this.renderNext());
    }

    /**
     * Each note waiting has a turn in the queue, so whichever note a turn
     * draws, every note has been drawn once the queue is empty. Read from the
     * layout: an IntersectionObserver reports a frame late, and a glide moves
     * far in one.
     */
    private async renderNext(): Promise<void> {
        const waiting = [...this.waiting.keys()];
        if (waiting.length === 0) return;
        // Before it is attached, there is no reader to draw for.
        if (!this.scrollRoot) return this.renderWaiting(waiting[0]!);
        await this.renderWaiting(nextToDraw(waiting, this.scrollRoot.getBoundingClientRect(), this.heading()));
    }

    /** Which way the reader is scrolling. Once the pane is still, neither. */
    private heading(): ScrollDirection {
        return this.clock.isStill() ? 0 : this.lastDirection;
    }

    /** Renders `block`, one of the notes waiting. */
    private async renderWaiting(block: HTMLElement): Promise<void> {
        const window = this.waiting.get(block)!;
        this.waiting.delete(block);
        try {
            // It scrolled past before its turn came. Rendering it would hold up
            // the queue, which every vault event also uses, for nothing.
            if (isUnloadWanted(window)) return;
            if (window.order === null && this.pastHiding(block)) {
                this.watchAgain(block);
                return;
            }

            // Between the slices of a long note, it stops if it has gone out of
            // range, so the note the reader stopped on is drawn next. And
            // other notes on screen may be drawn first (ADR 0020).
            const rendered = await warnIfStalled(
                `Drawing ${window.file.path}`,
                () =>
                    this.renderer.renderInto(
                        block,
                        window.file,
                        async (note) => {
                            // Drawn from its end, it grows at its top, so its
                            // top part may still grow.
                            if (block.hasClass(DRAWING_FROM_END))
                                this.hideFarRunsOf(block, this.renderer.runsOf(note).slice(1));
                            await this.renderWaitingBefore(block);
                            return !isUnloadWanted(window);
                        },
                        window.order ?? this.orderFor(block)
                    ),
                this.timers
            );
            // Read the place again over what it rendered: nothing scrolled or
            // changed size while it rendered.
            if (rendered && block.hasClass(DRAWING_FROM_END)) this.anchor.readPlace(block);
            // close() empties the container while renders run, outside the
            // queue, so after the await the block may no longer have a parent.
            const stillInStream = block.isConnected && this.windows.has(block);
            // Before its layout changes below: the anchor must read what
            // follows the note where the reader sees it (D-203).
            if (rendered && stillInStream) this.settleHeight(block, window);
            // Whether it was drawn or given up, it is laid out from its start
            // again in this task.
            block.removeClass(DRAWING_FROM_END);
            if (!rendered) {
                this.runs.forgetSpacers(block);
                return;
            }
            if (!stillInStream) {
                this.renderer.discard(rendered.component);
                block.empty();
                this.runs.forgetSpacers(block);
                return;
            }
            this.filled(block, window, rendered);
        } finally {
            this.changes++;
            endDrawing(window);
        }
    }

    /**
     * What a note just drawn does until it settles. In a glide, a note off
     * screen grows as it fills in. One with only its tail on screen, most of it
     * above the pane, grows upward. Any other note on screen is held: what is
     * below it would jump away and back, and keeping its end still would move
     * its start off screen. Outside a glide, every note is held: a scroll the
     * stream set was measured against its full height (D-200). Read from the
     * layout: an IntersectionObserver reports a frame late, and a glide can
     * bring a note on screen in that frame.
     */
    private settleHeight(block: HTMLElement, window: NoteWindow): void {
        if (!this.anchor.readerMovedPane()) {
            this.holdAtMeasuredHeight(block, window);
            return;
        }
        const { top, bottom } = block.getBoundingClientRect();
        const pane = this.scrollRoot!.getBoundingClientRect();
        if (bottom <= pane.top || top >= pane.bottom) return;
        const tailOnScreen = bottom <= pane.bottom && pane.top - top > bottom - pane.top;
        if (tailOnScreen) this.anchor.keepWhatFollows(block);
        else this.holdAtMeasuredHeight(block, window);
    }

    /** `rendered` was drawn into `block`, which shows it from now on. */
    private filled(block: HTMLElement, window: NoteWindow, { component, footer }: RenderedNote): void {
        const unloadWanted = isUnloadWanted(window);
        window.draw = { state: "drawn", component };
        block.removeClass("is-unloaded");
        block.style.removeProperty("--daily-note-placeholder-height");
        this.watchSettling(block, window, footer);
        this.landed(block, component, unloadWanted);
    }

    /**
     * After drawing: re-pin, watch the note's parts, and take it out of the
     * layout if it went out of range meanwhile.
     */
    private landed(block: HTMLElement, component: Component, unloadWanted: boolean): void {
        this.repin(block);
        this.runs.watch(block, component);
        if (unloadWanted) this.landedFar(block);
    }

    /**
     * Render from the end when the reader scrolls up into the note, that is,
     * when its middle is above the pane's middle. A scroll to the top lands on
     * the note's start, not its end.
     */
    private orderFor(block: HTMLElement): DrawOrder {
        if (this.headedForTop) return "from-start";
        // Only reached while attached: detach drops every waiting render.
        const root = this.scrollRoot!.getBoundingClientRect();
        const note = block.getBoundingClientRect();
        return note.top + note.bottom < root.top + root.bottom ? "from-end" : "from-start";
    }

    /**
     * Renders, in the order the reader needs them, the waiting notes they need
     * before `drawing` (ADR 0020). Off screen, `drawing` waits only for notes
     * on screen or short ones: a long one would hold it until its end, even
     * once `drawing` is needed more. Still inside the queue's task, so no other
     * change runs meanwhile (ADR 0004). Read from the layout, as `renderNext`
     * reads it.
     */
    private async renderWaitingBefore(drawing: HTMLElement): Promise<void> {
        // Before it is attached, there is no reader to draw for.
        while (this.scrollRoot) {
            const pane = this.scrollRoot.getBoundingClientRect();
            const direction = this.heading();
            const anyMay = isOnScreen(drawing, pane);
            const mayGoFirst = [...this.waiting]
                .filter(([block, { file }]) => anyMay || isOnScreen(block, pane) || !this.renderer.isLong(file))
                .map(([block]) => block);
            if (mayGoFirst.length === 0) return;
            const next = nextToDraw(mayGoFirst, pane, direction);
            if (!goesBefore(next, drawing, pane, direction)) return;
            await this.renderWaiting(next);
        }
    }

    // -------------------------------------------------------------------------
    // Internals
    // -------------------------------------------------------------------------

    /**
     * Whether `block` is past the hiding distance now. Read from the layout:
     * the hiding observer reports a frame late, and the notes drawn before
     * `block` in that frame may have moved it there.
     */
    private pastHiding(block: HTMLElement): boolean {
        // Only reached while attached: only an observer queues a note with no
        // order, and detach drops every waiting render.
        const pane = this.scrollRoot!.getBoundingClientRect();
        const { top, bottom } = block.getBoundingClientRect();
        const margin = this.rootHeight * HIDE_VIEWPORTS;
        return bottom < pane.top - margin || top > pane.bottom + margin;
    }

    /**
     * The render observer reports only changes. Watched again, it reports
     * where `block` is at the next frame, so a note skipped as too far is
     * still drawn if it comes back before that frame.
     */
    private watchAgain(block: HTMLElement): void {
        // Only reached while attached, as above.
        this.renderObserver!.unobserve(block);
        this.renderObserver!.observe(block);
    }

    /**
     * Further than the hiding distance: a drawn note is taken out of the layout
     * now, even while scrolling (ADR 0023).
     */
    private hide(block: HTMLElement, window: NoteWindow): void {
        const busy = busyDraw(window);
        if (busy) {
            busy.unloadWanted = true;
            return;
        }
        if (componentOf(window)) this.conceal(block);
    }

    /**
     * Without a pin, the block's height is its content's, so hiding it would
     * collapse it. Then it is unloaded once scrolling stops instead.
     */
    private conceal(block: HTMLElement): void {
        if (!block.hasClass("is-pinned")) return this.leave(block);
        block.addClass(FAR);
        this.clock.whenStill(this.showNearHidden);
    }

    /**
     * It went past the hiding distance while it rendered, and also past the
     * unloading distance if that was reported.
     */
    private landedFar(block: HTMLElement): void {
        this.conceal(block);
        if (this.beyond.has(block)) this.leave(block);
    }

    private unload(block: HTMLElement): void {
        const window = this.windows.get(block);
        if (!window) return;
        const busy = busyDraw(window);
        if (busy) {
            busy.unloadWanted = true;
            return;
        }
        if (!componentOf(window)) return;

        this.leave(block);
    }

    /**
     * While the pane scrolls, a hidden note is emptied at once: it is out of
     * the layout already, and keeps its height. Kept until a long scroll
     * stopped, hidden notes slowed every style change down (D-228). Any other
     * note waits (D-032), as does any note while the pane is still, where a
     * jump draws its note far away, then scrolls to it, and any note in the
     * iOS app, where unloading mid-glide cuts glides short. The note a search
     * step waits for stays until the step ends.
     */
    private leave(block: HTMLElement): void {
        if (block !== this.awaited && block.hasClass(FAR) && !this.clock.isStill() && !Platform.isIosApp)
            return this.empty(block, this.windows.get(block)!);
        this.leaving.add(block);
        this.unloadOnceStill();
    }

    private unloadLeaving(): void {
        for (const block of this.leaving) {
            if (block === this.awaited) continue;
            const window = this.windows.get(block)!;
            // A refresh in flight waits until scrolling stops again.
            if (window.draw.state !== "drawn") continue;
            this.empty(block, window);
        }
    }

    /**
     * Unloads the block. A block that was never laid out measures zero. Using
     * that height would collapse a note the reader has scrolled past, and move
     * the scroll position with it, so it keeps the height it had.
     */
    private empty(block: HTMLElement, window: NoteWindow): void {
        this.leaving.delete(block);
        this.stopSettling(window);
        this.measureInto(block, window);
        this.discard(block, window);
        block.empty();
        block.removeClass(FAR);
        this.unpin(block);
        this.markUnloaded(block, window.height);
        this.changes++;
    }

    /**
     * A height is only correct at the width it was measured at. At a new width,
     * nothing is held at a height from the old width, and a note re-rendered is
     * held at the height it measured at the new width. Empty blocks get their
     * new heights once scrolling stops. If the width is the same, nothing is
     * read again.
     */
    private expectLayout(): void {
        const layout = this.layout();
        if (!this.reservations.expectLayout(layout)) return;
        for (const [block, window] of this.windows) {
            // Its pinned height was measured at the old width. Empty it, so it
            // gets a height like the other empty blocks.
            if (block.hasClass(FAR)) this.empty(block, window);
            // The spacers' heights were measured at the old width. The parts
            // are hidden again when scrolling next stops.
            this.runs.showAll(block);
            this.releaseHold(window);
            // Stryker disable next-line ConditionalExpression: a rendered
            // note's height is measured again when it is unloaded.
            if (!componentOf(window)) this.reservations.expect(window, layout);
        }
    }

    /**
     * Gives each empty note the height it is now expected to have: its height
     * at a new width, or a better estimate made since. The anchor first shows
     * the notes above the pane moving, which keeps the scroll range (ADR 0015).
     */
    private reserve(): void {
        const root = this.scrollRoot;
        if (!root) return;
        // Moving the shift into the scroll now would stop keeping the place
        // read before the screen turned, while what the turn re-renders is
        // still moving (D-160).
        if (this.anchor.holdsReflow()) {
            this.reserveAfterReflow();
            return;
        }
        const unloaded = [...this.windows].filter(([, window]) => window.draw.state === "empty");
        const plan = this.reservations.plan(
            unloaded,
            this.layout(),
            visibleRect(root).top,
            root.scrollHeight - root.scrollTop - root.clientHeight
        );
        if (!plan || plan.changed.length === 0) return;
        this.anchor.anticipate(plan.movedAbove);
        for (const [block, window] of plan.changed) this.markUnloaded(block, window.height);
        this.changes++;
        this.heightsMoved();
        // This only runs once scrolling has stopped. If it waited longer, a
        // scroll started in the meantime would carry the shift to the top (ADR
        // 0015).
        this.anchor.handOver();
    }

    /**
     * A note rendered from its end hides, between slices, the parts it rendered
     * that are far away.
     */
    private hideFarRunsOf(block: HTMLElement, runs: Element[][]): void {
        const root = this.scrollRoot;
        if (!root) return;
        const { top, bottom } = root.getBoundingClientRect();
        const margin = this.rootHeight * HIDE_VIEWPORTS;
        this.runs.hideDrawnOutside(block, runs, { top: top - margin, bottom: bottom + margin });
    }

    /**
     * While its height is held, the block cannot shrink, so a dip only shows in
     * what was rendered inside it.
     */
    private holdAtMeasuredHeight(block: HTMLElement, window: NoteWindow): void {
        if (!window.measured) return;
        const hold = new HeightHold(block, window.height, this.timers, () => {
            // Released while the note is still rendered. The pin hid the drop
            // until now.
            if (window.hold !== hold) return;
            window.hold = null;
            this.repin(block);
            this.anchor.released(block);
        });
        window.hold = hold;
    }

    /**
     * Waiting for the note to stop changing starts once `footer` is rendered:
     * the linked mentions read other notes first, and a pause while they do
     * does not mean the note is done.
     */
    private watchSettling(block: HTMLElement, window: NoteWindow, footer: Promise<void>): void {
        window.watched = Array.from(block.children);
        this.watch(window.watched);
        const component = componentOf(window);
        void footer.then(() => {
            // Unloaded or re-rendered while the footer was rendering. That
            // render waits for its own note to stop changing.
            if (componentOf(window) !== component) return;
            window.keepOnceSettled = this.timers.debounce(() => this.keepHeight(block, window), SETTLE_MS, true);
            window.keepOnceSettled();
        });
    }

    private watch(rendered: Element[]): void {
        for (const el of rendered) this.resizes?.observe(el);
    }

    /**
     * The note will be unloaded or re-rendered next. Its held height is
     * released, and the pin keeps it meanwhile.
     */
    private stopSettling(window: NoteWindow): void {
        const { hold } = window;
        window.hold = null;
        hold?.release();
        window.keepOnceSettled?.cancel();
        window.keepOnceSettled = null;
        for (const el of window.watched) this.resizes?.unobserve(el);
        window.watched = [];
    }

    /** Releases the held height, so the block takes its own height. */
    private releaseHold(window: NoteWindow): void {
        window.hold?.release();
    }

    /** The note that `target` is in, or that `target` is. */
    private windowOf(target: EventTarget | null): NoteWindow | undefined {
        const block = this.blockOf(target);
        return block ? this.windows.get(block) : undefined;
    }

    /**
     * Re-pins each rendered note in which something changed size. `heard`: one
     * of them was in the layout. `told`: fixing one of them told the anchor.
     */
    private contentResized(targets: (EventTarget | null)[]): { heard: boolean; told: boolean } {
        let heard = false;
        let told = false;
        for (const block of new Set(targets.map((target) => this.blockOf(target)))) {
            const window = block ? this.windows.get(block) : undefined;
            if (!block || !window) continue;
            if (componentOf(window) && !block.hasClass(FAR)) {
                heard = true;
                told = this.repin(block) || told;
            }
            window.keepOnceSettled?.();
        }
        return { heard, told };
    }

    private blockOf(target: EventTarget | null): HTMLElement | null {
        return target instanceof Element ? target.closest<HTMLElement>(".daily-note-block") : null;
    }

    /**
     * Fixes `block` at the height it lays out at, and tells the anchor in the
     * same task if the height changed. Nothing rendered inside a pinned block
     * moves the stream. Mid-glide, iOS paints a resize before it reports it, so
     * the shift would come one frame late (ADR 0013). A block with no height,
     * in a hidden tab, is not pinned. Returns true if it told the anchor.
     */
    private repin(block: HTMLElement): boolean {
        // A hidden note's content has no height, so its pinned height stays.
        // Stryker disable next-line BooleanLiteral: only contentResized reads
        // the result, and it never pins a hidden block.
        if (block.hasClass(FAR)) return false;
        const before = block.style.getPropertyValue("--daily-note-pinned-height");
        block.style.removeProperty("--daily-note-pinned-height");
        const height = this.measure(block);
        if (height > 0) {
            // Read this before setting the height changes the layout that the
            // measure just made.
            this.pinnedEnds.set(block, this.contentEnd(block));
            block.style.setProperty("--daily-note-pinned-height", `${height}px`);
            this.anchor.pinned(block);
        } else {
            this.pinnedEnds.delete(block);
            this.anchor.unpinned(block);
        }
        block.toggleClass("is-pinned", height > 0);
        const changed = block.style.getPropertyValue("--daily-note-pinned-height") !== before;
        if (changed) this.heightsMoved();
        return changed;
    }

    private unpin(block: HTMLElement): void {
        this.pinnedEnds.delete(block);
        this.anchor.unpinned(block);
        block.removeClass("is-pinned");
        block.style.removeProperty("--daily-note-pinned-height");
    }

    /**
     * Saves the block's height now. A block never laid out measures zero, and
     * keeps the height it had.
     */
    private measureInto(block: HTMLElement, window: NoteWindow): void {
        const measured = this.measure(block);
        if (measured <= 0) return;
        window.height = measured;
        window.measured = true;
    }

    /**
     * Remembers the block's height. A block not laid out, in a hidden tab,
     * measures zero, so there is nothing to remember.
     */
    private keepHeight(block: HTMLElement, window: NoteWindow): void {
        this.releaseHold(window);
        const measured = this.measure(block);
        if (measured > 0) this.heights.keep(this.layout(), window.file.path, measured);
        // The heights for the other empty blocks may have changed. They get
        // them when scrolling next stops (ADR 0014).
        if (this.reservations.owed) this.reserveOnceStill();
    }

    /**
     * styles.css turns the custom property into the block's height. The name is
     * written out here, not shared with the code that removes it, because the
     * compliance rule searches the source text for it (D-003).
     */
    private markUnloaded(block: HTMLElement, height: number): void {
        block.addClass("is-unloaded");
        block.style.setProperty("--daily-note-placeholder-height", `${height}px`);
    }

    private discard(block: HTMLElement, window: NoteWindow): void {
        this.runs.forget(block);
        const { draw } = window;
        if (draw.state !== "drawn" && draw.state !== "updating") return;
        this.renderer.discard(draw.component);
        // An update goes on as a render of the whole note.
        window.draw =
            draw.state === "updating" ? { state: "drawing", unloadWanted: draw.unloadWanted } : { state: "empty" };
    }

    private observe(block: HTMLElement): void {
        this.renderObserver?.observe(block);
        this.hideObserver?.observe(block);
        this.unloadObserver?.observe(block);
        this.anchor.observe(block);
    }

    private unobserve(block: HTMLElement): void {
        this.renderObserver?.unobserve(block);
        this.hideObserver?.unobserve(block);
        this.unloadObserver?.unobserve(block);
        this.anchor.unobserve(block);
    }

    private detachObservers(): void {
        this.renderObserver?.disconnect();
        this.hideObserver?.disconnect();
        this.unloadObserver?.disconnect();
        this.anchor.detach();
        this.resizes?.disconnect();
        this.renderObserver = null;
        this.hideObserver = null;
        this.unloadObserver = null;
        // Stryker disable next-line CallExpression: a disconnected observer watches nothing.
        this.runs.observeWith(null, null);
        this.resizes = null;
    }
}
