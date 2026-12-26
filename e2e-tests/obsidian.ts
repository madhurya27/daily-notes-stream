import {
    test as base,
    chromium,
    expect,
    type Browser,
    type CDPSession,
    type Locator,
    type Page,
} from "@playwright/test";
import { execFileSync, spawn } from "child_process";
import { createServer } from "net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { watchForFreeze } from "./freeze-watch";
import { closeStreams, resetPluginInPage, restoreInPage, settleStreams } from "./settle";
import { TARGET_PHONE_WORKLOAD_MS, WORKLOAD_NOTE, cpuSlowdown, timeWorkload } from "./phone-speed";

const OBSIDIAN = process.env.OBSIDIAN_PATH ?? "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
const OBSIDIAN_BUNDLE = process.env.OBSIDIAN_BUNDLE ?? "/Applications/Obsidian.app";
/** Set this to watch the run. Otherwise none of the window is visible. */
const SHOW_WINDOW = process.env.E2E_SHOW_WINDOW === "1";
/**
 * Whether the run hides its windows, so that they stay out of the way of the
 * user's work. Hiding uses macOS. Elsewhere, as on CI's virtual display, nobody
 * works on the screen, so the window shows.
 */
export const HIDES_WINDOW = process.platform === "darwin" && !SHOW_WINDOW;
const VAULT_ID = "e2e0000000000001";

// A window that is out of sight counts as covered, and Chromium throttles
// covered windows: timers become very slow, and IntersectionObserver stops
// firing, which the scroll tests wait for.
const NO_THROTTLE = [
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
];
/**
 * Turns off macOS's window animations in this copy of Obsidian only, as a
 * setting passed at launch. While a window grows or shrinks, macOS reports its
 * size part way, so the harness tests read the wrong size (D-183).
 */
const NO_ANIMATION = ["-NSAutomaticWindowAnimationsEnabled", "NO"];
/**
 * A Mac's screen is 2x, and CI's virtual display 1x. A 2x screen scrolls in
 * half pixels, and the tests' measures of where a note rests assume it.
 */
const TWO_X_SCREEN = ["--force-device-scale-factor=2"];
/**
 * Shrunk to Obsidian's minimum size and placed in a corner, so the flash before
 * the window is hidden is a small square. The page is laid out at VIEWPORT
 * anyway.
 */
const MIN_WINDOW = { width: 300, height: 200 };
const VIEWPORT = { width: 1024, height: 800 };
/**
 * An iPhone Pro's screen in points, so layouts that depend on width, such as
 * Bases' cards per row, match the phone.
 */
const PHONE_VIEWPORT = { width: 402, height: 874 };
const PLUGIN_ID = "daily-notes-stream";
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * How many daily notes each test vault gets. Raise it for a run that needs a
 * vault the size of a real journal; see `pnpm run test:memory`.
 */
export const SEEDED_DAYS = Number(process.env.E2E_SEED_DAYS ?? 14);

/** The newest test note. The others go back from here, one per day. */
const NEWEST_DAY = Date.UTC(2026, 2, 14);

/** `daysBack` days before the newest note, as YYYY-MM-DD. */
export function seededDate(daysBack: number): string {
    return new Date(NEWEST_DAY - daysBack * 86_400_000).toISOString().slice(0, 10);
}

/** Today as YYYY-MM-DD, by the app's clock. */
export const today = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("en-CA"));

/**
 * Today's daily note. The core plugin may have created it when the vault
 * opened.
 */
export const todayNote = async (page: Page) => `Notes/${await today(page)}.md`;

/**
 * Writes `text` to `path`, creating it if missing. A note is then awaited until
 * Obsidian has indexed it: the stream hears of a change only then. Returns what
 * it held before, or null if nothing.
 */
export async function writeNote(page: Page, path: string, text: string): Promise<string | null> {
    return page.evaluate(
        async ({ path, text }) => {
            const { vault, metadataCache } = window.app;
            const file = vault.getFileByPath(path);
            const before = file ? await vault.read(file) : null;
            let ref: ReturnType<typeof metadataCache.on> | undefined;
            const indexed = new Promise<void>((resolve) => {
                ref = metadataCache.on("changed", (changed: { path: string }) => {
                    if (changed.path === path) resolve();
                });
            });
            await (file ? vault.modify(file, text) : vault.create(path, text));
            // Obsidian indexes only Markdown, even the same text again.
            if (path.endsWith(".md")) await indexed;
            metadataCache.offref(ref!);
            return before;
        },
        { path, text }
    );
}

/**
 * Undoes `writeNote`: puts back what `path` held, or deletes it if it held
 * nothing.
 */
export async function restoreNote(page: Page, path: string, before: string | null): Promise<void> {
    await page.evaluate(restoreInPage, { path, before });
}

/** The core Daily notes settings every test vault starts with. */
export const DAILY_NOTES_CONFIG = { folder: "Notes", format: "YYYY-MM-DD" };

/**
 * Does `act`, which saves `file` in the config folder, and waits until Obsidian
 * reports the write, a moment after it is saved. Whoever listens for it, such
 * as the stream's `onVaultConfigChange`, has heard it by then: they listened
 * first. The wait is set up before `act`, so the report cannot come first.
 */
export async function untilConfigWritten(page: Page, file: string, act: () => Promise<unknown>) {
    await page.evaluate((file) => {
        const { vault } = window.app;
        const path = `${vault.configDir}/${file}`;
        window.configWritten = new Promise<void>((written) => {
            const ref = vault.on("raw", (changed: string) => {
                if (changed !== path) return;
                vault.offref(ref);
                written();
            });
        });
    }, file);
    await act();
    await page.evaluate(() => window.configWritten);
}

/**
 * Does `act`, which saves the plugin's settings, and waits until the stream
 * has heard the write and settled.
 */
export async function untilSettingsSaved(page: Page, act: () => Promise<unknown>) {
    const id = await page.evaluate(() => window.app.plugins.plugins["daily-notes-stream"].manifest.id);
    await untilConfigWritten(page, `plugins/${id}/data.json`, act);
    await untilSettled(page);
}

/** Changes the plugin's settings and saves them, as the settings tab does. */
export function setPluginSettings(page: Page, settings: Record<string, unknown>) {
    return untilSettingsSaved(page, () =>
        page.evaluate(async (settings) => {
            const plugin = window.app.plugins.plugins["daily-notes-stream"];
            Object.assign(plugin.settings, settings);
            await plugin.saveSettings();
        }, settings)
    );
}

/** Sets Hide empty notes, as its switch does. */
export const setHideEmptyNotes = (page: Page, on: boolean) => setPluginSettings(page, { hideEmptyNotes: on });

/** Writes the core Daily notes settings, which the plugin reads. */
function writeDailyNotesConfig(vaultPath: string, config: Record<string, string>) {
    writeFileSync(join(vaultPath, ".obsidian", "daily-notes.json"), JSON.stringify(config));
}

/**
 * Writes the core Daily notes settings to disk and waits until Obsidian has
 * read them, which it does in `onExternalSettingsChange`. Until then, the next
 * test in the same Obsidian would see the old ones. The wait is set up before
 * the write, so the reload cannot come first.
 */
export async function setDailyNotesConfig(obsidian: ObsidianApp, config: Record<string, string>) {
    await obsidian.page.evaluate(() => {
        const { instance } = window.app.internalPlugins.getPluginById("daily-notes");
        const reload = instance.onExternalSettingsChange;
        window.dailyNotesReread = new Promise<void>((reread) => {
            instance.onExternalSettingsChange = async () => {
                instance.onExternalSettingsChange = reload;
                await reload.call(instance);
                reread();
            };
        });
    });
    writeDailyNotesConfig(obsidian.vaultPath, config);
    await obsidian.page.evaluate(() => window.dailyNotesReread);
}

function freePort(): Promise<number> {
    return new Promise((res, rej) => {
        const srv = createServer();
        srv.on("error", rej);
        srv.listen(0, "127.0.0.1", () => {
            const { port } = srv.address() as { port: number };
            srv.close(() => res(port));
        });
    });
}

function noteBody(day: number): string {
    return [
        "---",
        `mood: day-${day}`,
        "tags:",
        "  - daily",
        "---",
        "",
        "## Morning",
        "",
        `Ran ${day} km before work. #running`,
        "",
        "### Warm-up",
        "",
        "Stretching first.",
        "",
        "## Evening",
        "",
        "- Groceries",
        "    - Milk",
        "    - Bread",
        "- Read a chapter of [[Reading list]], then [[Someday]], then [[Reading list#Later|what's next]]",
        "",
        "## Wide content",
        "",
        "| Day | Distance | Pace | Heart rate | Weather | Route | Notes |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        `| ${day} | 8 km | 5:12 | 148 | Overcast | Riverside loop | Felt easy |`,
        "",
        "```ts",
        "const wide = { alpha: 1, beta: 2, gamma: 3, delta: 4, epsilon: 5, zeta: 6, eta: 7, theta: 8 };",
        "```",
        "",
        "https://example.com/a/deliberately/long/path/that/has/no/spaces/to/break/at/so/it/must/wrap/mid-word?query=value",
        "",
        "## Tasks",
        "",
        "- [ ] Parent task",
        "    - [ ] Child task",
        "",
    ].join("\n");
}

/**
 * Creates a vault with `SEEDED_DAYS` daily notes and the built plugin
 * installed.
 */
function seedVault(): string {
    const vault = mkdtempSync(join(tmpdir(), "dns-vault-"));
    const config = join(vault, ".obsidian");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    mkdirSync(join(config, "plugins", PLUGIN_ID), { recursive: true });

    for (let daysBack = 0; daysBack < SEEDED_DAYS; daysBack++) {
        const date = seededDate(daysBack);
        writeFileSync(join(vault, "Notes", `${date}.md`), noteBody(SEEDED_DAYS - daysBack));
    }

    // What the test notes link to. [[Someday]] is left without a note. It is
    // long, so a link to its last heading has somewhere to scroll to.
    const books = Array.from({ length: 80 }, (_, i) => `- Book ${i + 1}`);
    writeFileSync(
        join(vault, "Reading list.md"),
        ["# Reading list", "", ...books, "", "## Later", "", "- Middlemarch", ""].join("\n")
    );

    writeDailyNotesConfig(vault, DAILY_NOTES_CONFIG);
    // Follow the system's light or dark setting, not Obsidian's own default.
    writeFileSync(join(config, "appearance.json"), JSON.stringify({ theme: "system" }));
    writeFileSync(join(config, "community-plugins.json"), JSON.stringify([PLUGIN_ID]));
    writeFileSync(join(config, "core-plugins.json"), JSON.stringify({ "daily-notes": true }));

    for (const asset of ["main.js", "manifest.json", "styles.css"]) {
        copyFileSync(join(REPO, asset), join(config, "plugins", PLUGIN_ID, asset));
    }
    return vault;
}

export interface WindowOnScreen {
    x: number;
    y: number;
    width: number;
    height: number;
    alpha: number;
}

export interface ObsidianApp {
    page: Page;
    vaultPath: string;
    isFrontmost: () => boolean;
    windowsOnScreen: () => WindowOnScreen[];
}

/** What a new worker needs to find a window that is already open. */
interface WindowRecord {
    port: number;
    userDataDir: string;
    vaultPath: string;
}

/** A window opened for a worker. */
export interface OpenWindow {
    app: ObsidianApp;
    /** Disconnects, and leaves the window open for the next worker. */
    leave: () => Promise<void>;
    /** Closes the window, so the next worker opens a new one. */
    discard: () => Promise<void>;
}

/**
 * The window for `slot`, opened the first time it is asked for. Playwright
 * starts new workers for each project and each set of worker fixtures, and the
 * window outlives them (D-196).
 */
export async function openWindow(slot: string): Promise<OpenWindow> {
    const recordFile = join(process.env.E2E_WINDOWS_DIR!, `${slot}.json`);
    const found = existsSync(recordFile) ? (JSON.parse(readFileSync(recordFile, "utf8")) as WindowRecord) : null;
    if (found && mainProcessPid(found.userDataDir) !== null) return attach(found, recordFile, false);
    if (found) removeWindow(found, recordFile);

    const record = await launch();
    writeFileSync(recordFile, JSON.stringify(record));
    return attach(record, recordFile, true);
}

function removeWindow({ userDataDir, vaultPath }: WindowRecord, recordFile: string): void {
    killByUserDataDir(userDataDir);
    rmSync(vaultPath, { recursive: true, force: true });
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(recordFile, { force: true });
}

async function attach(record: WindowRecord, recordFile: string, isNew: boolean): Promise<OpenWindow> {
    const { port, userDataDir, vaultPath } = record;
    let browser: Browser | null = null;
    // Defined before startup, so an error below still shuts the instance down.
    const discard = async () => {
        await browser?.close().catch(() => {});
        removeWindow(record, recordFile);
    };

    try {
        // Set up as soon as Playwright can reach the page. The focus grab
        // before that is the only one left.
        browser = await connectWithRetry(port);
        const page = isNew ? browser.contexts()[0]!.pages()[0]! : await mainWindow(browser);
        if (isNew) await startUp(page);
        // Playwright switches to light mode each time it attaches. null
        // restores the system setting.
        await page.emulateMedia({ colorScheme: null });
        // Makes sure the window is hidden, instead of trusting the last event.
        if (isNew && HIDES_WINDOW) await showCloaked(page);
        const connected = browser;
        return {
            app: observe(page, userDataDir, vaultPath),
            leave: () => connected.close(),
            discard,
        };
    } catch (error) {
        await discard();
        throw error;
    }
}

/** Starts a copy of Obsidian on a new vault and profile. */
async function launch(): Promise<WindowRecord> {
    const vaultPath = seedVault();
    const userDataDir = mkdtempSync(join(tmpdir(), "dns-userdata-"));
    writeFileSync(
        join(userDataDir, "obsidian.json"),
        JSON.stringify({
            vaults: { [VAULT_ID]: { path: vaultPath, ts: Date.now(), open: true } },
            updateDisabled: true,
        })
    );

    // Window bounds are saved for each vault. A window fully off screen is
    // refused (and centered at 1024x800 instead). A corner is moved to fit,
    // which is what we want.
    if (HIDES_WINDOW) {
        // The corner must be on some display, or Obsidian centers a full-size
        // window over the user's work. With an extended desktop, a position
        // past the edge is no longer moved to fit.
        const screen = secondaryScreen() ?? mainScreen();
        writeFileSync(
            join(userDataDir, `${VAULT_ID}.json`),
            JSON.stringify({
                ...MIN_WINDOW,
                x: screen.x + screen.width - MIN_WINDOW.width,
                y: screen.y + screen.height - MIN_WINDOW.height,
                isMaximized: false,
                zoom: 0,
            })
        );
    } else if (SHOW_WINDOW) {
        // Put a watched run on a second display, not over the user's work.
        const secondary = secondaryScreen();
        if (secondary) {
            writeFileSync(
                join(userDataDir, `${VAULT_ID}.json`),
                JSON.stringify({
                    width: Math.min(VIEWPORT.width, secondary.width - 80),
                    height: Math.min(VIEWPORT.height, secondary.height - 80),
                    x: secondary.x + 40,
                    y: secondary.y + 40,
                    isMaximized: false,
                    zoom: 0,
                })
            );
        }
    }

    const port = await freePort();
    const args = [
        `--user-data-dir=${userDataDir}`,
        `--remote-debugging-port=${port}`,
        ...NO_THROTTLE,
        ...(process.platform === "darwin" ? NO_ANIMATION : TWO_X_SCREEN),
    ];
    if (HIDES_WINDOW) launchHidden(args);
    else spawn(OBSIDIAN, args, { stdio: "ignore", detached: true }).unref();
    return { port, userDataDir, vaultPath };
}

/**
 * Goes through Obsidian's first-run steps until the plugin is running and the
 * window is hidden.
 */
async function startUp(page: Page): Promise<void> {
    const failures: string[] = [];
    page.on("console", (message) => {
        if (message.text().startsWith(`Plugin failure: ${PLUGIN_ID}`)) failures.push(message.text());
    });
    // The window is 300x200. Lay out the page at a normal size so scrolling
    // works.
    if (!SHOW_WINDOW) {
        if (HIDES_WINDOW) await cloakWindow(page);
        else await ignoreRealPointer(page);
        await layOut(page, VIEWPORT);
    }
    await page.waitForLoadState("domcontentloaded");
    // layoutReady fires once the workspace, and plugin loading, have finished.
    // eslint-disable-next-line no-restricted-syntax -- Obsidian sets window.app with no event; once per launch.
    await page.waitForFunction(() => window.app?.workspace?.layoutReady === true, null, {
        timeout: 60_000,
    });

    // A vault that comes with plugins shows a trust prompt, whose overlay
    // catches clicks.
    const trustButton = page.locator(".modal-container button", {
        hasText: "Trust author and enable plugins",
    });
    await trustButton.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    // The button loads the plugin after the click returns. Enabling it here as
    // well loaded it twice, and the second copy failed, so settings the tests
    // changed never reached the stream. Once every plugin has loaded, it opens
    // settings at Community plugins, to be closed below; closed earlier, they
    // open after and stay open.
    if (await trustButton.count()) {
        await trustButton.click();
        // eslint-disable-next-line no-restricted-syntax -- Obsidian opens the pane with no event; once per launch.
        await page.waitForFunction(() => window.app.setting.activeTab?.id === "community-plugins", null, {
            timeout: 30_000,
        });
    } else
        await page.evaluate(async (pluginId) => {
            const plugins = window.app.plugins;
            // Restricted mode blocks community plugins, so the test turns it
            // off.
            if (!plugins.enabled) await plugins.setEnable(true);
            if (!plugins.plugins[pluginId]) await plugins.enablePlugin(pluginId);
        }, PLUGIN_ID);
    // eslint-disable-next-line no-restricted-syntax -- Obsidian loads plugins with no event; once per launch.
    await page.waitForFunction((pluginId) => Boolean(window.app.plugins.plugins[pluginId]), PLUGIN_ID, {
        timeout: 30_000,
    });

    // An open settings pane keeps the leaf deferred, and a deferred view never
    // renders.
    await page.evaluate(() => window.app.setting?.close?.());
    await expect(page.locator(".modal-container")).toHaveCount(0);
    expect(failures, "the plugin loads once, without an error").toEqual([]);
}

/** The app as tests see it. */
function observe(page: Page, userDataDir: string, vaultPath: string): ObsidianApp {
    const isFrontmost = () => {
        const pid = mainProcessPid(userDataDir);
        return pid !== null && systemEvents(pid, "get frontmost") === "true";
    };

    const windowsOnScreen = () => {
        const pid = mainProcessPid(userDataDir);
        return pid === null ? [] : onScreen(pid);
    };

    return { page, vaultPath, isFrontmost, windowsOnScreen };
}

/**
 * LaunchServices with -g -j: starts hidden and never takes the focus. `open`
 * returns no process id, so cleanup matches the user-data-dir, which also finds
 * the helper processes.
 */
function launchHidden(args: string[]): void {
    execFileSync("open", ["-n", "-g", "-j", "-a", OBSIDIAN_BUNDLE, "--args", ...args], { stdio: "ignore" });
}

/** The main display's size, so the window can be put in its far corner. */
function screenSize(): { width: number; height: number } {
    try {
        const out = execFileSync("osascript", ["-e", 'tell application "Finder" to get bounds of window of desktop'], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        });
        const [, , width, height] = out.split(",").map((n) => Number(n.trim()));
        if (width && height) return { width, height };
    } catch {
        // Use a size that no display is much bigger than. macOS moves the
        // window to fit anyway.
    }
    return { width: 5000, height: 3000 };
}

interface Screen {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * The main display's size, or, if macOS won't say, a size that no display is
 * much bigger than.
 */
function mainScreen(): Screen {
    const { width, height } = screenSize();
    return { x: 0, y: 0, width, height };
}

/**
 * The display next to the main one, in the top-left coordinates Obsidian saves
 * window bounds in. NSScreen reports Cocoa frames, with the origin at the
 * bottom left and y going up.
 */
function secondaryScreen(): Screen | null {
    const script =
        "ObjC.import('AppKit'); $.NSScreen.screens.js.map(s => " +
        "[s.frame.origin.x, s.frame.origin.y, s.frame.size.width, s.frame.size.height].join(',')).join(';')";
    try {
        const out = execFileSync("osascript", ["-l", "JavaScript", "-e", script], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        const frames = out.split(";").map((frame) => frame.split(",").map(Number));
        const mainHeight = frames[0]?.[3];
        const second = frames[1];
        if (!mainHeight || !second) return null;
        const [x, y, width, height] = second as [number, number, number, number];
        return { x, y: mainHeight - (y + height), width, height };
    } catch {
        return null;
    }
}

/**
 * Gets the window out of the user's way from inside the app, but keeps it on
 * screen. A hidden window can drop to one or two frames a second, for good
 * (D-124). Shown fully transparent, with clicks passing through, it renders
 * like any other window.
 *
 * `open -g -j` stops LaunchServices from bringing it to the front, but not
 * Obsidian from doing so itself: at first paint, when the vault opens, and on
 * the reload that `emulateMobile` causes. When it takes the focus, the app is
 * hidden, which gives the focus back, and the window is shown again without the
 * focus. An accessory process has no menu bar, and macOS will not bring it to
 * the front, so it stops taking the focus, instead of having it undone each
 * time. The listeners cover the window between launch and this call. A reload
 * removes them, and the policy with them, so callers set them up again.
 */
async function cloakWindow(page: Page): Promise<void> {
    // The preload script sets up the bridge. On a busy machine, Playwright can
    // attach before it runs.
    // eslint-disable-next-line no-restricted-syntax -- Electron's preload sets the bridge with no event; once per launch.
    await page.waitForFunction(() => window.electron?.remote !== undefined, null, { polling: 10 });
    await page.evaluate(async () => {
        const { remote } = window.electron;
        /** The parts of Electron's BrowserWindow that the guard uses. */
        type Win = {
            isVisible(): boolean;
            showInactive(): void;
            setOpacity(opacity: number): void;
            setIgnoreMouseEvents(ignore: boolean): void;
            on(event: string, listener: () => void): void;
        };
        const windows = (): Win[] => remote.BrowserWindow.getAllWindows();
        const cloak = (win: Win) => {
            win.setOpacity(0);
            win.setIgnoreMouseEvents(true);
        };
        /**
         * Resolves once the windows are shown again. The hide happens later,
         * and would undo a show before it.
         */
        const handBackFocus = () =>
            new Promise<void>((resolve) => {
                const shown = windows().filter((win) => win.isVisible());
                remote.app.hide();
                const giveUp = Date.now() + 2000;
                const showOnceHidden = () => {
                    // eslint-disable-next-line no-restricted-syntax -- macOS reports no event once the app is hidden; once per launch.
                    if (!remote.app.isHidden() && Date.now() < giveUp) return void setTimeout(showOnceHidden, 10);
                    for (const win of shown) win.showInactive();
                    resolve();
                };
                showOnceHidden();
            });
        // On desktop, settings open in a window of their own.
        const guard = (win: Win) => {
            cloak(win);
            win.on("show", () => cloak(win));
            win.on("focus", () => void handBackFocus());
        };
        windows().forEach(guard);
        remote.app.on("browser-window-created", (_event: unknown, win: Win) => guard(win));
        remote.app.setActivationPolicy("accessory");
        await handBackFocus();
    });
}

/**
 * Where the window shows, as on CI's virtual display, the display's own
 * pointer sits over it. A move of that pointer reaches the page between the
 * tests' moves, and can leave a link a test is hovering. The tests' input goes
 * to the page directly, so it still arrives.
 */
async function ignoreRealPointer(page: Page): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- Electron's preload sets the bridge with no event; once per launch.
    await page.waitForFunction(() => window.electron?.remote !== undefined, null, { polling: 10 });
    await page.evaluate(() => {
        type Win = { setIgnoreMouseEvents(ignore: boolean): void };
        const { remote } = window.electron;
        const ignore = (win: Win) => win.setIgnoreMouseEvents(true);
        remote.BrowserWindow.getAllWindows().forEach(ignore);
        remote.app.on("browser-window-created", (_event: unknown, win: Win) => ignore(win));
    });
}

/** Shows the hidden main window, whatever state startup left it in. */
async function showCloaked(page: Page): Promise<void> {
    await page.evaluate(() => {
        const win = window.electron.remote.getCurrentWindow();
        win.setOpacity(0);
        win.setIgnoreMouseEvents(true);
        // Even when Electron says it is visible, because it says so while the
        // app is hidden.
        win.showInactive();
    });
}

/**
 * A process's windows on screen, as the window server sees them. System Events
 * lists none for a window shown again after its app was hidden.
 */
function onScreen(pid: number): WindowOnScreen[] {
    const script =
        "ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject(" +
        "$.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))).filter(w => " +
        `w.kCGWindowOwnerPID === ${pid} && w.kCGWindowLayer === 0).map(w => ({ ` +
        "x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, " +
        "height: w.kCGWindowBounds.Height, alpha: w.kCGWindowAlpha })))";
    const out = execFileSync("osascript", ["-l", "JavaScript", "-e", script], { encoding: "utf8" });
    return JSON.parse(out) as WindowOnScreen[];
}

/**
 * Runs one System Events statement for a process. Null when the process cannot
 * be reached yet.
 */
function systemEvents(pid: number, statement: string): string | null {
    try {
        const script = `tell application "System Events" to tell (first process whose unix id is ${pid}) to ${statement}`;
        return execFileSync("osascript", ["-e", script], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        return null;
    }
}

/**
 * The Electron main process for this run: our user-data-dir, and no --type=
 * flag, which helpers have.
 */
function mainProcessPid(userDataDir: string): number | null {
    const ps = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
    for (const line of ps.split("\n")) {
        if (!line.includes(userDataDir) || line.includes("--type=")) continue;
        const pid = Number(line.trim().split(/\s+/)[0]);
        if (Number.isFinite(pid)) return pid;
    }
    return null;
}

/** Kills every process whose command line includes this run's user-data-dir. */
function killByUserDataDir(userDataDir: string): void {
    for (const signal of ["-TERM", "-KILL"]) {
        try {
            execFileSync("pkill", [signal, "-f", userDataDir], { stdio: "ignore" });
        } catch {
            // pkill exits with 1 when nothing matched, which means the process
            // is already gone.
        }
    }
}

/** Obsidian needs a moment before the debugging port accepts connections. */
async function connectWithRetry(port: number): Promise<Browser> {
    const deadline = Date.now() + 60_000;
    let lastError: unknown;
    while (Date.now() < deadline) {
        try {
            return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        } catch (error) {
            lastError = error;
            // Checked often, because the window is not protected until this
            // connects.
            // eslint-disable-next-line no-restricted-syntax -- the port has no event; once per launch.
            await new Promise((r) => setTimeout(r, 50));
        }
    }
    throw new Error(`Could not attach to Obsidian on port ${port}: ${String(lastError)}`);
}

/**
 * The window that runs Obsidian's app. A pop-out window or the settings window
 * an earlier test opened may still be closing, and may come first in the list.
 */
async function mainWindow(browser: Browser): Promise<Page> {
    for (const page of browser.contexts()[0]!.pages()) {
        const isMain = await page.evaluate(() => window.app !== undefined).catch(() => false);
        if (isMain) return page;
    }
    throw new Error("Obsidian's main window is not open");
}

interface TestFixtures {
    freshPluginState: void;
    projectLayout: void;
}

interface WorkerFixtures {
    obsidian: ObsidianApp;
    /**
     * Set for each project. Every test runs once as desktop and once as a
     * phone.
     */
    mobileLayout: boolean;
    /**
     * Whether the plugin runs as the iOS app. Obsidian emulates it only on
     * macOS; elsewhere the mobile project takes the path Android does (D-227).
     */
    iosApp: boolean;
}

/**
 * Undoes what an earlier test left in the shared instance, because the test
 * order is not fixed. That includes its notices: on a phone they cover the
 * first note, and a click under one retries, scrolling the stream each time.
 */
/**
 * Defines `window.visibleTop`: the top of what shows of a pane. Before each
 * test, as tests share a window, and on opening a stream, as a test may have
 * reloaded Obsidian.
 */
async function defineVisibleTop(page: Page): Promise<void> {
    await page.evaluate(() => {
        // "auto" where nothing covers the pane's top.
        window.visibleTop = (pane) =>
            pane.getBoundingClientRect().top + (parseFloat(getComputedStyle(pane).scrollPaddingTop) || 0);
    });
}

async function resetPluginState(page: Page): Promise<void> {
    await page.evaluate(resetPluginInPage, PLUGIN_ID);
    await page.mouse.move(0, 0);
}

/**
 * True once a test in this worker has failed. What that test left behind must
 * not reach the next worker, so its window is closed.
 */
let testFailed = false;

/**
 * One Obsidian instance for each worker at a time. Tests share it, and each
 * opens a new view.
 */
export const test = base.extend<TestFixtures, WorkerFixtures>({
    freshPluginState: [
        async ({ obsidian }, use, testInfo) => {
            await resetPluginState(obsidian.page);
            await defineVisibleTop(obsidian.page);
            const stopWatching = await watchForFreeze(obsidian.page, (text) => console.log(text));
            await use();
            await obsidian.page.evaluate(closeStreams);
            await stopWatching();
            if (testInfo.status !== testInfo.expectedStatus) testFailed = true;
        },
        { auto: true },
    ],
    // A test's own session may have set the viewport, and removed it when it
    // ended.
    projectLayout: [
        async ({ obsidian, mobileLayout }, use) => {
            if (mobileLayout) await layOut(obsidian.page, PHONE_VIEWPORT);
            else if (!SHOW_WINDOW) await layOut(obsidian.page, VIEWPORT);
            await use();
        },
        { auto: true },
    ],
    mobileLayout: [false, { scope: "worker", option: true }],
    iosApp: [async ({ mobileLayout }, use) => use(mobileLayout && process.platform === "darwin"), { scope: "worker" }],
    obsidian: [
        async ({ mobileLayout }, use: (app: ObsidianApp) => Promise<void>, workerInfo) => {
            const { app, leave, discard } = await openWindow(`${workerInfo.parallelIndex}`);
            await matchLayout(app.page, mobileLayout);
            await use(app);
            await (testFailed ? discard() : leave());
        },
        { scope: "worker", timeout: 120_000 },
    ],
});

/**
 * Puts the instance in the project's layout, if an earlier worker left it in
 * the other one. is-mobile comes from emulateMobile, and is-phone only from a
 * narrow viewport. The bugs this catches, such as a wide table pushing the page
 * sideways, or a cursor suggesting a tap that does nothing, need both.
 */
async function matchLayout(page: Page, mobile: boolean): Promise<void> {
    if ((await page.evaluate(() => window.app.isMobile)) === mobile) return;
    if (mobile) await layOut(page, PHONE_VIEWPORT);
    await page.evaluate((mobile) => window.app.emulateMobile(mobile), mobile);
    // emulateMobile removes the workspace and builds it again. Every leaf is
    // removed with it, so tests must open their own view afterwards (they all
    // do).
    // eslint-disable-next-line no-restricted-syntax -- Obsidian rebuilds the workspace with no event; once per switch.
    await page.waitForFunction(() => window.app?.workspace?.layoutReady === true, null, { timeout: 60_000 });
    // The reload shows the window again, and removed the guard.
    if (HIDES_WINDOW) await cloakWindow(page);
}

/**
 * Each page's layout session. When a session is detached, its viewport setting
 * goes with it.
 */
const layoutSessions = new WeakMap<Page, CDPSession>();

/** Lays out the page at a size its small window cannot give it. */
async function layOut(page: Page, viewport: { width: number; height: number }): Promise<void> {
    let cdp = layoutSessions.get(page);
    if (!cdp) {
        cdp = await page.context().newCDPSession(page);
        layoutSessions.set(page, cdp);
    }
    // Setting the same size again is ignored, even if another session's detach
    // cleared it.
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false });
}

/** The option playwright.config.ts sets for each project. */
export interface MobileLayoutOptions {
    mobileLayout: boolean;
}

/** The viewport each project lays out at. */
export const LAYOUT_VIEWPORT = { desktop: VIEWPORT, mobile: PHONE_VIEWPORT };

/**
 * The stream's column, not the copy of it that the template is measured in
 * while the stream opens.
 */
export const STREAM = ".daily-notes-stream-container";

/**
 * Waits until Obsidian has indexed every note written so far and resolved their
 * links. A note counts as being indexed as soon as its write returns.
 */
export async function untilIndexed(page: Page): Promise<void> {
    await page.evaluate(
        () =>
            new Promise<void>((indexed) =>
                (window.app.metadataCache as unknown as { onCleanCache(callback: () => void): void }).onCleanCache(
                    indexed
                )
            )
    );
}

/**
 * Closes every tab of each view type. Closing the last tab removes its tab
 * group, and Obsidian puts a new one in its place in a microtask. That has run
 * once this returns, so a tab opened after it does not land in the removed
 * group.
 */
export async function closeLeaves(page: Page, types: string[]): Promise<void> {
    await page.evaluate((types) => {
        for (const type of types) window.app.workspace.detachLeavesOfType(type);
    }, types);
}

/**
 * Opens a *new* stream view and returns its container locator once the stream
 * has settled. Tests share one Obsidian instance, so an existing view would
 * bring the previous test's loaded notes and scroll position into this one. A
 * test that acts while the notes are still drawn races the plugin: a heading
 * folded then was drawn again unfolded, in the README's collapse screenshot.
 */
export async function openStream(page: Page) {
    // A note a test just wrote is drawn as it was until it is indexed.
    await untilIndexed(page);
    await closeLeaves(page, ["daily-notes-stream-view"]);
    // What Open stream does, awaited: it resolves once the stream is shown.
    // Its leaf is not returned: Playwright would copy it out of the page, and
    // the page crashes on what the leaf holds.
    await page.evaluate(async () => {
        await window.app.plugins.plugins["daily-notes-stream"].activateView();
    });
    await defineVisibleTop(page);
    const container = page.locator(STREAM);
    await expect(container).toBeVisible();
    await expect(container.locator(".daily-note-block").first()).toBeVisible();
    await untilSettled(page);
    return container;
}

/**
 * Keeps each note at the top in turn until its height is remembered, then waits
 * until scrolling counts as stopped. Moving a screen at a time skips notes,
 * because a note above the screen growing from its estimate moves the page
 * further.
 */
export async function scrollThroughStream(container: Locator) {
    const blocks = container.locator(".daily-note-block");
    const pane = container.locator("xpath=..");
    const page = container.page();
    for (let i = 0; i < SEEDED_DAYS; i++) {
        // The next batch loads when the end comes into view.
        if ((await blocks.count()) <= i) {
            await pane.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
            await untilSettled(page);
        }
        expect(await blocks.count()).toBeGreaterThan(i);
        const block = blocks.nth(i);
        const path = await block.getAttribute("data-source-path");
        await block.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
        await untilSettled(page);
        const remembered = await block.evaluate((el) => {
            const notes: [string, [string, number][]][] =
                window.app.plugins.plugins["daily-notes-stream"].layoutMemory.notes.toJSON().heights;
            return notes.some(([, heights]) => heights.some(([key]) => key === el.dataset.sourcePath));
        });
        expect(remembered, `${path} is remembered`).toBe(true);
    }
}

/** Creates `files`, and waits until Obsidian has resolved the links in each. */
export async function createNotes(page: Page, files: Record<string, string>): Promise<void> {
    await page.evaluate(async (entries) => {
        const { metadataCache, vault } = window.app;
        const unresolved = new Set(entries.map(([path]) => path));
        if (unresolved.size === 0) return;
        const resolved = new Promise<void>((done) => {
            const ref = metadataCache.on("resolve", (file: { path: string }) => {
                unresolved.delete(file.path);
                if (unresolved.size > 0) return;
                metadataCache.offref(ref);
                done();
            });
        });
        for (const [path, body] of entries) {
            const folder = path.split("/").slice(0, -1).join("/");
            if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
            await vault.create(path, body);
        }
        await resolved;
    }, Object.entries(files));
}

/**
 * Waits until the stream has read every note while idle (D-263). The reads run
 * one after another once their timer fires, so `untilSettled` does not wait
 * for them: this hears each read end.
 */
export async function untilIdleReadsDone(page: Page): Promise<void> {
    await page.evaluate(
        () =>
            new Promise<void>((done) => {
                const reader = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view.idleReads;
                if (reader.unread.length === 0) return done();
                const read = reader.read;
                reader.read = async (file: unknown) => {
                    try {
                        return await read(file);
                    } finally {
                        if (reader.unread.length === 0) {
                            reader.read = read;
                            done();
                        }
                    }
                };
            })
    );
}

/**
 * Does `act`, which opens a stream, and waits until the stream is open and
 * settled. The ribbon icon, the commands and Show in stream each open it
 * through the plugin's `activateView`, which resolves once it is shown.
 */
export async function untilStreamOpened(page: Page, act: () => Promise<unknown>): Promise<void> {
    await page.evaluate(() => {
        const plugin = window.app.plugins.plugins["daily-notes-stream"];
        window.streamOpened = new Promise<void>((opened) => {
            plugin.activateView = async function (this: unknown, ...args: unknown[]) {
                delete plugin.activateView;
                try {
                    return await plugin.activateView.call(this, ...args);
                } finally {
                    opened();
                }
            };
        });
    });
    await act();
    await page.evaluate(() => window.streamOpened);
    await untilSettled(page);
}

/**
 * Does `act`, and waits until a leaf has opened `path`. Every way Obsidian
 * opens a note, from a link, a menu or a command, ends in
 * `WorkspaceLeaf.openFile`, which resolves once the note is shown. The wait is
 * set up before `act`, so the open cannot come first.
 */
export async function untilOpened(page: Page, path: string, act: () => Promise<void>): Promise<void> {
    await page.evaluate((path) => {
        const leaf = Object.getPrototypeOf(window.app.workspace.getMostRecentLeaf());
        const own = leaf.openFile;
        window.noteOpened = new Promise<void>((opened) => {
            leaf.openFile = async function (this: unknown, file: { path: string }, ...rest: unknown[]) {
                await own.call(this, file, ...rest);
                if (file.path !== path) return;
                leaf.openFile = own;
                opened();
            };
        });
    }, path);
    await act();
    await page.evaluate(() => window.noteOpened);
}

/**
 * Scrolls `target`'s pane by what `off` measures, twice, then checks that it
 * measures under 2 px. Notes above change height as they render, so the first
 * scroll may not land; the second comes once the stream has settled.
 */
export async function landScroll(target: Locator, off: () => Promise<number>) {
    for (let scroll = 0; scroll < 2; scroll++) {
        const by = await off();
        await target.evaluate((el, by) => (el.closest(".view-content")!.scrollTop += by), by);
        await untilSettled(target.page());
    }
    expect(Math.abs(await off())).toBeLessThan(2);
}

/**
 * Scrolls `pane` to its end, once the stream has settled each time, until
 * `reached` says so, at most once for each seeded note. Each batch loads when
 * the end comes into view, and a note growing above can put the end out of
 * reach again.
 */
export async function scrollToEndUntil(pane: Locator, reached: () => Promise<boolean>) {
    for (let batch = 0; batch < SEEDED_DAYS && !(await reached()); batch++) {
        await pane.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
        await untilSettled(pane.page());
    }
    expect(await reached()).toBe(true);
}

/** Scrolls `pane` to its end until `note` has loaded (`scrollToEndUntil`). */
export function scrollToEndUntilLoaded(pane: Locator, note: Locator) {
    return scrollToEndUntil(pane, async () => (await note.count()) === 1);
}

/** Scrolls `path`'s top a fifth of the way down, below the note above. */
export async function scrollToNote(container: Locator, path: string) {
    const block = container.locator(`.daily-note-block[data-source-path="${path}"]`);
    await landScroll(block, () =>
        block.evaluate((el) => {
            const pane = el.closest(".view-content")!;
            return el.getBoundingClientRect().top - window.visibleTop(pane) - pane.clientHeight * 0.2;
        })
    );
}

/**
 * Scrolls the top of `path`'s title to `by` px below the middle of
 * what shows of the pane, or above it for a negative `by`.
 */
export async function scrollTitleToMiddle(container: Locator, path: string, by: number) {
    const title = container.locator(`.daily-note-block[data-source-path="${path}"] > .daily-note-header`);
    await landScroll(title, () =>
        title.evaluate((el, by) => {
            const pane = el.closest(".view-content")!;
            const middle = (window.visibleTop(pane) + pane.getBoundingClientRect().bottom) / 2;
            return el.getBoundingClientRect().top - middle - by;
        }, by)
    );
}

/**
 * Waits until every animation on the page that ends has finished, such as a
 * prompt sliding up. A spinner never ends. Obsidian holds a phone's prompt or
 * menu below the screen for two frames before it slides, with no animation yet,
 * so those pass first.
 */
export function untilAnimationsEnd(page: Page) {
    return page.evaluate(async () => {
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await frame();
        await frame();
        await Promise.all(
            document
                .getAnimations()
                .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
                // A cancelled one rejects, and is over too.
                .map((animation) => animation.finished.catch(() => {}))
        );
    });
}

/**
 * Does `act`, which changes the pane's width, and waits until Obsidian has
 * told the stream, which it does late, and the stream has settled.
 */
export async function resizeStream(page: Page, act: () => Promise<unknown>) {
    await page.evaluate(() => {
        const view = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view;
        const own = view.onResize;
        window.streamResized = new Promise<void>((resized) => {
            view.onResize = function (this: unknown) {
                view.onResize = own;
                own.call(this);
                resized();
            };
        });
    });
    await act();
    await untilAnimationsEnd(page);
    await page.evaluate(() => window.streamResized);
    await untilSettled(page);
}

/**
 * Does `act`, which starts a smooth scroll of `pane`, and waits until it has
 * ended and the stream has settled. The browser fires `scrollend` once a
 * smooth scroll ends; the listener is added first, so it cannot be missed.
 */
export async function untilScrollEnds(pane: Locator, act: () => Promise<void>) {
    await pane.evaluate((el) => {
        window.scrollEnded = new Promise<void>((ended) =>
            el.addEventListener("scrollend", () => ended(), { once: true })
        );
    });
    await act();
    await pane.page().evaluate(() => window.scrollEnded);
    await untilSettled(pane.page());
}

/**
 * Unloads a note scrolled out of the layout, as going past the unloading
 * distance would once scrolling stops (ADR 0023). No test vault is twelve pane
 * heights tall around it.
 */
export async function unloadFar(note: Locator) {
    await untilSettled(note.page());
    expect(await note.getAttribute("class")).toMatch(/\bis-far\b/);
    await note.evaluate((el) => {
        const view = window.app.workspace.getLeavesOfType("daily-notes-stream-view")[0]!.view as unknown as {
            stream: { window: { unload(block: HTMLElement): void } };
        };
        view.stream.window.unload(el as HTMLElement);
    });
    // It empties the note once the pane has been still a moment.
    await untilSettled(note.page());
    expect(await note.getAttribute("class")).toMatch(/\bis-unloaded\b/);
}

/**
 * Runs `body` with Obsidian's text size at `px`, then sets it back to the
 * default. Since 1.14, the size is saved for each device, in localStorage. The
 * vault's `baseFontSize` is only read while that is not set.
 */
export async function atTextSize(page: Page, px: number, body: () => Promise<void>) {
    const setTextSize = (size: number | null) =>
        page.evaluate((size) => {
            window.app.saveLocalStorage("base-font-size", size);
            window.app.updateFontSize();
        }, size);
    await setTextSize(px);
    try {
        await body();
    } finally {
        await setTextSize(null);
    }
}

/**
 * Runs `body` with iOS's text size setting at `scale`, as Obsidian on a phone
 * sets it, then sets it back. At any value other than 1, a size that ignores
 * the setting shows up.
 */
export async function atTextScale(page: Page, scale: number, body: () => Promise<void>) {
    await page.evaluate((s) => document.documentElement.style.setProperty("--preferred-text-scale", `${s}`), scale);
    try {
        await body();
    } finally {
        await page.evaluate(() => document.documentElement.style.removeProperty("--preferred-text-scale"));
    }
}

/**
 * Runs `body` with the vault's setting `key` at `value`, then as before, unset
 * if it was. Each change is saved at once. Obsidian saves a change a second
 * later, and 500 ms after a save it reloads the file into memory: a setting set
 * back in between came back from the file, and reached later tests.
 */
export async function withSetting(page: Page, key: string, value: unknown, body: () => Promise<void>) {
    const set = (value: unknown) =>
        page.evaluate(
            async ({ key, value }) => {
                const vault = window.app.vault as typeof window.app.vault & {
                    config: Record<string, unknown>;
                    requestSaveConfig: { run(): Promise<void> | undefined };
                };
                // As saved: `getConfig` gives the default for an unset one.
                const was = vault.config[key];
                vault.setConfig(key, value);
                await vault.requestSaveConfig.run();
                return was;
            },
            { key, value }
        );
    const was = await set(value);
    try {
        await body();
    } finally {
        await set(was);
    }
}

/** A plugin that hands Obsidian's `Platform` to the page, for `phoneAs`. */
const PLATFORM_PLUGIN = "e2e-platform";

/**
 * Makes phone mode act as `os`. Obsidian's phone mode acts as iOS on a Mac and
 * as Android elsewhere, and only plugins can reach its `Platform`. From the
 * next view opened, the stream takes that platform's path. Returns a function
 * that undoes it, because tests share the instance.
 */
export async function phoneAs(obsidian: ObsidianApp, os: "ios" | "android"): Promise<() => Promise<void>> {
    const dir = join(obsidian.vaultPath, ".obsidian", "plugins", PLATFORM_PLUGIN);
    mkdirSync(dir, { recursive: true });
    const manifest = { id: PLATFORM_PLUGIN, name: "E2E platform", version: "1.0.0", minAppVersion: "1.0.0" };
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    writeFileSync(
        join(dir, "main.js"),
        `const { Plugin, Platform } = require("obsidian");
module.exports = class extends Plugin { onload() { window.obsidianPlatform = Platform; } };`
    );
    const was = await obsidian.page.evaluate(
        async ({ id, ios }) => {
            await window.app.plugins.loadManifests();
            await window.app.plugins.enablePlugin(id);
            const platform = window.obsidianPlatform!;
            const was = platform.isIosApp;
            platform.isIosApp = ios;
            return was;
        },
        { id: PLATFORM_PLUGIN, ios: os === "ios" }
    );
    return () =>
        obsidian.page.evaluate((was) => {
            window.obsidianPlatform!.isIosApp = was;
        }, was);
}

/**
 * Makes Chromium act as iOS's WebKit, which does not keep the scroll position.
 * From the next view opened, the stream keeps the reader's place itself.
 * `restoreScrollAnchoring` undoes it, because tests share the instance.
 */
export async function withoutScrollAnchoring(page: Page) {
    await page.evaluate(() => {
        const supports = CSS.supports.bind(CSS);
        (window as unknown as { realSupports: typeof supports }).realSupports = supports;
        CSS.supports = ((...args: [string, string]) =>
            args[0] === "overflow-anchor" ? false : supports(...args)) as typeof CSS.supports;
    });
}

/**
 * Does nothing where `withoutScrollAnchoring` did not run, as after a test that
 * skipped first.
 */
export async function restoreScrollAnchoring(page: Page) {
    await page.evaluate(() => {
        const { realSupports } = window as unknown as { realSupports?: typeof CSS.supports };
        if (realSupports) CSS.supports = realSupports;
    });
}

/**
 * How long the workload takes in each instance unthrottled, timed once.
 */
const machineWorkloadMs = new WeakMap<Page, number>();

/**
 * Slows the CPU down to a slow phone's speed, for timings taken in the mobile
 * project, whose Chromium otherwise runs at laptop speed. It slows it by as
 * much as makes the workload take as long on this machine as on that phone
 * (`phone-speed.ts`). The stream must be open. Returns a function that undoes
 * it, because tests share the instance.
 */
export async function emulatePhoneCpu(page: Page): Promise<() => Promise<void>> {
    let machineMs = machineWorkloadMs.get(page);
    if (machineMs === undefined) {
        machineMs = await page.evaluate(timeWorkload, WORKLOAD_NOTE);
        machineWorkloadMs.set(page, machineMs);
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuSlowdown(machineMs, TARGET_PHONE_WORKLOAD_MS) });
    return async () => {
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        await cdp.detach();
    };
}

/**
 * Closes every search pane. Tests share one Obsidian instance, so a search
 * opened by an earlier test would still be on screen, and this test could match
 * it.
 */
export async function closeSearchPanes(page: Page) {
    await page.evaluate(() => window.app.workspace.detachLeavesOfType("search"));
}

/**
 * Clicks `target` in a view's header. On a phone, Auto full screen, on by
 * default, hides the header while the stream scrolls down (D-249). Obsidian
 * shows it again on any press, which it hears as a mousedown on the window.
 * The press goes to the window alone: a real one at the top of the screen
 * could land on a link in the text under the hidden header, and open it. A
 * scroll the test just made may hide the header once the stream handles it,
 * so the press waits until Obsidian has recorded the pane's place.
 */
export async function clickInHeader(page: Page, target: Locator): Promise<void> {
    await target.evaluate(
        (el) =>
            new Promise<void>((recorded) => {
                const navbar = window.app.mobileNavbar;
                const pane = el
                    .closest(".workspace-leaf-content")!
                    .querySelector<HTMLElement>(":scope > .view-content")!;
                const isRecorded = () => !navbar || (navbar.scrollTops.get(pane) ?? 0) === pane.scrollTop;
                if (isRecorded()) return recorded();
                // Added after the view's own listener, so it runs after the
                // view has told the navbar.
                pane.addEventListener("scroll", function heard() {
                    if (!isRecorded()) return;
                    pane.removeEventListener("scroll", heard);
                    recorded();
                });
            })
    );
    await page.evaluate(() => {
        if (document.body.classList.contains("is-hidden-nav")) window.dispatchEvent(new MouseEvent("mousedown"));
    });
    await expect(page.locator("body")).not.toHaveClass(/\bis-hidden-nav\b/);
    await target.click();
}

/** Waits until every stream view has settled (see `settleStreams`). */
export async function untilSettled(page: Page): Promise<void> {
    await page.evaluate(settleStreams);
}

export { expect };
