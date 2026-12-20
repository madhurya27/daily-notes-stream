import { test, expect, type Phone } from "./phone";
import {
    A_MONTH,
    KANBAN,
    KANBAN_FILE,
    LANE_SLOT,
    MIDDLE,
    SHORT_KANBAN,
    SHORT_NOTE,
    SHORT_NOTE_WITH_BASE,
} from "./vault";

const STREAM = ".daily-notes-stream-container";

/** A file the Base lists, because it shows every note in `Books/`. */
const NEW_ROW = "Books/A new book.md";

const after = `.daily-note-block[data-source-path="${SHORT_NOTE}"] .daily-note-title`;

/**
 * The places a list went through, with repeats of the same place counted once.
 */
const path = (tops: number[]) => tops.filter((top, i) => top !== tops[i - 1]);

/** Whether the places only moved in one direction, with none coming back. */
const oneWay = (tops: number[]) => {
    const steps = path(tops).flatMap((top, i, all) => (i === 0 ? [] : [Math.sign(top - all[i - 1]!)]));
    return steps.every((step) => step === steps[0]);
};

/**
 * Where on screen the text the reader follows was, on each frame, while another
 * pane adds a row to every `Reading.base`.
 */
async function placesAsARowIsAdded(phone: Phone): Promise<number[]> {
    await phone.followReader();
    try {
        // Return nothing, because a TFile links to the whole vault, which is
        // too much for the driver to send.
        const COUNTS = ".daily-notes-stream-container .daily-note-base .bases-toolbar-result-count";
        const counts = await phone.run(
            (sel: string) => [...document.querySelectorAll(sel)].map((count) => parseInt(count.textContent!)),
            COUNTS
        );
        await phone.runAsync(async (path: string) => {
            await window.app.vault.create(path, "author: Someone new\n");
        }, NEW_ROW);
        // Once each Base counts the new row, and the pane is still.
        await phone.untilPage(
            "a Base did not count the new row",
            (sel: string, before: number[]) => {
                const now = [...document.querySelectorAll(sel)].map((count) => parseInt(count.textContent!));
                return now.length === before.length && now.every((n, i) => n === before[i]! + 1);
            },
            [COUNTS, counts]
        );
        await phone.rest();
        return (await phone.stopFollowing()).moves;
    } finally {
        await phone.runAsync(async (path: string) => {
            await window.app.vault.delete(window.app.vault.getFileByPath(path)!);
        }, NEW_ROW);
    }
}

test("a Base on screen gains a row: the text below it never jumps and returns", async ({ phone }) => {
    await phone.openStream();
    // The Base's end on screen, and the next note's text in the middle of the
    // pane.
    await phone.placeAt(after, -400);

    const tops = await placesAsARowIsAdded(phone);

    expect(oneWay(tops), `on screen at ${path(tops).join(", ")}`).toBe(true);
});

// Bases empties a view and fills it again as it re-renders it, now one row
// taller. Above the top of the screen, only the stream's anchor stops that from
// moving the text in view.
test("a Base gaining a row just above the screen's top leaves the text below still", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(after, 50);
    expect(await phone.atTop(".daily-note-base"), "the Base reaches into the screen").toBe(false);

    const tops = await placesAsARowIsAdded(phone);

    expect(Math.max(...tops.map(Math.abs)), `on screen at ${path(tops).join(", ")}`).toBeLessThan(2);
});

// Content growing in a note moves the text below it inside the pinned note.
// While scrolling, a scroll event can come before the report that fixes the
// note's height again. Both are made here, in that order, in one task. A Base
// itself re-pins its note in the task it grows (D-108), so the growth here is
// beside it, as an embed loading would be.
test("text growing beside a Base above the screen's top, a scroll before its report, leaves the next note still", async ({
    phone,
}) => {
    await phone.openStream();
    await phone.jumpTo(SHORT_NOTE.slice("Journal/".length, -".md".length));
    const { before, scrolled, reported, grew } = await phone.runAsync(
        async (title: string, slot: string) => {
            const pane = document.querySelector(title)!.closest(".view-content")!;
            const top = () =>
                Math.round(
                    document.querySelector(title)!.getBoundingClientRect().top - pane.getBoundingClientRect().top
                );
            const frame = () => new Promise((done) => requestAnimationFrame(done));
            const text = document.querySelector(slot)!.closest(".daily-note-content")!;
            const height = text.getBoundingClientRect().height;
            const before = top();
            const grown = document.createElement("div");
            grown.style.height = "600px";
            document.querySelector(slot)!.after(grown);
            pane.scrollTop -= 100;
            pane.dispatchEvent(new Event("scroll"));
            const scrolled = top();
            await frame();
            await frame();
            return { before, scrolled, reported: top(), grew: text.getBoundingClientRect().height - height };
        },
        after,
        SHORT_KANBAN
    );

    // Without the growth, the next note would stay still with nothing to keep.
    expect(grew, "how much the note's text grew").toBeGreaterThanOrEqual(600);
    // Measured from before the text grew: the scroll event may already have
    // re-pinned the note, so a jump would be in both later reads. Only the
    // reader's 100 px moves it.
    expect({ scrolled, reported }).toEqual({ scrolled: before + 100, reported: before + 100 });
});

/**
 * A table whose headers fit a phone but whose values do not. Only the rendered
 * table shows that it is too wide.
 */
const VALUES_WIDE = [
    A_MONTH + "formulas:",
    ...["a", "b", "c", "d"].map((formula) => `  ${formula}: file.path + " " + file.path`),
    "views:",
    "  - type: table",
    "    name: Values",
    "    order:",
    ...["a", "b", "c", "d"].map((formula) => `      - formula.${formula}`),
    "",
].join("\n");

/**
 * Where on screen the text the reader follows was, on each frame, while `file`
 * is written again as `body`, and its copy in `slot` is re-rendered and
 * measured again: as written, then as cards (D-033). The file is restored
 * afterwards.
 */
async function placesAsRedrawn(phone: Phone, slot: string, file: string, body: (was: string) => string) {
    const was = await phone.runAsync(
        (path: string): Promise<string> => window.app.vault.cachedRead(window.app.vault.getFileByPath(path)!),
        file
    );
    const write = (body: string) =>
        phone.runAsync(
            async (path: string, body: string) => {
                await window.app.vault.modify(window.app.vault.getFileByPath(path)!, body);
            },
            file,
            body
        );
    // Whether it was rendered as written on the way, because re-rendering is
    // over within a frame or two.
    await phone.run((slot: string) => {
        const el = document.querySelector(slot)!;
        const seen = new MutationObserver(() => {
            if (!el.querySelector('.bases-view:not([data-view-type="cards"])')) return;
            el.setAttribute("data-drew-as-written", "");
            seen.disconnect();
        });
        seen.observe(el, { childList: true, subtree: true });
    }, slot);
    await phone.followReader();
    try {
        await phone.run(() => window.app.plugins.plugins["daily-notes-stream"].layoutMemory.bases.restore(null));
        await write(body(was));
        // Once it is drawn as cards, and the pane is still.
        await phone.untilShown(`${slot} .bases-view[data-view-type="cards"]`, "the Base was not drawn as cards");
        await phone.rest();
        const tops = (await phone.stopFollowing()).moves;
        expect(await phone.has(`${slot}[data-drew-as-written]`), "drawn as written first").toBe(true);
        expect(await phone.has(`${slot} .bases-view[data-view-type="cards"]`), "then as cards").toBe(true);
        return tops;
    } finally {
        await write(was);
    }
}

// Measured again, a kanban is rendered as a board, then again as cards (D-107).
// Above the top of the screen, only the stream's anchor keeps the text in view
// still.
test("a kanban redrawn as cards just above the screen's top leaves the next note still", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(after, 50);
    expect(await phone.atTop(".daily-note-base"), "a Base reaches into the screen").toBe(false);

    const tops = await placesAsRedrawn(phone, SHORT_KANBAN, KANBAN_FILE, (was) => `${was}# Changed\n`);

    expect(Math.max(...tops.map(Math.abs)), `on screen at ${path(tops).join(", ")}`).toBeLessThan(2);
});

// Re-rendering changes the Base's height inside a pinned note. The note
// re-pins, and the anchor shifts, in the task that changed it (ADR 0013).
for (const [what, slot, file, body] of [
    ["a table", MIDDLE, "Bases/Middle.base", () => VALUES_WIDE],
    ["a kanban", KANBAN, KANBAN_FILE, (was: string) => `${was}# Changed\n`],
] as const)
    test(`${what} redrawn as cards above the screen's top leaves the text below it in its note still`, async ({
        phone,
    }) => {
        await phone.openStream();
        await phone.placeAt(`${slot} ~ h2`, -200);
        expect(await phone.atTop(slot), "the Base reaches into the screen").toBe(false);

        const tops = await placesAsRedrawn(phone, slot, file, body);

        expect(Math.max(...tops.map(Math.abs)), `on screen at ${path(tops).join(", ")}`).toBeLessThan(2);
    });

// A glide can hide a note (ADR 0023) before Bases lays out its rows. Why the
// Base must keep its hold: `BaseSlot`'s let-go (D-159). Each move is told to
// the stream as a jump's is, so it is never taken for a glide to stop (D-176).
test(
    "a Base drawn and hidden before it laid out shows its rows without a resize error",
    { tag: "@portrait" },
    async ({ phone }) => {
        // The whole journal is above the slot, so it can be placed far enough
        // down on any screen.
        await phone.fillSlot("![[Reading.base]]");
        try {
            await phone.openStreamFresh();
            await phone.jumpTo(LANE_SLOT.slice("Journal/".length, -".md".length));
            const steps = await phone.runAsync(
                async (s: string, path: string) => {
                    const pane = document.querySelector(s)!.parentElement!;
                    const block = () => document.querySelector(`.daily-note-block[data-source-path="${path}"]`)!;
                    const offset = () => block().getBoundingClientRect().top - pane.getBoundingClientRect().top;
                    const { stream } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0].view;
                    // Moves the scroll so the note's top is `screens` below the
                    // pane's.
                    const place = (screens: number) =>
                        stream.window.moveScroll(() => (pane.scrollTop += offset() - screens * pane.clientHeight));
                    // Whether `done` became true within 5 s, checked on each
                    // change to the note.
                    const reached = (done: () => boolean) =>
                        new Promise<boolean>((answer) => {
                            if (done()) return answer(true);
                            const observer = new MutationObserver(() => done() && stop(true));
                            // eslint-disable-next-line no-restricted-syntax -- a deadline, not a wait.
                            const deadline = setTimeout(() => stop(false), 5000);
                            const stop = (met: boolean) => {
                                observer.disconnect();
                                clearTimeout(deadline);
                                answer(met);
                            };
                            observer.observe(block(), { attributes: true, childList: true, subtree: true });
                        });
                    const steps: string[] = [];
                    // Far enough away to be unloaded once scrolling stops.
                    place(16);
                    if (await reached(() => block().classList.contains("is-unloaded"))) steps.push("unloaded");
                    // Inside the rendering distance, but not on screen.
                    place(2);
                    if (await reached(() => !!block().querySelector(".daily-note-base .bases-view")))
                        steps.push("rendered");
                    // Past the hiding distance at once, until the Base lets go.
                    place(7);
                    if (await reached(() => block().classList.contains("is-far"))) steps.push("hidden");
                    place(0);
                    return steps;
                },
                STREAM,
                LANE_SLOT
            );

            await phone.rest();
            expect(steps).toEqual(["unloaded", "rendered", "hidden"]);
        } finally {
            await phone.fillSlot();
        }
        expect(await phone.consoleErrors(), "errors in Obsidian's console").toEqual([]);
    }
);
