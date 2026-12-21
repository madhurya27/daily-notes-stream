import { test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { connect } from "../session";
import { stuckSpans, type ProbeEvent } from "./stuck-scroll";

/**
 * Records the stream in the Obsidian already open on the device, in the
 * reader's own vault, while they scroll where it stops: for when a stop
 * happens again and again at one spot, which the tests have not brought back.
 * It restarts nothing, opens no vault, turns nothing, and changes no note. Run
 * it with the stream on the spot, through `pnpm run probe:ios` (the iPhone) or
 * `IOS_DEVICE=iPad pnpm run probe:ios`, then scroll there for `PROBE_SECONDS`.
 * It saves what the pane held before and after, every event, and the spans
 * where a trackpad or mouse kept scrolling but the pane stayed still
 * (`stuckSpans`), in test-results/probe/.
 */

const SECONDS = Number(process.env.PROBE_SECONDS ?? 30);
const OUT = resolve(import.meta.dirname, "..", "..", "..", "test-results", "probe");
/** Enough for a minute of scrolling, with every change it brings. */
const MOST_EVENTS = 50_000;

declare global {
    interface Window {
        probe?: { events: ProbeEvent[]; stop: () => void };
    }
}

/**
 * What the pane holds now: its scroll and classes, the stream's shift, what
 * sits at its middle, every element in the leaf that could scroll (overflow
 * auto, scroll or hidden, with more content than room), and each note and
 * Base on screen with its size, classes and inline style.
 */
function snapshotInPage() {
    const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container");
    if (!stream) return { error: "no stream is open" };
    const pane = stream.parentElement!;
    const leaf = pane.closest(".workspace-leaf-content")!;
    const name = (el: Element) =>
        `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : ""}`;
    const note = (el: Element) => el.closest<HTMLElement>(".daily-note-block")?.dataset.sourcePath ?? "";
    const view = pane.getBoundingClientRect();
    const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top - view.top), height: Math.round(r.height) };
    };
    const onScreen = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.bottom > view.top && r.top < view.bottom;
    };
    const middle = document.elementFromPoint(view.left + view.width / 2, view.top + view.height / 2);
    const scrollers = [...leaf.querySelectorAll("*")]
        .filter((el) => el !== pane && !(el instanceof SVGElement))
        .map((el) => ({ el, style: getComputedStyle(el) }))
        .filter(
            ({ el, style }) =>
                /auto|scroll|hidden/.test(`${style.overflowX} ${style.overflowY}`) &&
                (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
        )
        .map(({ el, style }) => ({
            element: name(el),
            note: note(el),
            onScreen: onScreen(el),
            ...box(el),
            overflow: `${style.overflowX} ${style.overflowY}`,
            scroll: `${el.scrollLeft},${el.scrollTop} of ${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`,
        }));
    const styled = (el: HTMLElement) => ({ classes: el.className, style: el.getAttribute("style") ?? "", ...box(el) });
    return {
        scrollTop: pane.scrollTop,
        scrollHeight: pane.scrollHeight,
        paneClasses: pane.className,
        shift: stream.style.getPropertyValue("--daily-notes-scroll-shift"),
        middle: middle ? `${name(middle)} in ${note(middle)}` : "nothing",
        scrollers,
        notes: [...stream.querySelectorAll<HTMLElement>(".daily-note-block")]
            .filter(onScreen)
            .map((el) => ({ path: el.dataset.sourcePath, ...styled(el) })),
        bases: [...stream.querySelectorAll<HTMLElement>(".daily-note-base")]
            .filter(onScreen)
            .map((el) => ({ note: note(el), ...styled(el), elements: el.querySelectorAll("*").length })),
    };
}

/**
 * Starts recording on the page: wheels, with the element under the pointer;
 * the pane's scroll, once a frame when it changed; frames over 50 ms; touches;
 * every class, style and element change in the leaf; and each box that comes
 * to scroll, checked on what changed, once a frame.
 */
function startInPage(most: number) {
    window.probe?.stop();
    const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container");
    if (!stream) return "no stream is open";
    const pane = stream.parentElement!;
    const leaf = pane.closest(".workspace-leaf-content")!;
    const start = performance.now();
    const events: ProbeEvent[] = [];
    const log = (kind: string, what: string, delta?: number) => {
        if (events.length < most) events.push({ at: Math.round(performance.now() - start), kind, what, delta });
    };
    const name = (node: Node | null) =>
        node instanceof Element
            ? `${node.tagName.toLowerCase()}${typeof node.className === "string" && node.className.trim() ? "." + node.className.trim().split(/\s+/).join(".") : ""}${node.closest<HTMLElement>(".daily-note-block") ? ` in ${node.closest<HTMLElement>(".daily-note-block")!.dataset.sourcePath}` : ""}`
            : String(node?.nodeName);
    const stopper = new AbortController();
    const { signal } = stopper;
    document.addEventListener("wheel", (e) => log("wheel", name(e.target as Node), Math.round(e.deltaY)), {
        capture: true,
        passive: true,
        signal,
    });
    for (const kind of ["touchstart", "touchend", "pointerdown", "pointerup"])
        document.addEventListener(kind, (e) => log(kind, name(e.target as Node)), {
            capture: true,
            passive: true,
            signal,
        });
    const scrolls = (el: Element) => {
        const style = getComputedStyle(el);
        return (
            el !== pane &&
            !(el instanceof SVGElement) &&
            /auto|scroll|hidden/.test(`${style.overflowX} ${style.overflowY}`) &&
            (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
        );
    };
    const boxes = new Set<Element>();
    const unchecked = new Set<Element>();
    const changes = new MutationObserver((records) => {
        for (const { type, target, attributeName, addedNodes, removedNodes } of records) {
            // A Base of cards restyles its cards on every frame of a scroll,
            // which would fill the log in seconds. The Base's own box is kept.
            const insideBase = target.parentElement?.closest(".daily-note-base");
            if (!insideBase && type === "childList")
                log("nodes", `${name(target)}: +${addedNodes.length} -${removedNodes.length}`);
            else if (!insideBase)
                log(attributeName!, `${name(target)}: ${(target as Element).getAttribute(attributeName!) ?? ""}`);
            if (target instanceof Element) unchecked.add(target);
            for (const node of addedNodes) if (node instanceof Element) unchecked.add(node);
        }
    });
    changes.observe(leaf, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    let lastTop = pane.scrollTop;
    let lastFrame = performance.now();
    let frame = 0;
    const onFrame = (now: number) => {
        if (now - lastFrame > 50) log("late frame", `${Math.round(now - lastFrame)} ms`);
        lastFrame = now;
        if (pane.scrollTop !== lastTop) log("scroll", `${(lastTop = pane.scrollTop)}`);
        for (const box of boxes)
            if (!box.isConnected || !scrolls(box)) {
                boxes.delete(box);
                log("scroll box gone", name(box));
            }
        for (const root of unchecked)
            for (const el of [root, ...root.querySelectorAll("*")])
                if (!boxes.has(el) && el.isConnected && scrolls(el)) {
                    boxes.add(el);
                    log("scroll box", name(el));
                }
        unchecked.clear();
        frame = requestAnimationFrame(onFrame);
    };
    frame = requestAnimationFrame(onFrame);
    window.probe = {
        events,
        stop: () => {
            stopper.abort();
            changes.disconnect();
            cancelAnimationFrame(frame);
        },
    };
    return "recording";
}

/**
 * Shows `text` at the top of the device's screen, over everything, for the
 * person scrolling: outside the stream's leaf, so the probe does not record
 * it. Empty text removes it.
 */
function noticeInPage(text: string) {
    document.getElementById("stream-probe-notice")?.remove();
    if (!text) return;
    const notice = document.body.appendChild(document.createElement("div"));
    notice.textContent = text;
    notice.id = "stream-probe-notice";
    notice.style.cssText =
        "position: fixed; top: 60px; left: 50%; transform: translateX(-50%); z-index: 10000; padding: 12px 20px; border-radius: 12px; background: var(--interactive-accent); color: var(--text-on-accent); font-size: 18px; pointer-events: none;";
}

function stopInPage(): ProbeEvent[] {
    window.probe?.stop();
    return window.probe?.events ?? [];
}

test("probe: record the stream in the open Obsidian while a person scrolls", async () => {
    // Obsidian stays as it is: not launched again, and not closed after.
    const driver = await connect(undefined, { "appium:autoLaunch": false, "appium:forceAppLaunch": false });
    try {
        const contexts = (await driver.getContexts()) as string[];
        const webView = contexts.find((c) => c.startsWith("WEBVIEW"));
        if (!webView) throw new Error(`Obsidian's web view is not inspectable: ${contexts.join(", ")}`);
        await driver.switchContext(webView);

        const before = await driver.execute(snapshotInPage);
        const started = await driver.execute(startInPage, MOST_EVENTS);
        if (started !== "recording") throw new Error(`Open the stream on the spot first: ${started}.`);
        await driver.execute(noticeInPage, `Recording: scroll now (${SECONDS} s)`);
        console.log(`Recording for ${SECONDS} s: scroll where the stream stops.`);
        // A person scrolls for this long; nothing on the page says when
        // they're done.
        // eslint-disable-next-line no-restricted-syntax -- see above.
        await new Promise((resolve) => setTimeout(resolve, SECONDS * 1000));
        const events = await driver.execute(stopInPage);
        await driver.execute(noticeInPage, "Recording done: stop scrolling");
        const after = await driver.execute(snapshotInPage);

        const spans = stuckSpans(events);
        mkdirSync(OUT, { recursive: true });
        const file = join(OUT, `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`);
        writeFileSync(file, JSON.stringify({ before, after, spans, events }, null, 1));
        const wheels = events.filter(({ kind }) => kind === "wheel").length;
        console.log(`${wheels} wheels, ${events.length} events, ${spans.length} spans stuck under the wheel.`);
        for (const { from, to, wheels, targets } of spans)
            console.log(`  ${from}–${to} ms: ${wheels} wheels over ${targets.join(", ")}`);
        console.log(`Saved to ${file}`);
        // eslint-disable-next-line no-restricted-syntax -- long enough to read, then gone.
        await new Promise((resolve) => setTimeout(resolve, 3000));
        await driver.execute(noticeInPage, "");
    } finally {
        // Ends the session only: Obsidian keeps running.
        await driver.deleteSession();
    }
});
