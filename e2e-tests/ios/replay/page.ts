import { glideEnding, type Heard } from "../glide";
import { applyChange, dueChanges, PANE, type Change } from "./replay";

/**
 * Runs in the saved copy of the stream's page, in Safari on the iPad: when a
 * finger lifts off the pane, plays back the changes the stream made during the
 * recorded glide, each once the pane has scrolled as far as it had then, and
 * shows how this glide ended. A switch
 * turns the playback off, to flick the same page with nothing changing.
 * Reset loads the page again, as saved. `capture.spec.ts` bundles it into the
 * page, after `window.REPLAY`.
 */

declare global {
    interface Window {
        REPLAY: { changes: Change[]; scrollTop: number; recorded: string };
    }
}

/** A glide has ended once the pane has not moved for this long. */
const STILL_MS = 600;

const pane = document.querySelector<HTMLElement>(PANE)!;
pane.scrollTop = window.REPLAY.scrollTop;

const panel = document.body.appendChild(document.createElement("div"));
panel.style.cssText =
    "position: fixed; top: 8px; right: 8px; z-index: 10000; padding: 8px 12px; border-radius: 10px; background: rgba(0,0,0,0.8); color: white; font: 14px -apple-system, sans-serif; max-width: 320px;";
panel.innerHTML = `<div>Recorded glide: ${window.REPLAY.recorded}, ${window.REPLAY.changes.length} changes</div>
<label><input type="checkbox" checked> Play back the stream's changes</label>
<button type="button">Reset</button>
<ol style="margin: 4px 0 0; padding-left: 20px;"></ol>`;
const playBack = panel.querySelector("input")!;
const results = panel.querySelector("ol")!;
panel.querySelector("button")!.addEventListener("click", () => location.reload());

let running = 0;

pane.addEventListener("touchstart", () => cancelAnimationFrame(running), { passive: true });
pane.addEventListener(
    "touchend",
    (event) => {
        if (event.touches.length > 0) return;
        const start = performance.now();
        const playing = playBack.checked;
        const frames: Heard[] = [];
        let moved: Heard | undefined;
        let next = 0;
        const frame = (now: number) => {
            if (playing) {
                const step = dueChanges(window.REPLAY.changes, next, pane.scrollTop);
                for (const change of step.due) applyChange(document, change);
                next = step.next;
            }
            const heard = { at: now, top: pane.scrollTop, owing: false, bottom: pane.scrollHeight - pane.clientHeight };
            if (frames.length > 0 && heard.top !== frames.at(-1)!.top) moved = heard;
            frames.push(heard);
            if (now - (moved?.at ?? start) < STILL_MS) {
                running = requestAnimationFrame(frame);
                return;
            }
            const item = results.appendChild(document.createElement("li"));
            const distance = Math.round((moved?.top ?? frames[0]!.top) - frames[0]!.top);
            const lasted = Math.round((moved?.at ?? start) - start);
            item.textContent = `${playing ? "played back" : "nothing changed"}: ${glideEnding(frames)}, ${distance} px in ${lasted} ms`;
        };
        running = requestAnimationFrame(frame);
    },
    { passive: true }
);
