/**
 * What the probe records on the page, in ms since it started: a `wheel` from a
 * trackpad or mouse, with its vertical `delta` and the element under the
 * pointer; a `scroll` each frame the pane's scroll changed, with the new
 * value; and any other change, such as a class or a scroll box appearing.
 */
export type ProbeEvent = { at: number; kind: string; what: string; delta?: number };

/**
 * Wheels that went on while the pane stayed still: the trackpad scrolling, and
 * the stream stopped.
 */
export type StuckSpan = { from: number; to: number; wheels: number; targets: string[]; before: ProbeEvent[] };

/**
 * How long wheels must go on with the pane still to count as stuck. A gesture's
 * first wheels come 10 to 20 ms before the pane starts to move.
 */
const STUCK_MS = 150;
/** How far back a span's `before` reaches. */
const BEFORE_MS = 500;

/**
 * Each span of wheels that moved, with no scroll between them, from the first
 * to the last over at least `STUCK_MS`, with the elements they were over and
 * what changed in the `BEFORE_MS` before the first.
 */
export function stuckSpans(events: ProbeEvent[]): StuckSpan[] {
    const spans: StuckSpan[] = [];
    let open: StuckSpan | null = null;
    const close = () => {
        if (open && open.to - open.from >= STUCK_MS) spans.push(open);
        open = null;
    };
    for (const event of events) {
        if (event.kind === "scroll") close();
        else if (event.kind === "wheel" && event.delta) {
            open ??= { from: event.at, to: event.at, wheels: 0, targets: [], before: changesBefore(events, event.at) };
            open.to = event.at;
            open.wheels++;
            if (!open.targets.includes(event.what)) open.targets.push(event.what);
        }
    }
    close();
    return spans;
}

/** The changes other than wheels and scrolls in the `BEFORE_MS` before `at`. */
const changesBefore = (events: ProbeEvent[], at: number) =>
    events.filter(({ at: when, kind }) => kind !== "wheel" && kind !== "scroll" && when >= at - BEFORE_MS && when < at);
