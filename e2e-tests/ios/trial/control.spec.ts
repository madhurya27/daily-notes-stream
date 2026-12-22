import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { test, type Phone } from "../phone";
import { fillLaneAhead } from "../lane-ahead";

/**
 * Is the stream what cuts glides? Flicks alternate between the stream, deep
 * in it with math, Bases, a wide table and code ahead, and Obsidian's own
 * reading view of a long plain note, where the plugin does nothing. Cuts come
 * in streaks, so both meet the same streaks. Prints how many glides each cut,
 * how many of those never glided after the lift, and saves each flick in
 * test-results/trial/. CONTROL_FLICKS sets how many (360). Only runs when
 * asked: `CONTROL_TRIAL=1 pnpm run test:ipados trial/control.spec.ts`.
 */

const FLICKS = Number(process.env.CONTROL_FLICKS ?? 360);
const DEPTH = 300;
const OUT = resolve(import.meta.dirname, "..", "..", "..", "test-results", "trial");
const PLAIN = "Plain control.md";
/** The active tab's reading view, which scrolls the note. */
const READING = ".workspace-leaf.mod-active .markdown-reading-view > .markdown-preview-view";

/** A note far taller than the screen, of plain paragraphs. */
const plainNote = () =>
    Array.from(
        { length: 400 },
        (_, i) => `Paragraph ${i}. Walked to the station, read on the train, and wrote a little at lunch.`
    ).join("\n\n");

/**
 * Opens the plain note in reading view, in the stream's place, halfway down,
 * and waits until it is still.
 */
async function openPlain(phone: Phone): Promise<void> {
    await phone.runAsync(async (path: string) => {
        const leaf = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0];
        window.app.workspace.setActiveLeaf(leaf, { focus: true });
        await leaf.openFile(window.app.vault.getFileByPath(path), { state: { mode: "preview" } });
    }, PLAIN);
    await phone.untilShown(`${READING} p`);
    await phone.run((pane: string) => {
        const el = document.querySelector<HTMLElement>(pane)!;
        el.scrollTop = el.scrollHeight / 2;
    }, READING);
    await phone.rest(READING);
}

test("control: glides in the stream and in a plain note", async ({ phone }) => {
    test.skip(process.env.CONTROL_TRIAL !== "1", "set CONTROL_TRIAL=1 to run the control");
    test.setTimeout(FLICKS * 90_000);
    mkdirSync(OUT, { recursive: true });
    const before = await phone.writeNote(PLAIN, plainNote());
    const day = await fillLaneAhead(phone, DEPTH);
    const flicks: { flick: number; where: string; ending: string; faults: string[]; after: number }[] = [];
    try {
        for (let flick = 1; flick <= FLICKS; flick++) {
            // The stream first: the stroke lands where it measured the pane.
            const where = flick % 2 === 1 ? "stream" : "plain note";
            if (where === "stream") await phone.startInLane("", DEPTH);
            else await openPlain(phone);
            const glide = where === "stream" ? await phone.glide("up") : await phone.glideIn(READING, "up");
            await phone.rest(where === "stream" ? undefined : READING);
            const after = glide.movedAfterLift;
            flicks.push({ flick, where, ending: glide.ending, faults: glide.faults, after });
            console.log(`flick ${flick}, ${where}: ${glide.ending}${after <= 2 ? ", never glided" : ""}`);
        }
    } finally {
        await phone.fillSlot(undefined, day);
        await phone.restoreNote(PLAIN, before);
        writeFileSync(join(OUT, `control-${new Date().toISOString().replace(/:/g, "-")}.json`), JSON.stringify(flicks));
        for (const where of ["stream", "plain note"]) {
            const kind = flicks.filter((f) => f.where === where);
            const cut = kind.filter((f) => f.ending === "cut short" && f.faults.length === 0);
            const never = cut.filter((f) => f.after <= 2).length;
            console.log(`${where}: ${cut.length} of ${kind.length} cut short with no fault, ${never} never glided`);
        }
    }
});
