import { writeFileSync } from "fs";
import { join } from "path";
import { OUT } from "../demo";
import { recordingAsked } from "../recording-asked";
import { drivesIPad } from "./device";
import { screenWithMoon } from "./moon";
import { test, expect, type Phone, type Point } from "./phone";
import { FRAMES, type Scene } from "./screen-capture";

/**
 * Records the README's animated WebP of the stream on a real iPhone, with its
 * screen recorded over USB: flicks that keep scrolling, search, a jump to a
 * date, and a tap on the title back to the top. Only runs when asked, through
 * `pnpm run capture:recording:ios`.
 */

const HEADER = '.workspace-leaf-content[data-type="daily-notes-stream-view"] .view-header';
const SEARCH = ".daily-notes-search";
const PANE = '.workspace-leaf-content[data-type="daily-notes-stream-view"] .view-content';
/**
 * A reader's flick, not the tests' hard one: shorter and slower, so the
 * scrolling matches the thumb.
 */
const FLICK = { share: 0.4, ms: 220 };
const DAY = ".prompt .suggestion-item:nth-child(2)";
/**
 * Keys typed in each gesture in the scene: pairs, as a thumb types, at a
 * reader's speed (`Phone.type`).
 */
const PAIRS = 2;

/**
 * A point on plain text in the middle of the stream, from halfway down: not on
 * a link, a to-do item, a heading or a fold arrow.
 */
async function plainText(phone: Phone): Promise<Point> {
    const point = await phone.run((pane: string) => {
        const { left, width, top, height } = document.querySelector(pane)!.getBoundingClientRect();
        const x = left + width / 2;
        for (let y = top + height / 2; y < top + height * 0.8; y += 8) {
            const hit = document.elementFromPoint(x, y);
            const plain =
                hit?.closest("p, li") &&
                !hit.closest("a, input, .task-list-item, h1, h2, h3, h4, h5, h6, [class*='collapse']");
            if (plain) return { x, y, viewport: window.innerWidth };
        }
        return null;
    }, PANE);
    if (!point) throw new Error("No plain text in the middle of the stream to tap.");
    return point;
}

/**
 * Plays the search and the jump once, before the scene. iOS's keyboard is read
 * from the screen the first time each layout shows, which takes a few seconds
 * for each layout, and each button is looked up the first time it is tapped.
 * Returns where the scene taps.
 */
async function rehearse(
    phone: Phone
): Promise<Record<"more" | "search" | "next" | "close" | "jump" | "day" | "title", Point>> {
    // With the native interface, both are in iOS's own menu (D-302).
    const more = await phone.nativePointOf("More options");
    await phone.tapAt(more);
    const search = await phone.nativePointOf("Find in stream");
    const jump = await phone.nativePointOf("Jump to date");
    await phone.tapAt(search);
    await phone.raiseKeyboard();
    await phone.type("Mara");
    const next = await phone.pointOf(`${SEARCH} .document-search-button[aria-label="Next"]`);
    const close = await phone.pointOf(`${SEARCH} .document-search-close-button`);
    // Emptied, because the bar keeps its query, and would open with it
    // selected.
    await phone.run((bar: string) => {
        const input = document.querySelector<HTMLInputElement>(bar)!;
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }, `${SEARCH} input`);
    await phone.tapAt(close);
    const title = await phone.pointOf(`${HEADER} .view-header-title`);
    await phone.tapAt(more);
    await phone.tapAt(jump);
    await phone.untilShown(".prompt .suggestion-item");
    await phone.raiseKeyboard();
    await phone.type("09-0");
    const day = await phone.pointOf(DAY);
    await phone.run(() => document.querySelector<HTMLElement>(".modal-container .modal-bg")?.click());
    await phone.untilGone(".prompt");
    return { more, search, next, close, jump, day, title };
}

test("README recording on the phone", async ({ phone }) => {
    test.skip(!recordingAsked(), "set CAPTURE_RECORDING=1 to record");
    test.skip(drivesIPad(process.env), "the README records a Mac and an iPhone, not an iPad");
    test.setTimeout(300_000);
    // The scene's rhythm, as a person's, for the recording. WebDriverAgent
    // already leaves the screen still for about 0.85 s before each gesture, so
    // these pauses only add to that.
    // eslint-disable-next-line no-restricted-syntax -- see above.
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    await phone.openStream();
    const at = await rehearse(phone);
    await phone.openStream();
    // The scene starts with the moon by the clock, as the stills do. The
    // location arrow may still take its place during the scene.
    await screenWithMoon(phone);
    // The frames to keep: global-setup.ts records the screen and encodes this
    // scene.
    phone.logTouches();
    const start = Date.now() / 1000;
    await pause(700);

    // Reading down through a few days: two flicks, the second catching the
    // first's scroll, as a thumb does. Scrolling changes the whole screen in
    // each frame, so it takes up about half the file.
    await phone.flick("up", 2, FLICK);
    // Scrolling down hid the bars (D-249). A tap on the stream shows them, as
    // it does for a reader: on plain text in the middle, which opens nothing.
    // Found now, because each glide ends somewhere else.
    await phone.tapAt(await plainText(phone));
    await phone.untilGone("body.is-hidden-nav", "the bars did not come back");

    // Search: typed on the phone's own keyboard, then moved from note to note.
    await phone.tapAt(at.more);
    await phone.tapAt(at.search);
    await phone.raiseKeyboard();
    await phone.type("Mara", PAIRS);
    await pause(100);
    for (let step = 0; step < 2; step++) {
        await phone.tapAt(at.next);
        await phone.rest();
        await pause(200);
    }
    await phone.tapAt(at.close);
    await phone.rest();

    // Jump: the list, which opens with the keyboard, a few keys to narrow it,
    // and a tap on the day.
    await phone.tapAt(at.more);
    await phone.tapAt(at.jump);
    await phone.untilShown(".prompt .suggestion-item");
    await phone.raiseKeyboard();
    await phone.type("09-0", PAIRS);
    await pause(100);
    expect(await phone.run((s: string) => document.querySelector(s)?.textContent, DAY)).toBe("2026-09-08");
    await phone.tapAt(at.day);
    await phone.rest();
    expect((await phone.place()).path).toBe("Journal/2026-09-08.md");
    await pause(600);

    // Back to the newest note, as on any iPhone screen: a tap on the title at
    // the top.
    await phone.tapAt(at.title);
    await phone.rest();
    // The newest note held a moment, before the loop starts again. A still
    // screen costs almost nothing in the file.
    await pause(1200);

    const scene: Scene = {
        start,
        end: Date.now() / 1000,
        output: join(OUT, "demo-phone.webp"),
        touches: phone.sentTouches(),
        screenWidth: (await phone.screenSize()).width,
    };
    writeFileSync(join(FRAMES, "scene.json"), JSON.stringify(scene));
});
