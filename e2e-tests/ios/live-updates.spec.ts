import { test, expect, type Phone } from "./phone";
import { SHORT_NOTE } from "./vault";

const PARAGRAPH = `.daily-note-block[data-source-path="${SHORT_NOTE}"] .daily-note-content > p`;

/** Writes `text` to the short note, as a sync from another device would. */
const rewrite = (phone: Phone, text: string) =>
    phone.runAsync(
        async (path: string, t: string) =>
            void (await window.app.vault.modify(window.app.vault.getFileByPath(path)!, t)),
        SHORT_NOTE,
        text
    );

test("a note on screen edited elsewhere re-renders in place", async ({ phone }) => {
    await phone.openStream();
    await phone.placeAt(PARAGRAPH, -20);
    const left = await phone.place();
    const before = await phone.runAsync(async (path: string) => window.app.vault.adapter.read(path), SHORT_NOTE);

    try {
        // Still one line, so the note keeps its height.
        await rewrite(phone, "A short day, one paragraph edited.\n");

        await phone.untilPage(
            "the edit was not drawn",
            (p: string) => document.querySelector(p)!.textContent === "A short day, one paragraph edited.",
            [PARAGRAPH]
        );
        await phone.rest();
        expect(await phone.place()).toEqual(left);
    } finally {
        await rewrite(phone, before);
    }
});

// A note arriving above the reader mid-glide would move the text on screen
// (D-278).
test("a note synced at the top during a glide up shows once the glide ends", async ({ phone }) => {
    await phone.openStream();
    const top = await phone.run(() =>
        [...document.querySelectorAll<HTMLElement>(".daily-note-block")].slice(0, 3).map((b) => b.dataset.sourcePath!)
    );
    // The day after the newest note.
    const newest = Date.parse(top[0]!.slice("Journal/".length, -".md".length));
    const made = `Journal/${new Date(newest + 86_400_000).toISOString().slice(0, 10)}.md`;
    await phone.placeAt(`.daily-note-block[data-source-path="${top[2]}"]`, 0);
    // Created 50 ms after the lift. The page counts the scroll events after
    // the note was added: a glide sends one each frame.
    await phone.run((path: string) => {
        const seen = { added: false, scrollsAfter: 0 };
        (window as unknown as { arrival: typeof seen }).arrival = seen;
        const stream = document.querySelector(".daily-notes-stream-container")!;
        stream.parentElement!.addEventListener("scroll", () => (seen.scrollsAfter += Number(seen.added)), {
            passive: true,
        });
        new MutationObserver(() => {
            seen.added ||= !!stream.querySelector(`[data-source-path="${path}"]`);
        }).observe(stream, { childList: true });
        document.addEventListener(
            "touchend",
            () => setTimeout(() => void window.app.vault.create(path, "A new day from another device.\n"), 50),
            { once: true, capture: true }
        );
    }, made);

    try {
        await phone.glide("down");
        await phone.rest();
        const arrival = () =>
            phone.run(() => (window as unknown as { arrival: { added: boolean; scrollsAfter: number } }).arrival);
        // Set by the stream's observer, which runs before this wait's.
        await phone.untilPage(
            "the note was not added",
            () => (window as unknown as { arrival: { added: boolean } }).arrival.added,
            []
        );
        await phone.rest();

        // At most the stream's own: undoing the note's height above, and
        // handing over what it owed.
        expect((await arrival()).scrollsAfter, "scroll events after the note was added").toBeLessThanOrEqual(2);
    } finally {
        await phone.runAsync(async (path: string) => {
            const file = window.app.vault.getFileByPath(path);
            if (file) await window.app.vault.delete(file);
        }, made);
    }
});

// A note above the reader edited elsewhere mid-glide grows, which would move
// the screen as it does (D-278). The glide goes on to older notes, so the note
// stays above it throughout.
test("a note above edited during a glide grows once the glide ends", async ({ phone }) => {
    await phone.openStream();
    const [, above, reading] = await phone.run(() =>
        [...document.querySelectorAll<HTMLElement>(".daily-note-block")].slice(1, 4).map((b) => b.dataset.sourcePath!)
    );
    const before = await phone.runAsync(async (path: string) => window.app.vault.adapter.read(path), above!);
    await phone.placeAt(`.daily-note-block[data-source-path="${reading}"]`, 0);
    // Edited 50 ms after the lift, with paragraphs that make the note grow.
    // The page counts the scroll events after the edit shows: a glide sends
    // one each frame.
    await phone.run((path: string) => {
        const seen = { shown: false, scrollsAfter: 0 };
        (window as unknown as { edit: typeof seen }).edit = seen;
        const stream = document.querySelector(".daily-notes-stream-container")!;
        const block = stream.querySelector(`[data-source-path="${path}"]`)!;
        stream.parentElement!.addEventListener("scroll", () => (seen.scrollsAfter += Number(seen.shown)), {
            passive: true,
        });
        new MutationObserver(() => {
            seen.shown ||= block.textContent!.includes("Added from another device");
        }).observe(block, { childList: true, subtree: true, characterData: true });
        document.addEventListener(
            "touchend",
            () =>
                setTimeout(() => {
                    const file = window.app.vault.getFileByPath(path)!;
                    const more = Array.from({ length: 8 }, (_, i) => `Added from another device, paragraph ${i + 1}.`);
                    void window.app.vault.append(file, `\n\n${more.join("\n\n")}\n`);
                }, 50),
            { once: true, capture: true }
        );
    }, above!);

    try {
        // A gentle flick, so the note above stays drawn.
        await phone.glide("up", { share: 0.35, ms: 100 });
        await phone.rest();
        const edit = () =>
            phone.run(() => (window as unknown as { edit: { shown: boolean; scrollsAfter: number } }).edit);
        // Set by the note's observer, which runs before this wait's.
        await phone.untilPage(
            "the edit was not drawn",
            () => (window as unknown as { edit: { shown: boolean } }).edit.shown,
            []
        );
        await phone.rest();

        // At most the stream's own: undoing the note's growth above, and
        // handing over what it owed.
        expect((await edit()).scrollsAfter, "scroll events after the edit showed").toBeLessThanOrEqual(2);
    } finally {
        await phone.runAsync(
            async (path: string, text: string) =>
                void (await window.app.vault.modify(window.app.vault.getFileByPath(path)!, text)),
            above!,
            before
        );
    }
});

// Nothing in the page reports a block that left it, so the text moved up by the
// note's height for a frame, or until another note was drawn.
test("a note deleted above the screen's top leaves the text on screen still", async ({ phone }) => {
    await phone.openStream();
    const [above, reading] = await phone.run(() =>
        [...document.querySelectorAll<HTMLElement>(".daily-note-block")].slice(3, 5).map((b) => b.dataset.sourcePath!)
    );
    const before = await phone.runAsync(async (path: string) => window.app.vault.adapter.read(path), above!);
    const block = `.daily-note-block[data-source-path="${above}"]`;
    await phone.placeAt(`.daily-note-block[data-source-path="${reading}"]`, 50);
    await phone.followReader();

    try {
        await phone.runAsync(
            async (path: string) => window.app.vault.delete(window.app.vault.getFileByPath(path)!),
            above!
        );
        await phone.untilPage("the note was not removed", (b: string) => !document.querySelector(b), [block]);
        await phone.rest();

        const { moves } = await phone.stopFollowing();
        expect(Math.max(...moves.map(Math.abs)), `moves: ${moves.join(", ")}`).toBeLessThan(2);
    } finally {
        await phone.runAsync(
            async (path: string, text: string) => void (await window.app.vault.create(path, text)),
            above!,
            before
        );
    }
});
