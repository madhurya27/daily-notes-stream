import { buildSync } from "esbuild";
import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { daysAhead } from "../glide";
import { test, type Phone } from "../phone";
import { laneDayAhead, LANE_TEXT, STALLERS } from "../vault";
import type { Change } from "./replay";

/**
 * Saves glides to replay in Safari on the iPad, where nothing but the saved
 * page and its recorded changes runs. Each flick opens the stream fresh at the
 * top, saves the page with every style inlined and the scrolling pane marked,
 * then records each change the stream makes, once a frame, with where the pane
 * had scrolled to, from the stroke until the glide ends. Each glide becomes
 * one page in .dev/replay/, named by how it ended, with `page.ts` bundled in.
 * Only runs when asked, through
 * `REPLAY_CAPTURE=1 pnpm run test:ipados replay/capture.spec.ts`. Serve the
 * folder with `uv run python -m http.server 8123 -d .dev/replay`.
 *
 * `REPLAY_WHERE=lane` flicks deep in the stream instead, with math, Bases, a
 * wide table and code drawing ahead, where glides are cut most
 * (`stream.spec.ts`). `REPLAY_UNTIL_CUT=1` keeps flicking, up to
 * `REPLAY_FLICKS`, until iOS cuts a glide with no fault, and saves only that
 * glide and the one before it, which was not cut, from the same spot.
 */

const FLICKS = Number(process.env.REPLAY_FLICKS ?? 6);
const WHERE = process.env.REPLAY_WHERE === "lane" ? "lane" : "top";
const UNTIL_CUT = process.env.REPLAY_UNTIL_CUT === "1";
/** How far into a lane note each flick starts, as in `stream.spec.ts`. */
const DEPTH = 300;
const OUT = resolve(import.meta.dirname, "..", "..", "..", ".dev", "replay");

type Recorder = { changes: (Change & { time: number })[]; lift: number; stop: () => void };
type Saved = { html: string; scrollTop: number };

declare global {
    interface Window {
        recorder?: Recorder;
        /** The page saved before this flick, and before the one before. */
        saved?: { now: Saved; before?: Saved };
    }
}

/**
 * The page as it is now: every stylesheet's rules inlined, scripts and links
 * removed, and the pane marked. Returns the HTML and the pane's scroll.
 */
function savePage() {
    const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
    pane.setAttribute("data-replay-pane", "");
    const css = [...document.styleSheets]
        .map((sheet) => {
            try {
                return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
            } catch {
                return "";
            }
        })
        .join("\n");
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    pane.removeAttribute("data-replay-pane");
    for (const el of copy.querySelectorAll("script, link[rel=stylesheet], style")) el.remove();
    const style = document.createElement("style");
    style.textContent = css;
    copy.querySelector("head")!.appendChild(style);
    window.saved = {
        now: { html: `<!DOCTYPE html>\n${copy.outerHTML}`, scrollTop: pane.scrollTop },
        before: window.saved?.now,
    };
}

/** The page saved before this flick, or before the one before. */
const fetchSaved = (which: "now" | "before") => window.saved![which]!;

/**
 * Records the stream's changes, gathered once a frame: each block changed
 * inside, all blocks when one came or went, and the attributes of the stream
 * and the pane. Times are in ms on the page's clock; the lift's is kept.
 */
function startRecording() {
    const stream = document.querySelector<HTMLElement>(".daily-notes-stream-container")!;
    const pane = stream.parentElement!;
    const recorder: Recorder = { changes: [], lift: 0, stop: () => {} };
    const dirty = new Set<HTMLElement>();
    let blocks = false;
    const attributes = new Map<string, { on: "stream" | "pane"; name: string }>();
    const observer = new MutationObserver((records) => {
        for (const { type, target, attributeName } of records) {
            const block = (target instanceof Element ? target : target.parentElement)?.closest<HTMLElement>(
                ".daily-note-block"
            );
            if (target === stream && type === "childList") blocks = true;
            else if ((target === stream || target === pane) && type === "attributes")
                attributes.set(`${target === stream ? "stream" : "pane"} ${attributeName}`, {
                    on: target === stream ? "stream" : "pane",
                    name: attributeName!,
                });
            else if (block) dirty.add(block);
        }
    });
    observer.observe(pane, { subtree: true, childList: true, attributes: true, characterData: true });
    let frame = 0;
    const flush = (time: number) => {
        if (blocks) recorder.changes.push({ time, at: 0, top: pane.scrollTop, kind: "blocks", html: stream.innerHTML });
        else
            for (const block of dirty)
                if (block.isConnected)
                    recorder.changes.push({
                        time,
                        at: 0,
                        top: pane.scrollTop,
                        kind: "block",
                        path: block.dataset.sourcePath!,
                        html: block.outerHTML,
                    });
        for (const { on, name } of attributes.values())
            recorder.changes.push({
                time,
                at: 0,
                top: pane.scrollTop,
                kind: "attribute",
                on,
                name,
                value: (on === "stream" ? stream : pane).getAttribute(name),
            });
        dirty.clear();
        attributes.clear();
        blocks = false;
        frame = requestAnimationFrame(flush);
    };
    frame = requestAnimationFrame(flush);
    const lifted = (e: TouchEvent) => {
        if (e.touches.length === 0) recorder.lift = performance.now();
    };
    document.addEventListener("touchend", lifted, { capture: true, passive: true });
    recorder.stop = () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        document.removeEventListener("touchend", lifted, { capture: true });
    };
    window.recorder = recorder;
}

function stopRecording() {
    const recorder = window.recorder!;
    recorder.stop();
    return recorder.changes.map(({ time, ...change }) => ({ ...change, at: Math.round(time - recorder.lift) }));
}

/** The page script, bundled, to put in each saved page. */
const pageScript = () =>
    buildSync({
        entryPoints: [join(import.meta.dirname, "page.ts")],
        bundle: true,
        format: "iife",
        write: false,
    }).outputFiles[0]!.text;

/** Text for inside a `<script>`, which ends at the first `</`. */
const scriptSafe = (text: string) => text.replaceAll("</", "<\\/");

/** Writes a saved page with its recorded changes as a replay page. */
function writeReplay(name: string, saved: Saved, changes: Change[], recorded: string, script: string): void {
    const replay = { changes, scrollTop: saved.scrollTop, recorded };
    const injected = `<script>window.REPLAY = ${scriptSafe(JSON.stringify(replay))};</script><script>${scriptSafe(script)}</script></body>`;
    writeFileSync(join(OUT, name), saved.html.replace(/<\/body>(?![\s\S]*<\/body>)/, injected));
    console.log(`${name}: ${recorded}, ${changes.length} changes`);
}

/**
 * Fills the lane's slot ahead with what cuts glides most, and returns the
 * day, to empty it again.
 */
async function fillLaneAhead(phone: Phone): Promise<string> {
    await phone.startInLane("", DEPTH);
    const sizes = await phone.laneSizes();
    const day = laneDayAhead("up", daysAhead("up", { ...sizes, depth: DEPTH }));
    await phone.fillSlot(`${STALLERS.join("\n")}\n\n${LANE_TEXT}`, day);
    return day;
}

test("replay capture: save glides to replay in Safari", async ({ phone }) => {
    test.skip(process.env.REPLAY_CAPTURE !== "1", "set REPLAY_CAPTURE=1 to capture");
    test.setTimeout(FLICKS * 90_000);
    mkdirSync(OUT, { recursive: true });
    const script = pageScript();
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
    const day = WHERE === "lane" ? await fillLaneAhead(phone) : undefined;
    let before: { changes: Change[]; ending: string } | undefined;
    try {
        for (let flick = 1; flick <= FLICKS; flick++) {
            if (WHERE === "lane") await phone.startInLane("", DEPTH);
            else await phone.openStreamFresh();
            await phone.run(savePage);
            await phone.run(startRecording);
            const glide = await phone.glide("up");
            await phone.rest();
            const changes = await phone.run(stopRecording);
            const cut = glide.ending === "cut short" && glide.faults.length === 0;
            console.log(
                `flick ${flick}: ${glide.ending}${glide.faults.length > 0 ? `, ${glide.faults.join("; ")}` : ""}`
            );
            if (!UNTIL_CUT || cut) {
                const name = `${stamp}-${flick}-${glide.ending.replaceAll(" ", "-")}.html`;
                writeReplay(name, await phone.run(fetchSaved, "now"), changes, glide.ending, script);
            }
            if (UNTIL_CUT && cut) {
                if (before)
                    writeReplay(
                        `${stamp}-${flick - 1}-${before.ending.replaceAll(" ", "-")}.html`,
                        await phone.run(fetchSaved, "before"),
                        before.changes,
                        before.ending,
                        script
                    );
                return;
            }
            before = { changes, ending: glide.ending };
        }
    } finally {
        if (day) await phone.fillSlot(undefined, day);
    }
});
