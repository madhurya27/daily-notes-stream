import { test } from "@playwright/test";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { connect } from "../session";

/**
 * Flicks replay pages down from the top in Safari on the device, each freshly
 * loaded, with playback on and then off, and logs how each glide ended.
 * REPLAY_PAGES names the pages in .dev/replay/ (1 to 6), REPLAY_ROUNDS how many
 * rounds (3). Each page is written into a blank tab over the Web Inspector, so
 * nothing is served: no network, and Safari's HTTPS-Only has nothing to stop.
 * Only runs when asked:
 * `REPLAY_CHECK=1 pnpm run test:ipados replay/check.spec.ts`.
 */

const PAGES = (process.env.REPLAY_PAGES ?? "1,2,3,4,5,6").split(",");
const ROUNDS = Number(process.env.REPLAY_ROUNDS ?? 3);
const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const REPLAYS = join(ROOT, ".dev", "replay");
const OUT = join(ROOT, "test-results", "replay-check");
/** Characters sent to Safari per message. A page is several megabytes. */
const PIECE = 500_000;

test("replay check: the page plays back in Safari", async () => {
    test.skip(!process.env.REPLAY_CHECK, "set REPLAY_CHECK=1 to flick the replay pages in Safari");
    test.setTimeout(PAGES.length * ROUNDS * 2 * 40_000 + 60_000);
    mkdirSync(OUT, { recursive: true });
    // Safari as an app, not a browser session: that attaches to the first tab,
    // which may be the reader's own, asleep in the background, and waits on it
    // for good. The check opens a blank tab of its own, which is the newest.
    const driver = await connect("com.apple.mobilesafari");
    execFileSync("xcrun", [
        "devicectl",
        "device",
        "process",
        "launch",
        "--device",
        process.env.IOS_UDID!,
        "--payload-url",
        "about:blank",
        "com.apple.mobilesafari",
    ]);
    let opened = false;
    const shot = async (name: string) =>
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(await driver.takeScreenshot(), "base64"));
    // Safari can move a page to a new web view when it loads: tries each,
    // newest first, so the check's own tab before the reader's, until one
    // passes `holds`.
    const inWebView = async (holds: () => boolean, what: string) => {
        for (let attempt = 0; attempt < 20; attempt++) {
            const webs = ((await driver.getContexts()) as string[]).filter((c) => c.startsWith("WEBVIEW")).reverse();
            for (const web of webs) {
                try {
                    await driver.switchContext(web);
                    if (await driver.execute(holds)) return;
                } catch {
                    // A web view that is gone, or not this page: the next.
                }
            }
            // eslint-disable-next-line no-restricted-syntax -- Safari loading the page, with nothing to wait on.
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        throw new Error(`No ${what} in Safari after 20 s`);
    };
    const inPage = () => inWebView(() => !!document.querySelector("[data-replay-pane]"), "replay page");
    // The check's tab blanked, so nothing of the page before runs on, then the
    // page written into it, in pieces.
    const load = async (page: string) => {
        const html = readFileSync(join(REPLAYS, `${page}.html`), "utf8");
        if (opened) await driver.url("about:blank");
        opened = true;
        await inWebView(() => location.href === "about:blank", "blank tab");
        await driver.execute(() => {
            (window as unknown as { replayHtml: string }).replayHtml = "";
        });
        for (let at = 0; at < html.length; at += PIECE)
            await driver.execute(
                (piece: string) => {
                    (window as unknown as { replayHtml: string }).replayHtml += piece;
                },
                html.slice(at, at + PIECE)
            );
        await driver.execute(() => {
            const written = (window as unknown as { replayHtml: string }).replayHtml;
            document.open();
            document.write(written);
            document.close();
        });
        await inPage();
    };
    // A real flick, from low on the screen to high, in 60 ms.
    const flick = async () => {
        await driver.switchContext("NATIVE_APP");
        const { width, height } = await driver.getWindowSize();
        const x = Math.round(width / 2);
        await driver.performActions([
            {
                type: "pointer",
                id: "thumb",
                parameters: { pointerType: "touch" },
                actions: [
                    { type: "pointerMove", duration: 0, x, y: Math.round(height * 0.8) },
                    { type: "pointerDown", button: 0 },
                    { type: "pointerMove", duration: 60, x, y: Math.round(height * 0.25) },
                    { type: "pointerUp", button: 0 },
                ],
            },
        ]);
        await driver.releaseActions();
        // The glide, then the page's 600 ms to call it ended.
        // eslint-disable-next-line no-restricted-syntax -- a glide on another app's page, with nothing to wait on.
        await new Promise((resolve) => setTimeout(resolve, 6000));
        await inPage();
    };
    const state = () =>
        driver.execute(() => {
            const pane = document.querySelector("[data-replay-pane]");
            const panel = document.querySelector("body > div:last-of-type");
            const view = pane?.getBoundingClientRect();
            return {
                pane: !!pane,
                scrollTop: pane?.scrollTop,
                scrollHeight: pane?.scrollHeight,
                clientHeight: pane?.clientHeight,
                documentScroll: document.scrollingElement?.scrollTop,
                lines: [...(panel?.querySelectorAll("li") ?? [])].map((li) => li.textContent),
                onScreen: [...document.querySelectorAll<HTMLElement>(".daily-note-block")]
                    .filter((b) => {
                        const r = b.getBoundingClientRect();
                        return view && r.bottom > view.top && r.top < view.bottom;
                    })
                    .map(
                        (b) => `${b.dataset.sourcePath}: ${b.querySelector(".daily-note-content") ? "drawn" : "empty"}`
                    ),
                replay: typeof (window as unknown as { REPLAY?: unknown }).REPLAY,
            };
        });
    const log: unknown[] = [];
    try {
        for (const page of PAGES)
            for (let round = 1; round <= ROUNDS; round++)
                for (const playing of [true, false]) {
                    // Loaded again for each flick, as Reset does: nothing drawn
                    // by the flick before.
                    await load(page);
                    if (!playing)
                        await driver.execute(() => {
                            document.querySelector<HTMLInputElement>("body > div:last-of-type input")!.checked = false;
                        });
                    await flick();
                    const { lines, onScreen, scrollTop } = await state();
                    log.push({ page, round, playing, line: lines.at(-1), scrollTop, onScreen });
                    console.log(`page ${page}, round ${round}: ${lines.at(-1)}`);
                    if (round === 1) await shot(`${page}-${playing ? "played-back" : "nothing-played-back"}`);
                }
    } finally {
        writeFileSync(join(OUT, "log.json"), JSON.stringify(log, null, 1));
        console.log(JSON.stringify(log, null, 1));
        await driver.deleteSession();
    }
});
