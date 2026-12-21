/**
 * WebKit's layout unit: no layout moves anything by less than this. A smaller
 * amount owed is only a rounding error from adding fractions, as 0.1 + 0.2 -
 * 0.3 gives 5.6e-17.
 */
const LAYOUT_UNIT = 1 / 64;

/**
 * How far the scroll must move to keep the place. Until scrolling stops, it is
 * shown by shifting the stream, and then moved into the scroll position
 * (D-036).
 */
export class StreamShift {
    private amount = 0;
    /** The blocks' parent, shifted while something is owed. */
    private shifted: HTMLElement | null = null;

    /** How far the scroll must move to keep the place. */
    get owed(): number {
        return this.amount;
    }

    /** Adds `moved` to what is owed. */
    add(moved: number): void {
        this.set(this.amount + moved);
    }

    /** Owes no more than `most`. */
    limitTo(most: number): void {
        this.set(Math.min(this.amount, most));
    }

    /**
     * Shows what is owed by shifting `stream`. styles.css turns the custom
     * property into a transform, which moves what is rendered without changing
     * the scroll. The names are written out in full in both places, because
     * the compliance rule searches the source text for them. With nothing
     * owed, the stream gets no transform, and no class that says it owes
     * (D-177).
     */
    draw(stream: HTMLElement): void {
        if (this.amount === 0) {
            this.undraw();
            return;
        }
        this.shifted = stream;
        stream.addClass("is-scroll-shifted");
        stream.style.setProperty("--daily-notes-scroll-shift", `${-this.amount}px`);
    }

    /** Owes nothing, and draws the stream where it is. */
    clear(): void {
        this.amount = 0;
        this.undraw();
    }

    /**
     * Sets what is owed to `amount`, or to zero when it is smaller than any
     * layout can move.
     */
    private set(amount: number): void {
        this.amount = Math.abs(amount) < LAYOUT_UNIT ? 0 : amount;
    }

    /** Draws the stream where it is, without a transform. */
    private undraw(): void {
        this.shifted?.removeClass("is-scroll-shifted");
        this.shifted?.style.removeProperty("--daily-notes-scroll-shift");
        this.shifted = null;
    }
}
