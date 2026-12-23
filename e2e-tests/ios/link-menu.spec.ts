import { test, expect } from "./phone";

/** A link in a note's text to a note that exists. */
const NOTE_LINK = ".daily-note-content > p .internal-link:not(.is-unresolved)";
const TITLE = ".daily-note-title";

/** How long after the lift iOS would show its own menu over Obsidian's. */
const SELECTION_MENU_MS = 700;

test.afterEach(async ({ phone }) => {
    // Its menu may be native, which no script can close.
    await phone.relaunch();
});

// A link in a note does the same (D-305). On a phone the menu is native, so it
// is counted by the event Obsidian sends as it fills one.
for (const [what, selector] of [
    ["a link", NOTE_LINK],
    ["a note's title", TITLE],
] as const)
    test(`holding ${what} opens its menu once the finger lifts, and selects nothing`, async ({ phone }) => {
        await phone.openStream();
        await phone.placeAt(selector, -300);
        await phone.run(() => {
            document.body.removeAttribute("data-menus");
            const lifted = () => document.body.setAttribute("data-lifted", "");
            window.addEventListener("touchend", lifted, { capture: true, once: true });
            window.app.workspace.on("file-menu", () => {
                const { menus = "", lifted } = document.body.dataset;
                document.body.dataset.menus = `${menus}${lifted === undefined ? "held" : "lifted"} `;
            });
        });

        await phone.longPress(selector);

        await phone.untilPage("no menu opened", () => document.body.hasAttribute("data-menus"), []);
        const after = await phone.runAsync(async (ms: number) => {
            // eslint-disable-next-line no-restricted-syntax -- nothing signals that iOS shows no menu.
            await new Promise((resolve) => setTimeout(resolve, ms));
            return { menus: document.body.getAttribute("data-menus"), selected: String(window.getSelection()) };
        }, SELECTION_MENU_MS);
        expect(after).toEqual({ menus: "lifted ", selected: "" });
        await test
            .info()
            .attach("the menu", { body: Buffer.from(await phone.wholeScreen(), "base64"), contentType: "image/png" });
    });
