import { mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { frameImages, phoneLook } from "../../scripts/device-frames.mjs";
import { saveWebp } from "../demo";
import { screenshotsAsked } from "../recording-asked";
import { drivesIPad } from "./device";
import { screenWithMoon } from "./moon";
import { test, expect, type Phone } from "./phone";

/**
 * Takes the README's phone screenshots on a real iPhone, so they show iOS's
 * own status bar and WebKit's rendering. Each scene is set up by script, as on
 * desktop in `screenshots.spec.ts`. The full-size screenshots also go to
 * .dev/, for the plugin directory's images (D-243). Only runs when asked,
 * through `pnpm run capture:screenshots:ios`.
 */

const STREAM = ".daily-notes-stream-container";
const SEARCH = ".daily-notes-search";
const ACTION = (label: string) =>
    `.workspace-leaf-content[data-type="daily-notes-stream-view"] .view-action[aria-label="${label}"]`;
const note = (path: string) => `${STREAM} [data-source-path="${path}"]`;
/** Where `scripts/listing-cards.mjs` reads the directory's screenshots. */
const LISTING = resolve(import.meta.dirname, "..", "..", ".dev", "listing", "raw");

/**
 * Saves the scene with no keyboard, the bars shown and the stream still.
 */
async function capture(phone: Phone, name: string): Promise<void> {
    // Listened for first, so a keyboard closing meanwhile is not missed. A
    // keyboard that closes while it is looked up fails the lookup: still
    // closing.
    const lowered = await phone.listenFor("keyboardDidHide");
    await phone.run(() => (document.activeElement as HTMLElement | null)?.blur());
    if (await phone.keyboardShown().catch(() => true)) await phone.untilHeard(lowered, "the keyboard did not close");
    // A scene's scroll down hides the bars, as a reader's would (D-249).
    await phone.showHeader();
    await phone.rest();
    // iOS's scroll bar fades a second after scrolling stops, and tells no one.
    // eslint-disable-next-line no-restricted-syntax -- see above.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await saveScreen(phone, name);
}

/**
 * Saves the whole screen as `docs/images/<name>-phone.webp`, and at full size
 * for the directory.
 */
async function saveScreen(phone: Phone, name: string): Promise<void> {
    const full = join(LISTING, `${name}-phone.png`);
    mkdirSync(LISTING, { recursive: true });
    writeFileSync(full, await screenWithMoon(phone));
    // In the phone, at the iPhone's own resolution: three times the phone's
    // size in points, and over twice the size the README shows it (D-161).
    const still = join(tmpdir(), `${name}-phone.png`);
    await frameImages(phoneLook(), [{ raw: full, out: still }], 3);
    saveWebp(still, `${name}-phone`);
}

/**
 * Scrolls `part` of the note `block` to the pane's middle, as on desktop. Only
 * notes near the screen are rendered, so the note is brought on screen first.
 */
async function center(phone: Phone, block: string, part = ""): Promise<void> {
    const centered = (sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" });
    await phone.run(centered, block);
    await phone.untilShown(`${block} .daily-note-content`);
    await phone.run(centered, `${block} ${part}`.trim());
    await phone.rest();
}

/**
 * The clock's text in the status bar, 26 to 39 pt from the top, with 2 pt above
 * and below: text under it reads as if the clock sat on it.
 */
const CLOCK_ROW = { top: 24, bottom: 41 };

/**
 * Scrolls the pane by the least it can, at most 60 pt, so that no line of
 * text, picture or box lies behind the clock's row: the gap between two
 * paragraphs goes there instead.
 */
async function clearClock(phone: Phone): Promise<void> {
    const off = await phone.run(
        (s: string, row: { top: number; bottom: number }) => {
            const pane = document.querySelector(s)!.parentElement!;
            const boxes: DOMRect[] = [];
            const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
            for (let text = walker.nextNode(); text; text = walker.nextNode()) {
                if (!text.textContent?.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(text);
                boxes.push(...range.getClientRects());
            }
            for (const el of pane.querySelectorAll("img, input, svg, hr, table, .bases-cards-item")) {
                boxes.push(el.getBoundingClientRect());
            }
            const clear = (d: number) => boxes.every((b) => b.bottom - d <= row.top || b.top - d >= row.bottom);
            for (let step = 0; step <= 60; step++) {
                for (const d of [step, -step]) if (clear(d)) return d;
            }
            return null;
        },
        STREAM,
        CLOCK_ROW
    );
    if (off === null) throw new Error("no gap within 60 pt to put behind the clock");
    await phone.run((s: string, d: number) => (document.querySelector(s)!.parentElement!.scrollTop += d), STREAM, off);
    await phone.rest();
}

/**
 * Scrolls the pane so that `selector`'s top is `margin` px below the view's
 * header, or below the search bar while it is open. Each scene's margin hides
 * the line above it behind the header or the bar.
 */
async function toTop(phone: Phone, selector: string, margin: number): Promise<void> {
    for (let step = 0; step < 5; step++) {
        const off = await phone.run(
            (s: string, sel: string, bar: string, margin: number) => {
                const pane = document.querySelector(s)!.parentElement!;
                const leaf = pane.closest(".workspace-leaf-content")!;
                const search = leaf.querySelector(`${bar}:not(.is-closed)`);
                // Where the header ends when shown: a scroll down slides it up.
                const edge = search ?? leaf.querySelector(".view-header")!;
                const slid = search ? 0 : new DOMMatrix(getComputedStyle(edge).transform).m42;
                const above = edge.getBoundingClientRect().bottom - slid;
                const off = document.querySelector(sel)!.getBoundingClientRect().top - (above + margin);
                pane.scrollTop += off;
                return off;
            },
            STREAM,
            selector,
            SEARCH,
            margin
        );
        await phone.rest();
        if (Math.abs(off) < 1) return;
    }
    throw new Error(`Could not scroll ${selector} to the top.`);
}

/** Sets `input`'s text as typing would, without the keyboard. */
async function fill(phone: Phone, input: string, text: string): Promise<void> {
    await phone.run(
        (sel: string, value: string) => {
            const el = document.querySelector<HTMLInputElement>(sel)!;
            el.value = value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
        },
        input,
        text
    );
}

/**
 * Folds, or unfolds, every section of the two newest notes, linked mentions
 * included. A click on a fold arrow toggles it, so only those in the other
 * state are clicked.
 */
async function foldNewest(phone: Phone, folded: boolean): Promise<void> {
    const alike = (s: string, fold: boolean) =>
        [...document.querySelectorAll(`${s} .daily-note-block`)]
            .slice(0, 2)
            .flatMap((block) => [...block.querySelectorAll(".daily-note-content h2, .daily-note-mentions")])
            .every((section) => section.classList.contains("is-collapsed") === fold);
    await phone.run(
        (s: string, fold: boolean) => {
            const sections = [...document.querySelectorAll(`${s} .daily-note-block`)]
                .slice(0, 2)
                .flatMap((block) => [...block.querySelectorAll(".daily-note-content h2, .daily-note-mentions")]);
            for (const section of sections)
                if (section.classList.contains("is-collapsed") !== fold)
                    section.querySelector<HTMLElement>(".collapse-indicator")!.click();
        },
        STREAM,
        folded
    );
    await phone.untilPage("a section did not fold", alike, [STREAM, folded]);
}

const click = (phone: Phone, selector: string) =>
    phone.run((sel: string) => document.querySelector<HTMLElement>(sel)!.click(), selector);

test.describe("README screenshots on the phone", () => {
    test.skip(!screenshotsAsked(), "set CAPTURE_SCREENSHOTS=1 to capture");
    test.skip(drivesIPad(process.env), "the README shows an iPhone, not an iPad");
    test.describe.configure({ mode: "serial" });

    const theme = (phone: Phone, name: string) => phone.run((t: string) => window.app.changeTheme(t), name);

    // The phone's vault keeps its theme and folds between runs, and folded
    // mentions show nothing.
    test.beforeEach(async ({ phone }) => {
        await theme(phone, "moonstone");
        await phone.untilShown("body.theme-light");
        await phone.openStream();
        await foldNewest(phone, false);
    });

    /**
     * 2026-09-17, a short note, from its title just below the header, then the
     * line between notes and the start of 2026-09-16: the stream in one
     * picture. The header names 2026-09-17, the note at the top (D-241).
     */
    async function showStream(phone: Phone): Promise<void> {
        const day = note("Journal/2026-09-17.md");
        await center(phone, day, ".daily-note-header");
        await toTop(phone, `${day} .daily-note-header`, 16);
    }

    test("the stream", async ({ phone }) => {
        await showStream(phone);
        await capture(phone, "stream");
    });

    test("the stream in dark mode", async ({ phone }) => {
        await theme(phone, "obsidian");
        try {
            await phone.untilShown("body.theme-dark");
            await showStream(phone);
            await capture(phone, "stream-dark");
        } finally {
            await theme(phone, "moonstone");
        }
    });

    test("search", async ({ phone }) => {
        await click(phone, ACTION("Find in stream"));
        const input = `${SEARCH}:not(.is-closed) input`;
        await phone.untilShown(input);
        await fill(phone, input, "Mara");
        // The third match, in a note the other screenshots don't show.
        const count = () =>
            phone.run((sel: string) => document.querySelector(sel)!.textContent!, `${SEARCH} .document-search-count`);
        const COUNT = `${SEARCH} .document-search-count`;
        await phone.untilPage(
            "the search found nothing",
            (sel: string) => /^(\d+ \/ \d+|\d+ notes)$/.test(document.querySelector(sel)!.textContent!),
            [COUNT]
        );
        for (let text = await count(); !/^3 \//.test(text);) {
            await click(phone, `${SEARCH} .document-search-button[aria-label="Next"]`);
            await phone.untilPage(
                "Next did not move",
                (sel: string, text: string) => document.querySelector(sel)!.textContent !== text,
                [COUNT, text]
            );
            text = await count();
        }
        await phone.rest();
        // From the match's date, which a step leaves cut in half under the
        // search bar.
        await phone.run(() => {
            const [match] = CSS.highlights.get("daily-notes-search-current")!;
            const node = (match as Range).startContainer;
            const line = node instanceof Element ? node : node.parentElement!;
            line.closest(".daily-note-block")!.setAttribute("data-still-start", "");
        });
        await toTop(phone, "[data-still-start] .daily-note-header", 16);
        await capture(phone, "search");
    });

    test("jump to date", async ({ phone }) => {
        // As a jump leaves it: the line between the notes above the header.
        await toTop(phone, `${STREAM} .daily-note-block:nth-child(2) .daily-note-header`, 8);
        // Scrolling down hid the header, and the list opens over the screen as
        // it is. A reader opens it from the header, so it shows.
        await phone.showHeader();
        await click(phone, ACTION("Jump to date"));
        await phone.untilShown(".prompt .suggestion-item");
        await fill(phone, ".prompt input.prompt-input", "2026-09-1");
        await phone.untilPage(
            "the jump list did not offer 2026-09-19",
            () => document.querySelector(".prompt .suggestion-item")!.textContent === "2026-09-19",
            []
        );
        try {
            // iOS draws the search field, and keeps its keyboard up (D-303).
            await phone.raiseKeyboard();
            await phone.rest();
            await saveScreen(phone, "jump");
        } finally {
            await phone.run(() => document.querySelector<HTMLElement>(".modal-container .modal-bg")?.click());
        }
    });

    // Before the folding screenshot, which folds these footers and leaves them
    // folded.
    test("linked mentions", async ({ phone }) => {
        const newest = `${STREAM} .daily-note-block:first-child`;
        await phone.untilShown(`${newest} .daily-note-mention`);
        await center(phone, newest, ".daily-note-mentions");
        await clearClock(phone);
        await capture(phone, "mentions");
    });

    test("collapsed sections", async ({ phone }) => {
        // Every section of the first two notes is folded, including linked
        // mentions, so the arrows show and more dates fit.
        await foldNewest(phone, true);
        // Folding moves the page under the scroll anchor, so start from the
        // newest note again.
        await phone.run((s: string) => (document.querySelector(s)!.parentElement!.scrollTop = 0), STREAM);
        await capture(phone, "collapse");
    });

    test("a Base in a Sunday review", async ({ phone }) => {
        const sunday = note("Journal/2026-09-20.md");
        // Only notes near the screen are rendered, so bring the note on screen
        // first, then its first heading right under the header. The gap above
        // that heading then lies behind the gaps between the header's buttons,
        // where lower in the note a heading showed through.
        await center(phone, sunday);
        await phone.run((sel: string) => {
            const headings = [...document.querySelectorAll(`${sel} h2`)];
            headings.find((h) => h.textContent === "Week in review")!.setAttribute("data-still-start", "");
        }, sunday);
        await toTop(phone, `${sunday} [data-still-start]`, 0);
        await phone.untilShown(`${sunday} :is(.bases-thead, .bases-cards-item)`);
        await clearClock(phone);
        await capture(phone, "bases");
    });
});
