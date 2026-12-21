import { test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { connect } from "../session";

/**
 * Flicks replay pages down from the top in Safari on the device, each freshly
 * loaded, with playback on and then off, and logs how each glide ended.
 * REPLAY_PAGES names the pages (1 to 6), REPLAY_ROUNDS how many rounds (3).
 * Only runs when asked, with the folder served (see `capture.spec.ts`):
 * `REPLAY_CHECK=http://<mac>:8123/ pnpm run test:ipados replay/check.spec.ts`.
 */

const URL = process.env.REPLAY_CHECK ?? "";
const PAGES = (process.env.REPLAY_PAGES ?? "1,2,3,4,5,6").split(",");
const ROUNDS = Number(process.env.REPLAY_ROUNDS ?? 3);
const OUT = resolve(import.meta.dirname, "..", "..", "..", "test-results", "replay-check");

test("replay check: the page plays back in Safari", async () => {
    test.skip(!URL, "set REPLAY_CHECK to a replay page's address");
    test.setTimeout(PAGES.length * ROUNDS * 2 * 40_000 + 60_000);
    mkdirSync(OUT, { recursive: true });
    const driver = await connect("com.apple.mobilesafari", { browserName: "Safari", "appium:bundleId": undefined });
    const shot = async (name: string) =>
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(await driver.takeScreenshot(), "base64"));
    // Safari can move a page to a new web view when it loads: tries each,
    // newest first, until one holds a replay page.
    const inPage = async () => {
        for (let attempt = 0; attempt < 20; attempt++) {
            const webs = ((await driver.getContexts()) as string[]).filter((c) => c.startsWith("WEBVIEW")).reverse();
            for (const web of webs) {
                try {
                    await driver.switchContext(web);
                    if (await driver.execute(() => !!document.querySelector("[data-replay-pane]"))) return;
                } catch {
                    // A web view that is gone, or not this page: the next.
                }
            }
            // eslint-disable-next-line no-restricted-syntax -- Safari loading the page, with nothing to wait on.
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        throw new Error("No replay page in Safari after 20 s");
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
                    await driver.url(`${URL}${page}.html`);
                    await inPage();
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
