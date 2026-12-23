import { drivesIPad } from "./device";
import { test, expect, TO_TOP, type Phone } from "./phone";
import { EMBEDS_NOTE, LANE_SLOT, LANE_TEXT, laneDayAhead } from "./vault";

const HEADER = '.workspace-leaf-content[data-type="daily-notes-stream-view"] .view-header';
/** An old note. Every note between it and the top was never drawn. */
const OLD = "2026-09-10";
/** The third note, a short way down from where the stream opens. */
const NEAR_TOP = "2026-09-28";

test(`a tap on ${TO_TOP.name} glides to the newest note and holds it at the very top`, async ({ phone }) => {
    await phone.openStream();
    const top = await phone.newestOffset();
    await phone.jumpTo(OLD);

    await phone.tapInHeader(TO_TOP.selector);
    await phone.rest();

    expect(await phone.scrollTop()).toBe(0);
    expect(await phone.newestOffset()).toBe(top);
});

// An iPad's title sits under the tabs, where a tap to scroll would surprise;
// its header has room for the button instead. A phone's has not (D-215).
test("a tap on the title leaves the scroll alone, on an iPad", async ({ phone }) => {
    test.skip(!drivesIPad(process.env), "on a phone, the title scrolls to the top");
    await phone.openStream();
    await phone.jumpTo(OLD);
    const before = await phone.scrollTop();

    await phone.tapInHeader(`${HEADER} .view-header-title`);
    await phone.rest();

    expect(await phone.scrollTop()).toBe(before);
});

test("a phone has no Scroll to top button", async ({ phone }) => {
    test.skip(drivesIPad(process.env), "an iPad has the button");
    await phone.openStream();

    expect(await phone.has(`${HEADER} .view-action[aria-label="Scroll to top"]`)).toBe(false);
});

const barsHidden = (phone: Phone) => phone.run(() => document.body.classList.contains("is-hidden-nav"));

// Only the reader's scrolling shows or hides the bars. The stream's own
// scrolls keep the text still (D-249).
test("a scroll down the stream hides the bars", async ({ phone }) => {
    test.skip(drivesIPad(process.env), "an iPad has no navbar");
    await phone.openStream();
    await phone.showHeader();

    await phone.scrollBy(600);

    expect(await barsHidden(phone)).toBe(true);
});

test("a jump down the stream leaves the bars showing", async ({ phone }) => {
    test.skip(drivesIPad(process.env), "an iPad has no navbar");
    await phone.openStream();
    await phone.showHeader();

    await phone.jumpTo(OLD);

    expect(await barsHidden(phone)).toBe(false);
});

/** Each action, and the input that shows it opened. */
for (const [action, opened] of [
    ["Find in stream", ".daily-notes-search:not(.is-closed) input"],
    ["Jump to date", ".prompt input"],
] as const)
    test(`a tap on ${action} leaves the scroll alone`, async ({ phone }) => {
        await phone.openStream();
        await phone.jumpTo(OLD);
        const before = await phone.place();

        await phone.tapInHeader(`${HEADER} .view-action[aria-label="${action}"]`);
        await phone.untilShown(opened, `${action} did not open`);
        await phone.rest();

        // The text, not the scroll: notes drawn as the pane changes size are
        // measured, and the stream moves the scroll to keep the text still. As
        // the turn checks allow, one pixel of rounding is not a jump.
        const after = await phone.place();
        expect(after.path).toBe(before.path);
        expect(Math.abs(after.offset - before.offset)).toBeLessThanOrEqual(1);
        await phone.escape(opened);
        await phone.untilGone(opened);
    });

// The keyboard shortens the pane, which moves its middle up past this title.
// The header named the note above, though the reader had not moved (D-257).
// An empty note's estimate depends on the pane's height, so the keyboard would
// change it, and that holds the title too (D-273): the test would pass without
// D-257. Set estimates stay as they are.
test("opening search keeps the note the header names", async ({ phone }) => {
    await phone.estimateShortAbove(EMBEDS_NOTE.slice("Journal/".length, -".md".length));
    try {
        await phone.openStream();
        await phone.placeAt(`.daily-note-block[data-source-path="Journal/${NEAR_TOP}.md"]`, -300);
        const title = () =>
            phone.run((s: string) => document.querySelector(s)!.textContent, `${HEADER} .view-header-title`);
        await untilTitle(phone, NEAR_TOP);

        await phone.tapInHeader(`${HEADER} .view-action[aria-label="Find in stream"]`);
        await phone.raiseKeyboard();
        await phone.rest();

        expect(await title()).toBe(NEAR_TOP);
        await phone.escape(".daily-notes-search:not(.is-closed) input");
    } finally {
        await phone.restoreHeights();
    }
});

/**
 * A day's entries, `lines` long: headings, prose, lists, tasks, code and a
 * table.
 */
function longNote(lines: number): string {
    const entry = (n: number) => [
        `## Entry ${n}`,
        "",
        `Walked to the river and back, entry ${n}. The light was flat and gray, the kind that makes everything look closer.`,
        "",
        "- coffee with **Sam**, talked about the move",
        "    - the boxes, again",
        "- [ ] call the landlord",
        "",
        "```js",
        `const total = ${n};`,
        "```",
        "",
        "| Meal | What |",
        "| --- | --- |",
        "| Lunch | soup |",
        "",
    ];
    return Array.from({ length: Math.ceil(lines / 16) }, (_, n) => entry(n))
        .flat()
        .slice(0, lines)
        .join("\n");
}

/**
 * Writes each of `notes`, given as `[days back, lines]`, as a long note.
 * Returns what to restore.
 */
async function writeNotes(phone: Phone, notes: readonly (readonly [number, number])[]): Promise<Written[]> {
    const written: Written[] = [];
    for (const [back, lines] of notes) {
        const path = await phone.journalPath(back);
        written.push({ path, original: await phone.writeNote(path, longNote(lines)) });
    }
    return written;
}

type Written = { path: string; original: string | null };

async function restoreNotes(phone: Phone, written: Written[]): Promise<void> {
    for (const { path, original } of written) await phone.restoreNote(path, original);
}

/**
 * Notes as `[days back, lines]`, and whether the reader has scrolled past them
 * before, so their heights are known (ADR 0020).
 */
const CASES = [
    {
        // The glide up went past a 10,000-line note, which kept rendering to
        // its end for a second after it had gone by, while the top of the
        // stream stayed blank. On an iPhone: 750–1,170 ms, and none once it
        // gives up.
        name: `a tap on ${TO_TOP.name} over long notes draws the newest at once`,
        notes: [
            [0, 5000],
            [2, 10000],
            [3, 1000],
        ],
        measured: true,
        details: {},
    },
    {
        // Under a short newest note, a long note never measured is within the
        // rendering distance when the glide ends, and it rendered to its end
        // first. On an iPhone: 333–341 ms, and 44–49 ms once a note on screen
        // is rendered before it. In a tall pane, the long note is on screen
        // below the newest, which waited 0.7 s until a note gave way to one
        // above it.
        name: `a tap on ${TO_TOP.name} draws a short newest note before a long one near it`,
        notes: [
            [0, 30],
            [1, 10000],
            [3, 1000],
        ],
        measured: false,
        details: { tag: "@portrait" },
    },
] as const;

// How long the top stays blank depends on the device's speed. What made it
// blank was other notes rendering first, so this counts their slices (ADR
// 0020) while the top was blank. The slice running when the glide arrives may
// finish first.
for (const { name, notes, measured, details } of CASES)
    test(name, details, async ({ phone }) => {
        const written = await writeNotes(phone, notes);
        try {
            if (!measured) await phone.forgetHeights();
            await phone.openStream();
            // Each is drawn once, so its height is known, as for a reader who
            // has scrolled past them.
            if (measured) for (const { path } of written) await phone.jumpTo(path.slice(8, 18));
            const fourth = await phone.run(
                () => document.querySelectorAll<HTMLElement>(".daily-note-block")[3]!.dataset.sourcePath!
            );
            await phone.placeAt(`.daily-note-block[data-source-path="${fourth}"]`, 0);
            // Far past it, the newest note is unloaded once scrolling stops, so
            // the tap makes it draw again.
            await phone.untilPage(
                "the newest note was not unloaded",
                (path: string) =>
                    document
                        .querySelector(`.daily-note-block[data-source-path="${path}"]`)!
                        .classList.contains("is-unloaded"),
                [written[0]!.path]
            );
            await phone.run((newest: string) => {
                document.body.removeAttribute("data-drawn-at-top");
                const w = window as unknown as { atTop?: number; drawnAtTop?: number; slicesWhileBlank: string[] };
                delete w.atTop;
                delete w.drawnAtTop;
                w.slicesWhileBlank = [];
                const { renderer } = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0].view;
                const renderInto = renderer.renderInto;
                // Between two slices, a long note asks whether to go on.
                renderer.renderInto = (
                    block: HTMLElement,
                    file: { path: string },
                    goOn: () => Promise<boolean>,
                    ...rest: unknown[]
                ) =>
                    renderInto.call(
                        renderer,
                        block,
                        file,
                        () => {
                            if (w.atTop !== undefined && w.drawnAtTop === undefined && file.path !== newest)
                                w.slicesWhileBlank.push(file.path);
                            return goOn();
                        },
                        ...rest
                    );
                const pane = document.querySelector(".daily-notes-stream-container")!.parentElement!;
                const watch = () => {
                    const now = performance.now();
                    if (pane.scrollTop <= 0) w.atTop ??= now;
                    const r = pane.getBoundingClientRect();
                    const el = document.elementFromPoint(r.left + r.width / 2, window.visibleTop(pane) + 150);
                    if (w.atTop !== undefined && el?.closest(".daily-note-content")) {
                        w.drawnAtTop = now;
                        // A change to the page, which the test waits for.
                        document.body.setAttribute("data-drawn-at-top", "");
                        renderer.renderInto = renderInto;
                    } else requestAnimationFrame(watch);
                };
                requestAnimationFrame(watch);
            }, written[0]!.path);

            await phone.tapInHeader(TO_TOP.selector);
            await phone.untilShown("body[data-drawn-at-top]", "the newest note was not drawn at the top");

            const { waited, slices } = await phone.run(() => {
                const w = window as unknown as { atTop: number; drawnAtTop: number; slicesWhileBlank: string[] };
                return { waited: Math.round(w.drawnAtTop - w.atTop), slices: w.slicesWhileBlank };
            });
            expect(slices.length, `blank for ${waited} ms, while drawing ${slices.join(", ")}`).toBeLessThanOrEqual(1);
        } finally {
            await restoreNotes(phone, written);
        }
    });

// A tap to the top lands on the note's start. Drawn from its end, as the
// glide met it, the note's start was drawn last: filmed on an iPad, the screen
// under the title stayed blank for 1.2-1.35 s (D-208). Each case's long note is
// first met above the pane, where it would be drawn from its end.
for (const { name, notes, from, details } of [
    {
        name: `a tap on ${TO_TOP.name} draws a long note below the newest from its start`,
        notes: [
            [0, 30],
            [1, 10000],
            [3, 1000],
        ],
        from: 3,
        details: { tag: "@portrait" },
    },
    {
        name: `a tap on ${TO_TOP.name} from inside a long note draws the long note above it from its start`,
        notes: [
            [1, 10000],
            [2, 10000],
            [3, 30],
        ],
        from: 2,
        details: {},
    },
] as const)
    test(name, details, async ({ phone }) => {
        test.setTimeout(300_000);
        const written = await writeNotes(phone, notes);
        try {
            await phone.forgetHeights();
            await phone.openStream();
            const target = await phone.run(
                (at: number) => document.querySelectorAll<HTMLElement>(".daily-note-block")[at]!.dataset.sourcePath!,
                from
            );
            await phone.placeAt(`.daily-note-block[data-source-path="${target}"]`, 0);
            await phone.rest();
            await phone.run(() => {
                const w = window as unknown as { drewFromEnd: number; watchingDraws: boolean };
                w.drewFromEnd = 0;
                w.watchingDraws = true;
                const frame = () => {
                    if (document.querySelector(".is-drawing-from-end")) w.drewFromEnd++;
                    if (w.watchingDraws) requestAnimationFrame(frame);
                };
                requestAnimationFrame(frame);
            });

            await phone.tapInHeader(TO_TOP.selector);
            await phone.rest();

            const drewFromEnd = await phone.run(() => {
                const w = window as unknown as { drewFromEnd: number; watchingDraws: boolean };
                w.watchingDraws = false;
                return w.drewFromEnd;
            });
            expect(await phone.scrollTop()).toBe(0);
            expect(drewFromEnd, "frames with a note drawing from its end").toBe(0);
        } finally {
            await restoreNotes(phone, written);
        }
    });

// Scrolling up from inside it draws it from its end (ADR 0022), and it finishes
// with the scroll at the top. When the place was kept by the text drawn there,
// it ended up 156 px below its title in 3 out of 4 runs.
test(`a tap on ${TO_TOP.name} from inside a long newest note glides to its title`, async ({ phone }) => {
    await phone.openStream();
    const top = await phone.newestOffset();
    const written = await writeNotes(phone, [[0, 10000]]);
    try {
        await phone.scrollBy(5000);

        await phone.tapInHeader(TO_TOP.selector);
        await phone.rest();

        expect(await phone.scrollTop()).toBe(0);
        expect(await phone.newestOffset()).toBe(top);
    } finally {
        await restoreNotes(phone, written);
    }
});

// A phone's header has the least room for the title beside the buttons
// (D-266).
test("a tap on the pencil opens the note the header names for editing", async ({ phone }, testInfo) => {
    await phone.openStream();
    // To the note below, so the header names `OLD` from the scroll after, not
    // from the jump.
    await phone.jumpTo("2026-09-09");
    await phone.placeAt(`.daily-note-block[data-source-path="Journal/${OLD}.md"]`, -300);
    await untilTitle(phone, OLD);
    const title = `${HEADER} .view-header-title`;
    await phone.showHeader();
    const whole = await phone.run((s: string) => {
        const el = document.querySelector(s)!;
        return el.scrollWidth <= el.clientWidth;
    }, title);
    await testInfo.attach("header", {
        body: Buffer.from(await phone.screenshot(), "base64"),
        contentType: "image/png",
    });
    expect(whole, "the title is cut short").toBe(true);

    await phone.tapInHeader(`${HEADER} .view-action[aria-label="Edit current note"]`);

    await phone.untilPage(
        "the note did not open for editing",
        (path: string) => {
            const state = window.app.workspace.getMostRecentLeaf()!.view.getState();
            return state.file === path && state.mode === "source";
        },
        [`Journal/${OLD}.md`]
    );
    await phone.run(() => window.app.commands.executeCommandById("app:go-back"));
});

/** Waits until the header names `title`. */
function untilTitle(phone: Phone, title: string): Promise<void> {
    return phone.untilPage(
        `the header did not name ${title}`,
        (s: string, title: string) => document.querySelector(s)!.textContent === title,
        [`${HEADER} .view-header-title`, title]
    );
}

/**
 * Does `act`, which makes the stream open the note for editing, and waits until
 * the stream has placed the editor and CodeMirror has measured.
 */
async function untilEdited(phone: Phone, act: () => Promise<void>): Promise<void> {
    await phone.run(() => {
        document.body.removeAttribute("data-edited");
        const view = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view;
        const own = view.editCurrentNote;
        view.editCurrentNote = async function (this: unknown, ...args: unknown[]) {
            view.editCurrentNote = own;
            try {
                return await own.call(this, ...args);
            } finally {
                const { cm } = window.app.workspace.activeEditor!.editor!;
                cm.requestMeasure({ read: () => null, write: () => document.body.setAttribute("data-edited", "") });
            }
        };
    });
    await act();
    await phone.untilShown("body[data-edited]", "the note did not open for editing");
}

/**
 * Waits until each embed the open editor holds shows what it embeds, and
 * CodeMirror has measured the heights they took.
 */
async function untilEmbedsDrawn(phone: Phone): Promise<void> {
    const editor = ".workspace-leaf.mod-active .cm-editor";
    await phone.untilPage(
        "the editor's embeds were not drawn",
        (editor: string) =>
            Array.from(document.querySelector(editor)!.querySelectorAll(".internal-embed, .bases-view")).every(
                (embed) =>
                    embed.matches(".image-embed")
                        ? !!embed.querySelector("img")
                        : embed.matches(".markdown-embed")
                          ? !!embed.querySelector(".markdown-embed-content *")
                          : !!embed.querySelector(".bases-td")
            ),
        [editor]
    );
    await phone.runAsync(async (editor: string) => {
        const images = document.querySelector(editor)!.querySelectorAll("img");
        await Promise.all(Array.from(images, (img) => img.decode().catch(() => undefined)));
        const { cm } = window.app.workspace.activeEditor!.editor!;
        await new Promise((measured) => cm.requestMeasure({ read: () => null, write: measured }));
    }, editor);
}

/** The text of the editor's line at its middle, or null if none. */
function lineAtEditorMiddle(phone: Phone): Promise<string | null> {
    return phone.run(() => {
        const scroller = document.querySelector(".workspace-leaf.mod-active .cm-scroller");
        if (!scroller) return null;
        const box = scroller.getBoundingClientRect();
        const at = document.elementFromPoint(box.left + box.width / 2, (box.top + box.bottom) / 2);
        return at?.closest(".cm-line")?.textContent ?? null;
    });
}

/**
 * Jumps to `path`, then moves the paragraph of its text that starts with
 * `start` onto the reading line, the middle of what shows of the pane with the
 * header in (D-241). Returns that paragraph's text.
 */
async function readParagraph(phone: Phone, path: string, start: string): Promise<string> {
    await phone.openStream();
    await phone.jumpTo(path.slice("Journal/".length, -".md".length));
    await phone.showHeader();
    const text = await phone.run(
        (block: string, begins: string) => {
            const paragraph = [...document.querySelectorAll(`${block} .daily-note-content > p`)].find((p) =>
                p.textContent!.startsWith(begins)
            )!;
            const pane = paragraph.closest(".daily-notes-stream-container")!.parentElement!;
            const line = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
            const { top, bottom } = paragraph.getBoundingClientRect();
            pane.scrollTop += (top + bottom) / 2 - line;
            return paragraph.textContent!;
        },
        `.daily-note-block[data-source-path="${path}"]`,
        start
    );
    await phone.rest();
    return text;
}

const PENCIL = `${HEADER} .view-action[aria-label="Edit current note"]`;

// The paragraphs share their sentences, so only the whole text tells them
// apart (D-268).
test("a tap on the pencil opens the note with the paragraph being read at the editor's middle", async ({ phone }) => {
    const text = await readParagraph(phone, laneDayAhead("down", 3), "Paragraph 4.");

    await untilEdited(phone, () => phone.tapInHeader(PENCIL));

    try {
        expect(await lineAtEditorMiddle(phone)).toContain(text.slice(0, 40));
    } finally {
        await phone.run(() => window.app.workspace.detachLeavesOfType("markdown"));
    }
});

/** Embeds whose height comes after the text's, above the lane's paragraphs. */
const EMBEDS_ABOVE = [
    "Before the embeds.",
    "![[Reading list]]",
    "![[Days.base]]",
    "![[wide-image.svg]]",
    LANE_TEXT,
].join("\n\n");

// In the editor, the embeds draw after the paragraph is centered, and push it
// down (D-268).
test("a tap on the pencil opens the note with the paragraph below embeds at the editor's middle", async ({ phone }) => {
    await phone.fillSlot(EMBEDS_ABOVE);
    try {
        const text = await readParagraph(phone, LANE_SLOT, "Paragraph 2.");

        await untilEdited(phone, () => phone.tapInHeader(PENCIL));

        expect(await lineAtEditorMiddle(phone)).toContain(text.slice(0, 40));
        // Still there once the embeds have drawn.
        await untilEmbedsDrawn(phone);
        expect(await lineAtEditorMiddle(phone)).toContain(text.slice(0, 40));
    } finally {
        await phone.run(() => window.app.workspace.detachLeavesOfType("markdown"));
        await phone.fillSlot();
    }
});
