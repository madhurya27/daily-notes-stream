import { describe, it, expect, beforeEach, afterEach, vi, type Mocked } from "vitest";
import { Notice, Platform, TAbstractFile, TFile, moment } from "../mocks/obsidian";
import { NoteStream } from "../../src/stream/note-stream";
import { NOTE_CONTENT_CLASS, type NoteRenderer } from "../../src/render/note-renderer";
import type { NoteWindowManager } from "../../src/stream/note-window";
import type { InfiniteScrollController } from "../../src/stream/infinite-scroll";
import type { ScrollBoxGuard } from "../../src/stream/scroll-box-guard";
import type { FrameDeferral } from "../../src/stream/frame-deferral";
import { DailyNoteService, type NoteFilter } from "../../src/notes/daily-note-service";
import { ParsedDates } from "../../src/notes/parsed-dates";
import { __mockSettings, __setMockSettings } from "../mocks/daily-notes";
import { NoteHeights } from "../../src/stream/note-heights";
import { youtubeThumbnail } from "../../src/render/video-thumbnails";
import { webPageLink } from "../../src/render/web-page-links";
import { BASE_SLOT_CLASS } from "../../src/render/bases/bases-as-cards";
import { flushPromises } from "../stream-view-fixture";
import { SCROLL_IDLE_MS } from "../../src/stream/scroll-anchor";
import type { PaneStillness } from "../../src/stream/still-clock";
import { STALL_MS } from "../../src/stream/stall-warning";
import { CHANGE_DEBOUNCE_MS } from "../../src/stream/note-stream";
import { ViewTimers } from "../../src/stream/view-timers";
import { SETTLE_MS } from "../../src/stream/height-hold";

/** What the stream created its window with, besides what it calls on it. */
type FakeWindow = Omit<Mocked<NoteWindowManager>, "enqueue" | "layoutChanges"> & {
    /** The stream's queue, which the window's renders run through. */
    enqueue: (task: () => Promise<void>) => Promise<void>;
    /** A getter on the real one. A test counts a render by hand. */
    layoutChanges: number;
    memory: {
        heights: NoteHeights;
        layoutOf: () => string;
    };
};
type FakeScroll = Mocked<InfiniteScrollController>;
type FakeGuard = Mocked<ScrollBoxGuard>;
type FakeFrames = Mocked<FrameDeferral>;
/** What the stream created each one with, besides what it calls on it. */
const fakes = vi.hoisted(() => ({
    windows: [] as FakeWindow[],
    scrolls: [] as FakeScroll[],
    guards: [] as FakeGuard[],
    frames: [] as FakeFrames[],
}));

// Both need a layout, which jsdom does not have, and have their own tests. The
// window manager returns empty blocks with the same keys the renderer uses.
vi.mock("../../src/stream/note-window", () => ({
    NoteWindowManager: class {
        attach = vi.fn();
        detach = vi.fn();
        remove = vi.fn();
        render = vi.fn();
        isDrawn = vi.fn().mockReturnValue(true);
        keepDrawn = vi.fn(() => () => {});
        onResize = vi.fn();
        forgetHeights = vi.fn();
        onScroll = vi.fn();
        onTouch = vi.fn();
        onFingerDown = vi.fn();
        onFingerUp = vi.fn();
        scrollToTop = vi.fn();
        onWheel = vi.fn();
        refresh = vi.fn().mockResolvedValue(undefined);
        streamScrolled = vi.fn();
        onLayoutMoved = vi.fn(() => () => {});
        readerStep = vi.fn(() => 0);
        handOver = vi.fn();
        // As the real one: what is owed goes into the scroll first.
        moveScroll = vi.fn((move: () => void) => {
            this.handOver();
            move();
        });
        // Still unless a test says otherwise; the real one has its own tests.
        clock = { isStill: vi.fn(() => true), whenStill: vi.fn(), cancel: vi.fn() };
        layoutChanges = 0;
        memory: unknown;
        add = vi.fn((file: { path: string }) => placeholder(file.path));
        keepingTop = vi.fn((add: () => void) => add());
        constructor(
            _renderer: unknown,
            readonly enqueue: (task: () => Promise<void>) => Promise<void>,
            _timers: unknown,
            heights: NoteHeights,
            layoutOf: () => string
        ) {
            this.memory = { heights, layoutOf };
            fakes.windows.push(this as unknown as FakeWindow);
        }
    },
}));

vi.mock("../../src/stream/infinite-scroll", () => ({
    InfiniteScrollController: class {
        attach = vi.fn();
        detach = vi.fn();
        recheck = vi.fn();
        getSentinel = vi.fn().mockReturnValue(null);
        constructor() {
            fakes.scrolls.push(this as unknown as FakeScroll);
        }
    },
}));

// Reads computed styles and Bases' layout, and has its own tests.
vi.mock("../../src/stream/scroll-box-guard", () => ({
    ScrollBoxGuard: class {
        attach = vi.fn();
        detach = vi.fn();
        onTouch = vi.fn();
        constructor(
            readonly clock: unknown,
            readonly onBaseLayout: (view: HTMLElement) => void
        ) {
            fakes.guards.push(this as unknown as FakeGuard);
        }
    },
}));

// Watches the DOM for frames, and has its own tests.
vi.mock("../../src/stream/frame-deferral", () => ({
    FrameDeferral: class {
        attach = vi.fn();
        detach = vi.fn();
        constructor(
            readonly clock: unknown,
            readonly standIn: unknown,
            readonly wrapper: unknown
        ) {
            fakes.frames.push(this as unknown as FakeFrames);
        }
    },
}));

function placeholder(path: string): HTMLElement {
    const block = document.createElement("div");
    block.dataset.sourcePath = path;
    return block;
}

const note = (date: string) => new TFile(`Notes/${date}.md`);
const dayOf = (file: TFile) => moment(file.basename, "YYYY-MM-DD", true);

/** `count` notes, newest first, one per day back from 2025-01-30. */
function makeNotes(count = 30): TFile[] {
    return Array.from({ length: count }, (_, i) => note(moment("2025-01-30").subtract(i, "days").format("YYYY-MM-DD")));
}

/** A frame, at the fake clock's 60 fps. */
const FRAME_MS = 16;

/**
 * A Base that `file` draws as it renders, before its query has run. Uses the
 * fake clock from here on.
 */
function loadingBase(file: TFile): HTMLElement {
    vi.useFakeTimers();
    const view = document.createElement("div");
    view.addClass("bases-cards-container", "is-loading");
    noteWindow.render.mockImplementation((block: HTMLElement) => {
        if (block.dataset.sourcePath === file.path) block.createDiv({ cls: BASE_SLOT_CLASS }).appendChild(view);
    });
    return view;
}

/**
 * Obsidian renames the TFile object itself, name included, before the event
 * arrives.
 */
function renameInPlace(file: TFile, path: string): TFile {
    const { name, basename, extension } = new TFile(path);
    return Object.assign(file, { path, name, basename, extension });
}

/** The vault's markdown files. */
let vault: TFile[];
/**
 * Paths the filter hides, except today's, as the real filter does. Hiding
 * another path lists the notes again.
 */
let hidden: Set<string>;
/** What the filter's check of every note returns. */
let rest: Promise<void>;
let service: DailyNoteService;
let stream: NoteStream;
let pane: HTMLElement;
let container: HTMLElement;
let noteWindow: FakeWindow;
let infiniteScroll: FakeScroll;
let guard: FakeGuard;
let frames: FakeFrames;
let renderer: { onBaseLayout: ReturnType<typeof vi.fn>; holdWhileScrolling: ReturnType<typeof vi.fn> };
let heights: NoteHeights;
let notesChanged: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
    Notice.reset();
    __setMockSettings({ format: "YYYY-MM-DD", folder: "Notes" });
    vault = [];
    hidden = new Set();
    rest = Promise.resolve();
    const filter: NoteFilter = {
        prepare: () => rest,
        check: () => Promise.resolve(),
        recheck: () => Promise.resolve(),
        isHidden: (file, date) => hidden.has(file.path) && !date.isSame(Date.now(), "day"),
        signature: () => [...hidden].join("\n"),
    };
    service = new DailyNoteService(() => vault, __mockSettings, new ParsedDates(), filter);
    renderer = { onBaseLayout: vi.fn(), holdWhileScrolling: vi.fn() };
    heights = new NoteHeights();
    notesChanged = vi.fn<() => void>();
    stream = new NoteStream(
        service,
        renderer as unknown as NoteRenderer,
        { notes: heights },
        new ViewTimers(),
        notesChanged
    );
    noteWindow = fakes.windows.at(-1)!;
    infiniteScroll = fakes.scrolls.at(-1)!;
    guard = fakes.guards.at(-1)!;
    frames = fakes.frames.at(-1)!;
    pane = document.createElement("div");
    container = pane.createDiv();
    stream.open(pane, container);
});

/** The vault holds `files`, and the service lists them. */
async function listed(...files: TFile[]) {
    vault = files;
    await service.initialize();
}

/** Lists `files` and loads the first batch, then forgets every call it made. */
async function load(...files: TFile[]) {
    await listed(...files);
    await stream.loadMoreNotes();
    vi.clearAllMocks();
}

/**
 * The filter's check of every note waits until the returned function is called.
 */
function holdRest(): () => void {
    let release!: () => void;
    rest = new Promise((resolve) => (release = resolve));
    return release;
}

/** The filter hides `files` from now on. */
const hide = (...files: TFile[]) => files.forEach((file) => hidden.add(file.path));

/** The paths of the stream's blocks, in order. */
const shown = () => [...container.querySelectorAll<HTMLElement>("[data-source-path]")].map((b) => b.dataset.sourcePath);

const emptyState = () => container.querySelector(".daily-notes-empty-state");

/**
 * Lets the changes heard so far apply: they wait out their debounce (D-278).
 * Needs the fake clock from before the changes.
 */
async function applied(): Promise<void> {
    await vi.advanceTimersByTimeAsync(CHANGE_DEBOUNCE_MS);
}

/**
 * Lays out the blocks as the browser stacks them, each 540px tall, with the
 * first one's top at `top`.
 */
function stack(top: number) {
    container.querySelectorAll<HTMLElement>("[data-source-path]").forEach((block, i) => {
        block.getBoundingClientRect = () => ({ top: top + i * 540, bottom: top + (i + 1) * 540 }) as DOMRect;
    });
}

afterEach(() => {
    // Clears its midnight timer.
    stream.close();
    vi.useRealTimers();
});

describe("loading a batch", () => {
    it("places a block per note and holds them for the next batch", async () => {
        await load(note("2025-01-03"), note("2025-01-01"));

        expect(shown()).toEqual(["Notes/2025-01-03.md", "Notes/2025-01-01.md"]);
        expect(service.streamLength).toBe(2);
    });

    it("reports the reader's last step as the window tells it", () => {
        noteWindow.readerStep.mockReturnValue(25);

        expect(stream.readerStep()).toBe(25);
    });

    it("tells the window once every note is loaded", async () => {
        const loadedToEnd = noteWindow.attach.mock.calls.at(-1)![2];

        await load(...makeNotes(15));
        expect(loadedToEnd()).toBe(false);
        await stream.loadMoreNotes();
        expect(loadedToEnd()).toBe(true);
    });

    it("shows the empty state when the first batch is empty", async () => {
        await load();
        expect(emptyState()).not.toBeNull();
    });

    it("says so when there are daily notes, but every one is hidden", async () => {
        const file = note("2025-01-01");
        hide(file);
        await load(file);
        expect(emptyState()?.textContent).toMatch(/hidden/);
    });

    it("says there are no daily notes when none is hidden", async () => {
        await load();
        expect(emptyState()?.textContent).toMatch(/No daily notes found/);
    });

    it("shows no empty state when the stream simply ran out", async () => {
        await load(note("2025-01-01"));
        await stream.loadMoreNotes();
        expect(emptyState()).toBeNull();
    });

    // At a scroll of exactly 0, Chromium lets a note added above push the
    // text down; the window keeps the place there (D-274).
    it("adds a note through the window's keeping of the top", async () => {
        await load(note("2025-01-01"));
        await stream.loadMoreNotes();

        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-02"));
        await applied();

        expect(noteWindow.keepingTop).toHaveBeenCalledOnce();
        expect(stream.blockOf(note("2025-01-02"))).not.toBeNull();
    });

    it("clears the empty state once notes exist", async () => {
        await load();
        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-01"));
        await applied();
        await stream.loadMoreNotes();
        expect(emptyState()).toBeNull();
    });

    it("does not double-load when the observer fires again while a load is in flight", async () => {
        await listed(...makeNotes());

        await Promise.all([stream.loadMoreNotes(), stream.loadMoreNotes()]);

        expect(service.streamLength).toBe(10);
    });

    it("keeps a note deleted mid-load out of the stream", async () => {
        const kept = note("2025-01-03");
        const doomed = note("2025-01-02");
        await listed(kept, doomed);

        vi.useFakeTimers();
        const loading = stream.loadMoreNotes();
        stream.onFileDelete(doomed);
        await loading;
        await applied();

        expect(shown()).toEqual([kept.path]);
        expect(service.streamLength).toBe(1);
    });

    it("rechecks the sentinel after a non-empty batch so a short batch keeps loading", async () => {
        await listed(note("2025-01-01"));
        await stream.loadMoreNotes();
        expect(infiniteScroll.recheck).toHaveBeenCalledOnce();
    });

    it("does not recheck after an empty batch (would loop forever)", async () => {
        await stream.loadMoreNotes();
        expect(infiniteScroll.recheck).not.toHaveBeenCalled();
    });

    it("places the blocks above the sentinel", async () => {
        const sentinel = container.createDiv();
        infiniteScroll.getSentinel.mockReturnValue(sentinel);

        await load(note("2025-01-02"), note("2025-01-01"));

        expect(container.lastElementChild).toBe(sentinel);
    });

    it("arms the sentinel to load the next batch", async () => {
        await listed(note("2025-01-01"));
        const [, , onTrigger] = infiniteScroll.attach.mock.calls.at(-1)!;
        await onTrigger();
        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
    });
});

// D-255
describe("notes checked after the first batch", () => {
    let notes: TFile[];
    let release: () => void;

    beforeEach(async () => {
        HTMLElement.prototype.scrollIntoView = vi.fn();
        notes = makeNotes(15);
        hide(notes[11]!);
        release = holdRest();
        vault = notes;
        await service.initialize(10);
    });

    /** `notes` as the stream lists them once every note is checked. */
    const checked = () => notes.filter((_, i) => i !== 11).map((file) => file.path);

    /** Gives `file` a block whose scrolls are recorded. */
    /** `file`'s block, laid out 400px below the pane's top. */
    function target(file: TFile): HTMLElement {
        const block = placeholder(file.path);
        block.getBoundingClientRect = () => ({ top: 400, bottom: 900 }) as DOMRect;
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        noteWindow.add.mockImplementation((f: TFile) => (f === file ? block : placeholder(f.path)));
        return block;
    }

    it("loads the first batch while the rest are checked", async () => {
        await stream.loadMoreNotes();

        expect(shown()).toEqual(checked().slice(0, 10));
    });

    it("loads the next batch once every note is checked, without the notes it hides", async () => {
        await stream.loadMoreNotes();
        notesChanged.mockClear();

        const next = stream.loadMoreNotes();
        await flushPromises();
        expect(shown()).toHaveLength(10);
        release();
        await next;

        expect(shown()).toEqual(checked());
        expect(notesChanged).toHaveBeenCalled();
    });

    it("applies a vault change at once, without waiting for the check", async () => {
        await stream.loadMoreNotes();

        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-31"));
        await applied();

        expect(shown()[0]).toBe("Notes/2025-01-31.md");
    });

    it("jumps, once every note is checked, to the note the date names", async () => {
        target(notes[13]!);

        const jumped = stream.jumpToDate(moment(notes[13]!.basename, "YYYY-MM-DD", true));
        await flushPromises();
        release();
        await jumped;

        expect(pane.scrollTop).toBe(400);
    });

    it("shows a day, once every note is checked", async () => {
        target(notes[13]!);

        const showing = stream.showDay(moment(notes[13]!.basename, "YYYY-MM-DD", true));
        await flushPromises();
        release();

        expect(await showing).toBe(true);
        expect(pane.scrollTop).toBe(400);
    });

    it("shows no day the check hides", async () => {
        const showing = stream.showDay(moment(notes[11]!.basename, "YYYY-MM-DD", true));
        await flushPromises();
        release();

        expect(await showing).toBe(false);
    });

    it("returns to a place, once every note is checked", async () => {
        const block = target(notes[13]!);
        block.getBoundingClientRect = () => ({ top: 10, bottom: 600 }) as DOMRect;
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
        pane.scrollTop = 1000;

        const returning = stream.restorePlace({ path: notes[13]!.path, offset: -150 });
        await flushPromises();
        release();
        await returning;

        expect(pane.scrollTop).toBe(1060);
    });
});

describe("a note created", () => {
    it("does nothing for a non-TFile argument", async () => {
        const insert = vi.spyOn(service, "insertSorted");
        vi.useFakeTimers();
        stream.onFileCreate(new TAbstractFile("not-a-tfile"));
        await applied();
        expect(insert).not.toHaveBeenCalled();
    });

    it("ignores files that are not daily notes", async () => {
        vi.useFakeTimers();
        stream.onFileCreate(new TFile("Notes/Template.md"));
        await applied();

        expect(shown()).toEqual([]);
        expect(service.length).toBe(0);
    });

    it("lands in its place within the loaded range, and the next batch starts after it", async () => {
        await load(note("2025-01-04"), note("2025-01-03"));

        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-05"));
        await applied();

        expect(shown()).toEqual(["Notes/2025-01-05.md", "Notes/2025-01-04.md", "Notes/2025-01-03.md"]);
        expect(service.streamLength).toBe(3);
    });

    it("is left to the sentinel when it lands beyond the loaded range", async () => {
        await load(...makeNotes());

        vi.useFakeTimers();
        stream.onFileCreate(note("2024-12-01"));
        await applied();

        expect(shown()).toHaveLength(10);
        expect(infiniteScroll.recheck).toHaveBeenCalledOnce();
    });

    it("inserts two rapidly created notes in order, each seeing the previous insert", async () => {
        await load(note("2025-01-01"));

        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-03"));
        stream.onFileCreate(note("2025-01-02"));
        await applied();

        expect(shown()).toEqual(["Notes/2025-01-03.md", "Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    it("is left to the sentinel when it is the first note in an empty stream", async () => {
        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-01"));
        await applied();

        expect(shown()).toEqual([]);
        expect(infiniteScroll.recheck).toHaveBeenCalledOnce();
    });

    it("logs when its placeholder cannot be built", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        await load(note("2025-01-04"));
        noteWindow.add.mockImplementation(() => {
            throw new Error("create failed");
        });

        vi.useFakeTimers();
        stream.onFileCreate(note("2025-01-05"));
        await applied();

        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
    });
});

describe("an event before the stream opens", () => {
    // The view listens while its notes are listed. What it hears waits until
    // there is a container to change.
    it("waits for open, then applies", async () => {
        const unopened = new NoteStream(
            service,
            renderer as unknown as NoteRenderer,
            { notes: heights },
            new ViewTimers()
        );
        const doomed = note("2025-01-01");
        await listed(doomed);

        vi.useFakeTimers();
        unopened.onFileDelete(doomed);
        await applied();
        expect(service.length).toBe(1);

        unopened.open(document.createElement("div"), document.createElement("div"));
        await applied();
        expect(service.length).toBe(0);
    });
});

describe("a note deleted", () => {
    it("does nothing for a non-TFile argument", async () => {
        const remove = vi.spyOn(service, "removeSorted");
        vi.useFakeTimers();
        stream.onFileDelete(new TAbstractFile("not-a-tfile"));
        await applied();
        expect(remove).not.toHaveBeenCalled();
    });

    it("leaves the stream when it was loaded", async () => {
        const doomed = note("2025-01-01");
        await load(doomed);
        const block = stream.blockOf(doomed);

        vi.useFakeTimers();
        stream.onFileDelete(doomed);
        await applied();

        expect(noteWindow.remove).toHaveBeenCalledExactlyOnceWith(block);
        expect(shown()).toEqual([]);
        expect(service.length).toBe(0);
        expect(service.streamLength).toBe(0);
    });

    it("leaves the loaded notes alone when it was beyond them", async () => {
        const notes = makeNotes();
        await load(...notes);

        vi.useFakeTimers();
        stream.onFileDelete(notes[25]!);
        await applied();

        expect(noteWindow.remove).not.toHaveBeenCalled();
        expect(shown()).toEqual(notes.slice(0, 10).map((n) => n.path));
        expect(service.streamLength).toBe(10);
    });

    it("shows the empty state when it was the vault's last daily note", async () => {
        const last = note("2025-01-01");
        await load(last);

        vi.useFakeTimers();
        stream.onFileDelete(last);
        await applied();

        expect(emptyState()).not.toBeNull();
    });

    it("shows no empty state while other daily notes remain", async () => {
        const doomed = note("2025-01-01");
        await load(doomed, note("2024-12-31"));

        vi.useFakeTimers();
        stream.onFileDelete(doomed);
        await applied();

        expect(emptyState()).toBeNull();
    });
});

describe("a note renamed", () => {
    it("does nothing for a non-TFile argument", async () => {
        const remove = vi.spyOn(service, "removeSorted");
        vi.useFakeTimers();
        stream.onFileRename(new TAbstractFile("x"), "old.md");
        await applied();
        expect(remove).not.toHaveBeenCalled();
    });

    // The block was indexed by the old path when it was added.
    it("moves to its new sorted position, found by its old path", async () => {
        const renamed = note("2025-01-01");
        await load(note("2025-01-02"), renamed);

        vi.useFakeTimers();
        stream.onFileRename(renameInPlace(renamed, "Notes/2025-01-05.md"), "Notes/2025-01-01.md");
        await applied();

        expect(shown()).toEqual(["Notes/2025-01-05.md", "Notes/2025-01-02.md"]);
        expect(service.streamLength).toBe(2);
    });

    it("leaves the stream when renamed out of the daily-note format", async () => {
        const renamed = note("2025-01-01");
        await load(renamed);

        vi.useFakeTimers();
        stream.onFileRename(renameInPlace(renamed, "Notes/Template.md"), "Notes/2025-01-01.md");
        await applied();

        expect(shown()).toEqual([]);
        expect(service.streamLength).toBe(0);
    });
});

describe("a note modified", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("does nothing for a non-TFile argument", async () => {
        stream.onFileModify(new TAbstractFile("not-a-tfile"));
        await vi.runAllTimersAsync();
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    it("renders nothing until the window elapses", async () => {
        await load(note("2025-01-01"));
        stream.onFileModify(note("2025-01-01"));
        vi.advanceTimersByTime(299);
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    it("collapses a burst of saves into one re-render", async () => {
        const file = note("2025-01-01");
        await load(file);
        for (let i = 0; i < 5; i++) {
            stream.onFileModify(file);
            vi.advanceTimersByTime(100);
        }
        await vi.runAllTimersAsync();
        expect(noteWindow.refresh).toHaveBeenCalledTimes(1);
    });

    it("re-renders every file touched during the window", async () => {
        await load(note("2025-01-02"), note("2025-01-01"));
        stream.onFileModify(note("2025-01-01"));
        stream.onFileModify(note("2025-01-02"));
        await vi.runAllTimersAsync();
        expect(noteWindow.refresh).toHaveBeenCalledTimes(2);
    });

    it("re-renders a note saved once, not again for the next note saved", async () => {
        const [first, second] = [note("2025-01-02"), note("2025-01-01")];
        await load(first, second);

        stream.onFileModify(first);
        await vi.runAllTimersAsync();
        stream.onFileModify(second);
        await vi.runAllTimersAsync();

        expect(noteWindow.refresh).toHaveBeenCalledTimes(2);
    });

    // Every change waits for its turn, so one that never finishes holds back
    // every note (D-164).
    it("logs a change still running after the stall time", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        await load(note("2025-01-01"));

        void noteWindow.enqueue(() => new Promise(() => {}));
        await vi.advanceTimersByTimeAsync(STALL_MS);

        expect(logged).toHaveBeenCalledWith(expect.stringContaining("A change to the stream has run for"));
        logged.mockRestore();
    });

    it("drops a pending re-render when the stream closes", async () => {
        await load(note("2025-01-01"));
        stream.onFileModify(note("2025-01-01"));
        stream.close();
        await vi.runAllTimersAsync();
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    it("drops renders still queued when the stream closes", async () => {
        await load(note("2025-01-01"));
        const render = vi.fn().mockResolvedValue(undefined);
        void noteWindow.enqueue(render);
        stream.close();
        await vi.runAllTimersAsync();
        expect(render).not.toHaveBeenCalled();
    });

    it("does nothing for a note that is not loaded", async () => {
        const notes = makeNotes();
        await load(...notes);
        stream.onFileModify(notes[20]!);
        await vi.runAllTimersAsync();
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    // The block stays. Only its content is re-rendered, so the note can still
    // be found by its path, and an empty note is rendered when it comes back.
    it("refreshes the note's own block rather than replacing it", async () => {
        const file = note("2025-01-01");
        await load(file);
        const block = stream.blockOf(file);

        stream.onFileModify(file);
        await vi.runAllTimersAsync();

        expect(noteWindow.refresh).toHaveBeenCalledWith(block);
        expect(stream.blockOf(file)).toBe(block);
    });

    it("takes out a loaded note that is hidden now", async () => {
        const [kept, doomed] = [note("2025-01-02"), note("2025-01-01")];
        await load(kept, doomed);
        hide(doomed);

        stream.onFileModify(doomed);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual([kept.path]);
        expect(noteWindow.refresh).not.toHaveBeenCalled();
        expect(service.streamLength).toBe(1);
    });

    it("says every note is hidden once the last one is", async () => {
        const file = note("2025-01-01");
        await load(file);
        hide(file);

        stream.onFileModify(file);
        await vi.runAllTimersAsync();

        expect(emptyState()?.textContent).toMatch(/hidden/);
    });

    // Obsidian reports a new note's metadata a moment after creating it, and
    // the note can be deleted before the save's wait ends.
    it("does not put back a note deleted before the window elapses", async () => {
        const [kept, doomed] = [note("2025-01-02"), note("2025-01-01")];
        await load(kept, doomed);

        stream.onFileModify(doomed);
        stream.onFileDelete(doomed);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual([kept.path]);
        expect(service.indexOf(doomed.path)).toBe(-1);
    });

    it("puts back a note no longer hidden, in its place", async () => {
        const shownAgain = note("2025-01-02");
        hide(shownAgain);
        await load(note("2025-01-03"), shownAgain, note("2025-01-01"));
        hidden.clear();

        stream.onFileModify(shownAgain);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual(["Notes/2025-01-03.md", "Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
        expect(service.streamLength).toBe(3);
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    it("logs when the re-render rejects", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        await load(note("2025-01-01"));
        noteWindow.refresh.mockRejectedValue(new Error("render failed"));

        stream.onFileModify(note("2025-01-01"));
        await vi.runAllTimersAsync();

        expect(consoleSpy).toHaveBeenCalledWith("DailyNotesStream: Failed to update the stream", expect.any(Error));
        consoleSpy.mockRestore();
    });
});

// Each note has at most one change waiting, which reads the note as it is
// when it applies (D-278).
describe("changes to one note that come together", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("wait out the same window as saves", async () => {
        await load(note("2025-01-01"));

        stream.onFileCreate(note("2025-01-02"));
        await vi.advanceTimersByTimeAsync(299);
        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
        await vi.advanceTimersByTimeAsync(1);

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    it("insert a note created, then saved, rendering it once", async () => {
        const made = note("2025-01-02");
        await load(note("2025-01-01"));

        stream.onFileCreate(made);
        stream.onFileModify(made);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
        expect(noteWindow.add).toHaveBeenCalledTimes(1);
        expect(noteWindow.refresh).not.toHaveBeenCalled();
    });

    it("show nothing for a note created, then deleted", async () => {
        const made = note("2025-01-02");
        await load(note("2025-01-01"));

        stream.onFileCreate(made);
        stream.onFileDelete(made);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
        expect(noteWindow.add).not.toHaveBeenCalled();
    });

    it("list the new file for a note deleted, then made again", async () => {
        const [old, made] = [note("2025-01-02"), note("2025-01-02")];
        await load(old, note("2025-01-01"));

        stream.onFileDelete(old);
        stream.onFileCreate(made);
        await vi.runAllTimersAsync();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
        expect(service.getBatch(0, 1)[0]).toBe(made);
    });

    it("logs no error for a note deleted", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const doomed = note("2025-01-01");
        await load(doomed);

        stream.onFileDelete(doomed);
        await applied();

        expect(consoleSpy).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    // The block at the old path must go before the note shows at the new one.
    it("moves a note renamed onto the path of one deleted just before", async () => {
        const [gone, moved] = [note("2025-01-02"), note("2025-01-01")];
        await load(gone, moved, note("2024-12-31"));

        stream.onFileDelete(gone);
        stream.onFileRename(renameInPlace(moved, "Notes/2025-01-02.md"), "Notes/2025-01-01.md");
        await applied();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2024-12-31.md"]);
        expect(service.getBatch(0, 1)[0]).toBe(moved);
    });
});

// While the pane scrolls on iOS, a change could move what is above the reader,
// and the text on screen would jump (D-278).
describe("on iOS, a change that comes while the pane scrolls", () => {
    let clock: Mocked<PaneStillness>;

    beforeEach(() => {
        vi.useFakeTimers();
        Platform.isIosApp = true;
        clock = noteWindow.clock as unknown as typeof clock;
        clock.isStill.mockReturnValue(false);
    });
    afterEach(() => {
        Platform.isIosApp = false;
        vi.useRealTimers();
    });

    /** The pane stops: what waited for it runs, and what that asked for. */
    async function stop(): Promise<void> {
        clock.isStill.mockReturnValue(true);
        do {
            for (const [task] of clock.whenStill.mock.calls.splice(0)) task();
            await vi.runAllTimersAsync();
        } while (clock.whenStill.mock.calls.length > 0);
    }

    it("waits for the pane to be still", async () => {
        await load(note("2025-01-01"));

        stream.onFileCreate(note("2025-01-02"));
        await vi.runAllTimersAsync();
        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
        await stop();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    it("renders a note saved again and again only once, when the pane stops", async () => {
        const file = note("2025-01-01");
        await load(file);

        for (let i = 0; i < 3; i++) {
            stream.onFileModify(file);
            await vi.runAllTimersAsync();
        }
        await stop();

        expect(noteWindow.refresh).toHaveBeenCalledTimes(1);
    });

    it("is applied once the saves settle, when the pane is still", async () => {
        await load(note("2025-01-01"));
        clock.isStill.mockReturnValue(true);

        stream.onFileCreate(note("2025-01-02"));
        await stop();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    it("to links waits for the pane too", async () => {
        const shownAgain = note("2025-01-02");
        hide(shownAgain);
        await load(shownAgain, note("2025-01-01"));
        hidden.clear();

        void stream.onLinksChanged([shownAgain]);
        await vi.runAllTimersAsync();
        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
        await stop();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    it("is dropped when the stream closes", async () => {
        await load(note("2025-01-01"));
        stream.onFileCreate(note("2025-01-02"));
        await vi.runAllTimersAsync();

        stream.close();
        await stop();

        expect(noteWindow.add).not.toHaveBeenCalled();
    });
});

describe("outside iOS, a change that comes while the pane scrolls", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("is applied once the saves settle", async () => {
        await load(note("2025-01-01"));
        (noteWindow.clock as unknown as Mocked<PaneStillness>).isStill.mockReturnValue(false);

        stream.onFileCreate(note("2025-01-02"));
        await vi.runAllTimersAsync();

        expect(shown()).toEqual(["Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });
});

describe("links to daily notes changed", () => {
    it("takes out a loaded note that is hidden now, rendering nothing", async () => {
        const [kept, unlinked] = [note("2025-01-02"), note("2025-01-01")];
        await load(kept, unlinked);
        hide(unlinked);

        await stream.onLinksChanged([unlinked]);

        expect(shown()).toEqual([kept.path]);
        expect(service.streamLength).toBe(1);
    });

    it("puts back a note no longer hidden, in its place", async () => {
        const linked = note("2025-01-02");
        hide(linked);
        await load(note("2025-01-03"), linked, note("2025-01-01"));
        hidden.clear();

        await stream.onLinksChanged([linked]);

        expect(shown()).toEqual(["Notes/2025-01-03.md", "Notes/2025-01-02.md", "Notes/2025-01-01.md"]);
    });

    // Its linked mentions render themselves again on `resolved`.
    it("leaves a note that stays alone", async () => {
        const file = note("2025-01-01");
        await load(file);

        await stream.onLinksChanged([file]);

        expect(noteWindow.refresh).not.toHaveBeenCalled();
        expect(shown()).toEqual([file.path]);
    });
});

// Nothing runs at midnight: the next change catches up (ADR 0011).
describe("the day's turn", () => {
    const [older, yesterday, ahead] = [note("2025-01-01"), note("2025-01-02"), note("2025-01-03")];

    beforeEach(() => vi.useFakeTimers({ now: new Date(2025, 0, 2, 12), toFake: ["Date"] }));

    it("leaves the day's empty note shown past midnight, and hides it on the next change", async () => {
        hide(yesterday);
        await load(yesterday, older);

        vi.setSystemTime(new Date(2025, 0, 3, 0, 30));
        expect(shown()).toEqual([yesterday.path, older.path]);

        await stream.onLinksChanged([]);

        expect(shown()).toEqual([older.path]);
    });

    // The reader's own scrolling moves nothing at the top under them.
    it("leaves the day's empty note to a vault change or midnight, not a load or render the scroll asks for", async () => {
        hide(yesterday);
        await load(yesterday, older);

        vi.setSystemTime(new Date(2025, 0, 3, 0, 30));
        await stream.loadMoreNotes();
        await noteWindow.enqueue(async () => {});

        expect(shown()).toEqual([yesterday.path, older.path]);
    });

    it("shows an empty note made ahead on the first change of its day", async () => {
        hide(ahead);
        await load(ahead, yesterday);
        expect(shown()).toEqual([yesterday.path]);

        vi.setSystemTime(new Date(2025, 0, 3, 0, 30));
        await stream.refresh();

        expect(shown()).toEqual([ahead.path, yesterday.path]);
    });

    describe("with the stream open and still at midnight", () => {
        let viewTimers: ViewTimers;

        /**
         * Opens a stream again with the fake clock, so its midnight timer is
         * fake.
         */
        beforeEach(() => {
            stream.close();
            vi.useFakeTimers({ now: new Date(2025, 0, 2, 12) });
            stream = new NoteStream(
                service,
                renderer as unknown as NoteRenderer,
                { notes: heights },
                (viewTimers = new ViewTimers()),
                notesChanged
            );
            noteWindow = fakes.windows.at(-1)!;
            infiniteScroll = fakes.scrolls.at(-1)!;
            stream.open(pane, container);
        });

        const HOURS = 60 * 60 * 1000;

        it("shows a note made ahead shortly after midnight, with no change to prompt it", async () => {
            hide(ahead);
            await load(ahead, yesterday);

            await vi.advanceTimersByTimeAsync(12 * HOURS - 1000);
            expect(shown()).toEqual([yesterday.path]);
            await vi.advanceTimersByTimeAsync(2 * 60 * 1000);

            expect(shown()).toEqual([ahead.path, yesterday.path]);
        });

        it("waits while the reader scrolls, touches or wheels, and catches up once they stop", async () => {
            hide(ahead);
            await load(ahead, yesterday);
            // Midnight's timer has fired, and the catch-up waits for the
            // reader.
            await vi.advanceTimersByTimeAsync(12 * HOURS + 60 * 1000);

            for (const interact of [() => stream.onScroll(), () => stream.onTouch(null), () => stream.onWheel()]) {
                await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS - 100);
                interact();
            }
            await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS - 1);
            expect(shown()).toEqual([yesterday.path]);
            await vi.advanceTimersByTimeAsync(1);

            expect(shown()).toEqual([ahead.path, yesterday.path]);
        });

        it("catches up on nothing while the reader moves before midnight", async () => {
            const catchUp = vi.spyOn(service, "catchUpDay");

            stream.onScroll();
            await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS);

            expect(catchUp).not.toHaveBeenCalled();
        });

        it("catches up once a midnight, not again as the reader moves after", async () => {
            await vi.advanceTimersByTimeAsync(12 * HOURS + 60 * 1000 + SCROLL_IDLE_MS);
            const catchUp = vi.spyOn(service, "catchUpDay");

            stream.onScroll();
            await vi.advanceTimersByTimeAsync(SCROLL_IDLE_MS);

            expect(catchUp).not.toHaveBeenCalled();
        });

        it("leaves no timer running once closed", async () => {
            await load(note("2025-01-01"));
            // Midnight's timer has fired, and the catch-up waits for the
            // reader.
            await vi.advanceTimersByTimeAsync(12 * HOURS + 60 * 1000);
            stream.onFileModify(note("2025-01-01"));
            stream.onDailyNoteSettingsChange();

            stream.close();
            viewTimers.cancelAll();

            expect(vi.getTimerCount()).toBe(0);
        });

        it("catches up again the next midnight", async () => {
            const after = note("2025-01-04");
            hide(ahead, after);
            await load(after, ahead, yesterday);

            await vi.advanceTimersByTimeAsync(36 * HOURS + 2 * 60 * 1000);

            expect(shown()).toEqual([after.path, yesterday.path]);
        });
    });
});

describe("what the stream announces", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("announces a daily note created, once the service lists it", async () => {
        await load(note("2025-01-01"));
        const file = note("2025-01-02");
        const indexes: number[] = [];
        notesChanged.mockImplementation(() => indexes.push(service.indexOf(file.path)));

        stream.onFileCreate(file);
        await vi.runAllTimersAsync();

        expect(indexes).toEqual([0]);
    });

    it("announces a daily note created beyond the loaded range", async () => {
        await load(...makeNotes());

        stream.onFileCreate(note("2024-12-01"));
        await vi.runAllTimersAsync();

        expect(notesChanged).toHaveBeenCalledOnce();
    });

    it("announces nothing for a file that is not a daily note", async () => {
        await load(note("2025-01-01"));

        stream.onFileCreate(new TFile("Notes/Template.md"));
        stream.onFileModify(new TFile("Notes/Template.md"));
        stream.onFileDelete(new TFile("Notes/Template.md"));
        await vi.runAllTimersAsync();

        expect(notesChanged).not.toHaveBeenCalled();
    });

    it("announces a listed note deleted, once the service drops it", async () => {
        const file = note("2025-01-01");
        await load(file, note("2024-12-31"));
        const indexes: number[] = [];
        notesChanged.mockImplementation(() => indexes.push(service.indexOf(file.path)));

        stream.onFileDelete(file);
        await vi.runAllTimersAsync();

        expect(indexes).toEqual([-1]);
    });

    it("announces a listed note renamed", async () => {
        const file = note("2025-01-01");
        await load(file);

        stream.onFileRename(renameInPlace(file, "Notes/2025-01-05.md"), "Notes/2025-01-01.md");
        await vi.runAllTimersAsync();

        expect(notesChanged).toHaveBeenCalled();
    });

    it("announces a listed note saved, after its re-render", async () => {
        const file = note("2025-01-01");
        await load(file);
        const rendered: boolean[] = [];
        notesChanged.mockImplementation(() => rendered.push(noteWindow.refresh.mock.calls.length > 0));

        stream.onFileModify(file);
        await vi.runAllTimersAsync();

        expect(rendered).toEqual([true]);
    });

    it("announces a listed note saved beyond the loaded range", async () => {
        const notes = makeNotes();
        await load(...notes);

        stream.onFileModify(notes[20]!);
        await vi.runAllTimersAsync();

        expect(notesChanged).toHaveBeenCalledOnce();
    });

    it("announces a save that hides a note once", async () => {
        const file = note("2025-01-01");
        await load(file, note("2024-12-31"));
        hide(file);

        stream.onFileModify(file);
        await vi.runAllTimersAsync();

        expect(notesChanged).toHaveBeenCalledOnce();
    });

    it("announces a note links show again, and nothing for one that stays", async () => {
        const shownAgain = note("2025-01-02");
        const stays = note("2025-01-01");
        hide(shownAgain);
        await load(shownAgain, stays);
        hidden.clear();

        await stream.onLinksChanged([stays]);
        expect(notesChanged).not.toHaveBeenCalled();
        await stream.onLinksChanged([shownAgain]);
        expect(notesChanged).toHaveBeenCalledOnce();
    });

    it("announces a reload under new daily-notes settings, and nothing when they are unchanged", async () => {
        await load(note("2025-01-01"));

        stream.onDailyNoteSettingsChange();
        await vi.runAllTimersAsync();
        expect(notesChanged).not.toHaveBeenCalled();

        __setMockSettings({ format: "YYYY-MM-DD", folder: "Journal" });
        vault = [new TFile("Journal/2025-01-01.md")];
        stream.onDailyNoteSettingsChange();
        await vi.runAllTimersAsync();
        expect(notesChanged).toHaveBeenCalledOnce();
    });
});

describe("refresh", () => {
    it("rebuilds a placeholder for every loaded note, keeping them loaded", async () => {
        const files = [note("2025-01-03"), note("2025-01-01")];
        await load(...files);
        const before = files.map((f) => stream.blockOf(f));

        await stream.refresh();

        expect(shown()).toEqual(files.map((f) => f.path));
        expect(files.map((f) => stream.blockOf(f))).not.toContain(before[0]);
        expect(service.streamLength).toBe(2);
    });

    // Rebuilt empty blocks get the heights the store remembers. Otherwise the
    // stream's scroll height would collapse as soon as a refresh runs.
    it("rebuilds each placeholder at the height the store remembers", async () => {
        const file = note("2025-01-03");
        await load(file);
        noteWindow.add.mockClear();

        await stream.refresh();

        expect(noteWindow.add).toHaveBeenCalledExactlyOnceWith(file);
    });

    it("keeps the note at the top of the pane where it was", async () => {
        const file = note("2025-01-01");
        await load(file);
        pane.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
        stream.blockOf(file)!.getBoundingClientRect = () => ({ top: 100, bottom: 200 }) as DOMRect;
        noteWindow.add.mockImplementationOnce((f: TFile) => {
            const rebuilt = placeholder(f.path);
            rebuilt.getBoundingClientRect = () => ({ top: 150, bottom: 250 }) as DOMRect;
            return rebuilt;
        });
        pane.scrollTop = 0;

        await stream.refresh();

        expect(pane.scrollTop).toBe(50);
    });

    it("reloads the stream instead when what the service lists changed", async () => {
        const newest = note("2025-01-03");
        await load(newest, note("2025-01-01"));
        hide(newest);

        await stream.refresh();

        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
    });

    it("builds the reloaded stream once, without rendering it all again", async () => {
        const newest = note("2025-01-03");
        await load(newest, note("2025-01-01"));
        hide(newest);

        await stream.refresh();

        expect(noteWindow.detach).toHaveBeenCalledOnce();
    });

    it("re-arms the sentinel against the rebuilt stream", async () => {
        await listed(note("2025-01-01"));
        await stream.refresh();
        expect(infiniteScroll.detach.mock.invocationCallOrder[0]).toBeLessThan(
            infiniteScroll.attach.mock.invocationCallOrder.at(-1)!
        );

        const [, , onTrigger] = infiniteScroll.attach.mock.calls.at(-1)!;
        await onTrigger();

        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
    });
});

describe("the pane", () => {
    it("hands the window the blocks' container, on open and after a refresh", async () => {
        expect(noteWindow.attach).toHaveBeenCalledWith(pane, container, expect.any(Function));
        await load(note("2025-01-01"));

        await stream.refresh();

        expect(noteWindow.detach).toHaveBeenCalledOnce();
        expect(noteWindow.attach).toHaveBeenCalledWith(pane, container, expect.any(Function));
        expect(noteWindow.detach.mock.invocationCallOrder[0]).toBeLessThan(
            noteWindow.attach.mock.invocationCallOrder[0]!
        );
    });

    it("rebuilds a stream with no note in the pane without error", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        await load(note("2025-01-01"));
        pane.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
        stack(-1000);

        await stream.refresh();

        expect(consoleSpy).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    it("reloads an empty stream without returning to any place", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const file = note("2025-01-01");
        await load(file);
        stream.blockOf(file)!.remove();
        hide(file);

        await stream.refresh();

        expect(consoleSpy).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    it("passes a scroll on to the window, which waits for it to stop before unloading", () => {
        stream.onScroll();
        expect(noteWindow.onScroll).toHaveBeenCalled();
    });

    it("passes a touch on to the window, which lets that note's hold go", () => {
        const target = document.createElement("div");
        stream.onTouch(target);
        expect(noteWindow.onTouch).toHaveBeenCalledWith(target);
    });

    it("forgets its blocks on close", async () => {
        const file = note("2025-01-01");
        await load(file);

        stream.close();

        expect(stream.blockOf(file)).toBeNull();
    });

    it("stops observing on close", () => {
        stream.close();
        expect(infiniteScroll.detach).toHaveBeenCalled();
        expect(noteWindow.detach).toHaveBeenCalled();
        expect(guard.detach).toHaveBeenCalled();
        expect(frames.detach).toHaveBeenCalled();
    });

    // On iOS, a frame that starts loading its page while scrolling stops the
    // scroll (D-087).
    it("holds back frames' pages in the notes it holds on mobile", () => {
        Platform.isMobile = true;
        try {
            stream.open(pane, container);
        } finally {
            Platform.isMobile = false;
        }
        expect(frames.attach).toHaveBeenCalledWith(container);
    });

    // The player does not work inside the app, and its page would stop
    // scrolling (D-088).
    it("shows a YouTube embed as its thumbnail", () => {
        expect((frames as unknown as { standIn: unknown }).standIn).toBe(youtubeThumbnail);
    });

    // A page in a frame would catch the flick that should scroll the stream.
    it("links a web page's frame to the page", () => {
        expect((frames as unknown as { wrapper: unknown }).wrapper).toBe(webPageLink);
    });

    it("lets desktop's frames load at once", () => {
        expect(frames.attach).not.toHaveBeenCalled();
    });

    it("loads frames' pages once the window says the pane is still", () => {
        expect((frames as unknown as { clock: unknown }).clock).toBe(noteWindow.clock);
    });

    // A scrolling box stops iOS's scrolling early. Android follows the same
    // rule (ADR 0008).
    it("has the notes' Bases wait for its pane's clock", () => {
        expect(renderer.holdWhileScrolling).toHaveBeenCalledWith(noteWindow.clock);
    });

    it("keeps scroll boxes out of the notes it holds on mobile", () => {
        Platform.isMobile = true;
        try {
            stream.open(pane, container);
        } finally {
            Platform.isMobile = false;
        }
        expect(guard.attach).toHaveBeenCalledWith(container);
    });

    it("leaves desktop's scroll boxes alone", () => {
        expect(guard.attach).not.toHaveBeenCalled();
    });

    // The renderer rendered the Base, so it decides between cards and fitted
    // columns.
    it("hands a Base's layout to the renderer", () => {
        const view = document.createElement("div");

        (guard as unknown as { onBaseLayout: (view: HTMLElement) => void }).onBaseLayout(view);

        expect(renderer.onBaseLayout).toHaveBeenCalledWith(view);
    });

    // Reading styles waits for scrolling to stop, like unloading notes.
    it("reads styles once the window says the pane is still", () => {
        expect((guard as unknown as { clock: unknown }).clock).toBe(noteWindow.clock);
    });
});

describe("Obsidian's daily-notes settings changed", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    /**
     * Runs the debounced check and drains the mutation queue.
     */
    async function settingsChanged() {
        stream.onDailyNoteSettingsChange();
        await vi.runAllTimersAsync();
    }

    /**
     * From now on, Obsidian's daily notes are in `Journal/`, and the vault
     * holds `files`.
     */
    function movedToJournal(...files: TFile[]) {
        __setMockSettings({ format: "YYYY-MM-DD", folder: "Journal" });
        vault = files;
    }

    const journal = (date: string) => new TFile(`Journal/${date}.md`);

    it("reloads the stream when the format or folder changed", async () => {
        await load(note("2025-01-01"));
        movedToJournal(journal("2025-01-01"));

        await settingsChanged();

        expect(shown()).toEqual(["Journal/2025-01-01.md"]);
    });

    it("leaves the stream untouched when the settings are unchanged", async () => {
        const file = note("2025-01-01");
        await load(file);
        const block = stream.blockOf(file);

        await settingsChanged();

        expect(stream.blockOf(file)).toBe(block);
    });

    it("collapses a burst of config writes into one check", async () => {
        const check = vi.spyOn(service, "refreshIfSettingsChanged");

        stream.onDailyNoteSettingsChange();
        stream.onDailyNoteSettingsChange();
        await settingsChanged();

        expect(check).toHaveBeenCalledTimes(1);
    });

    it("waits for the config writes to stop before checking", async () => {
        const check = vi.spyOn(service, "refreshIfSettingsChanged");

        stream.onDailyNoteSettingsChange();
        await vi.advanceTimersByTimeAsync(900);
        stream.onDailyNoteSettingsChange();
        await vi.advanceTimersByTimeAsync(900);
        expect(check).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(100);
        expect(check).toHaveBeenCalledOnce();
    });

    it("drops notes loaded under the old format before loading the new ones", async () => {
        await load(note("2025-01-01"));
        movedToJournal();

        await settingsChanged();

        expect(shown()).toEqual([]);
        expect(emptyState()).not.toBeNull();
    });

    it("re-arms infinite scroll against the reloaded stream", async () => {
        const files = Array.from({ length: 15 }, (_, i) => journal(`2025-02-${String(15 - i).padStart(2, "0")}`));
        movedToJournal(...files);
        await settingsChanged();
        expect(infiniteScroll.detach.mock.invocationCallOrder[0]).toBeLessThan(
            infiniteScroll.attach.mock.invocationCallOrder.at(-1)!
        );

        const [, , onTrigger] = infiniteScroll.attach.mock.calls.at(-1)!;
        await onTrigger();

        expect(shown()).toEqual(files.map((f) => f.path));
    });

    // The old notes' windows are removed with them.
    it("lets the window manager go of the old notes, and attaches it anew", async () => {
        await load(note("2025-01-01"));
        movedToJournal(journal("2025-01-01"));
        noteWindow.detach.mockClear();
        noteWindow.attach.mockClear();

        await settingsChanged();

        expect(noteWindow.detach).toHaveBeenCalledOnce();
        expect(noteWindow.detach.mock.invocationCallOrder[0]).toBeLessThan(
            noteWindow.attach.mock.invocationCallOrder[0]!
        );
    });

    it("logs, and keeps the stream working, when rebuilding the cache throws", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(service, "refreshIfSettingsChanged").mockRejectedValue(new Error("daily notes folder missing"));

        await settingsChanged();
        expect(consoleSpy).toHaveBeenCalled();
        await load(note("2025-01-01"));

        expect(shown()).toEqual(["Notes/2025-01-01.md"]);
        consoleSpy.mockRestore();
    });

    it("cancels the pending check on close", async () => {
        const check = vi.spyOn(service, "refreshIfSettingsChanged");

        stream.onDailyNoteSettingsChange();
        stream.close();
        await vi.runAllTimersAsync();

        expect(check).not.toHaveBeenCalled();
    });
});

describe("jumping to a date", () => {
    let notes: TFile[];

    beforeEach(async () => {
        notes = makeNotes(45);
        await listed(...notes);
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
        pane.scrollTop = 1000;
    });

    const jump = (date: string) => stream.jumpToDate(moment(date, "YYYY-MM-DD", true));

    /** `notes[index]`'s block, laid out with its top at `top`. */
    function placedAt(index: number, top: number): HTMLElement {
        const target = placeholder(notes[index]!.path);
        target.getBoundingClientRect = () => ({ top, bottom: top + 500 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[index] ? target : placeholder(f.path)));
        return target;
    }

    it("notices and loads nothing when no note is on or before the date", async () => {
        await jump("2024-01-01");

        expect(Notice.shown).toEqual(["No daily note on or before that date."]);
        expect(service.streamLength).toBe(0);
    });

    it("loads just enough batches to reach the target note", async () => {
        await jump("2025-01-06");

        // The 25th note: three batches of ten.
        expect(service.streamLength).toBe(30);
    });

    it("loads the batch the target note starts", async () => {
        await jump("2025-01-20");

        expect(service.streamLength).toBe(20);
        expect(Notice.shown).toEqual([]);
    });

    it("loads no batch when the target note is already loaded", async () => {
        await stream.loadMoreNotes();

        await jump("2025-01-27");

        expect(service.streamLength).toBe(10);
    });

    // As Back returns to a place (D-289).
    it("scrolls the target note's top to the pane's top in one step, through the window", async () => {
        placedAt(12, 400);

        await jump("2025-01-18");

        expect(pane.scrollTop).toBe(1300);
        expect(noteWindow.moveScroll).toHaveBeenCalledOnce();
        expect(Notice.shown).toEqual([]);
    });

    it("scrolls below a header covering the pane's top", async () => {
        placedAt(12, 400);
        pane.style.scrollPaddingTop = "60px";

        await jump("2025-01-18");

        expect(pane.scrollTop).toBe(1240);
    });

    // The window draws it once it is on screen, as for any scroll.
    it("scrolls before the note is drawn", async () => {
        placedAt(3, 400);

        await jump("2025-01-27");

        expect(noteWindow.render).not.toHaveBeenCalled();
        expect(pane.scrollTop).toBe(1300);
    });

    // While the stream is shifted, the note is not where the scroll position
    // says, until what the anchor owes is moved into the scroll (D-180).
    it("is measured with what the window owes moved into the scroll", async () => {
        placedAt(3, 400);
        noteWindow.handOver.mockImplementationOnce(() => (pane.scrollTop += 200));

        await jump("2025-01-27");

        expect(pane.scrollTop).toBe(1500);
    });

    it("loads past the note until the pane can scroll to it", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => shown().length * 400, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
        pane.scrollTop = 0;
        placedAt(9, 3600);

        await jump("2025-01-21");

        expect(service.streamLength).toBe(20);
        expect(pane.scrollTop).toBe(3600);
    });

    /** Holds the queue until the returned function is called. */
    async function holdQueue(): Promise<() => void> {
        let release!: () => void;
        void noteWindow.enqueue(() => new Promise<void>((resolve) => (release = resolve)));
        await flushPromises();
        return release;
    }

    it.each([
        ["touches the pane", () => stream.onTouch(null)],
        ["wheels", () => stream.onWheel()],
        ["scrolls to the top", () => stream.scrollToTop()],
    ])("scrolls nowhere once the reader %s before its turn", async (_, move) => {
        placedAt(3, 400);
        const release = await holdQueue();

        const jumped = jump("2025-01-27");
        move();
        release();
        await jumped;

        expect(pane.scrollTop).toBe(1000);
    });

    it("leaves the note to a jump made before its turn", async () => {
        placedAt(3, 400);
        const release = await holdQueue();

        const first = jump("2025-01-27");
        const second = jump("2025-01-28");
        release();
        await Promise.all([first, second]);

        expect(noteWindow.moveScroll).toHaveBeenCalledOnce();
    });

    it("tells the window when the reader wheels", () => {
        stream.onWheel();

        expect(noteWindow.onWheel).toHaveBeenCalledOnce();
    });

    it("scrolls nowhere when the target was renamed before its block caught up", async () => {
        await stream.loadMoreNotes();
        renameInPlace(notes[3]!, "Notes/Renamed.md");

        await jump("2025-01-27");

        expect(pane.scrollTop).toBe(1000);
        expect(Notice.shown).toEqual(["No daily note on or before that date."]);
    });

    it("stops loading when the stream runs out before the target index", async () => {
        // The list got shorter in the meantime, so the index can no longer be
        // reached.
        vi.spyOn(service, "indexForDate").mockReturnValue(99);

        await jump("2025-01-01");

        expect(service.streamLength).toBe(45);
        expect(Notice.shown).toEqual(["No daily note on or before that date."]);
    });
});

describe("showing a day", () => {
    let notes: TFile[];

    beforeEach(async () => {
        notes = makeNotes(25);
        await listed(...notes);
    });

    it("loads through the day's note, scrolls it to the top, and says it did", async () => {
        const target = placeholder(notes[14]!.path);
        target.getBoundingClientRect = () => ({ top: 400, bottom: 900 }) as DOMRect;
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[14] ? target : placeholder(f.path)));

        const shown = await stream.showDay(moment("2025-01-16"));

        expect(shown).toBe(true);
        expect(service.streamLength).toBe(20);
        expect(pane.scrollTop).toBe(400);
    });

    // Whoever asked decides what to do instead, so there is no notice.
    it("says it did not, and scrolls nowhere, for a day with no note", async () => {
        const shown = await stream.showDay(moment("2024-12-01"));

        expect(shown).toBe(false);
        expect(noteWindow.moveScroll).not.toHaveBeenCalled();
        expect(Notice.shown).toEqual([]);
    });

    it("says it did not when the note went before its block caught up", async () => {
        await stream.loadMoreNotes();
        renameInPlace(notes[3]!, "Notes/Renamed.md");
        vi.spyOn(service, "indexOnDay").mockReturnValue(3);

        expect(await stream.showDay(moment("2025-01-27"))).toBe(false);
    });
});

describe("what a search moves through", () => {
    let notes: TFile[];
    const observers: { callback: () => void; disconnected: boolean }[] = [];
    const listeners = new Set<() => void>();
    /** A note changed height, which the window tells whoever listens. */
    const resized = () => listeners.forEach((listener) => listener());

    beforeEach(async () => {
        observers.length = 0;
        listeners.clear();
        noteWindow.onLayoutMoved.mockImplementation((listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        });
        vi.stubGlobal(
            "ResizeObserver",
            class {
                disconnected = false;
                constructor(readonly callback: () => void) {
                    observers.push(this);
                }
                observe() {}
                disconnect() {
                    this.disconnected = true;
                }
            }
        );
        notes = makeNotes();
        await listed(...notes);
    });

    afterEach(() => vi.unstubAllGlobals());

    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;

    // The step scrolls once, to the match. Centering it is the search's job.
    it("loads a note past the loaded range without scrolling to it", async () => {
        const target = placeholder(notes[24]!.path);
        target.scrollIntoView = vi.fn();
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[24] ? target : placeholder(f.path)));

        expect(await stream.ready(notes[24]!)).toBe(target);
        expect(service.streamLength).toBe(30);
        expect(target.scrollIntoView).not.toHaveBeenCalled();
    });

    // A search reads the note's highlights as soon as it arrives.
    it("renders the note before handing it back", async () => {
        let rendered = false;
        noteWindow.render.mockImplementation(() => void noteWindow["enqueue"](async () => void (rendered = true)));

        const block = await stream.ready(notes[3]!);

        expect(noteWindow.render).toHaveBeenCalledWith(block);
        expect(rendered).toBe(true);
    });

    // If it were scrolled to first, its Bases would show empty, then fill in.
    it("hands the note back once its Bases fill in", async () => {
        const base = loadingBase(notes[3]!);
        let handed = false;

        void stream.ready(notes[3]!).then(() => (handed = true));
        await vi.advanceTimersByTimeAsync(10 * FRAME_MS);
        expect(handed).toBe(false);

        base.removeClass("is-loading");
        await vi.advanceTimersByTimeAsync(FRAME_MS);
        expect(handed).toBe(true);
    });

    // Unloaded meanwhile, it would be drawn twice (D-296).
    it("keeps the note drawn from before it is drawn until it is handed back", async () => {
        const base = loadingBase(notes[3]!);
        const letGo = vi.fn();
        noteWindow.keepDrawn.mockReturnValue(letGo);

        const ready = stream.ready(notes[3]!);
        await vi.advanceTimersByTimeAsync(10 * FRAME_MS);
        const block = stream.blockOf(notes[3]!);
        expect(noteWindow.keepDrawn).toHaveBeenCalledExactlyOnceWith(block);
        expect(noteWindow.keepDrawn).toHaveBeenCalledBefore(noteWindow.render);
        expect(letGo).not.toHaveBeenCalled();

        base.removeClass("is-loading");
        await vi.advanceTimersByTimeAsync(FRAME_MS);
        await ready;
        expect(letGo).toHaveBeenCalledOnce();
    });

    it("lets go of a note that left the stream before it was drawn", async () => {
        drawsAfterStops(Infinity);
        const letGo = vi.fn();
        noteWindow.keepDrawn.mockReturnValue(letGo);
        const block = stream.ready(notes[3]!);
        await flushPromises();

        stream.onFileDelete(notes[3]!);
        await block;

        expect(letGo).toHaveBeenCalledOnce();
    });

    // While still far away, a note may be hidden while it waits (ADR 0023). The
    // caller needs it shown.
    it("shows the note again once its Bases fill in, as it hands it back", async () => {
        const base = loadingBase(notes[3]!);
        let filled = false;
        const filledAtRender: boolean[] = [];
        const drawBase = noteWindow.render.getMockImplementation()!;
        noteWindow.render.mockImplementation((block: HTMLElement) => {
            filledAtRender.push(filled);
            drawBase(block);
        });

        const ready = stream.ready(notes[3]!);
        await vi.advanceTimersByTimeAsync(FRAME_MS);
        filled = true;
        base.removeClass("is-loading");
        await vi.advanceTimersByTimeAsync(FRAME_MS);
        await ready;

        expect(filledAtRender).toEqual([false, true]);
    });

    /**
     * Draws a note when asked, through the stream's queue. The first `stopped`
     * draws give up partway, as a far note's draw does when the window hides
     * it meanwhile (ADR 0023). A draw that finishes calls `draw` with the
     * block.
     */
    function drawsAfterStops(stopped: number, draw: (block: HTMLElement) => void = () => {}): () => boolean {
        let drawn = false;
        noteWindow.isDrawn.mockImplementation(() => drawn);
        noteWindow.render.mockImplementation((block: HTMLElement) => {
            if (drawn) return;
            void noteWindow.enqueue(async () => {
                // A draw spans tasks.
                await new Promise((resolve) => setTimeout(resolve));
                if (stopped-- > 0) return;
                draw(block);
                drawn = true;
            });
        });
        return () => drawn;
    }

    // A search reads the note's highlights as soon as it arrives.
    it("draws the note again each time its draw was stopped, before handing it back", async () => {
        const drawn = drawsAfterStops(2);

        const handed = await stream.ready(notes[3]!).then((block) => ({ block, drawn: drawn() }));

        expect(handed).toEqual({ block: stream.blockOf(notes[3]!), drawn: true });
    });

    // Drawn again, its Bases load again.
    it("hands back a note drawn again once its Bases fill in", async () => {
        vi.useFakeTimers();
        const base = document.createElement("div");
        base.addClass("bases-cards-container", "is-loading");
        drawsAfterStops(1, (block) => block.createDiv({ cls: BASE_SLOT_CLASS }).appendChild(base));
        let handed = false;

        void stream.ready(notes[3]!).then(() => (handed = true));
        await vi.advanceTimersByTimeAsync(10 * FRAME_MS);
        expect(handed).toBe(false);

        base.removeClass("is-loading");
        await vi.advanceTimersByTimeAsync(FRAME_MS);
        expect(handed).toBe(true);
    });

    it("hands back nothing if the note leaves the stream before it is drawn", async () => {
        drawsAfterStops(Infinity);
        const block = stream.ready(notes[3]!);
        await flushPromises();

        stream.onFileDelete(notes[3]!);

        expect(await block).toBeNull();
    });

    /**
     * A match over text in the stream, 20px tall, `top` px down. It moves as
     * the pane scrolls.
     */
    function matchAt(top: number): Range {
        const range = document.createRange();
        range.selectNodeContents(container.createSpan().appendChild(document.createTextNode("milk")));
        range.getBoundingClientRect = () => rect(top - pane.scrollTop, top + 20 - pane.scrollTop);
        return range;
    }

    it("centers a match and keeps it there while the stream renders", async () => {
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;

        await stream.center(matchAt(1390));

        expect(pane.scrollTop).toBe(1000);
    });

    // A render that landed during the try may have pushed the match.
    it("tries again after renders land during a try, though the match stayed centered", async () => {
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;
        noteWindow.moveScroll.mockImplementationOnce((move) => {
            move();
            noteWindow.layoutChanges++;
        });

        await stream.center(matchAt(1390));

        expect(noteWindow.moveScroll).toHaveBeenCalledTimes(2);
    });

    // The scroll anchor reads its place there, not where the reader was
    // (D-180).
    it("centers a match through the window, which keeps the place there", async () => {
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;
        noteWindow.moveScroll.mockImplementation((move) => {
            move();
            expect(pane.scrollTop).toBe(1000);
        });

        await stream.center(matchAt(1390));

        expect(noteWindow.moveScroll).toHaveBeenCalled();
    });

    // A Base hidden far away lays out again a frame after it is shown, and
    // grows above the match while the step still scrolls to it.
    it("keeps a match in place from the first scroll to it", async () => {
        document.body.appendChild(pane);
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;
        const match = matchAt(1390);

        const centered = stream.center(match);
        match.getBoundingClientRect = () => rect(6390 - pane.scrollTop, 6410 - pane.scrollTop);
        resized();

        expect(pane.scrollTop).toBe(6000);
        await centered;
        pane.remove();
    });

    it("keeps a match in place for the full time after a long scroll to it", async () => {
        vi.useFakeTimers();
        document.body.appendChild(pane);
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;
        // Something keeps pushing it down, so every pass of the scroll is used.
        let pushed = 0;
        const match = matchAt(1390);
        match.getBoundingClientRect = () =>
            rect(1390 + (pushed += 10) - pane.scrollTop, 1410 + pushed - pane.scrollTop);

        const centered = stream.center(match);
        await vi.advanceTimersByTimeAsync(SETTLE_MS);
        await centered;
        match.getBoundingClientRect = () => rect(6390 - pane.scrollTop, 6410 - pane.scrollTop);
        resized();

        expect(pane.scrollTop).toBe(6000);
        pane.remove();
        vi.useRealTimers();
    });

    it("does not hold a match again once the reader touches the pane while it scrolls", async () => {
        document.body.appendChild(pane);
        pane.getBoundingClientRect = () => rect(0, 800);
        pane.scrollTop = 0;
        const match = matchAt(1390);

        const centered = stream.center(match);
        stream.onTouch(null);
        await centered;
        pane.scrollTop = 0;
        match.getBoundingClientRect = () => rect(6390 - pane.scrollTop, 6410 - pane.scrollTop);
        resized();

        expect(pane.scrollTop).toBe(0);
        pane.remove();
    });

    describe("a centered match, as the stream settles around it", () => {
        let match: Range;

        beforeEach(async () => {
            document.body.appendChild(pane);
            HTMLElement.prototype.scrollIntoView = vi.fn();
            pane.getBoundingClientRect = () => rect(0, 800);
            pane.scrollTop = 0;
            match = matchAt(390);
            await stream.center(match);
            // A Base above it fills in.
            match.getBoundingClientRect = () => rect(6390 - pane.scrollTop, 6410 - pane.scrollTop);
        });
        afterEach(() => pane.remove());

        it("is centered again when a Base above it fills in", () => {
            resized();

            expect(pane.scrollTop).toBe(6000);
        });

        // The reader did not move the pane, so a note drawn next is still held.
        it("tells the window the scroll is the stream's", () => {
            resized();

            expect(noteWindow.streamScrolled).toHaveBeenCalled();
        });

        it("is let go once another is readied", async () => {
            await stream.ready(notes[3]!);
            resized();

            expect(pane.scrollTop).toBe(0);
        });

        // There is nothing to show, so nothing changes.
        it("is kept through readying a note no longer listed", async () => {
            await stream.ready(note("1990-01-01"));
            resized();

            expect(pane.scrollTop).toBe(6000);
        });

        it("is kept through a jump to before every note", async () => {
            await stream.jumpToDate(moment("1990-01-01", "YYYY-MM-DD", true));
            resized();

            expect(pane.scrollTop).toBe(6000);
        });

        it("is kept through showing a day with no note", async () => {
            await stream.showDay(moment("1990-01-01", "YYYY-MM-DD", true));
            resized();

            expect(pane.scrollTop).toBe(6000);
        });

        it("is let go once another is centered", async () => {
            await stream.center(matchAt(390));
            resized();

            expect(pane.scrollTop).toBe(0);
            // If it were also kept in place, it would pull the pane to it first
            // on every resize.
            expect(observers.filter((o) => !o.disconnected)).toHaveLength(1);
            expect(listeners.size).toBe(1);
        });

        it("is let go once the reader touches the pane", () => {
            stream.onTouch(null);
            resized();

            expect(pane.scrollTop).toBe(0);
        });

        it("is let go once the reader wheels", () => {
            stream.onWheel();
            resized();

            expect(pane.scrollTop).toBe(0);
        });

        it("is let go when the stream closes", () => {
            stream.close();
            resized();

            expect(pane.scrollTop).toBe(0);
        });
    });

    describe("tells a match the reader sees", () => {
        const range = (top: number, bottom: number) =>
            ({ getBoundingClientRect: () => ({ top, bottom, left: 0, width: 100 }) as DOMRect }) as Range;
        // The screen: the pane's text, with a navbar over it from 700 down.
        const navbar = document.createElement("div");
        const screenAt = (y: number) => (y < 700 ? container : navbar);

        beforeEach(() => {
            document.elementFromPoint = vi.fn((_x: number, y: number) => screenAt(y));
            vi.stubGlobal("visualViewport", { offsetTop: 0, height: 900 });
        });

        afterEach(() => vi.unstubAllGlobals());

        it("when nothing covers it", () => {
            expect(stream.isOnScreen(range(400, 420))).toBe(true);
        });

        it("from one with either edge under something else", () => {
            expect(stream.isOnScreen(range(690, 710))).toBe(false);
            expect(stream.isOnScreen(range(710, 730))).toBe(false);
        });

        it("from one at the middle of its line, inside the pane", () => {
            stream.isOnScreen(range(400, 420));

            expect(document.elementFromPoint).toHaveBeenCalledWith(50, 401);
            expect(document.elementFromPoint).toHaveBeenCalledWith(50, 419);
        });

        // iOS's keyboard is not in the page. It shrinks the visual viewport.
        it("from one outside the visual viewport", () => {
            vi.stubGlobal("visualViewport", { offsetTop: 100, height: 400 });

            expect(stream.isOnScreen(range(150, 170))).toBe(true);
            expect(stream.isOnScreen(range(90, 110))).toBe(false);
            expect(stream.isOnScreen(range(490, 510))).toBe(false);
        });

        // The viewport shows the rows from offsetTop up to, not including,
        // offsetTop + height.
        it("from one just past the visual viewport's edges", () => {
            vi.stubGlobal("visualViewport", { offsetTop: 100, height: 400 });

            expect(stream.isOnScreen(range(99, 120))).toBe(true);
            expect(stream.isOnScreen(range(98, 120))).toBe(false);
            expect(stream.isOnScreen(range(480, 500))).toBe(true);
            expect(stream.isOnScreen(range(480, 501))).toBe(false);
        });

        it("with no visual viewport, from what covers it alone", () => {
            vi.stubGlobal("visualViewport", null);

            expect(stream.isOnScreen(range(400, 420))).toBe(true);
            expect(stream.isOnScreen(range(710, 730))).toBe(false);
        });

        it("from one off the window, where nothing is found", () => {
            document.elementFromPoint = vi.fn(() => null);

            expect(stream.isOnScreen(range(400, 420))).toBe(false);
        });
    });

    it("readies the stream's second note", async () => {
        const block = await stream.ready(notes[1]!);

        expect(block).not.toBeNull();
        expect(block).toBe(stream.blockOf(notes[1]!));
    });

    it("readies nothing for a note no longer in the vault", async () => {
        expect(await stream.ready(note("2024-06-01"))).toBeNull();
        expect(service.streamLength).toBe(0);
    });

    // Rendering runs in the queue, so waiting for the queue waits for the draw.
    it("readies the note only once the renders already queued have run", async () => {
        let drawn = false;
        noteWindow.render.mockImplementation(() => {
            void noteWindow.enqueue(async () => {
                await new Promise((resolve) => setTimeout(resolve, 0));
                drawn = true;
            });
        });

        await stream.ready(notes[1]!);

        expect(drawn).toBe(true);
    });

    it("readies nothing for a note renamed before its block caught up", async () => {
        await stream.loadMoreNotes();
        renameInPlace(notes[3]!, "Notes/Renamed.md");
        vi.spyOn(service, "indexOf").mockReturnValue(3);

        expect(await stream.ready(notes[3]!)).toBeNull();
        expect(noteWindow.render).not.toHaveBeenCalled();
    });

    it("readies nothing when the stream runs out before the note's index", async () => {
        // The list got shorter in the meantime, so the index can no longer be
        // reached.
        vi.spyOn(service, "indexOf").mockReturnValue(99);

        expect(await stream.ready(notes[3]!)).toBeNull();
        expect(noteWindow.render).not.toHaveBeenCalled();
    });

    it("hands back a loaded note's block, and none for one not loaded", async () => {
        await stream.loadMoreNotes();

        expect(stream.blockOf(notes[0]!)?.dataset.sourcePath).toBe(notes[0]!.path);
        expect(stream.blockOf(notes[20]!)).toBeNull();
    });

    it("names the first note whose block reaches into the pane", async () => {
        await stream.loadMoreNotes();
        pane.getBoundingClientRect = () => rect(0, 800);
        stack(-540);

        expect(stream.firstVisibleNote()).toBe(notes[1]);
    });

    it("names no note in an empty stream", () => {
        expect(stream.firstVisibleNote()).toBeNull();
    });

    it("names the note under the reading line, below the first note on screen", async () => {
        await stream.loadMoreNotes();
        pane.getBoundingClientRect = () => rect(0, 800);
        // Scrolled to the middle, away from the stream's top and end.
        Object.defineProperties(pane, { scrollHeight: { value: 20_000 }, clientHeight: { value: 800 } });
        pane.scrollTop = 5000;
        stack(-400);

        expect(stream.readingNote()).toBe(notes[1]);
    });

    it("names no note being read in an empty stream", () => {
        pane.getBoundingClientRect = () => rect(0, 800);

        expect(stream.readingNote()).toBeNull();
    });

    describe("the spot being read in a note", () => {
        /**
         * Loads the notes, scrolled to the middle of a pane from 0 to 800, so
         * the reading line is at 400, with `file`'s text drawn from `top` to
         * `bottom`. jsdom has no caret, so a spot's `fraction` tells where it
         * was read.
         */
        async function drawn(file: TFile, top: number, bottom: number) {
            await stream.loadMoreNotes();
            pane.getBoundingClientRect = () => rect(0, 800);
            Object.defineProperties(pane, { scrollHeight: { value: 20_000 }, clientHeight: { value: 800 } });
            pane.scrollTop = 5000;
            const content = stream.blockOf(file)!.createDiv({ cls: NOTE_CONTENT_CLASS });
            content.getBoundingClientRect = () =>
                ({ top, bottom, left: 0, width: 600, height: bottom - top }) as DOMRect;
        }

        it("is where the reading line crosses the note's text", async () => {
            await drawn(notes[1]!, 200, 600);

            expect(await stream.readingSpot(notes[1]!)).toEqual({ text: null, offset: 0, fraction: 0.5, embeds: 0 });
        });

        // As on its linked mentions, or the gap below them, or below a jump's
        // note (D-256).
        it("is the end of the note's text when the line is past it", async () => {
            await drawn(notes[1]!, -300, 300);

            expect(await stream.readingSpot(notes[1]!)).toMatchObject({ fraction: 1 });
        });

        it("is the start of the note's text when it starts below the line", async () => {
            await drawn(notes[1]!, 500, 900);

            expect(await stream.readingSpot(notes[1]!)).toMatchObject({ fraction: 0 });
        });

        it("is the line when it is on the bottom edge of the note's text", async () => {
            await drawn(notes[1]!, 0, 400);

            expect(await stream.readingSpot(notes[1]!)).toMatchObject({ fraction: 1 });
        });

        it("is null for a note not drawn, or not loaded", async () => {
            await stream.loadMoreNotes();
            pane.getBoundingClientRect = () => rect(0, 800);
            const logged = vi.spyOn(console, "error");

            expect(await stream.readingSpot(notes[1]!)).toBeNull();
            expect(await stream.readingSpot(notes[20]!)).toBeNull();
            expect(logged).not.toHaveBeenCalled();
        });

        it("is read once the changes queued before it are applied", async () => {
            await drawn(notes[1]!, 200, 600);
            vault = vault.filter((file) => file !== notes[1]);

            vi.useFakeTimers();
            stream.onFileDelete(notes[1]!);
            await applied();

            expect(await stream.readingSpot(notes[1]!)).toBeNull();
        });

        it("is null once the stream closes", async () => {
            await drawn(notes[1]!, 200, 600);

            stream.close();

            expect(await stream.readingSpot(notes[1]!)).toBeNull();
        });
    });

    // A short note a jump goes to never reaches the reading line, but the
    // reader asked for it (D-256).
    /** A match like `matchAt`'s, in `file`'s block. */
    function matchIn(file: TFile, top: number): Range {
        const range = document.createRange();
        range.selectNodeContents(stream.blockOf(file)!.createSpan().appendChild(document.createTextNode("milk")));
        range.getBoundingClientRect = () => rect(top - pane.scrollTop, top + 20 - pane.scrollTop);
        return range;
    }

    // Nothing the reader didn't do moves the header (D-273).
    describe("the note held through a change the reader didn't make", () => {
        /** Scrolled to the middle, with the second note under the line. */
        async function scrolled() {
            await stream.loadMoreNotes();
            pane.getBoundingClientRect = () => rect(0, 800);
            Object.defineProperties(pane, { scrollHeight: { value: 20_000 }, clientHeight: { value: 800 } });
            pane.scrollTop = 5000;
            stack(-400);
        }

        it("is the note being read, whatever is under the line", async () => {
            await scrolled();

            stream.hold(notes[0]!);

            expect(stream.readingNote()).toBe(notes[0]);
        });

        it("is let go once the reader scrolls", async () => {
            await scrolled();
            stream.hold(notes[0]!);
            noteWindow.readerStep.mockReturnValue(30);

            stream.onScroll();

            expect(stream.readingNote()).toBe(notes[1]);
        });

        it("keeps a note a jump went to", async () => {
            HTMLElement.prototype.scrollIntoView = vi.fn();
            await scrolled();
            await stream.showDay(dayOf(notes[3]!));

            stream.hold(notes[1]!);

            expect(stream.readingNote()).toBe(notes[3]);
        });

        // A narrower or wider pane reflows the notes, moving another note under
        // the middle. Resizing is the reader's own action.
        describe("as the pane is resized", () => {
            let width: number;
            beforeEach(async () => {
                width = 400;
                Object.defineProperty(pane, "clientWidth", { configurable: true, get: () => width });
                // The pane had no width when the stream opened.
                stream.onResize();
                await scrolled();
                stream.hold(notes[0]!);
            });

            it.each([
                ["a new width", 300],
                ["a new height", 400],
                ["a hidden tab", 0],
            ])("tells the window of the resize, for %s", (_, to) => {
                noteWindow.onResize.mockClear();
                width = to;

                stream.onResize();

                expect(noteWindow.onResize).toHaveBeenCalledOnce();
            });

            it("is let go once the pane's width changes", () => {
                width = 300;
                stream.onResize();

                expect(stream.readingNote()).toBe(notes[1]);
            });

            // A phone's keyboard shortens the pane (D-257).
            it("stays when only the height changes", () => {
                stream.onResize();

                expect(stream.readingNote()).toBe(notes[0]);
            });

            // A hidden tab's pane has no size, which says nothing of the
            // pane the reader comes back to.
            it("stays while the tab is hidden, and when it shows again", () => {
                width = 0;
                stream.onResize();
                width = 400;
                stream.onResize();

                expect(stream.readingNote()).toBe(notes[0]);
            });
        });

        it("is let go once the note leaves the stream", async () => {
            await scrolled();
            stream.hold(notes[0]!);

            vi.useFakeTimers();
            stream.onFileDelete(notes[0]!);
            await applied();

            expect(stream.readingNote()).toBe(notes[1]);
        });
    });

    describe("the note a jump goes to", () => {
        /** Jumps to the fourth note, with the second under the line. */
        async function jumped() {
            HTMLElement.prototype.scrollIntoView = vi.fn();
            await stream.loadMoreNotes();
            pane.getBoundingClientRect = () => rect(0, 800);
            Object.defineProperties(pane, { scrollHeight: { value: 20_000 }, clientHeight: { value: 800 } });
            pane.scrollTop = 5000;
            stack(-400);
            await stream.showDay(dayOf(notes[3]!));
        }

        it("is the note being read, whatever is under the line", async () => {
            await jumped();

            expect(stream.readingNote()).toBe(notes[3]);
        });

        it("is the note being read from the jump's first scroll", async () => {
            let read: TFile | null = null;
            noteWindow.moveScroll.mockImplementation((move) => {
                read = stream.readingNote();
                move();
            });
            await stream.loadMoreNotes();
            stack(-400);

            await stream.showDay(dayOf(notes[3]!));

            expect(read).toBe(notes[3]);
        });

        it("stays while the stream scrolls itself", async () => {
            await jumped();

            stream.onScroll();

            expect(stream.readingNote()).toBe(notes[3]);
        });

        it("is let go once the reader scrolls", async () => {
            await jumped();
            noteWindow.readerStep.mockReturnValue(30);

            stream.onScroll();

            expect(stream.readingNote()).toBe(notes[1]);
        });

        it("is let go for Scroll to top", async () => {
            await jumped();

            stream.scrollToTop();

            expect(stream.readingNote()).toBe(notes[1]);
        });

        // A match the step can't center, as in a short note at the stream's
        // top, leaves its note away from the middle.
        it("gives way to a search step's own note", async () => {
            await jumped();

            await stream.center(matchIn(notes[5]!, 5390));

            expect(stream.readingNote()).toBe(notes[5]);
        });

        it("stays for a jump that finds no note", async () => {
            await jumped();

            await stream.showDay(moment("2024-06-01"));

            expect(stream.readingNote()).toBe(notes[3]);
        });

        it("is not taken from a jump the reader moved away from before it scrolled", async () => {
            await jumped();
            const jump = stream.showDay(dayOf(notes[5]!));
            stream.onWheel();
            noteWindow.readerStep.mockReturnValue(30);
            stream.onScroll();

            await jump;

            expect(stream.readingNote()).toBe(notes[1]);
        });

        it("is let go once the note leaves the stream", async () => {
            await jumped();

            vi.useFakeTimers();
            stream.onFileDelete(notes[3]!);
            await applied();

            expect(stream.readingNote()).toBe(notes[1]);
        });
    });
});

describe("the heights the stream reserves", () => {
    // Every view reads from and adds to one store (ADR 0010).
    it("are the plugin's, measured in the column the notes sit in", () => {
        Object.defineProperty(container, "clientWidth", { value: 612 });

        expect(noteWindow.memory.heights).toBe(heights);
        expect(noteWindow.memory.layoutOf()).toBe("612:");
    });
});

describe("the stream's place", () => {
    let notes: TFile[];

    beforeEach(async () => {
        HTMLElement.prototype.scrollIntoView = vi.fn();
        notes = makeNotes();
        await listed(...notes);
        pane.getBoundingClientRect = () => ({ top: 0, bottom: 800 }) as DOMRect;
    });

    it("is the first note reaching into the pane, and how far above the pane it starts", async () => {
        await stream.loadMoreNotes();
        stack(-690);

        expect(stream.place()).toMatchObject({ path: notes[1]!.path, offset: -150 });
    });

    // Back builds the view again, which gives notes the heights the plugin
    // remembers (ADR 0010).
    it("holds only the place", async () => {
        await stream.loadMoreNotes();
        stack(-150);

        expect(stream.place()).toEqual({ path: notes[0]!.path, offset: -150 });
    });

    it("is nowhere in an empty stream", () => {
        expect(stream.place()).toBeNull();
    });

    it("is returned to in one step", async () => {
        const target = placeholder(notes[24]!.path);
        target.getBoundingClientRect = () => ({ top: 10, bottom: 600 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[24] ? target : placeholder(f.path)));
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
        pane.scrollTop = 1000;

        await stream.restorePlace({ path: notes[24]!.path, offset: -150 });

        expect(service.streamLength).toBe(30);
        expect(target.scrollIntoView).not.toHaveBeenCalled();
        expect(pane.scrollTop).toBe(1060);
    });

    // A shift held while the notes loaded would be dropped after the scroll
    // was set, and the place would land off by it (D-180).
    it("is measured with what the window owes moved into the scroll", async () => {
        const target = placeholder(notes[24]!.path);
        target.getBoundingClientRect = () => ({ top: 10, bottom: 600 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[24] ? target : placeholder(f.path)));
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
        pane.scrollTop = 1000;
        // Handing over keeps what is drawn still, and moves the scroll.
        noteWindow.handOver.mockImplementationOnce(() => (pane.scrollTop += 200));

        await stream.restorePlace({ path: notes[24]!.path, offset: -150 });

        expect(pane.scrollTop).toBe(1260);
    });

    it("is returned to below a header covering the pane's top", async () => {
        const target = placeholder(notes[24]!.path);
        target.getBoundingClientRect = () => ({ top: 10, bottom: 600 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[24] ? target : placeholder(f.path)));
        Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
        pane.style.scrollPaddingTop = "60px";
        pane.scrollTop = 1000;

        await stream.restorePlace({ path: notes[24]!.path, offset: -150 });

        expect(pane.scrollTop).toBe(1000);
    });

    it("sets the scroll to the place through the window, which keeps it there", async () => {
        pane.scrollTop = 0;
        noteWindow.moveScroll.mockImplementation((move) => {
            move();
            expect(pane.scrollTop).toBe(900);
        });
        const target = placeholder(notes[1]!.path);
        target.getBoundingClientRect = () => ({ top: 900, bottom: 1400 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[1] ? target : placeholder(f.path)));

        await stream.restorePlace({ path: notes[1]!.path, offset: 0 });

        expect(noteWindow.moveScroll).toHaveBeenCalledOnce();
    });

    // If notes were only loaded up to the place's note, the stream could end
    // too soon below it for the pane to scroll there, and the scroll would stop
    // short.
    it("loads past the place until the pane can scroll to it", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => shown().length * 400, configurable: true });
        const target = placeholder(notes[9]!.path);
        target.getBoundingClientRect = () => ({ top: 3600, bottom: 4000 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[9] ? target : placeholder(f.path)));
        pane.scrollTop = 0;

        await stream.restorePlace({ path: notes[9]!.path, offset: -300 });

        expect(service.streamLength).toBe(20);
        expect(pane.scrollTop).toBe(3900);
    });

    // The place starts above the note's top, so the pane must scroll past it.
    it("loads far enough for a place above its note's top", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => shown().length * 400, configurable: true });
        const target = placeholder(notes[9]!.path);
        target.getBoundingClientRect = () => ({ top: 3300, bottom: 3700 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[9] ? target : placeholder(f.path)));
        pane.scrollTop = 0;

        await stream.restorePlace({ path: notes[9]!.path, offset: -300 });

        expect(service.streamLength).toBe(20);
    });

    it("measures how far to load from the pane's visible top", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => shown().length * 400, configurable: true });
        pane.getBoundingClientRect = () => ({ top: 300, bottom: 1100 }) as DOMRect;
        const target = placeholder(notes[9]!.path);
        target.getBoundingClientRect = () => ({ top: 3500, bottom: 3900 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[9] ? target : placeholder(f.path)));
        pane.scrollTop = 0;

        await stream.restorePlace({ path: notes[9]!.path, offset: 0 });

        expect(service.streamLength).toBe(10);
    });

    it("loads no more once the pane can scroll exactly to the place", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => shown().length * 400, configurable: true });
        const target = placeholder(notes[9]!.path);
        target.getBoundingClientRect = () => ({ top: 2900, bottom: 3300 }) as DOMRect;
        noteWindow.add.mockImplementation((f: TFile) => (f === notes[9] ? target : placeholder(f.path)));
        pane.scrollTop = 0;

        await stream.restorePlace({ path: notes[9]!.path, offset: -300 });

        expect(service.streamLength).toBe(10);
        expect(pane.scrollTop).toBe(3200);
    });

    it("stops loading past the place when the notes run out", async () => {
        Object.defineProperty(pane, "clientHeight", { value: 800, configurable: true });
        Object.defineProperty(pane, "scrollHeight", { get: () => 0, configurable: true });

        await stream.restorePlace({ path: notes[9]!.path, offset: -300 });

        expect(service.streamLength).toBe(30);
    });

    it("stays at the top when the note it was at is gone", async () => {
        const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        pane.scrollTop = 0;

        await stream.restorePlace({ path: "Notes/2024-06-01.md", offset: -150 });

        expect(pane.scrollTop).toBe(0);
        expect(Notice.shown).toEqual([]);
        expect(consoleSpy).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    it("stays at the top when the stream runs out before its note", async () => {
        // The list got shorter in the meantime, so the index can no longer be
        // reached.
        vi.spyOn(service, "indexOf").mockReturnValue(99);
        pane.scrollTop = 0;

        await stream.restorePlace({ path: "Notes/2025-01-01.md", offset: -150 });

        expect(pane.scrollTop).toBe(0);
    });

    // A setting that changes what is listed, such as "Hide empty notes",
    // reloads the stream, and the reader stays where they were reading.
    describe("after a setting changes what is listed", () => {
        beforeEach(async () => {
            Object.defineProperty(pane, "scrollHeight", { value: 20000, configurable: true });
            await stream.loadMoreNotes();
            // Notes[5] starts 150px above the pane's top.
            stack(-2850);
            pane.scrollTop = 1000;
        });

        /**
         * The reload starts at the top, with `file`'s new block 3000px down.
         */
        function rebuildsAt(file: TFile) {
            noteWindow.add.mockImplementation((f: TFile) => {
                const block = placeholder(f.path);
                if (f === file) block.getBoundingClientRect = () => ({ top: 3000, bottom: 3540 }) as DOMRect;
                return block;
            });
        }

        it("returns to the note it was at", async () => {
            hide(notes[20]!);
            rebuildsAt(notes[5]!);

            await stream.refresh();

            expect(pane.scrollTop).toBe(3150);
        });

        // Any write in the config folder checks the list again after a second,
        // and can find the change before the refresh does.
        it("returns to the note it was at when a config write finds the change first", async () => {
            vi.useFakeTimers();
            hide(notes[20]!);
            rebuildsAt(notes[5]!);

            stream.onDailyNoteSettingsChange();
            await vi.runAllTimersAsync();

            expect(pane.scrollTop).toBe(3150);
        });

        // While the stream is shifted, the notes may all be above the pane,
        // until what the anchor owes is moved into the scroll.
        it("reads the place once the scroll holds what the anchor owed", async () => {
            hide(notes[20]!);
            rebuildsAt(notes[5]!);
            const block = stream.blockOf(notes[5]!)!;
            const settled = block.getBoundingClientRect;
            block.getBoundingClientRect = () => ({ top: -1500, bottom: -960 }) as DOMRect;
            noteWindow.handOver.mockImplementation(() => (block.getBoundingClientRect = settled));

            await stream.refresh();

            expect(pane.scrollTop).toBe(3150);
        });

        it("lands on the next older note when the one it was at is now hidden", async () => {
            const older = notes[6]!;
            hide(notes[5]!);
            rebuildsAt(older);

            await stream.refresh();

            expect(pane.scrollTop).toBe(3000);
        });

        it("lands on the stream's second note when the one before it is now hidden", async () => {
            stack(-690);
            hide(notes[1]!);
            rebuildsAt(notes[2]!);

            await stream.refresh();

            expect(pane.scrollTop).toBe(3000);
        });

        it("goes to the end of the stream when no older note is left", async () => {
            hide(...notes.slice(5));

            await stream.refresh();

            expect(service.streamLength).toBe(5);
            expect(pane.scrollTop).toBe(20000);
            expect(noteWindow.moveScroll).toHaveBeenCalledOnce();
        });

        it("stays at the top when every note is now hidden", async () => {
            hide(...notes);

            await stream.refresh();

            expect(pane.scrollTop).toBe(0);
        });
    });
});
