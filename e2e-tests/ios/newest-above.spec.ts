import { test, expect, TO_TOP, type Phone } from "./phone";

// A note newer than any in the stream, as from a sync, lands out of sight and
// is marked on Scroll to top, or before a phone's title (D-274).

const STREAM = ".daily-notes-stream-container";
const CUE = '.workspace-leaf-content[data-type="daily-notes-stream-view"] .daily-notes-stream-newest-above';

/** The newest note's path, and the path of the day after it. */
const newestAndNext = (phone: Phone) =>
    phone.run((s: string) => {
        const newest = document.querySelector(s)!.querySelector<HTMLElement>(".daily-note-block")!.dataset.sourcePath!;
        const [, folder, date] = /^(.*\/)(\d{4}-\d{2}-\d{2})\.md$/.exec(newest)!;
        const next = new Date(Date.parse(date!) + 86_400_000).toISOString().slice(0, 10);
        return { newest, next: `${folder}${next}.md` };
    }, STREAM);

/** Where `path`'s block is, below the pane's top. */
const offsetOf = (phone: Phone, path: string) =>
    phone.run(
        (s: string, p: string) => {
            const pane = document.querySelector(s)!.parentElement!;
            const block = pane.querySelector(`.daily-note-block[data-source-path="${p}"]`)!;
            return Math.round(block.getBoundingClientRect().top - window.visibleTop(pane));
        },
        STREAM,
        path
    );

const cueShown = (phone: Phone) =>
    phone.run((c: string) => {
        const cue = document.querySelector(c);
        return cue !== null && getComputedStyle(cue).display !== "none";
    }, CUE);

/** Waits until the cue is shown, or hidden. */
const untilCue = (phone: Phone, shown: boolean) =>
    phone.untilPage(
        shown ? "the cue did not show" : "the cue did not hide",
        (c: string, shown: boolean) => {
            const cue = document.querySelector(c);
            return (cue !== null && getComputedStyle(cue).display !== "none") === shown;
        },
        [CUE, shown]
    );

const scrollTo = (phone: Phone, px: number) =>
    phone.run((s: string, top: number) => void (document.querySelector(s)!.parentElement!.scrollTop = top), STREAM, px);

test(`a new newest note above the screen is marked until a tap on ${TO_TOP.name} shows it`, async ({ phone }) => {
    await phone.openStream();
    await scrollTo(phone, 0);
    await phone.rest();
    const { newest, next } = await newestAndNext(phone);
    const top = await offsetOf(phone, newest);
    // Just past the newest note, so none of it shows.
    const height = await phone.run(
        (s: string, p: string) =>
            document.querySelector<HTMLElement>(`${s} .daily-note-block[data-source-path="${p}"]`)!.offsetHeight,
        STREAM,
        newest
    );
    await scrollTo(phone, height + 200);
    await phone.rest();
    const before = await phone.writeNote(next, "## Morning\n\nSynced from another device.\n");
    try {
        await untilCue(phone, true);

        await phone.tapInHeader(TO_TOP.selector);
        await phone.rest();

        expect(await phone.scrollTop()).toBe(0);
        expect(await offsetOf(phone, next)).toBe(top);
        await untilCue(phone, false);
    } finally {
        await phone.restoreNote(next, before);
    }
});

// The stream keeps the reader's place at the top too, so the text doesn't
// move.
test("at the very top, a new newest note lands above the screen, and is marked", async ({ phone }) => {
    await phone.openStream();
    await scrollTo(phone, 0);
    await phone.rest();
    const { newest, next } = await newestAndNext(phone);
    const top = await offsetOf(phone, newest);
    const before = await phone.writeNote(next, "## Morning\n\nSynced from another device.\n");
    try {
        await untilCue(phone, true);
        await phone.rest();

        expect(await offsetOf(phone, newest)).toBe(top);
        expect((await newestAndNext(phone)).newest, "the first note").toBe(next);
    } finally {
        await phone.restoreNote(next, before);
    }
});
