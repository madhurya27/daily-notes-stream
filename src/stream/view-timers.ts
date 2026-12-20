import { Component, type Debouncer } from "obsidian";

/**
 * The timers of one view, started through here so that they end with it: the
 * view adds this as a child component, and unloading cancels whatever is still
 * waiting (D-199). Lint stops the view's code from starting a timer any other
 * way. A timer of one note belongs to that note's component instead.
 */
export class ViewTimers extends Component {
    /**
     * Each waiting timer, and when it is due by `Date.now()`, or null for one
     * in the background.
     */
    private readonly running = new Map<number, number | null>();

    start(run: () => void, ms: number): number {
        return this.track(run, ms, Date.now() + ms);
    }

    /**
     * A timer for work that changes nothing on screen, which `lastDueIn`
     * leaves out.
     */
    startInBackground(run: () => void, ms: number): number {
        return this.track(run, ms, null);
    }

    cancel(id: number): void {
        window.clearTimeout(id);
        // Stryker disable next-line all: only frees memory; cancelling a finished timer does nothing.
        this.running.delete(id);
    }

    cancelAll(): void {
        for (const id of this.running.keys()) window.clearTimeout(id);
    }

    /**
     * How long until the last timer due within `ms` runs, or null if none is:
     * the view's work still coming. The e2e tests wait that long for the stream
     * to settle (D-251).
     */
    lastDueIn(ms: number): number | null {
        const now = Date.now();
        let last: number | null = null;
        for (const due of this.running.values())
            if (due !== null && due - now <= ms) last = Math.max(last ?? 0, due - now);
        return last;
    }

    /** Works as Obsidian's `debounce`, on this view's timers. */
    debounce<T extends unknown[]>(run: (...args: T) => unknown, ms: number, restart = false): Debouncer<T, void> {
        let waiting: number | null = null;
        let lastArgs: T;
        const stop = () => {
            this.cancel(waiting!);
            waiting = null;
        };
        const debounced = ((...args: T) => {
            lastArgs = args;
            if (waiting !== null && !restart) return debounced;
            if (waiting !== null) stop();
            waiting = this.start(() => {
                waiting = null;
                run(...lastArgs);
            }, ms);
            return debounced;
        }) as Debouncer<T, void>;
        debounced.cancel = () => {
            // Stryker disable next-line ConditionalExpression: clearing a timer that does not exist does nothing.
            if (waiting !== null) stop();
            return debounced;
        };
        debounced.run = () => {
            if (waiting === null) return;
            stop();
            run(...lastArgs);
        };
        return debounced;
    }

    private track(run: () => void, ms: number, due: number | null): number {
        const id = window.setTimeout(() => {
            // Stryker disable next-line all: only frees memory; cancelling a finished timer does nothing.
            this.running.delete(id);
            run();
        }, ms);
        this.running.set(id, due);
        return id;
    }

    override onunload(): void {
        this.cancelAll();
    }
}
