import { test, expect, type Phone } from "./phone";
import { OBSIDIAN } from "./session";
import { EMBEDS_NOTE, FREE_DAYS, KANBAN } from "./vault";

const NOTE = `.daily-note-block[data-source-path="${EMBEDS_NOTE}"]`;
const PDF = `${NOTE} .pdf-embed`;
const VIDEO = `${NOTE} a.daily-note-video`;
/**
 * Narrow.base, with a summary row: cards on a phone held upright, and a table
 * on its side.
 */
const SUMMED = `${NOTE} .bases-view:has(.bases-table-footer)`;

test.afterEach(async ({ phone }) => {
    await phone.run(() => window.app.workspace.detachLeavesOfType("pdf"));
});

// A preview, with its toolbar clipped, and a link to the file (D-083).
test("a PDF shows its first page without a toolbar, and a tap opens it", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(PDF, -40);
    await phone.untilShown(`${PDF} canvas`);

    const toolbars = await phone.run((pdf: string) => {
        const embed = document.querySelector(pdf)!;
        return [...embed.querySelectorAll(".pdf-toolbar")].filter((bar) => {
            const { left, top, width, height } = bar.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            return width > 0 && height > 0 && !!hit && bar.contains(hit);
        }).length;
    }, PDF);
    expect(toolbars, "toolbars a finger could reach").toBe(0);

    await phone.tap(PDF);

    await phone.untilPage(
        "the PDF did not open",
        () => window.app.workspace.getActiveFile()?.path === "Attachments/Manual.pdf",
        []
    );
});

const PDF_DAY = FREE_DAYS[0].slice("Journal/".length, -".md".length);

/** A note with a PDF on a line of its own. */
const PDF_ON_ITS_LINE = "Words first.\n\n![[Manual.pdf]]\n\nWords after.\n";

/**
 * Opens the stream with a note holding `text` on a free day for `body`, and
 * puts the note back.
 */
async function withPdfNote<T>(phone: Phone, body: () => Promise<T>, text = PDF_ON_ITS_LINE): Promise<T> {
    const path = FREE_DAYS[0];
    const original = await phone.writeNote(path, text);
    try {
        await phone.openStream();
        return await body();
    } finally {
        await phone.restoreNote(path, original);
    }
}

// The note's text is there at once, and the queue does not wait for the PDF to
// load, on a line of its own (D-202) or inside a line (D-238).
for (const [where, text] of [
    ["", PDF_ON_ITS_LINE],
    [" inside a line", "Words first ![[Manual.pdf]] words after.\n"],
]) {
    test(`a note with a PDF${where} finishes drawing before the PDF has loaded`, async ({ phone }) => {
        await withPdfNote(
            phone,
            async () => {
                const path = FREE_DAYS[0];
                await phone.run((path: string) => {
                    const { renderer } =
                        window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window;
                    const renderInto = renderer.renderInto;
                    renderer.renderInto = async function (this: unknown, block: HTMLElement, ...rest: unknown[]) {
                        const drawn = await renderInto.call(this, block, ...rest);
                        if (block.dataset.sourcePath === path)
                            (window as unknown as { pdfAtDrawn: unknown }).pdfAtDrawn = {
                                words: /words after\./i.test(block.textContent!),
                                box: !!block.querySelector(".pdf-embed"),
                                canvas: !!block.querySelector("canvas"),
                                height: block.querySelector(".pdf-embed")!.getBoundingClientRect().height,
                            };
                        return drawn;
                    };
                }, path);

                await phone.jumpTo(PDF_DAY);

                const atDrawn = await phone.run(
                    () =>
                        (
                            window as unknown as {
                                pdfAtDrawn: { words: boolean; box: boolean; canvas: boolean; height: number };
                            }
                        ).pdfAtDrawn
                );
                expect(atDrawn).toMatchObject({ words: true, box: true, canvas: false });
                const note = `.daily-note-block[data-source-path="${path}"]`;
                await phone.untilShown(`${note} .pdf-embed canvas`);
                // Starting a page's shape, the text below it barely moves as it
                // loads.
                const loaded = await phone.run(
                    (box: string) => document.querySelector(box)!.getBoundingClientRect().height,
                    `${note} .pdf-embed`
                );
                expect(Math.abs(loaded - atDrawn.height), `from ${atDrawn.height} to ${loaded}`).toBeLessThan(10);
            },
            text
        );
    });
}

// A PDF now loads outside the queue, so its note can go away first. Every test
// fails on an error in the console.
test("closing the stream while a PDF loads logs no error", async ({ phone }) => {
    await withPdfNote(phone, async () => {
        await phone.runAsync(async (date: string) => {
            const view = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view;
            const moved = view.stream.jumpToDate(window.moment(date, "YYYY-MM-DD"));
            const pdf = () => document.querySelector(".pdf-embed");
            while (!pdf()) await new Promise(requestAnimationFrame);
            window.app.workspace.detachLeavesOfType("daily-notes-stream-view");
            await moved;
        }, PDF_DAY);
        // The PDF's load is Obsidian's, and tells no one when it ends, so an
        // error from it can only be waited out.
        // eslint-disable-next-line no-restricted-syntax -- see above.
        await new Promise((resolve) => setTimeout(resolve, 1500));
    });
});

// The tap is caught before it leaves Obsidian: opening YouTube is iOS's part.
test("a video shows its thumbnail under a play button, and a tap is its link's", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(VIDEO, -40);
    await phone.untilShown(`${VIDEO} img`);
    const width = await phone.runAsync(async (video: string) => {
        const img = document.querySelector<HTMLImageElement>(`${video} img`)!;
        await img.decode();
        return img.naturalWidth;
    }, VIDEO);
    expect(width).toBeGreaterThan(120);
    expect(await phone.has(`${VIDEO} .daily-note-video-play`)).toBe(true);
    // On the link itself, so the view still sees the click, and does
    // not send it again as one iOS dropped (D-209).
    await phone.run((sel: string) => {
        const link = document.querySelector(sel)!;
        document.body.removeAttribute("data-tapped-link");
        link.addEventListener("click", (evt) => {
            document.body.setAttribute("data-tapped-link", link.getAttribute("href")!);
            evt.preventDefault();
            evt.stopPropagation();
        });
    }, VIDEO);

    await phone.tap(VIDEO);

    await phone.untilPage(
        "the tap did not reach the link",
        (url: string) => document.body.getAttribute("data-tapped-link") === url,
        ["https://www.youtube.com/watch?v=aqz-KE-bpKQ"]
    );
    expect(await phone.frontApp()).toBe(OBSIDIAN);
});

/**
 * Scrolls the view's `edge` 100px past the pane's edge. Returns how far it
 * went, and where each bar was on the view before and after.
 */
const scrollPast = (phone: Phone, edge: "top" | "bottom") =>
    phone.run(
        (view: string, edge: "top" | "bottom") => {
            const el = document.querySelector(view)!;
            const pane = el.closest(".daily-notes-stream-container")!.parentElement!;
            const sign = edge === "top" ? -1 : 1;
            const past = () => sign * (el.getBoundingClientRect()[edge] - pane.getBoundingClientRect()[edge]);
            const offset = (bar: string) =>
                el.querySelector(bar)!.getBoundingClientRect()[edge] - el.getBoundingClientRect()[edge];
            const bars = () => ({ header: offset(".bases-thead"), footer: offset(".bases-table-footer") });
            const before = bars();
            pane.scrollTop -= sign * (100 - past());
            return { past: past(), before, after: bars() };
        },
        SUMMED,
        edge
    );

// Bases pins both to its own scroll container. Clipped on a phone, they would
// be pinned to the stream's.
test("a Base table's header and summary row stay on it as the stream scrolls past", async ({ phone }) => {
    await phone.openStream();
    const found = await phone.orientation();
    await phone.turn("LANDSCAPE");
    try {
        await phone.placeAt(SUMMED, -40);

        const top = await scrollPast(phone, "top");
        expect(top.past).toBeGreaterThan(50);
        expect(top.after.header).toBe(top.before.header);
        const bottom = await scrollPast(phone, "bottom");
        expect(bottom.past).toBeGreaterThan(50);
        expect(bottom.after.footer).toBe(bottom.before.footer);
    } finally {
        await phone.turn(found);
    }
});

// A preview that links to the page (D-098), because a touch on the page would
// scroll it, not the stream. The tap is caught before it leaves Obsidian.
test("a web page in a frame shows, and a tap is its link's", async ({ phone }) => {
    const note = FREE_DAYS[1];
    const link = `.daily-note-block[data-source-path="${note}"] a.daily-note-frame-link`;
    await phone.runAsync(async (path: string) => {
        await window.app.vault.create(
            path,
            'A page:\n\n<iframe src="https://example.com/" width="560" height="400"></iframe>\n'
        );
    }, note);
    try {
        await phone.openStream();
        await phone.placeAt(link, -40);
        await phone.untilPage(
            "the frame did not load the page",
            (sel: string) => document.querySelector(`${sel} iframe`)!.getAttribute("src") === "https://example.com/",
            [link]
        );
        // On the link itself, so the view still sees the click, and does
        // not send it again as one iOS dropped (D-209).
        await phone.run((sel: string) => {
            const link = document.querySelector(sel)!;
            document.body.removeAttribute("data-tapped-link");
            link.addEventListener("click", (evt) => {
                document.body.setAttribute("data-tapped-link", link.getAttribute("href")!);
                evt.preventDefault();
                evt.stopPropagation();
            });
        }, link);

        await phone.tap(link);

        await phone.untilPage(
            "the tap did not reach the link",
            (url: string) => document.body.getAttribute("data-tapped-link") === url,
            ["https://example.com/"]
        );
        expect(await phone.frontApp()).toBe(OBSIDIAN);
    } finally {
        await phone.runAsync(async (path: string) => {
            await window.app.vault.delete(window.app.vault.getFileByPath(path)!);
        }, note);
    }
});

// When clipped, a phone only showed the first column (D-107).
test("a kanban wider than the phone shows every column as a group of cards", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(KANBAN, -40);
    const columns = await phone.run(() =>
        [...new Set<string>(window.app.vault.getFiles().map((f: { extension: string }) => f.extension))].sort()
    );

    await phone.untilPage(
        `the kanban did not show every column: ${columns.join(", ")}`,
        (kanban: string, columns: string[]) => {
            const slot = document.querySelector(kanban)!;
            if (slot.querySelector(".bases-kanban-card")) return false;
            const right = slot.closest(".daily-note-content")!.getBoundingClientRect().right;
            const shown = [...slot.querySelectorAll(".bases-group-heading .bases-group-value")]
                .filter((value) => {
                    const box = value.getBoundingClientRect();
                    return box.width > 0 && box.right <= right + 1;
                })
                .map((value) => value.textContent!)
                .sort();
            return JSON.stringify(shown) === JSON.stringify(columns);
        },
        [KANBAN, columns]
    );
});
