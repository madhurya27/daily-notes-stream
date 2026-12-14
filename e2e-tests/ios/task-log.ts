/**
 * The page's task log: every callback of 1 ms or more that the page runs while
 * it is on, from timers, animation frames, idle callbacks, observers and event
 * listeners (D-270). The glide recording turns it on at the lift and off once
 * the pane is still.
 */
export type TaskLog = {
    on: boolean;
    /** Each task's start, end and function, in turn. */
    buffer: Float64Array;
    used: number;
    /** The functions logged so far, numbered by their first task. */
    functions: unknown[];
    kinds: string[];
};

/**
 * Wraps each callback once, as it is handed to the page. While the log is off,
 * a wrapper only checks it. While on, it reads the clock twice, and writes
 * three numbers for a task of 1 ms or more: nothing is named or allocated until
 * the glide is over. Only callbacks registered after this runs are logged, so
 * it runs before the stream opens. Runs in the page, once.
 */
export function installTaskLog(): void {
    const w = window as unknown as { taskLog?: TaskLog };
    if (w.taskLog) return;
    const log: TaskLog = (w.taskLog = {
        on: false,
        buffer: new Float64Array(3 * 20_000),
        used: 0,
        functions: [],
        kinds: [],
    });
    const timed = <F>(kind: string, fn: F): F => {
        if (typeof fn !== "function") return fn;
        let which = -1;
        return function (this: unknown, ...args: unknown[]) {
            if (!log.on) return fn.apply(this, args);
            const start = performance.now();
            try {
                return fn.apply(this, args);
            } finally {
                const end = performance.now();
                if (end - start >= 1 && log.used + 3 <= log.buffer.length) {
                    if (which < 0) {
                        which = log.functions.push(fn) - 1;
                        log.kinds.push(kind);
                    }
                    log.buffer[log.used++] = start;
                    log.buffer[log.used++] = end;
                    log.buffer[log.used++] = which;
                }
            }
        } as F;
    };
    const setTimeout = window.setTimeout;
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
        setTimeout(timed("timeout", fn), ms, ...args)) as typeof window.setTimeout;
    const frame = window.requestAnimationFrame;
    window.requestAnimationFrame = (fn) => frame(timed("frame", fn));
    const idle = window.requestIdleCallback;
    if (idle) window.requestIdleCallback = (fn, options) => idle(timed("idle", fn), options);
    for (const name of ["ResizeObserver", "IntersectionObserver", "MutationObserver"] as const) {
        const Observer = window[name] as unknown as new (callback: unknown, options?: unknown) => object;
        (window as unknown as Record<string, unknown>)[name] = class extends Observer {
            constructor(callback: unknown, options?: unknown) {
                super(timed(name, callback), options);
            }
        };
    }
    // One wrapper per listener and event type, so removing a listener finds
    // the wrapper that was added.
    const wrappers = new WeakMap<object, Map<string, EventListener>>();
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (typeof listener !== "function") return add.call(this, type, listener, options);
        let byType = wrappers.get(listener);
        if (!byType) wrappers.set(listener, (byType = new Map()));
        let wrapper = byType.get(type);
        if (!wrapper) byType.set(type, (wrapper = timed(`event ${type}`, listener)));
        return add.call(this, type, wrapper, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
        const wrapper = (listener && wrappers.get(listener)?.get(type)) || listener;
        return remove.call(this, type, wrapper, options);
    };
}

/**
 * The log's buffer, and a name for each function in it: how it ran, its name,
 * and the start of its source. Runs in the page, after the glide.
 */
export function readTaskLog(): { buffer: number[]; names: string[] } | null {
    const log = (window as unknown as { taskLog?: TaskLog }).taskLog;
    if (!log) return null;
    const names = log.functions.map((fn, i) => {
        const source = String(fn).replace(/\s+/g, " ").slice(0, 160);
        return `${log.kinds[i]}: ${(fn as { name?: string }).name || "anonymous"}: ${source}`;
    });
    return { buffer: Array.from(log.buffer.subarray(0, log.used)), names };
}
