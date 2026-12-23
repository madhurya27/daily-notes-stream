import { test as base, expect } from "@playwright/test";
import { drivesIPad, screenNote, type Orientation } from "./device";
import {
    changesDuring,
    glideEnding,
    glideFaults,
    longestStall,
    neverScrolled,
    type GlideChange,
    type GlideEnding,
    type GlideEvent,
    type Heard,
    type ScrollStop,
} from "./glide";

/**
 * How a glide ended, and what the stream did that can end one (`glideFaults`).
 */
/** The note at the pane's top, by its index, and how far into it the top is. */
type ReaderAt = { note: number; into: number };
/** What the page heard during a flick (`readerAtFlickEnd`). */
type FlickHeard = {
    under: string | null;
    touches: { type: string; target: string | null; x: number; y: number }[];
    scrolls: number;
};
/**
 * How a glide ended, its faults, what changed, and how far the pane moved after
 * the finger lifted: 0 when the stroke never became a glide.
 */
export type Glide = { ending: GlideEnding; faults: string[]; changes: GlideChange[]; movedAfterLift: number };
import { keyboardAfterRun } from "./keyboard";
import { connect, OBSIDIAN } from "./session";
import { closeStreams, resetPluginInPage, restoreInPage, settleStreams } from "../settle";
import { PLUGIN_ID } from "./vault-config";
import { LANE_SLOT, LANE_TEXT, useVault } from "./vault";
import { within } from "./within";

/**
 * Obsidian on an iPhone connected by USB (ADR 0016). The touches are real, sent
 * through WebDriverAgent, so a flick keeps scrolling the way a thumb's does.
 * What the stream did is read from Obsidian's web view.
 */

const STREAM = ".daily-notes-stream-container";

/** What the tests use of the plugin's saved note heights (note-heights.ts). */
type NoteHeights = {
    estimate(layout: string, path: string, floor?: number): number | undefined;
    forget(path: string): void;
    toJSON(): unknown;
    restore(saved: unknown): void;
};

export type { Orientation };
type Layer = "letters" | "numbers";
/**
 * The characters escaped in a key's name in the screen's XML, with `&amp;`
 * last.
 */
const XML_ENTITIES = [
    ["&quot;", '"'],
    ["&apos;", "'"],
    ["&lt;", "<"],
    ["&gt;", ">"],
    ["&amp;", "&"],
] as const;
type Seen = { path: string; kind: string; index: number; text: string; top: number };
/**
 * A point in the web view, in CSS pixels, and the viewport width they are
 * measured against.
 */
const VIEW_HEADER = '.workspace-leaf-content[data-type="daily-notes-stream-view"] .view-header';

/**
 * Defines `window.visibleTop` before each script `run` sends, as `openStream`
 * does on desktop: the top of what shows of the pane, below a phone's floating
 * header (D-249). In each script, because a restart of Obsidian clears it.
 */
const VISIBLE_TOP = `window.visibleTop = (pane) =>
    pane.getBoundingClientRect().top + (parseFloat(getComputedStyle(pane).scrollPaddingTop) || 0);
`;

/**
 * What a reader taps to scroll to the top: the title on an iPhone, the button
 * on an iPad (D-215). `name` goes in a test's name.
 */
export const TO_TOP = drivesIPad(process.env)
    ? { name: "Scroll to top", selector: `${VIEW_HEADER} .view-action[aria-label="Scroll to top"]` }
    : { name: "the title", selector: `${VIEW_HEADER} .view-header-title` };

export type Point = { x: number; y: number; viewport: number };
/**
 * A touch the tests sent: from where to where, in the screen's points, and when
 * (in Unix ms) and for how long.
 */
export type SentTouch = { from: { x: number; y: number }; to: { x: number; y: number }; start: number; ms: number };
/**
 * Where the stream is, as it keeps its place: a note, and how far its top is
 * from the top of what shows of the pane (`window.visibleTop`). Every "pane's
 * top" below means that top: on an iPhone, the pane runs on under the floating
 * header (D-249).
 */
export type Place = { path: string; offset: number };

/**
 * What the screen held as a flick started: the scroll, how far the stream was
 * shifted, each block's height and whether it was rendered, and each Base's
 * height and rows.
 */
export type FlickStart = {
    top: number;
    height: number;
    shift: number;
    blocks: { path: string; height: number; rendered: boolean }[];
    bases: { path: string; top: number; height: number; rows: number }[];
};

/**
 * How far below the pane's top a stroke stays, away from the header above it.
 */
const PANE_EDGE = 20;

/**
 * How long to wait for iOS's keyboard to appear. If it has not appeared by
 * then, a keyboard is attached.
 */
const KEYBOARD_RISE = 5_000;
/** How long `untilPage` waits, as long as Playwright's `expect` does. */
const PAGE_WAIT = 15_000;
/** The longest wait in the page at once, under the driver's script timeout. */
const PAGE_WAIT_STEP = 25_000;

/**
 * How long a failed test waits for its screenshot, and then for the app in
 * front. Each takes about a second.
 */
const FAILURE_CAPTURE_MS = 10_000;

/**
 * XCTest's code for the Right Arrow key. Pressing it in an input types nothing.
 */
const RIGHT_ARROW = "\uF703";

/**
 * How far `placeAt` looks: past the first two batches of the test notes, about
 * 20 screens each.
 */
const SCREENS = 60;

/**
 * A note's parts as the reader sees them: its title, property rows, Markdown
 * blocks and mentions. A part is identified by its position among parts of the
 * same kind, so adding a property, or a hidden run's spacer, does not change
 * the position of parts of other kinds.
 */
const TEXT_KINDS = [
    ".daily-note-title",
    ".metadata-property",
    // Not a Base: it renders its rows again as it scrolls, and its changed text
    // would look like a blank.
    ".daily-note-content > :not(.daily-note-far-run, .daily-note-base)",
    ".daily-note-mention",
];

/**
 * The `.daily-note-block` selector that `target` starts with, if any: up to the
 * first space outside brackets.
 */
function blockOf(target: string): string | undefined {
    if (!target.startsWith(".daily-note-block")) return undefined;
    let nesting = 0;
    for (const [i, c] of [...target].entries()) {
        if (c === "(" || c === "[") nesting++;
        else if (c === ")" || c === "]") nesting--;
        else if (c === " " && nesting === 0) return target.slice(0, i);
    }
    return undefined;
}

/**
 * Obsidian's sanitizer gives each embedded frame `allow-presentation`, a flag
 * iOS's WebKit does not know. Obsidian's own reading view logs this too, with
 * the stream closed.
 */
const OBSIDIANS_SANDBOX_NOTICE =
    "Error while parsing the 'sandbox' attribute: 'allow-presentation' is an invalid sandbox flag.";

export class Phone {
    /**
     * WebDriverAgent takes up to half a second to answer, more while scrolling.
     * It only changes when the screen turns.
     */
    private screen: { width: number; height: number } | undefined;
    /**
     * Where the stream's pane starts on the screen. It only changes when the
     * screen turns.
     */
    private pane: number | undefined;
    /**
     * Each touch sent since `logTouches`, or null if touches are not being
     * kept.
     */
    private sent: SentTouch[] | null = null;
    /** Where the last stroke put the finger down, in the screen's points. */
    private strokeStart = { x: 0, y: 0 };
    /**
     * Where the keyboard's keys are, for each layout. It only changes when the
     * screen turns.
     */
    private readonly keyboards = new Map<Layer, Map<string, { x: number; y: number }>>();
    /** How many events `listenFor` has listened for, to name each. */
    private listens = 0;

    constructor(private readonly driver: WebdriverIO.Browser) {}

    /**
     * Starts keeping each touch sent, for `sentTouches`. A recording draws
     * them.
     */
    logTouches(): void {
        this.sent = [];
    }

    sentTouches(): SentTouch[] {
        return this.sent ?? [];
    }

    /** The screen's size in points, the unit touches are measured in. */
    screenSize(): Promise<{ width: number; height: number }> {
        return this.windowSize();
    }

    /**
     * Sends `actions`, and logs `touches` if they are being kept. Each touch
     * starts `after` ms into a gesture `length` ms long, which ended when the
     * command returned.
     */
    private async perform(
        actions: Parameters<WebdriverIO.Browser["performActions"]>[0],
        length: number,
        touches: (Omit<SentTouch, "start"> & { after: number })[]
    ): Promise<void> {
        await this.driver.performActions(actions);
        const end = Date.now();
        this.sent?.push(...touches.map(({ after, ...touch }) => ({ ...touch, start: end - length + after })));
    }

    /**
     * Runs `fn` in Obsidian's web view. Like Playwright's `evaluate`, `fn`
     * cannot use variables from outside it.
     */
    async run<R, A extends unknown[]>(fn: (...args: A) => R, ...args: A): Promise<R> {
        await this.inWebView();
        return (await this.driver.execute(`${VISIBLE_TOP}return (${fn.toString()})(...arguments)`, ...args)) as R;
    }

    /**
     * Waits until `fn`, run in Obsidian's web view, returns true. It runs again
     * on each change to the page and each input event, never on a timer, and
     * fails, naming `what`, if it is not true within `timeout` ms. Waits in
     * steps shorter than the driver's script timeout.
     */
    async untilPage<A extends unknown[]>(
        what: string,
        fn: (...args: A) => unknown,
        args: A,
        timeout = PAGE_WAIT
    ): Promise<void> {
        for (let left = timeout; left > 0; left -= PAGE_WAIT_STEP)
            if (await this.untilPageWithin(fn, args, Math.min(left, PAGE_WAIT_STEP))) return;
        throw new Error(`On the phone, ${what} within ${timeout} ms.`);
    }

    /** One step of `untilPage`: whether `fn` came true within `timeout` ms. */
    private async untilPageWithin<A extends unknown[]>(
        fn: (...args: A) => unknown,
        args: A,
        timeout: number
    ): Promise<boolean> {
        await this.inWebView();
        const script = `${VISIBLE_TOP}const done = arguments[arguments.length - 1];
            const check = () => { try { return !!(${fn.toString()})(...arguments[0]); } catch { return false; } };
            if (check()) return done(true);
            const observer = new MutationObserver(() => check() && stop(true));
            const onInput = () => check() && stop(true);
            const deadline = setTimeout(() => stop(false), arguments[1]);
            function stop(met) {
                observer.disconnect();
                document.removeEventListener("input", onInput, true);
                clearTimeout(deadline);
                done(met);
            }
            observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
            document.addEventListener("input", onInput, true);`;
        return (await this.driver.executeAsyncScript(script, [args, timeout])) as boolean;
    }

    /**
     * Waits until Obsidian has indexed every note and resolved their links, for
     * at most `timeout` ms.
     */
    async untilIndexed(timeout = PAGE_WAIT): Promise<void> {
        const mark = "data-indexed";
        await this.run(
            (mark: string) =>
                (window.app.metadataCache as unknown as { onCleanCache(callback: () => void): void }).onCleanCache(() =>
                    document.body.setAttribute(mark, "")
                ),
            mark
        );
        await this.untilHeard(mark, "Obsidian did not finish indexing", timeout);
    }

    /** Waits until an element matches `selector`. */
    untilShown(selector: string, what = `nothing matched ${selector}`, timeout = PAGE_WAIT): Promise<void> {
        return this.untilPage(what, (sel: string) => !!document.querySelector(sel), [selector], timeout);
    }

    /** Waits until no element matches `selector`. */
    untilGone(selector: string, what = `${selector} stayed`): Promise<void> {
        return this.untilPage(what, (sel: string) => !document.querySelector(sel), [selector]);
    }

    /** `run` for a function that finishes later. */
    async runAsync<R, A extends unknown[]>(fn: (...args: A) => Promise<R>, ...args: A): Promise<R> {
        await this.inWebView();
        // A rejection must also call back, or the driver waits until its script
        // timeout. Not as `error`, because WebdriverIO uses that key itself.
        const script = `${VISIBLE_TOP}const done = arguments[arguments.length - 1];
            (${fn.toString()})(...arguments[0]).then((value) => done({ value }), (e) => done({ failure: String(e) }));`;
        const { value, failure } = (await this.driver.executeAsyncScript(script, [args])) as {
            value: R;
            failure?: string;
        };
        if (failure !== undefined) throw new Error(`On the phone: ${failure}\nin: ${fn.toString().slice(0, 200)}`);
        return value;
    }

    /** Opens `url` as a tapped link would, in whatever app handles it. */
    async openUrl(url: string): Promise<void> {
        await this.native();
        await this.driver.execute("mobile: deepLink", { url, bundleId: OBSIDIAN });
    }

    /**
     * The bundle id of the app in front. It changes once a tap leaves Obsidian.
     */
    async frontApp(): Promise<string> {
        await this.native();
        return ((await this.driver.execute("mobile: activeAppInfo")) as { bundleId: string }).bundleId;
    }

    /**
     * Whether iOS shows its on-screen keyboard. With a hardware keyboard
     * attached, iOS sometimes says its keyboard is shown when it is not.
     */
    async keyboardShown(): Promise<boolean> {
        await this.native();
        if (!(await this.driver.isKeyboardShown())) return false;
        return (await this.keyboardY()) < (await this.windowSize()).height;
    }

    /** The top of iOS's on-screen keyboard, in the page's CSS pixels. */
    async keyboardTop(): Promise<number> {
        const y = await this.keyboardY();
        const viewport = await this.run(() => window.innerWidth);
        return y * (viewport / (await this.windowSize()).width);
    }

    /** The top of iOS's on-screen keyboard, in the screen's points. */
    private async keyboardY(): Promise<number> {
        await this.native();
        const { y } = await this.driver.$("-ios class chain:**/XCUIElementTypeKeyboard").getLocation();
        return y;
    }

    /**
     * Waits for iOS's on-screen keyboard to appear. When a keyboard is attached
     * to an iPad, iOS hides its own. Pressing one key through XCTest makes iOS
     * show it again, and it stays shown until the keyboard is detached and
     * attached again. So if the keyboard has not appeared, this presses Right
     * Arrow on an iPad. The page hears `keyboardDidShow` for iOS's shortcut bar
     * too, which shows alone while a keyboard is attached, so what iOS shows is
     * checked after it.
     */
    async raiseKeyboard(): Promise<void> {
        // Listened for first, so a keyboard rising meanwhile is not missed.
        const rising = await this.listenFor("keyboardDidShow");
        if (await this.keyboardShown()) return;
        const rose = await this.untilHeard(rising, "", KEYBOARD_RISE).then(
            () => true,
            () => false
        );
        if (rose && (await this.keyboardShown())) return;
        if (!drivesIPad(process.env)) throw new Error("iOS's keyboard did not rise");
        const pressed = await this.listenFor("keyboardDidShow");
        await this.driver.execute("mobile: keys", { keys: [RIGHT_ARROW] });
        await this.untilHeard(pressed, "iOS's keyboard did not rise");
        if (!(await this.keyboardShown())) throw new Error("iOS showed only its shortcut bar, not its keyboard");
    }

    /**
     * Starts listening for `event` on the page's window, such as Capacitor's
     * `keyboardDidShow`, which it fires as iOS's keyboard finishes moving. The
     * event marks the body, a change to the page that `untilPage` sees.
     * Returns the mark for `untilHeard`.
     */
    async listenFor(event: string): Promise<string> {
        const mark = `data-heard-${++this.listens}`;
        await this.run(
            (event: string, mark: string) =>
                window.addEventListener(event, () => document.body.setAttribute(mark, ""), { once: true }),
            event,
            mark
        );
        return mark;
    }

    /**
     * Waits until the event `listenFor` marked has come, and fails naming
     * `what` if it has not within `timeout` ms.
     */
    async untilHeard(mark: string, what: string, timeout = PAGE_WAIT): Promise<void> {
        try {
            await this.untilPage(what, (mark: string) => document.body.hasAttribute(mark), [mark], timeout);
        } finally {
            await this.run((mark: string) => document.body.removeAttribute(mark), mark);
        }
    }

    /**
     * Types `text` on iOS's on-screen keyboard, tapping each key; a newline is
     * Return. Shift is never pressed, so a letter gets the case iOS gives it,
     * as it would for a reader. `burst` keys are sent in one gesture. One
     * gesture presses its keys about 30 ms apart, and each gesture takes a
     * round trip of 0.5 to 1 s, so 2 types in pairs, at about a reader's
     * speed. Each key is held for 30 ms: held until the next key is pressed,
     * iOS types extra letters.
     */
    async type(text: string, burst = Infinity): Promise<void> {
        await this.native();
        let layer = await this.keyboardLayer();
        let taps: { x: number; y: number }[] = [];
        const flush = async () => {
            for (let from = 0; from < taps.length; from += burst) await this.pressAll(taps.slice(from, from + burst));
            taps = [];
        };
        const keysOf = async (l: Layer) => {
            // A layout not yet read is read from the screen, so it must be
            // showing.
            if (!this.keyboards.has(l)) {
                await flush();
                // iOS's keyboard is outside the page, and XCTest tells of no
                // change to it.
                // eslint-disable-next-line no-restricted-syntax -- see above.
                await expect.poll(() => this.keyboardLayer()).toBe(l);
            }
            return this.keysOf(l);
        };
        for (const char of text) {
            const name = char === "\n" ? "return" : char === " " ? "space" : char.toLowerCase();
            let keys = await keysOf(layer);
            if (!keys.has(name)) {
                const other = keys.get("more");
                if (!other) throw new Error(`No key for ${JSON.stringify(char)} among ${[...keys.keys()].join(" ")}`);
                taps.push(other);
                // On its own: a key pressed while this one is still held goes
                // to the old layout.
                await flush();
                layer = layer === "letters" ? "numbers" : "letters";
                keys = await keysOf(layer);
            }
            const key = keys.get(name);
            if (!key) throw new Error(`No ${JSON.stringify(char)} key on iOS's keyboard.`);
            taps.push(key);
            // Either one can switch iOS from its digits back to its letters.
            if (layer === "numbers" && (char === " " || char === "\n")) {
                await flush();
                layer = await this.keyboardLayer();
            }
        }
        await flush();
    }

    /** Which layout the keyboard shows: letters, or digits and punctuation. */
    private async keyboardLayer(): Promise<Layer> {
        const q = await this.driver.$('-ios predicate string:type == "XCUIElementTypeKey" AND name ==[c] "q"');
        return (await q.isExisting()) ? "letters" : "numbers";
    }

    /**
     * Where each key of a layout is, by name, with letters in lower case. Read
     * once, from one copy of the screen's XML.
     */
    private async keysOf(layer: Layer): Promise<Map<string, { x: number; y: number }>> {
        const known = this.keyboards.get(layer);
        if (known) return known;
        const source = await this.driver.getPageSource();
        const keyboard = source.slice(
            source.indexOf("<XCUIElementTypeKeyboard"),
            source.indexOf("</XCUIElementTypeKeyboard>")
        );
        const keys = new Map<string, { x: number; y: number }>();
        for (const [, attributes] of keyboard.matchAll(/<XCUIElementType(?:Key|Button) ([^>]*)>/g)) {
            const attribute = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attributes!)?.[1];
            const name = attribute("name");
            if (!name || name.startsWith("Padding")) continue;
            const [x, y, width, height] = ["x", "y", "width", "height"].map((a) => Number(attribute(a)));
            keys.set(XML_ENTITIES.reduce((n, [entity, char]) => n.replaceAll(entity, char), name).toLowerCase(), {
                x: x! + width! / 2,
                y: y! + height! / 2,
            });
        }
        this.keyboards.set(layer, keys);
        return keys;
    }

    /**
     * Goes to the Home Screen for `seconds`, then back to Obsidian, as a reader
     * switching apps would.
     */
    async background(seconds: number): Promise<void> {
        await this.native();
        await this.driver.execute("mobile: backgroundApp", { seconds });
    }

    /**
     * Quits Obsidian and opens it again, as if from its icon. Returns once its
     * tabs are back: plugins load before then, and a stream opened in between
     * can fail.
     */
    async relaunch(): Promise<void> {
        await this.native();
        await this.driver.execute("mobile: terminateApp", { bundleId: OBSIDIAN });
        await this.driver.execute("mobile: activateApp", { bundleId: OBSIDIAN });
        // eslint-disable-next-line no-restricted-syntax -- Obsidian is starting again, with no page to listen in yet; once per relaunch.
        await expect
            .poll(() => this.run(() => window.app?.workspace?.layoutReady === true).catch(() => false), {
                timeout: 30_000,
            })
            .toBe(true);
    }

    /**
     * The path of the daily note `days` before today, as the test vault names
     * it.
     */
    journalPath(days: number): Promise<string> {
        return this.run(
            (days: number) => `Journal/${new Date(Date.now() - days * 86_400_000).toLocaleDateString("en-CA")}.md`,
            days
        );
    }

    /**
     * Writes `text` to the note at `path`, and waits until it is indexed.
     * Returns what it held before, or null if it was new.
     */
    writeNote(path: string, text: string): Promise<string | null> {
        return this.runAsync(
            async (path: string, text: string) => {
                const { vault, metadataCache } = window.app;
                const file = vault.getFileByPath(path);
                const original: string | null = file ? await vault.read(file) : null;
                await new Promise<void>((indexed) => {
                    const ref = metadataCache.on("changed", (changed: { path: string }) => {
                        if (changed.path !== path) return;
                        metadataCache.offref(ref);
                        indexed();
                    });
                    void (file ? vault.modify(file, text) : vault.create(path, text));
                });
                return original;
            },
            path,
            text
        );
    }

    /** Puts back what `writeNote` returned: the note's old text, or no note. */
    async restoreNote(path: string, original: string | null): Promise<void> {
        await this.runAsync(restoreInPage, { path, before: original });
    }

    /**
     * Closes the stream and forgets every note's measured height, so a stream
     * opened next uses estimates.
     */
    async forgetHeights(): Promise<void> {
        await this.run(() => {
            window.app.workspace.detachLeavesOfType("daily-notes-stream-view");
            window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes.restore(null);
        });
    }

    /**
     * Forgets the heights of the notes newer than `date` (`YYYY-MM-DD`), and
     * estimates each one at 100 px, until `restoreHeights`. Run it before the
     * stream opens, which gives each empty note its height. When an estimate
     * is too short, every note grows as it is rendered, which is the case that
     * used to jump. The plugin's own estimate is set, so the stream keeps it
     * (ADR 0014).
     */
    async estimateShortAbove(date: string): Promise<void> {
        await this.run((after: string) => {
            const notes: NoteHeights = window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes;
            (window as unknown as { savedHeights: unknown }).savedHeights = notes.toJSON();
            const short = new Set(
                (window.app.vault.getMarkdownFiles() as { path: string; basename: string }[])
                    .filter(({ basename }) => /^\d{4}-\d{2}-\d{2}$/.test(basename) && basename > after)
                    .map(({ path }) => path)
            );
            for (const path of short) notes.forget(path);
            const estimate = notes.estimate.bind(notes);
            notes.estimate = (layout, path, floor) => (short.has(path) ? 100 : estimate(layout, path, floor));
        }, date);
    }

    /** Undoes `estimateShortAbove`, for the tests after it. */
    async restoreHeights(): Promise<void> {
        await this.run(() => {
            const notes: NoteHeights = window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes;
            delete (notes as Partial<NoteHeights>).estimate;
            notes.restore((window as unknown as { savedHeights: unknown }).savedHeights);
        });
    }

    /**
     * Opens the stream again, at its top, and waits until it is still. It is
     * opened again, not scrolled to the top, because setting the scroll to the
     * top leaves the anchor keeping a place from further down (D-142).
     */
    async openStream(): Promise<void> {
        await this.reopen();
        await this.rest();
    }

    /** Opens the stream again, and returns once it shows a note. */
    private async reopen(): Promise<void> {
        await this.run(() => {
            // Pulling past the top, which a flick up the stream can end in,
            // opens Obsidian's command palette.
            for (const modal of document.querySelectorAll<HTMLElement>(".modal-container .modal-bg")) modal.click();
            window.app.workspace.detachLeavesOfType("daily-notes-stream-view");
        });
        // If opened in the same task as the close, it never rendered. What Open
        // stream does, awaited: it resolves once the stream is shown.
        await this.runAsync(async () => {
            await window.app.plugins.plugins["daily-notes-stream"].activateView();
        });
        await this.untilShown(`${STREAM} .daily-note-block`);
    }

    /**
     * Opens the stream again with nothing measured, so it starts the same in
     * every run, whatever the tests before it left in the plugin's memory.
     */
    async openStreamFresh(): Promise<void> {
        await this.run(() => window.app.plugins.plugins["daily-notes-stream"].layoutMemory.forgetAll());
        await this.openStream();
    }

    /**
     * Writes `markdown` into a lane day, its slot unless `day` says otherwise,
     * or its plain text back, and waits until Obsidian has read it: the stream
     * renders from the metadata cache.
     */
    async fillSlot(markdown: string = LANE_TEXT, day: string = LANE_SLOT): Promise<void> {
        await this.runAsync(
            async (path: string, text: string) => {
                const { vault, metadataCache } = window.app;
                const file = vault.getFileByPath(path)!;
                if ((await vault.read(file)) === text) return;
                const read = new Promise<void>((resolve) => {
                    const ref = metadataCache.on("changed", (changed: { path: string }) => {
                        if (changed.path !== path) return;
                        metadataCache.offref(ref);
                        resolve();
                    });
                });
                await vault.modify(file, text);
                await read;
            },
            day,
            `${markdown}\n`
        );
    }

    /**
     * Puts the stream where every glide test starts: nothing measured, opened
     * again, and `depth` px into `target` in the lane's slot, found without
     * scrolling through the notes on the way.
     */
    async startInLane(target = "", depth = 300): Promise<void> {
        await this.run(() => window.app.plugins.plugins["daily-notes-stream"].layoutMemory.forgetAll());
        // Not still yet: the jump waits behind the opening in the stream's
        // queue, and rests once there.
        await this.reopen();
        await this.jumpTo(LANE_SLOT.slice("Journal/".length, -".md".length));
        await this.placeAt(`.daily-note-block[data-source-path="${LANE_SLOT}"] ${target}`.trim(), depth);
    }

    /**
     * The pane's height, and how far the lane's slot is from the note below it,
     * once rendered.
     */
    laneSizes(): Promise<{ screen: number; note: number }> {
        return this.run(
            (s: string, slot: string) => {
                const stream = document.querySelector(s)!;
                const blocks = [...stream.querySelectorAll<HTMLElement>(".daily-note-block")];
                const at = blocks.findIndex((block) => block.dataset.sourcePath === slot);
                const top = (i: number) => blocks[i]!.getBoundingClientRect().top;
                return { screen: stream.parentElement!.clientHeight, note: top(at + 1) - top(at) };
            },
            STREAM,
            LANE_SLOT
        );
    }

    /**
     * Jumps, as the jump list would, to the newest note on or before `date`
     * (`YYYY-MM-DD`), and waits until it is still.
     */
    async jumpTo(date: string): Promise<void> {
        await this.runAsync(
            (d: string) =>
                window.app.workspace
                    .getLeavesOfType("daily-notes-stream-view")[0]
                    .view.stream.jumpToDate(window.moment(d, "YYYY-MM-DD")),
            date
        );
        await this.rest();
    }

    /**
     * Starts following the text at or just below `at` on every frame, as the
     * reader's eye would: the pane's middle, or its top, which is what the
     * scroll anchor holds. `stopFollowing` reports what it saw. The text is
     * found by its position in its note, as `topOf` finds it, because a note
     * may be re-rendered under the reader. When the text leaves the screen,
     * the eye moves to the text then at `at`. A blank where the text was on
     * screen counts as a drift of NaN. It also reads the text when the page
     * gets a scroll event, before the stream reacts to it: iOS keeps scrolling
     * without events, and reading only once a frame mixed that step and the
     * stream's reaction into one.
     *
     * A Base on screen above the text that changes size moves it, by as much
     * as the Base changed: Bases draws a table's rows as it comes on screen.
     * That is no drift. A scroll the anchor set that iOS then undoes is: the
     * text moved with nothing to explain it (D-207).
     */
    async followReader({ at = "middle" }: { at?: "middle" | "top" } = {}): Promise<void> {
        await this.run(
            (s: string, kinds: string[], at: string) => {
                const blocks = kinds.join(", ");
                const stream = document.querySelector<HTMLElement>(s)!;
                const pane = stream.parentElement!;
                // What shows of the pane, below a phone's floating header,
                // where the anchor holds the reader's place (D-249).
                const { bottom } = pane.getBoundingClientRect();
                const box = { top: window.visibleTop(pane), bottom };
                const line = at === "top" ? box.top : (box.top + box.bottom) / 2;
                /**
                 * Inside its note's box: a pinned note clips what has grown
                 * past its height until it re-pins (ADR 0013).
                 */
                const inNote = (el: Element) => {
                    const { top, bottom } = el.getBoundingClientRect();
                    const note = el.closest(".daily-note-block")?.getBoundingClientRect() ?? box;
                    return bottom > note.top && top < note.bottom;
                };
                const onScreen = (el: Element) => {
                    const { top, bottom } = el.getBoundingClientRect();
                    return inNote(el) && bottom > box.top && top < box.bottom;
                };
                // A scroll that the text on screen does not follow was not made
                // by the reader: the anchor moving its shift into the scroll
                // (ScrollAnchor), or a jump nobody has explained yet.
                let unseen = 0;
                let lastScroll = pane.scrollTop;
                /** The scroll's last step, as the page heard it. */
                let glide = 0;
                /**
                 * How fast that step went, in px per ms, and when the scroll
                 * last moved.
                 */
                let glideSpeed = 0;
                let movedAt = performance.now();
                /**
                 * Set by the stream, not by scrolling: the text stayed still,
                 * or setting the scroll against the scrolling moved it on by
                 * one step at most, as stopping does, because iOS has already
                 * drawn that step (`ScrollAnchor.stopGlide`).
                 */
                const written = (step: number, moved: number) =>
                    Math.abs(moved) <= 1 ||
                    (Math.sign(step) === -Math.sign(glide) &&
                        Math.sign(moved) === -Math.sign(glide) &&
                        Math.abs(moved) <= Math.abs(glide) + 1);
                const scrolled = () => pane.scrollTop - unseen;
                /** What the anchor last handed over under a finger and when. */
                let handover = { amount: 0, at: 0 };
                /**
                 * iOS shows a scroll set under a finger for a frame, then
                 * undoes it (D-204). A finger does not take a step back by just
                 * what was handed over, give or take its own moves, when that
                 * is over twice its last step. Its moves are twice its last
                 * step, or twice what it covers at that step's speed since the
                 * scroll last moved: the written scroll stands still for ~30
                 * ms before iOS undoes it, while the finger goes on (D-207).
                 */
                const undoesHandover = (step: number, now: number) =>
                    now - handover.at < 100 &&
                    handover.amount !== 0 &&
                    Math.abs(handover.amount) > 2 * Math.abs(glide) &&
                    Math.abs(step + handover.amount) <= 2 * Math.max(Math.abs(glide), glideSpeed * (now - movedAt)) + 2;
                // Below the screen too: a Base may fill it below the line.
                const pick = () => {
                    const at = [...pane.querySelectorAll(blocks)].find(
                        (el) => el.getBoundingClientRect().bottom > line && inNote(el)
                    );
                    if (!at) return null;
                    const note = at.closest<HTMLElement>(".daily-note-block")!;
                    const kind = kinds.find((k) => at.matches(k))!;
                    return {
                        path: CSS.escape(note.dataset.sourcePath!),
                        kind,
                        index: [...note.querySelectorAll(kind)].indexOf(at),
                        text: at.textContent,
                        start: at.getBoundingClientRect().top,
                        last: at.getBoundingClientRect().top,
                        from: scrolled(),
                        /** How far Bases on screen above it pushed it. */
                        pushed: 0,
                    };
                };
                /**
                 * How far the anchor shifted the stream to keep the pane's top
                 * the same fraction of the way down a Base (D-205), since the
                 * last read.
                 */
                let keptInBase = 0;
                /**
                 * Each Base as last read, on screen or not: a glide can bring
                 * one on screen in the read that it grows.
                 */
                const lastRead = new Map<Element, { bottom: number; height: number; scrolled: number }>();
                const remember = (el: Element) => {
                    const { bottom, height } = el.getBoundingClientRect();
                    lastRead.set(el, { bottom, height, scrolled: scrolled() });
                };
                // From the start: a Base may change before the first read.
                pane.querySelectorAll(".daily-note-base").forEach(remember);
                /**
                 * Adds to `pushed` how far each Base above the text, with its
                 * end on screen, moved apart from the scroll since the last
                 * read, as far as it grew. A jump moves the Base too, but does
                 * not grow it, and neither does a Base further up.
                 */
                const pushedBy = (current: NonNullable<typeof eye>, top: number) => {
                    for (const el of pane.querySelectorAll(".daily-note-base")) {
                        const { bottom, height } = el.getBoundingClientRect();
                        const before = lastRead.get(el);
                        if (before && bottom > box.top && bottom <= top) {
                            const moved = bottom - before.bottom + (scrolled() - before.scrolled) + keptInBase;
                            const grew = height - before.height;
                            current.pushed += Math.min(Math.max(moved, Math.min(grew, 0)), Math.max(grew, 0));
                        }
                        remember(el);
                    }
                };
                // What the anchor moved from its shift into the scroll. Heard,
                // not read from the shift: a note above can grow before the
                // next read, so a read may never see the shift at 0, and a size
                // change above can take the shift to 0 with nothing written.
                let handedOver = 0;
                let handedUnderFinger = false;
                const anchor =
                    window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.stream.window.anchor;
                const settle = anchor.settle as () => void;
                if (!settle) throw new Error("ScrollAnchor has no settle to follow.");
                anchor.settle = function (this: unknown) {
                    const before = pane.scrollTop;
                    const touched = anchor.touching as boolean;
                    settle.call(this);
                    handedOver += pane.scrollTop - before;
                    handedUnderFinger = touched;
                };
                const stopGlide = anchor.stopGlide as (scrollTop: number) => void;
                if (!stopGlide) throw new Error("ScrollAnchor has no stopGlide to follow.");
                // Not how far the scroll moved: that includes the scroll's last
                // step, which `written` allows for.
                anchor.stopGlide = function (this: unknown, scrollTop: number) {
                    handedOver += anchor.owed as number;
                    stopGlide.call(this, scrollTop);
                };
                // What it reports beyond how far the Base's top moved.
                const movedSince = anchor.movedSince as (point: { el: Element; top: number }, moved: number) => number;
                if (!movedSince) throw new Error("ScrollAnchor has no movedSince to follow.");
                anchor.movedSince = function (this: unknown, point: { el: Element; top: number }, moved: number) {
                    const owed = movedSince.call(this, point, moved);
                    const plain = point.el.getBoundingClientRect().top - box.top + moved - point.top;
                    keptInBase += owed - plain;
                    return owed;
                };
                const stopHearingAnchor = () => {
                    delete anchor.settle;
                    delete anchor.stopGlide;
                    delete anchor.movedSince;
                };
                /** The part as it is now, which may not be the one picked. */
                const partOf = ({ path, kind, index }: NonNullable<typeof eye>) =>
                    pane.querySelector(`.daily-note-block[data-source-path="${path}"]`)?.querySelectorAll(kind)[index];
                let eye = pick();
                if (!eye) throw new Error(`No text at or below the pane's ${at}.`);
                const unloaded = () => pane.querySelectorAll(".daily-note-block.is-unloaded").length;
                const follow = {
                    drifts: [] as number[],
                    moves: [] as number[],
                    unloaded: unloaded(),
                    rendered: 0,
                    on: true,
                    text: () => partOf(eye!),
                    heard: new AbortController(),
                    stopHearingAnchor,
                    /** How many reads it made before it lost its text. */
                    lostAfter: null as number | null,
                };
                (window as unknown as { streamReader: typeof follow }).streamReader = follow;
                /** Picks the text then at the line, noting if there is none. */
                const repick = () => {
                    eye = pick();
                    if (!eye) follow.lostAfter = follow.drifts.length;
                };
                /**
                 * Reads where the text is. Returns false once there is no text
                 * to follow.
                 */
                const read = (): boolean => {
                    if (!follow.on || !eye) return false;
                    const scroll = pane.scrollTop;
                    // In a glide it carries on, a step of the scroll is in the
                    // same read as what the anchor handed over.
                    const settled = handedOver;
                    handedOver = 0;
                    unseen += settled;
                    let step = scroll - lastScroll - settled;
                    lastScroll = scroll;
                    const now = performance.now();
                    if (settled !== 0) handover = { amount: handedUnderFinger ? settled : 0, at: now };
                    else if (undoesHandover(step, now)) {
                        unseen -= handover.amount;
                        handover = { amount: 0, at: 0 };
                        step = 0;
                    }
                    follow.rendered = Math.max(follow.rendered, follow.unloaded - unloaded());
                    const block = pane.querySelector(`.daily-note-block[data-source-path="${eye.path}"]`);
                    const at = partOf(eye);
                    // Its note is no longer drawn. Hidden text measures at the
                    // window's top, which is no move of the text.
                    if (at && at.getClientRects().length === 0) {
                        repick();
                        return true;
                    }
                    // Another part is in its place: its note is being drawn
                    // again, and has not reached it yet.
                    const text = at?.textContent === eye.text ? at : null;
                    if (!text) {
                        // Its note is on screen without it: a blank where the
                        // reader was, until it is back.
                        if (block && onScreen(block)) follow.drifts.push(NaN);
                        else repick();
                        return true;
                    }
                    // Where the text is, compared with where the scroll alone
                    // would put it.
                    const top = text.getBoundingClientRect().top;
                    const moved = top - eye.last;
                    eye.last = top;
                    if (Math.abs(step) > 1 && written(step, moved)) unseen += step + moved;
                    else if (Math.abs(step) > 1) {
                        glide = step;
                        glideSpeed = Math.abs(step) / Math.max(now - movedAt, 1);
                    }
                    if (Math.abs(step) > 1) movedAt = now;
                    pushedBy(eye, top);
                    eye.pushed -= keptInBase;
                    keptInBase = 0;
                    follow.drifts.push(Math.round(top - eye.start - eye.pushed - (eye.from - scrolled())));
                    // Where the text is on screen, as a reader who is not
                    // scrolling sees it.
                    follow.moves.push(Math.round(top - eye.start));
                    if (!onScreen(text)) repick();
                    return true;
                };
                const frame = () => read() && requestAnimationFrame(frame);
                requestAnimationFrame(frame);
                // Captured on the document, so it runs before the pane's own
                // listeners, including the stream's.
                document.addEventListener("scroll", (event) => event.target === pane && read(), {
                    capture: true,
                    signal: follow.heard.signal,
                });
            },
            STREAM,
            TEXT_KINDS,
            at
        );
    }

    /**
     * Each read since `followReader`: how far the text moved apart from the
     * scroll (`drifts`, while scrolling), and on screen (`moves`, for a reader
     * who is not scrolling), and how many notes were rendered. Fails if the
     * reader lost its text, so a test cannot pass on part of a glide.
     */
    async stopFollowing(): Promise<{ drifts: number[]; moves: number[]; rendered: number }> {
        const seen = await this.run(() => {
            const follow = (
                window as unknown as {
                    streamReader: {
                        drifts: number[];
                        moves: number[];
                        rendered: number;
                        on: boolean;
                        heard: AbortController;
                        stopHearingAnchor: () => void;
                        lostAfter: number | null;
                    };
                }
            ).streamReader;
            follow.on = false;
            follow.heard.abort();
            follow.stopHearingAnchor();
            const { drifts, moves, rendered, lostAfter } = follow;
            return { drifts, moves, rendered, lostAfter };
        });
        if (seen.lostAfter !== null)
            throw new Error(
                `The reader lost its text after ${seen.lostAfter} reads: nothing to follow at or below its line.`
            );
        return { drifts: seen.drifts, moves: seen.moves, rendered: seen.rendered };
    }

    /**
     * Starts watching each rendered note's height, at the end of each task and
     * on each frame. `stopWatchingPins` reports any change made without the
     * height being re-pinned or the note being unloaded (ADR 0013). Also counts
     * the notes seen rendered.
     */
    async watchPins(): Promise<void> {
        await this.run((s: string) => {
            const pane = document.querySelector(s)!.parentElement!;
            /**
             * What only re-pinning or unloading the note changes.
             */
            const state = (block: HTMLElement) =>
                [
                    block.style.getPropertyValue("--daily-note-pinned-height"),
                    block.classList.contains("is-pinned"),
                    block.classList.contains("is-unloaded"),
                ].join();
            const seen = new Map<HTMLElement, { state: string; height: number }>();
            const rendered = new Set<string>();
            const watch = {
                unpinned: [] as string[],
                rendered: [] as string[],
                on: true,
                tasks: null as MutationObserver | null,
            };
            (window as unknown as { streamPins: typeof watch }).streamPins = watch;
            const check = () => {
                for (const block of pane.querySelectorAll<HTMLElement>(".daily-note-block")) {
                    const now = { state: state(block), height: block.getBoundingClientRect().height };
                    const was = seen.get(block);
                    seen.set(block, now);
                    if (block.classList.contains("is-unloaded")) continue;
                    rendered.add(block.dataset.sourcePath!);
                    if (was && now.state === was.state && Math.abs(now.height - was.height) > 0.5)
                        watch.unpinned.push(`${block.dataset.sourcePath}: ${was.height} → ${now.height}`);
                }
                watch.rendered = [...rendered];
            };
            watch.tasks = new MutationObserver(check);
            watch.tasks.observe(pane, { subtree: true, childList: true, attributes: true, characterData: true });
            const frame = () => {
                if (!watch.on) return;
                check();
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        }, STREAM);
    }

    /**
     * Since `watchPins`: each height change made without re-pinning, and
     * which notes were rendered.
     */
    stopWatchingPins(): Promise<{ unpinned: string[]; rendered: string[] }> {
        return this.run(() => {
            const watch = (
                window as unknown as {
                    streamPins: { unpinned: string[]; rendered: string[]; on: boolean; tasks: MutationObserver };
                }
            ).streamPins;
            watch.on = false;
            watch.tasks.disconnect();
            return { unpinned: watch.unpinned, rendered: watch.rendered };
        });
    }

    /**
     * The stream's place: the first note that is at least partly in the pane.
     */
    place(): Promise<Place> {
        return this.run((s: string) => {
            const pane = document.querySelector(s)!.parentElement!;
            const paneTop = window.visibleTop(pane);
            const first = [...pane.querySelectorAll<HTMLElement>(".daily-note-block")].find(
                (block) => block.getBoundingClientRect().bottom > paneTop
            )!;
            return { path: first.dataset.sourcePath!, offset: Math.round(first.getBoundingClientRect().top - paneTop) };
        }, STREAM);
    }

    /**
     * Starts recording each place the stream shows, frame by frame, as `place`
     * reads it, even before a stream is open. `places` reports them. Starts
     * `now`, or when Obsidian comes back from the background, because a stream
     * that is not moving would be done before it left.
     */
    async followPlaces(from: "now" | "return" = "now"): Promise<void> {
        await this.run(
            (s: string, start: "now" | "return") => {
                const place = () => {
                    const pane = document.querySelector(s)?.parentElement;
                    if (!pane) return undefined;
                    const paneTop = window.visibleTop(pane);
                    const first = [...pane.querySelectorAll<HTMLElement>(".daily-note-block")].find(
                        (block) => block.getBoundingClientRect().bottom > paneTop
                    );
                    return (
                        first &&
                        `${first.dataset.sourcePath}\n${Math.round(first.getBoundingClientRect().top - paneTop)}`
                    );
                };
                const seen: string[] = [];
                const returned = new Promise<void>((resolve) => {
                    const back = () =>
                        document.hidden || resolve(document.removeEventListener("visibilitychange", back));
                    document.addEventListener("visibilitychange", back);
                });
                (window as unknown as { streamPlaces: Promise<Place[]> }).streamPlaces = (async () => {
                    if (start === "return") await returned;
                    const deadline = performance.now() + 15_000;
                    for (let quiet = 0; quiet < 30 && performance.now() < deadline;) {
                        await new Promise(requestAnimationFrame);
                        const now = place();
                        if (now === undefined) continue;
                        quiet = now === seen.at(-1) ? quiet + 1 : 0;
                        seen.push(now);
                    }
                    return [...new Set(seen)].map((key) => {
                        const [path, offset] = key.split("\n");
                        return { path: path!, offset: Number(offset) };
                    });
                })();
            },
            STREAM,
            from
        );
    }

    /**
     * Each place the stream showed since `followPlaces`, once it stayed still
     * for 30 frames.
     */
    places(): Promise<Place[]> {
        return this.runAsync(() => (window as unknown as { streamPlaces: Promise<Place[]> }).streamPlaces);
    }

    /**
     * Scrolls `px` by script, down the stream when positive, 50 px a frame,
     * then waits until still. Every run stops in the same place with the same
     * notes drawn, which a flick's glide does not, so a test sets up with this
     * and touches only for what it tests (D-216).
     */
    async scrollBy(px: number): Promise<void> {
        await this.runAsync(
            async (s: string, distance: number) => {
                const pane = document.querySelector(s)!.parentElement!;
                const step = Math.sign(distance) * 50;
                for (let moved = 0; Math.abs(moved) < Math.abs(distance); moved += step) {
                    pane.scrollTop += step;
                    await new Promise(requestAnimationFrame);
                }
            },
            STREAM,
            px
        );
        await this.rest();
    }

    /**
     * Quick thumb strokes, `up` to move down the stream, each one caught while
     * the last is still scrolling, as a reader's are. Returns once the last
     * scroll stops. Each stroke is `share` of the screen tall and takes `ms`;
     * by default, a hard flick. A flick that moved nothing fails, and attaches
     * what the page heard (`readerAtFlickEnd`).
     */
    async flick(direction: "up" | "down", strokes = 1, { share = 0.7, ms = 60 } = {}): Promise<void> {
        const before = await this.readerAtFlickStart();
        for (let i = 0; i < strokes; i++) await this.stroke(direction, share, ms);
        await this.rest();
        const { after, heard } = await this.readerAtFlickEnd();
        const down = after.note > before.note || (after.note === before.note && after.into > before.into);
        const up = after.note < before.note || (after.note === before.note && after.into < before.into);
        const atTop = before.note === 0 && before.into <= 0;
        const blocked = direction === "up" ? !down && !(await this.atEnd()) : !up && !atTop;
        if (blocked) {
            await base.info().attach("flick that moved nothing", {
                body: JSON.stringify(heard),
                contentType: "application/json",
            });
            throw new Error(
                `A flick ended no further than ${before.into} px into note ${before.note}, at ${after.into} px into note ${after.note}: the stream moved itself back, ` +
                    "or something is in front of Obsidian, such as its Face ID lock. " +
                    'What the page heard is attached as "flick that moved nothing", and the screen as "screen at the failure".'
            );
        }
    }

    /** What the screen holds now, as a flick starts. */
    private flickStart(): Promise<FlickStart> {
        return this.run((s: string) => {
            const stream = document.querySelector<HTMLElement>(s)!;
            const pane = stream.parentElement!;
            const paneTop = window.visibleTop(pane);
            const pathOf = (el: Element) => el.closest<HTMLElement>(".daily-note-block")!.dataset.sourcePath!;
            return {
                top: pane.scrollTop,
                height: pane.scrollHeight,
                shift: parseFloat(stream.style.getPropertyValue("--daily-notes-scroll-shift")) || 0,
                blocks: [...stream.querySelectorAll<HTMLElement>(".daily-note-block")].map((block) => ({
                    path: block.dataset.sourcePath!,
                    height: Math.round(block.getBoundingClientRect().height),
                    rendered: !block.classList.contains("is-unloaded"),
                })),
                bases: [...stream.querySelectorAll(".daily-note-base")].map((el) => {
                    const { top, height } = el.getBoundingClientRect();
                    return {
                        path: pathOf(el),
                        top: Math.round(top - paneTop),
                        height: Math.round(height),
                        rows: el.querySelectorAll(".bases-tr, .bases-cards-item, .bases-kanban-card").length,
                    };
                }),
            };
        }, STREAM);
    }

    /**
     * One stroke, and what the stream did during its glide that can end a
     * glide on any device (`glideFaults`), once the pane is still. The tests
     * fail on those faults, not on how the glide ended, which depends on the
     * device too (D-188). It is read on every frame from when the finger lifts.
     * The ending and the longest stall are noted on the test. Every glide
     * attaches what the screen held as it started (`flickStart`), the device's
     * state, its frames, and a count of each change (`changesDuring`), each
     * named with its note and Base. A glide cut short also attaches every touch
     * and change from the stroke on. A stroke that never scrolled the stream
     * fails as such.
     */
    async glide(direction: "up" | "down", { share = 0.7, ms = 60 } = {}): Promise<Glide> {
        await base.info().attach("flick start", {
            body: JSON.stringify(await this.flickStart()),
            contentType: "application/json",
        });
        await base
            .info()
            .attach("device", { body: JSON.stringify(await this.deviceState()), contentType: "application/json" });
        return this.recordedGlide(`:has(> ${STREAM})`, direction, share, ms);
    }

    /**
     * As `glide`, in the pane `pane` names, such as a note's reading view. The
     * stroke lands where it does in the stream, so flick the stream first.
     */
    async glideIn(pane: string, direction: "up" | "down"): Promise<Glide> {
        return this.recordedGlide(pane, direction, 0.7, 60);
    }

    /**
     * The device as a flick starts: how hot iOS says it is (0 nominal to 3
     * critical), its battery and whether it charges (1 unplugged, 2 charging,
     * 3 full), and the page's frames later than 50 ms in the last 5 s. The
     * frames are counted from the first call on.
     */
    private async deviceState() {
        const { thermalState } = (await this.driver.execute("mobile: deviceInfo")) as { thermalState: number };
        const { level, state } = (await this.driver.execute("mobile: batteryInfo")) as { level: number; state: number };
        const late = await this.run(() => {
            const w = window as unknown as { lateFrames?: number[] };
            if (!w.lateFrames) {
                const late: number[] = (w.lateFrames = []);
                let last = performance.now();
                const frame = (now: number) => {
                    if (now - last > 50) late.push(now);
                    last = now;
                    requestAnimationFrame(frame);
                };
                requestAnimationFrame(frame);
            }
            const since = performance.now() - 5000;
            return w.lateFrames.filter((at) => at >= since).length;
        });
        return { thermalState, battery: level, charging: state, lateFrames: late };
    }

    /**
     * One stroke, and what the scroll container `pane` did during its glide:
     * every frame, change and scroll stop.
     */
    private async recordedGlide(pane: string, direction: "up" | "down", share: number, ms: number): Promise<Glide> {
        const before = await this.run(
            (p: string, s: string) => {
                const pane = document.querySelector<HTMLElement>(p)!;
                const stream = pane.querySelector(s);
                const glide = {
                    heard: [] as Heard[],
                    events: [] as GlideEvent[],
                    stops: [] as ScrollStop[],
                    done: new AbortController(),
                };
                (window as unknown as { streamGlide: typeof glide }).streamGlide = glide;
                const signal = glide.done.signal;
                const log = (kind: string, what: string) => {
                    if (glide.events.length < 5000) glide.events.push({ at: performance.now(), kind, what });
                };
                const owing = () => !!stream?.classList.contains("is-scroll-shifted");
                // Every way the page can set the pane's scroll position, and
                // the pane frozen for a frame (D-091). Each ends a glide.
                const stop = (how: string) => glide.stops.push({ at: performance.now(), how, owing: owing() });
                const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
                Object.defineProperty(pane, "scrollTop", {
                    configurable: true,
                    get: () => scrollTop.get!.call(pane) as number,
                    set: (value: number) => {
                        stop("scrollTop");
                        scrollTop.set!.call(pane, value);
                    },
                });
                for (const how of ["scrollTo", "scrollBy", "scroll"] as const) {
                    const real = Element.prototype[how];
                    pane[how] = (...args: unknown[]) => {
                        stop(how);
                        (real as (...a: unknown[]) => void).apply(pane, args);
                    };
                }
                const intoView = Element.prototype.scrollIntoView;
                Element.prototype.scrollIntoView = function (this: Element, ...args) {
                    if (pane.contains(this)) stop("scrollIntoView");
                    intoView.apply(this, args);
                };
                signal.addEventListener("abort", () => {
                    for (const how of ["scrollTop", "scrollTo", "scrollBy", "scroll"]) delete (pane as never)[how];
                    Element.prototype.scrollIntoView = intoView;
                });
                // The note an element is in, and for a Base, which one and
                // how it is drawn. Ancestors only, to keep the page's work
                // during the glide small.
                const bases = new WeakMap<Element, number>();
                const where = (el: Element) => {
                    const block = el.closest<HTMLElement>(".daily-note-block");
                    if (!block) return "";
                    const base = el.closest(".daily-note-base");
                    if (!base) return ` in ${block.dataset.sourcePath}`;
                    if (!bases.has(base))
                        bases.set(base, [...block.querySelectorAll(".daily-note-base")].indexOf(base) + 1);
                    const view = el.closest(".bases-cards-container")
                        ? "cards"
                        : el.closest(".bases-table-container")
                          ? "table"
                          : "frame";
                    return ` in ${block.dataset.sourcePath}, Base ${bases.get(base)}, ${view}`;
                };
                const name = (node: Node) =>
                    node instanceof Element
                        ? `${node.tagName.toLowerCase()}.${[...node.classList].join(".")}${where(node)}`
                        : node.nodeName;
                for (const kind of ["touchstart", "touchmove", "touchend", "touchcancel"])
                    document.addEventListener(
                        kind,
                        (e) =>
                            log(
                                kind,
                                `${(e as TouchEvent).touches.length} at y ${(e as TouchEvent).changedTouches[0]?.clientY}`
                            ),
                        { capture: true, passive: true, signal }
                    );
                // A box that could scroll, even for a frame, stops a glide (ADR
                // 0008). Reading computed styles makes WebKit recalculate them,
                // so this is checked once a frame, on what changed since, and
                // only when asked for. It misses:
                // - anything outside the pane, and the pane itself
                // - a box made and gone within a frame, by code that runs after
                //   this check, such as a resize observer
                // - a box made by a stylesheet, media query or pseudo-class,
                //   with no change to an element's class or style
                // - SVG, and elements that are not visible
                const unchecked = new Set<Element>();
                const boxes = new Set<Element>();
                const overflow = (el: Element) => {
                    const style = getComputedStyle(el);
                    return `${style.overflowX} ${style.overflowY}`;
                };
                // An icon's SVG is hidden by default, which clips its drawing
                // but cannot scroll.
                const scrolls = (el: Element) =>
                    el !== pane &&
                    !(el instanceof SVGElement) &&
                    /auto|scroll|hidden/.test(overflow(el)) &&
                    el.checkVisibility();
                const checkBoxes = () => {
                    for (const box of boxes)
                        if (!box.isConnected || !scrolls(box)) {
                            boxes.delete(box);
                            log("scroll box gone", name(box));
                        }
                    for (const root of unchecked)
                        for (const el of [root, ...root.querySelectorAll("*")])
                            if (!boxes.has(el) && el.isConnected && scrolls(el)) {
                                boxes.add(el);
                                log("scroll box", `${name(el)} (${overflow(el)})`);
                            }
                    unchecked.clear();
                };
                const changes = new MutationObserver((records) => {
                    for (const { type, target, attributeName, addedNodes } of records) {
                        log(type === "childList" ? "nodes" : attributeName!, name(target));
                        if (target === pane && attributeName === "class" && pane.classList.contains("is-scroll-frozen"))
                            stop("freeze");
                        if (target instanceof Element) unchecked.add(target);
                        for (const node of addedNodes) if (node instanceof Element) unchecked.add(node);
                    }
                });
                // The boxes already there when the stroke starts.
                unchecked.add(pane);
                checkBoxes();
                changes.observe(pane, { subtree: true, childList: true, attributeFilter: ["class", "style"] });
                signal.addEventListener("abort", () => changes.disconnect());
                const draw = () => {
                    if (glide.done.signal.aborted) return;
                    checkBoxes();
                    glide.heard.push({
                        at: performance.now(),
                        top: pane.scrollTop,
                        owing: owing(),
                        bottom: pane.scrollHeight - pane.clientHeight,
                    });
                    requestAnimationFrame(draw);
                };
                document.addEventListener("touchend", draw, { capture: true, signal: glide.done.signal, once: true });
                return pane.scrollTop;
            },
            pane,
            STREAM
        );
        await this.stroke(direction, share, ms);
        await this.rest(pane);
        const { heard, events, stops } = await this.run(() => {
            const glide = (
                window as unknown as {
                    streamGlide: {
                        heard: Heard[];
                        events: GlideEvent[];
                        stops: ScrollStop[];
                        done: AbortController;
                    };
                }
            ).streamGlide;
            glide.done.abort();
            return { heard: glide.heard, events: glide.events, stops: glide.stops };
        });
        if (heard.length === 0) throw new Error("The stroke never lifted.");
        if (neverScrolled(before, heard))
            throw new Error(`The stroke never scrolled ${pane}, which stayed at ${before}.`);
        base.info().annotations.push({ type: "longest stall", description: `${longestStall(heard)} ms` });
        const ending = glideEnding(heard);
        base.info().annotations.push({ type: "glide", description: ending });
        const faults = glideFaults({ frames: heard, stops, events });
        const changes = changesDuring(events, heard[0]!.at);
        // To compare a cut glide with full ones.
        await base.info().attach("glide", {
            body: JSON.stringify({
                ending,
                faults,
                frames: heard,
                stops,
                changes,
            }),
            contentType: "application/json",
        });
        // To read why, when a test fails on it.
        if (ending === "cut short")
            await base.info().attach("cut-short glide", {
                body: JSON.stringify({ frames: heard, events }),
                contentType: "application/json",
            });
        const movedAfterLift = Math.max(...heard.map(({ top }) => Math.abs(top - heard[0]!.top)));
        return { ending, faults, changes, movedAfterLift };
    }

    /**
     * A quick tap on each of `points`, in the screen's points, as one gesture.
     * WebDriverAgent presses them about 30 ms apart, whatever pauses it is
     * given. Each tap uses its own finger, because one finger doing a series of
     * taps presses each tap twice.
     */
    private async pressAll(points: { x: number; y: number }[]): Promise<void> {
        if (points.length === 0) return;
        await this.perform(
            points.map(({ x, y }, i) => ({
                type: "pointer",
                id: `finger${i}`,
                parameters: { pointerType: "touch" },
                actions: [
                    { type: "pause", duration: i * 80 },
                    { type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) },
                    { type: "pointerDown", button: 0 },
                    { type: "pause", duration: 30 },
                    { type: "pointerUp", button: 0 },
                ],
            })),
            points.length * 30,
            // Not logged: a key shows its own bubble, as under a thumb.
            []
        );
    }

    /**
     * A slow thumb stroke up a third of the screen, starting on the middle of
     * the first `selector` a finger could reach. Returns once the stream is
     * still.
     */
    async swipeFrom(selector: string): Promise<void> {
        const at = await this.reach(selector);
        await this.native();
        const { width, height } = await this.windowSize();
        const scale = width / at.viewport;
        const start = { x: Math.round(at.x * scale), y: Math.round(at.y * scale) };
        const end = { x: start.x, y: Math.max(0, start.y - Math.round(height / 3)) };
        const ms = 300;
        await this.perform(
            [
                {
                    type: "pointer",
                    id: "thumb",
                    parameters: { pointerType: "touch" },
                    actions: [
                        { type: "pointerMove", duration: 0, ...start },
                        { type: "pointerDown", button: 0 },
                        { type: "pointerMove", duration: ms, ...end },
                        { type: "pointerUp", button: 0 },
                    ],
                },
            ],
            ms,
            [{ from: start, to: end, after: 0, ms }]
        );
        await this.rest();
    }

    /**
     * A thumb stroke `share` of the screen tall, taking `duration` ms,
     * centered. Returns as the finger lifts. Moved down onto the stream's pane
     * if it would start or end above it: an iPad's header is there, and a
     * stroke on it scrolls nothing.
     */
    private async stroke(direction: "up" | "down", share: number, duration: number): Promise<void> {
        const top = await this.paneTop();
        await this.native();
        const { height } = await this.windowSize();
        const nearer = 0.5 - share / 2;
        await this.touchStroke(direction, share, duration, Math.max(0, top + PANE_EDGE - height * nearer));
    }

    /**
     * A stroke over `share` of the screen's height, centered, and `below` px
     * lower, in `duration` ms.
     */
    private async touchStroke(direction: "up" | "down", share: number, duration: number, below: number): Promise<void> {
        await this.native();
        const { width, height } = await this.windowSize();
        const [from, to] = direction === "up" ? [0.5 + share / 2, 0.5 - share / 2] : [0.5 - share / 2, 0.5 + share / 2];
        const x = Math.round(width / 2);
        const [start, end] = [
            { x, y: Math.round(height * from + below) },
            { x, y: Math.round(height * to + below) },
        ];
        this.strokeStart = start;
        // One command for each stroke. Within one command, WebDriverAgent drags
        // the finger back to the start between strokes, which scrolls the
        // stream back.
        await this.perform(
            [
                {
                    type: "pointer",
                    id: "thumb",
                    parameters: { pointerType: "touch" },
                    actions: [
                        { type: "pointerMove", duration: 0, ...start },
                        { type: "pointerDown", button: 0 },
                        { type: "pointerMove", duration, ...end },
                        { type: "pointerUp", button: 0 },
                    ],
                },
            ],
            duration,
            [{ from: start, to: end, after: 0, ms: duration }]
        );
    }

    private async windowSize(): Promise<{ width: number; height: number }> {
        return (this.screen ??= await this.driver.getWindowSize());
    }

    /**
     * The top of the stream's pane, in the screen's points. Read before
     * scrolling, because the web view runs no script mid-glide.
     */
    private async paneTop(): Promise<number> {
        if (this.pane !== undefined) return this.pane;
        const { top, viewport } = await this.run(
            (s: string) => ({
                top: window.visibleTop(document.querySelector(s)!.parentElement!),
                viewport: window.innerWidth,
            }),
            STREAM
        );
        return (this.pane = top * ((await this.windowSize()).width / viewport));
    }

    /**
     * Fails if iOS keeps Obsidian locked behind Face ID or Touch ID, because no
     * touch reaches the app until someone unlocks it.
     */
    async assertUnlocked(): Promise<void> {
        await this.native();
        const lock = await this.driver.$(
            // Only in English. flick() detects a lock in any language, because
            // the stream does not move.
            `-ios predicate string:label CONTAINS " ID Required" OR label BEGINSWITH "Passcode Required"`
        );
        if (await lock.isExisting())
            throw new Error("Obsidian is locked behind Face ID or Touch ID: long-press its icon → Don't Require.");
    }

    /**
     * A finger's tap, as iOS delivers it: touches, then a click. On the middle
     * of the first `selector` a finger could reach, on screen and not covered
     * by anything. `offset` moves it that many CSS pixels, for a finger that
     * misses slightly.
     */
    async tap(selector: string, offset = { x: 0, y: 0 }): Promise<void> {
        const { x, y, viewport } = await this.reach(selector);
        await this.tapAt({ x: x + offset.x, y: y + offset.y, viewport });
    }

    /**
     * Shows the header if scrolling down hid it (D-249), by Obsidian's own
     * call, since it only sets up the screen. Waits until it has slid all the
     * way in.
     */
    async showHeader(): Promise<void> {
        await this.run(() =>
            (
                window.app as unknown as { mobileNavbar?: { restoreNavigation(): void } | null }
            ).mobileNavbar?.restoreNavigation()
        );
        await this.untilGone("body.is-hidden-nav", "the header stayed hidden");
        // It slides in by a transition, or by a transform set from a script.
        await this.runAsync(async (header: string) => {
            const el = document.querySelector(header)!;
            await Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
        }, VIEW_HEADER);
        await this.untilPage(
            "the header did not slide all the way in",
            (header: string) => new DOMMatrix(getComputedStyle(document.querySelector(header)!).transform).f === 0,
            [VIEW_HEADER]
        );
    }

    /** A tap on `selector` in the header, shown first. */
    async tapInHeader(selector: string): Promise<void> {
        await this.showHeader();
        await this.tap(selector);
    }

    /**
     * Where `tap` would land on `selector`, looked up in advance, because a
     * reader's tap has no pause before it.
     */
    pointOf(selector: string): Promise<Point> {
        return this.reach(selector);
    }

    /** A tap on a point `pointOf` found. */
    tapAt(point: Point): Promise<void> {
        return this.touch(point, 50);
    }

    /**
     * A tap on `point` while a note on screen draws `html` again and again, at
     * the same size, so it never moves the text. iOS then takes the tap for a
     * hover that revealed something to tap, and sends no click (D-209).
     */
    async tapWhileDrawing(point: Point, html: string): Promise<void> {
        await this.run(
            (s: string, html: string) => {
                const pane = document.querySelector(s)!.parentElement!;
                const middle = pane.getBoundingClientRect().top + pane.clientHeight / 2;
                const content = [
                    ...pane.querySelectorAll(".daily-note-block:not(.is-unloaded) .daily-note-content"),
                ].find((el) => el.getBoundingClientRect().bottom > middle)!;
                const drawn = document.createElement("p");
                drawn.id = "drawn-while-tapped";
                drawn.innerHTML = html;
                content.appendChild(drawn);
                const timer = window.setInterval(() => (drawn.innerHTML = html), 10);
                (window as unknown as { drawing: number }).drawing = timer;
            },
            STREAM,
            html
        );
        try {
            await this.tapAt(point);
        } finally {
            await this.run(() => {
                clearInterval((window as unknown as { drawing: number }).drawing);
                document.getElementById("drawn-while-tapped")?.remove();
            });
        }
    }

    /**
     * A finger held for a second on the middle of the first `selector` it could
     * reach, found as `tap` finds it.
     */
    async longPress(selector: string): Promise<void> {
        await this.holdAt(await this.reach(selector));
    }

    /** A finger held for a second on `point`. */
    holdAt(point: Point): Promise<void> {
        return this.touch(point, 1000);
    }

    /**
     * The screen as a PNG, without the status bar, whose clock changes. The web
     * view goes under the status bar.
     */
    async screenshot(): Promise<string> {
        await this.native();
        return (await this.driver.execute("mobile: viewportScreenshot")) as string;
    }

    /**
     * Attaches the whole screen and the app in front, which show what the page
     * cannot, such as a banner over Obsidian or the Home Screen. Each gives up
     * after FAILURE_CAPTURE_MS, since the device may be what failed, and a
     * failure is attached, never thrown, so the test's own error is the one
     * reported.
     */
    async attachFailure(): Promise<void> {
        const attach = (name: string, body: string | Buffer, contentType: string) =>
            base.info().attach(name, { body, contentType });
        try {
            const screen = await within(this.wholeScreen(), FAILURE_CAPTURE_MS, "the screenshot");
            await attach("screen at the failure", Buffer.from(screen, "base64"), "image/png");
            const front = await within(this.frontApp(), FAILURE_CAPTURE_MS, "reading the app in front");
            await attach("app in front at the failure", front, "text/plain");
        } catch (e) {
            await attach("failure capture failed", String(e), "text/plain");
        }
    }

    /** The whole screen as a PNG, iOS's status bar included. */
    async wholeScreen(): Promise<string> {
        await this.native();
        return this.driver.takeScreenshot();
    }

    /**
     * The middle of what iOS itself draws under `label`: a button of Obsidian's
     * native interface, or an item in a native menu. The first, if there are
     * several.
     */
    nativePointOf(label: string): Promise<Point> {
        return this.middleOf(`label == ${JSON.stringify(label)} AND visible == 1`);
    }

    /**
     * The middle of the first text `label` in a sidebar, which on an iPhone
     * with the native interface is a web page of its own. XCTest calls text in
     * it not visible, on screen or not.
     */
    async sidebarPointOf(label: string): Promise<Point> {
        return this.middleOf(`label == ${JSON.stringify(label)} AND type == "XCUIElementTypeStaticText"`);
    }

    private async middleOf(predicate: string): Promise<Point> {
        await this.native();
        // The driver waits for it to appear.
        const drawn = this.driver.$(`-ios predicate string:${predicate}`, { strict: false });
        const { x, y } = await drawn.getLocation();
        const { width, height } = await drawn.getSize();
        return { x: x + width / 2, y: y + height / 2, viewport: (await this.windowSize()).width };
    }

    /**
     * The label of the button iOS draws in place of `selector`, or null if the
     * page draws it. With the native interface, Obsidian keeps a phone's header
     * and navbar buttons in the page, hidden. `inMenu` is whether iOS draws it
     * in the stream's More options (D-302).
     */
    private nativeButtonOf(selector: string): Promise<{ label: string; inMenu: boolean } | null> {
        return this.run((sel: string) => {
            const found = [...document.querySelectorAll(sel)];
            const drawn = (el: Element) =>
                el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
            const label = found[0]?.getAttribute("aria-label");
            if (!label || !document.body.classList.contains("has-native-chrome") || found.some(drawn)) return null;
            return { label, inMenu: found[0]!.classList.contains("daily-notes-stream-menu-action") };
        }, selector);
    }

    /**
     * Where `tap` touches for `selector`, once it stops moving. Opens the menu
     * it is in first.
     */
    private async reach(selector: string): Promise<Point> {
        const button = await this.nativeButtonOf(selector);
        if (button?.inMenu) await this.tapAt(await this.nativePointOf("More options"));
        if (button) return this.nativePointOf(button.label);
        return this.runAsync(async (sel: string) => {
            const target = () => {
                for (const el of document.querySelectorAll(sel)) {
                    const { left, top, width, height } = el.getBoundingClientRect();
                    const [x, y] = [left + width / 2, top + height / 2];
                    const hit = document.elementFromPoint(x, y);
                    if (hit && el.contains(hit)) return { x, y, viewport: window.innerWidth };
                }
                return null;
            };
            // Where it stays still for 10 frames, because a modal slides in as
            // it opens.
            let last = "";
            for (let still = 0, frames = 0; still < 10 && frames < 120; frames++) {
                await new Promise(requestAnimationFrame);
                const now = JSON.stringify(target());
                still = now === last ? still + 1 : 0;
                last = now;
            }
            const at = target();
            if (at) return at;
            // What is in front of the first one, to tell a cover from a miss.
            const first = document.querySelector(sel);
            const box = first?.getBoundingClientRect();
            const hit = box && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            const front = hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}` : "nothing";
            throw new Error(`Nothing to tap: no ${sel} on screen.${first ? ` In front of it: ${front}.` : ""}`);
        }, selector);
    }

    /** A finger down on `at` for `ms`, then lifted. */
    private async touch(at: Point, ms: number): Promise<void> {
        await this.native();
        // The web view fills the screen, so a CSS pixel is a point, unless the
        // page is zoomed.
        const scale = (await this.windowSize()).width / at.viewport;
        const point = { x: Math.round(at.x * scale), y: Math.round(at.y * scale) };
        await this.perform(
            [
                {
                    type: "pointer",
                    id: "finger",
                    parameters: { pointerType: "touch" },
                    actions: [
                        { type: "pointerMove", duration: 0, ...point },
                        { type: "pointerDown", button: 0 },
                        { type: "pause", duration: ms },
                        { type: "pointerUp", button: 0 },
                    ],
                },
            ],
            ms,
            [{ from: point, to: point, after: 0, ms }]
        );
    }

    /**
     * Sends Escape to `selector`, as a hardware keyboard would. It closes a
     * modal or the search bar.
     */
    async escape(selector: string): Promise<void> {
        await this.run(
            (sel: string) =>
                document
                    .querySelector(sel)!
                    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })),
            selector
        );
    }

    /** The value of the input `selector` names. */
    inputValue(selector: string): Promise<string> {
        return this.run((sel: string) => document.querySelector<HTMLInputElement>(sel)!.value, selector);
    }

    /**
     * Picks `date` (`YYYY-MM-DD`) in iOS's open calendar popup, the date
     * input's picker, and closes it with its tick button. Taps no arrow: the
     * popup opens on the input's month, which the test sets first (D-216).
     * Finds months and days by their English labels, as `assertUnlocked` does.
     */
    async pickDate(date: string): Promise<void> {
        await this.native();
        const day = new Date(`${date}T12:00:00Z`);
        const month = day.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
        const shown = this.driver.$("~Month");
        // The popup is outside the page, and XCTest tells of no change to it.
        // eslint-disable-next-line no-restricted-syntax -- see above.
        await shown.waitForExist();
        const opened = await shown.getAttribute("value");
        if (opened !== month)
            throw new Error(`The picker opened on ${opened}, not ${month}: set the date input to a day in it first.`);
        const label = day.toLocaleString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
        await this.driver.$(`-ios predicate string:label ENDSWITH ", ${label}"`).click();
        await this.closePicker();
    }

    /** Closes iOS's open calendar popup with its tick button. */
    async closePicker(): Promise<void> {
        await this.native();
        await this.driver.$("~Done").click();
    }

    /**
     * What Obsidian's console has shown as an error since the last call:
     * logged, thrown or rejected.
     */
    async consoleErrors(): Promise<string[]> {
        // A timer already queued behind a busy page throws after the read.
        // eslint-disable-next-line no-restricted-syntax -- a task after any queued timer, not a wait.
        await this.runAsync(() => new Promise<void>((done) => setTimeout(done)));
        const entries = (await this.driver.getLogs("safariConsole")) as { level: string; message: string }[];
        return entries
            .filter(({ level }) => level === "SEVERE")
            .map(({ message }) => (JSON.parse(message) as { text: string }).text)
            .filter((text) => text !== OBSIDIANS_SANDBOX_NOTICE);
    }

    /** Whether anything matches `selector`. */
    has(selector: string): Promise<boolean> {
        return this.run((sel: string) => !!document.querySelector(sel), selector);
    }

    /**
     * The note at the pane's top, by its index in the stream, and how far into
     * it the top is, as a flick starts. Not the scroll position: when empty
     * blocks above get new heights after scrolling stops, the scroll position
     * moves by as much as they change (ADR 0014), but the reader does not move
     * at all. From then on, keeps each touch event the page gets and counts the
     * pane's scroll events, until `readerAtFlickEnd`. In the same call, so a
     * flick starts as soon after it as before there was a record, because what
     * a record would catch may be a race.
     */
    private readerAtFlickStart(): Promise<ReaderAt> {
        return this.run((s: string) => {
            const pane = document.querySelector(s)!.parentElement!;
            const describe = (el: Element | null) => (el ? `${el.tagName}.${el.className}`.slice(0, 80) : null);
            const heard: FlickHeard = { under: null, touches: [], scrolls: 0 };
            const touch = (e: Event) => {
                const { clientX, clientY } = (e as TouchEvent).changedTouches[0]!;
                const target = describe(e.target as Element);
                heard.touches.push({ type: e.type, target, x: Math.round(clientX), y: Math.round(clientY) });
            };
            const scroll = () => heard.scrolls++;
            const kinds = ["touchstart", "touchend", "touchcancel"];
            for (const kind of kinds) document.addEventListener(kind, touch, { capture: true, passive: true });
            pane.addEventListener("scroll", scroll, { passive: true });
            (window as unknown as { flickHeard: unknown }).flickHeard = {
                heard,
                describe,
                stop: () => {
                    for (const kind of kinds) document.removeEventListener(kind, touch, { capture: true });
                    pane.removeEventListener("scroll", scroll);
                },
            };
            const paneTop = window.visibleTop(pane);
            const blocks = [...pane.querySelectorAll<HTMLElement>(".daily-note-block")];
            const note = blocks.findIndex((block) => block.getBoundingClientRect().bottom > paneTop);
            return { note, into: Math.round(paneTop - blocks[note]!.getBoundingClientRect().top) };
        }, STREAM);
    }

    /**
     * Where the reader is once a flick has ended, as `readerAtFlickStart`
     * reads it, and what the page heard since: each touch's start and end, with
     * the element it landed on, how many scroll events the pane got, and what
     * is now under the point where the strokes started. A touch that never
     * reached the page, as with a lock screen in front, leaves no events.
     */
    private async readerAtFlickEnd(): Promise<{ after: ReaderAt; heard: FlickHeard }> {
        const { width } = await this.windowSize();
        return this.run(
            (s: string, start: { x: number; y: number }, screenWidth: number) => {
                const { heard, describe, stop } = (
                    window as unknown as {
                        flickHeard: {
                            heard: FlickHeard;
                            describe: (el: Element | null) => string | null;
                            stop: () => void;
                        };
                    }
                ).flickHeard;
                stop();
                const scale = window.innerWidth / screenWidth;
                heard.under = describe(document.elementFromPoint(start.x * scale, start.y * scale));
                const pane = document.querySelector(s)!.parentElement!;
                const paneTop = window.visibleTop(pane);
                const blocks = [...pane.querySelectorAll<HTMLElement>(".daily-note-block")];
                const note = blocks.findIndex((block) => block.getBoundingClientRect().bottom > paneTop);
                const after = { note, into: Math.round(paneTop - blocks[note]!.getBoundingClientRect().top) };
                return { after, heard };
            },
            STREAM,
            this.strokeStart,
            width
        );
    }

    scrollTop(): Promise<number> {
        return this.run((s: string) => document.querySelector(s)!.parentElement!.scrollTop, STREAM);
    }

    /** How far the newest note's top is below the pane's top. */
    newestOffset(): Promise<number> {
        return this.run((s: string) => {
            const stream = document.querySelector(s)!;
            const newest = stream.querySelector(".daily-note-block")!.getBoundingClientRect().top;
            return Math.round(newest - window.visibleTop(stream.parentElement!));
        }, STREAM);
    }

    async orientation(): Promise<Orientation> {
        await this.native();
        return (await this.driver.getOrientation()) as Orientation;
    }

    /**
     * Returns once the pane has its new width and is still. A turn starts a few
     * frames after it is asked for. If the screen is already turned that way,
     * it does nothing.
     */
    async turn(orientation: Orientation): Promise<void> {
        if ((await this.orientation()) === orientation) return;
        const resized = await this.listenFor("resize");
        await this.native();
        await this.driver.setOrientation(orientation);
        this.screen = undefined;
        this.pane = undefined;
        this.keyboards.clear();
        await this.untilHeard(resized, "the page was not resized");
        await this.rest();
    }

    /**
     * Scrolls so the pane's top is `depth` px into the first `target` at least
     * a screen down the stream, or, with a negative `depth`, that far above it.
     * Then waits for it to stay still there. Only notes near the screen are
     * rendered (ADR 0006), so it moves a screen at a time until one is found.
     * If the target names a block, which is always in the stream, it goes there
     * at once, and back there while the block is not drawn. What is rendered,
     * such as a Base filling in above the target, may move it, so it scrolls
     * again until the target is where it was put.
     */
    async placeAt(target: string, depth: number): Promise<void> {
        const block = blockOf(target);
        // Or to the stream's end, until the batch with the block loads.
        for (let found = block === undefined; !found;) {
            found = await this.run(
                (s: string, b: string) => {
                    const pane = document.querySelector(s)!.parentElement!;
                    const top = (el: Element) => el.getBoundingClientRect().top - window.visibleTop(pane);
                    const el = [...pane.querySelectorAll(b)].find((e) => top(e) + pane.scrollTop > pane.clientHeight);
                    pane.scrollTop = el ? pane.scrollTop + top(el) : pane.scrollHeight;
                    return el !== undefined;
                },
                STREAM,
                block!
            );
            await this.rest();
            if (!found && (await this.atEnd())) break;
        }
        for (let steps = 0; steps < SCREENS; steps++) {
            const off = await this.run(
                (s: string, t: string, d: number, b: string | null) => {
                    const stream = document.querySelector(s)!;
                    const pane = stream.parentElement!;
                    const top = (el: Element) => el.getBoundingClientRect().top - window.visibleTop(pane);
                    const el = [...stream.querySelectorAll(t)].find((e) => top(e) + pane.scrollTop > pane.clientHeight);
                    const off = el ? top(el) + d : null;
                    const note = b === null ? null : stream.querySelector(b);
                    // Missing because its note is not drawn yet, or no longer:
                    // back to the note, not further down the stream.
                    const away =
                        off === null &&
                        note !== null &&
                        (note.classList.contains("is-unloaded") || Math.abs(top(note)) > pane.clientHeight);
                    if (away) pane.scrollTop += top(note);
                    else if (off === null || Math.abs(off) > 1) pane.scrollTop += off ?? pane.clientHeight;
                    return off;
                },
                STREAM,
                target,
                depth,
                block ?? null
            );
            // Already there after a step while still: nothing moved, so there
            // is nothing to wait for.
            if (off !== null && Math.abs(off) <= 1) return;
            await this.rest();
            // Or as close as the pane can scroll: a target near the stream's
            // end cannot reach the pane's top.
            if (off !== null && (await this.atEnd())) return;
        }
        throw new Error(`Could not hold the pane's top at ${target} in ${SCREENS} screens.`);
    }

    /** Whether a `selector` crosses the pane's top edge. */
    atTop(selector: string): Promise<boolean> {
        return this.run(
            (s: string, sel: string) => {
                const stream = document.querySelector(s)!;
                const top = window.visibleTop(stream.parentElement!);
                return [...stream.querySelectorAll(sel)].some((el) => {
                    const box = el.getBoundingClientRect();
                    return box.top <= top && box.bottom > top;
                });
            },
            STREAM,
            selector
        );
    }

    /** Scrolled to the bottom with nothing left to load. */
    atEnd(): Promise<boolean> {
        return this.run((s: string) => {
            const pane = document.querySelector(s)!.parentElement!;
            return pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1;
        }, STREAM);
    }

    /**
     * What the reader sees at the pane's top: the first part of the top note
     * still in view, by its text, and how far its top is from the pane's top. A
     * turn reflows the note, so the note's own position says nothing about
     * which text is in view. Follow it with `topOf`.
     */
    seen(): Promise<Seen> {
        return this.run(
            (s: string, kinds: string[]) => {
                const stream = document.querySelector(s)!;
                const pane = { top: window.visibleTop(stream.parentElement!) };
                for (const note of stream.querySelectorAll<HTMLElement>(".daily-note-block")) {
                    if (note.getBoundingClientRect().bottom <= pane.top) continue;
                    const el = [...note.querySelectorAll<HTMLElement>(kinds.join(", "))].find(
                        (b) => b.getBoundingClientRect().bottom > pane.top
                    );
                    if (!el) continue;
                    const kind = kinds.find((k) => el.matches(k))!;
                    const index = [...note.querySelectorAll(kind)].indexOf(el);
                    const top = Math.round(el.getBoundingClientRect().top - pane.top);
                    const text = el.innerText.trim().slice(0, 60);
                    return { path: note.dataset.sourcePath!, kind, index, text, top };
                }
                throw new Error("No text in view.");
            },
            STREAM,
            TEXT_KINDS
        );
    }

    /**
     * Where `seen`'s part is now, from the pane's top. Found by its position in
     * the note, because a Base renders its text again when the screen turns.
     */
    topOf(seen: Seen): Promise<number> {
        return this.run(
            (s: string, { path, kind, index, text }: Seen) => {
                const stream = document.querySelector(s)!;
                const note = stream.querySelector(`.daily-note-block[data-source-path="${CSS.escape(path)}"]`)!;
                const el = note.querySelectorAll<HTMLElement>(kind)[index];
                if (!el) throw new Error(`"${text}" is gone from ${path}.`);
                return Math.round(el.getBoundingClientRect().top - window.visibleTop(stream.parentElement!));
            },
            STREAM,
            seen
        );
    }

    /**
     * Waits until the pane has been still for half a second, so scrolling,
     * turning and the loads they start are over. The stream's shift counts: a
     * note above that grows once the scroll is still is owed until the stream
     * hands it over, without changing the scroll. Then waits until the stream
     * has settled. Fails if it is still moving after 10 s. `pane` names
     * another pane to wait for, such as a note's reading view.
     */
    async rest(pane = `:has(> ${STREAM})`): Promise<void> {
        const moving = await this.runAsync(
            async (p: string, s: string) => {
                const pane = document.querySelector<HTMLElement>(p)!;
                const stream = pane.querySelector<HTMLElement>(s);
                let last = "";
                let stillSince = performance.now();
                for (const deadline = performance.now() + 10_000; performance.now() < deadline;) {
                    await new Promise(requestAnimationFrame);
                    const shift = stream?.style.getPropertyValue("--daily-notes-scroll-shift");
                    const now = `scroll ${pane.scrollTop}, height ${pane.scrollHeight}, width ${pane.clientWidth}, shift ${shift || 0}`;
                    if (now !== last) [last, stillSince] = [now, performance.now()];
                    else if (performance.now() - stillSince > 500) return null;
                }
                return last;
            },
            pane,
            STREAM
        );
        if (moving !== null) throw new Error(`The stream is still moving after 10 s, last at ${moving}.`);
        // What the stream does once still, such as letting a Base's height go,
        // runs on its timers, some after more than half a second.
        await this.runAsync(settleStreams);
    }

    private async inWebView(): Promise<void> {
        const contexts = (await this.driver.getContexts()) as string[];
        const webView = contexts.find((c) => c.startsWith("WEBVIEW"));
        if (!webView) throw new Error(`Obsidian's web view is not inspectable: ${contexts.join(", ")}`);
        if ((await this.driver.getContext()) !== webView) await this.driver.switchContext(webView);
    }

    private async native(): Promise<void> {
        if ((await this.driver.getContext()) !== "NATIVE_APP") await this.driver.switchContext("NATIVE_APP");
    }
}

/** Set for each project in `playwright.ios.config.ts`. */
export type DeviceOptions = { orientation: Orientation };

export const test = base.extend<
    { quietConsole: void; screenNoted: void; freshStreams: void; failureScreen: void },
    { phone: Phone } & DeviceOptions
>({
    orientation: ["PORTRAIT", { option: true, scope: "worker" }],
    screenNoted: [
        async ({ phone }, use) => {
            const screen = await phone.run(() => ({ width: window.innerWidth, height: window.innerHeight }));
            base.info().annotations.push({ type: "screen", description: screenNote(process.env, screen) });
            await use();
        },
        { auto: true },
    ],
    // Errors during a test fail it, wherever they appear, so no check has to
    // ask for them.
    quietConsole: [
        async ({ phone }, use) => {
            await use();
            expect(await phone.consoleErrors(), "errors in Obsidian's console").toEqual([]);
        },
        { auto: true },
    ],
    // Each test starts with the plugin's saved state forgotten, and ends with
    // its streams closed. After the console check is set up, so it is torn
    // down first, and an error from an update still running fails this test.
    freshStreams: [
        async ({ phone }, use) => {
            await phone.runAsync(resetPluginInPage, PLUGIN_ID);
            await use();
            await phone.runAsync(closeStreams);
        },
        { auto: true },
    ],
    // A test meant to pass whose body failed attaches the screen. Set up last,
    // so it is torn down first, before the streams close. A test meant to
    // fail, as the harness's are, attaches nothing.
    failureScreen: [
        async ({ phone }, use, testInfo) => {
            await use();
            if (testInfo.expectedStatus === "passed" && testInfo.status !== "passed") await phone.attachFailure();
        },
        { auto: true },
    ],
    phone: [
        async ({ orientation }, use) => {
            const driver = await connect();
            // Otherwise WebDriverAgent waits after each gesture for animations
            // to end, which takes 15 s in Obsidian. rest() waits for the stream
            // instead.
            await driver.updateSettings({ animationCoolOffTimeout: 0, waitForIdleTimeout: 0 });
            const phone = new Phone(driver);
            // The run leaves the device turned as it found it (D-193).
            const found = (await driver.getOrientation()) as Orientation;
            try {
                await driver.setOrientation(orientation);
                await phone.assertUnlocked();
                await useVault(phone);
                expect(await phone.consoleErrors(), "errors in Obsidian's console, opening the vault").toEqual([]);
                await use(phone);
            } finally {
                await driver.setOrientation(found);
                // Obsidian closed and the Home Screen showing. The tests' vault
                // stays open: switching back to the tester's vault and quitting
                // Obsidian while it opens makes Obsidian 1.15.1 start at its
                // vault screen, where the next run cannot open a vault.
                await driver.execute("mobile: terminateApp", { bundleId: OBSIDIAN });
                await driver.execute("mobile: pressButton", { name: "home" });
                await driver.updateSettings(keyboardAfterRun(process.env));
                await driver.deleteSession();
            }
        },
        // Creating and indexing a five-year vault takes longer than a test's
        // timeout.
        { scope: "worker", timeout: 900_000 },
    ],
});

export { expect };
