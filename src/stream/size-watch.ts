import { inBase, type Place } from "./place-picker";

/**
 * Watches the sizes the reader's place depends on: the blocks, except pinned
 * ones, and what the Base at the place draws as it fills in.
 */
export class SizeWatch {
    private readonly observer: ResizeObserver;
    /** The blocks being watched. */
    private readonly watched = new Set<Element>();
    /**
     * Watched blocks whose size is not observed: their height only changes when
     * it is re-pinned, and the anchor is told.
     */
    private readonly pins = new Set<Element>();
    /**
     * What is rendered by the Base at the place. It fills in after it is
     * rendered, inside a box kept at a fixed height.
     */
    private drawnBase: Element | null = null;
    /** The observer is delivering a report. */
    private hearingReport = false;

    /** Calls `resized` when something watched changes size. */
    constructor(resized: () => void) {
        this.observer = new ResizeObserver(() => {
            this.hearingReport = true;
            resized();
            this.hearingReport = false;
        });
    }

    observe(block: HTMLElement): void {
        this.observer.observe(block);
        this.watched.add(block);
    }

    unobserve(block: HTMLElement): void {
        this.observer.unobserve(block);
        this.watched.delete(block);
        this.pins.delete(block);
    }

    /**
     * `block`'s height only changes when it is re-pinned, which calls
     * `resized()` (ADR 0013). If it were observed, its report would come one
     * round after the report of the content that caused it, and WebKit logs
     * that as an error.
     */
    pinned(block: HTMLElement): void {
        if (!this.watched.has(block)) return;
        this.pins.add(block);
        this.observer.unobserve(block);
    }

    /**
     * `block` was unloaded, or has no height: observe its size again.
     */
    unpinned(block: HTMLElement): void {
        if (this.pins.delete(block)) this.observer.observe(block);
    }

    /**
     * Watches the Base at `place` as it fills in. While its box is held, no
     * watched element changes size.
     */
    followBase(place: Place): void {
        const drawn = inBase(place)?.lastElementChild ?? null;
        // Stryker disable next-line ConditionalExpression: stopping and starting to observe the same Base changes nothing.
        if (drawn === this.drawnBase) return;
        if (this.drawnBase) this.observer.unobserve(this.drawnBase);
        this.drawnBase = drawn;
        if (!drawn) return;
        if (this.hearingReport) this.observeDrawnBaseNextFrame(drawn);
        else this.observer.observe(drawn);
    }

    /** Stops watching anything. */
    disconnect(): void {
        this.observer.disconnect();
        this.drawnBase = null;
    }

    /**
     * Bases swaps what it draws at the same depth. Observed during a report, it
     * would not be delivered until the next frame anyway, and WebKit logs that
     * as an error (D-192).
     */
    private observeDrawnBaseNextFrame(drawn: Element): void {
        window.requestAnimationFrame(() => {
            if (this.drawnBase === drawn) this.observer.observe(drawn);
        });
    }
}
