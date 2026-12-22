import { basesLoaded } from "../render/bases/bases-loaded";
import { Debouncer, Notice, Platform, TFile, TAbstractFile } from "obsidian";
import type { DailyNoteService } from "../notes/daily-note-service";
import { moment, type Moment } from "../notes/moment";
import { NOTE_CONTENT_CLASS, type NoteRenderer } from "../render/note-renderer";
import { spotIn, type ReadingSpot } from "./reading-spot";
import { StreamBlocks, visibleRect } from "./stream-blocks";
import { InfiniteScrollController } from "./infinite-scroll";
import { NoteWindowManager } from "./note-window";
import { layoutOf, type LayoutMemory } from "./layout-memory";
import { ScrollBoxGuard } from "./scroll-box-guard";
import { FrameDeferral } from "./frame-deferral";
import { SCROLL_IDLE_MS } from "./scroll-anchor";
import { warnIfStalled } from "./stall-warning";
import type { ViewTimers } from "./view-timers";
import { youtubeThumbnail } from "../render/video-thumbnails";
import { webPageLink } from "../render/web-page-links";
import {
    keepInPlace,
    readPlace,
    readingLine,
    readingPathAt,
    scrollBlockTo,
    scrollIntoPlace,
    type StreamLayout,
    type StreamPlace,
} from "./scroll-position";

/**
 * Obsidian saves as you type, and Sync writes a new note, then its text, so
 * applying every change at once would render a note again and again.
 */
export const CHANGE_DEBOUNCE_MS = 300;

/**
 * What waits to happen to the note at one path: its block removed, then the
 * note shown as it is by then. A later change to the path merges into it.
 */
type NoteChange = { removed?: { file: TFile; renderedPath: string }; shown?: TFile };

/**
 * The date format field saves on every key, and a half-typed format rebuilds
 * the stream.
 */
const CONFIG_DEBOUNCE_MS = 1000;

/** How many notes a batch adds to the stream. */
export const BATCH_SIZE = 10;

/**
 * How long after midnight to wait, so a timer that fires early still finds the
 * new day.
 */
const DAY_TURN_DELAY_MS = 60_000;

const NO_NOTES = "No daily notes found. Please check your daily notes settings.";

const ALL_HIDDEN =
    'Every daily note is hidden: each holds only its template. Turn off "Hide empty notes" to show them.';

const NO_NOTE_FOR_DATE = "No daily note on or before that date.";

/**
 * The stream's contents: which notes are loaded, and their blocks. Every change
 * to them, whether a batch, a vault event, a jump or a rebuild, runs one at a
 * time through a single queue (ADR 0004).
 */
export class NoteStream {
    private scroll = new InfiniteScrollController();
    /**
     * What is rendered, and where blocks are. The view passes it the pane's
     * events.
     */
    readonly window: NoteWindowManager;
    private scrollRoot!: HTMLElement;
    private blocks = new StreamBlocks(() => this.scroll.getSentinel());
    private readonly scrollBoxes: ScrollBoxGuard;
    private readonly frames: FrameDeferral;

    /** Starts the queue. Until `open`, there is no container to change. */
    private opened!: () => void;
    // Serialized: an event that ran in the middle of a batch would leave the
    // blocks and the service's list out of step.
    private queue: Promise<void> = new Promise((resolve) => (this.opened = resolve));
    private loadPending = false;
    /**
     * Once closed, the queue drops tasks still waiting: each would render, then
     * be thrown away.
     */
    private closed = false;
    /**
     * The day changed while the reader was moving the pane. The stream catches
     * up once they stop.
     */
    private dayTurnWaiting = false;
    private readonly catchUpDayOnceStill = this.timers.debounce(
        () => {
            this.dayTurnWaiting = false;
            void this.enqueueChange(async () => {});
        },
        SCROLL_IDLE_MS,
        true
    );
    /**
     * Stops keeping the last centered match in place. Does nothing once it has
     * stopped.
     */
    private letGoOfCentered = () => {};
    /**
     * Counts the reader's moves and the stream's jumps and search steps. A
     * scroll into place stops once it changes: the latest move wins.
     */
    private moves = 0;
    /**
     * The note being read until the reader scrolls: the note a jump or search
     * step went to (D-256), or the one named before a change the reader didn't
     * make (D-273). A short one never reaches the reading line.
     */
    private held: string | null = null;
    /** The pane's width when last seen with a size. */
    private width = 0;

    /**
     * Changes to notes not yet applied, one for each path, in the order each
     * path last changed (D-278).
     */
    private readonly pending = new Map<string, NoteChange>();

    constructor(
        private readonly service: DailyNoteService,
        renderer: NoteRenderer,
        /** Every height measured, kept between sessions (ADR 0010). */
        memory: Pick<LayoutMemory, "notes">,
        /** The view's timers, which it cancels as it closes. */
        private readonly timers: ViewTimers,
        /**
         * Its daily notes changed (added, removed or saved), and the change has
         * been applied.
         */
        private readonly notesChanged: () => void = () => {}
    ) {
        this.window = new NoteWindowManager(renderer, this.enqueue.bind(this), timers, memory.notes, () =>
            layoutOf(this.blocks.el)
        );
        this.scrollBoxes = new ScrollBoxGuard(this.window.clock, (view) => renderer.onBaseLayout(view));
        this.frames = new FrameDeferral(this.window.clock, youtubeThumbnail, webPageLink);
        renderer.holdWhileScrolling(this.window.clock);
    }

    /**
     * Starts watching `container`, inside the pane `scrollRoot`, so it can load
     * the first batch.
     */
    open(scrollRoot: HTMLElement, container: HTMLElement): void {
        this.scrollRoot = scrollRoot;
        this.width = scrollRoot.clientWidth;
        this.blocks.attach(container);
        this.window.attach(scrollRoot, container, this.loadedToEnd);
        // iOS stops scrolling early because of a scroll box, or a frame that
        // starts loading its page. Android follows the same rules (ADR 0008,
        // D-087).
        if (Platform.isMobile) {
            this.scrollBoxes.attach(container);
            this.frames.attach(container);
        }
        this.attachScroll();
        this.armMidnight();
        this.opened();
    }

    /**
     * A note made in advance becomes due at midnight, with no vault change to
     * show it. So the stream catches up then, once the reader is still (D-123).
     */
    private armMidnight(): void {
        const untilMidnight = moment().add(1, "day").startOf("day").diff(Date.now());
        this.timers.start(() => {
            this.dayTurnWaiting = true;
            this.catchUpDayOnceStill();
            this.armMidnight();
        }, untilMidnight + DAY_TURN_DELAY_MS);
    }

    /**
     * The reader moved the pane, so a pending catch-up waits for them to stop.
     */
    private readerMoved(): void {
        if (this.dayTurnWaiting) this.catchUpDayOnceStill();
    }

    close(): void {
        this.closed = true;
        this.moveOn();
        this.scroll.detach();
        this.window.detach();
        this.scrollBoxes.detach();
        this.frames.detach();
        this.blocks.clear();
    }

    /**
     * Unloading notes, reading styles and loading frames' pages wait for
     * scrolling to stop.
     */
    onScroll(): void {
        this.readerMoved();
        this.window.onScroll();
        if (this.readerStep() !== 0) this.held = null;
    }

    /**
     * How far the last scroll event moved the pane down the stream that the
     * reader made, not the stream.
     */
    readerStep(): number {
        return this.window.readerStep();
    }

    /**
     * A touch is the reader's own action, so a match kept in place is released.
     */
    onTouch(target: EventTarget | null): void {
        this.readerMoved();
        this.moveOn();
        this.window.onTouch(target);
    }

    /** The reader scrolls the pane themselves. */
    onWheel(): void {
        this.readerMoved();
        this.moveOn();
        this.window.onWheel();
    }

    /**
     * The pane was resized. A new width reflows the notes, and resizing is the
     * reader's own action, so the note held is let go (D-273). A new height
     * alone keeps it: a phone's keyboard shortens the pane (D-257).
     */
    onResize(): void {
        const width = this.scrollRoot.clientWidth;
        // A hidden tab's pane has no size.
        if (width === 0) return this.window.onResize();
        if (width !== this.width) this.held = null;
        this.width = width;
        this.window.onResize();
    }

    /** Scrolls smoothly to the top, the newest note. */
    scrollToTop(): void {
        this.held = null;
        this.moveOn();
        this.window.scrollToTop();
    }

    /**
     * Stops what an earlier jump or search step still does to keep its place.
     * Returns whether a newer move came since.
     */
    private moveOn(): () => boolean {
        this.letGoOfCentered();
        // Stryker disable next-line UpdateOperator: counting down would also give each move its own number.
        const move = ++this.moves;
        return () => this.moves !== move;
    }

    onFileModify(file: TAbstractFile) {
        // Stryker disable next-line ConditionalExpression: Obsidian only sends modify for files.
        if (!(file instanceof TFile)) return;
        this.change(file.path, { shown: file });
    }

    /**
     * Merges `change` into what waits for `path`, and moves that to the end.
     * Keyed by path, so changes to two notes still apply to both, while
     * repeated changes to one note apply once.
     */
    private change(path: string, change: NoteChange): void {
        const waiting = this.pending.get(path);
        this.pending.delete(path);
        // A removal drops a note shown before it; a note shown keeps the
        // removal before it, which may be of another file at that path.
        this.pending.set(path, change.removed ? change : { ...waiting, ...change });
        this.applyChanges();
    }

    private readonly applyChanges: Debouncer<[], void> = this.timers.debounce(
        () => this.applyChangesOnceStill(),
        CHANGE_DEBOUNCE_MS,
        true
    );

    /**
     * Queues what waits for each path. On iOS, only once the pane is still:
     * until then, more changes to a note merge into its one change (D-278).
     */
    private readonly applyChangesOnceStill = () => {
        if (Platform.isIosApp && !this.window.clock.isStill()) {
            this.window.clock.whenStill(this.applyChangesOnceStill);
            return;
        }
        const changes = [...this.pending.values()];
        this.pending.clear();
        for (const change of changes) void this.enqueueChange(() => this.applyChange(change));
    };

    private async applyChange({ removed, shown }: NoteChange): Promise<void> {
        if (removed) this.removeNote(removed.file, removed.renderedPath);
        if (shown) await this.applyModify(shown);
    }

    /**
     * A new note is inserted. A save may hide a note, or show it again (ADR
     * 0011). Otherwise the note is re-rendered.
     */
    private async applyModify(file: TFile): Promise<void> {
        if (await this.reconsider(file)) return;
        if (this.service.indexOf(file.path) === -1) return;
        const el = this.blocks.get(file.path);
        if (el) await this.window.refresh(el);
        this.notesChanged();
    }

    /**
     * Links to `files` were added or removed, which may hide or show them (ADR
     * 0011). A note that stays is left alone: its linked mentions render
     * themselves again.
     */
    onLinksChanged(files: TFile[]): Promise<void> {
        return this.enqueueChange(async () => {
            for (const file of files) await this.reconsider(file);
        });
    }

    /**
     * Queues a change the reader did not make. If the day changed, the stream
     * catches up on that first. On iOS, it waits for the pane to be still; the
     * clock keeps the order they came in (D-278).
     */
    private enqueueChange(task: () => Promise<void>): Promise<void> {
        const change = () =>
            this.enqueue(async () => {
                await this.catchUpDay();
                await task();
            });
        if (!Platform.isIosApp) return change();
        return new Promise((resolve) => this.window.clock.whenStill(() => resolve(change())));
    }

    /**
     * Today's note shows even if it is empty. Nothing runs at midnight. The
     * next change hides yesterday's empty note, and shows a note made in
     * advance for the new day (ADR 0011).
     */
    private async catchUpDay(): Promise<void> {
        for (const file of this.service.catchUpDay()) await this.reconsider(file);
    }

    /**
     * Removes `file`, or adds it back, if whether it belongs in the stream
     * changed. Returns whether it did.
     */
    private async reconsider(file: TFile): Promise<boolean> {
        const listed = this.service.indexOf(file.path) !== -1;
        const belongs = await this.service.belongs(file);
        if (listed && !belongs) this.removeNote(file, file.path);
        else if (!listed && belongs) this.insertNote(file);
        else return false;
        return true;
    }

    onFileCreate(file: TAbstractFile) {
        // Stryker disable next-line ConditionalExpression: the service refuses a folder too, as it has no .md extension.
        if (!(file instanceof TFile)) return;
        this.change(file.path, { shown: file });
    }

    private insertNote(file: TFile): void {
        const inserted = this.service.insertSorted(file);
        // Stryker disable next-line ConditionalExpression: reconsider inserts only a note it found unlisted and belonging, with no wait between.
        if (!inserted) return;
        this.notesChanged();
        if (!inserted.inStream) {
            // It is past the loaded notes. If the sentinel is visible, it loads
            // them now.
            this.scroll.recheck();
            return;
        }

        const next = this.service.getBatch(inserted.index + 1, 1)[0];
        // Stryker disable next-line OptionalChaining: a note in the stream always goes before a note already there.
        this.window.keepingTop(() => this.blocks.insertBefore(file.path, this.window.add(file), next?.path));
    }

    /**
     * Finds the block by the path it was rendered with, which differs from
     * `file.path` after a rename, because data-source-path is set when the
     * block is created. Moving or dropping the fold state is the plugin's job.
     */
    private removeNote(file: TFile, renderedPath: string): void {
        const el = this.blocks.remove(renderedPath);
        if (el) this.window.remove(el);

        if (this.service.removeSorted(file.path) === -1) return;
        this.notesChanged();
        if (this.service.length === 0) this.showEmptyState();
    }

    onFileDelete(file: TAbstractFile) {
        if (!(file instanceof TFile)) return;
        this.change(file.path, { removed: { file, renderedPath: file.path } });
    }

    /** The block at the old path goes, then the note shows at its new one. */
    onFileRename(file: TAbstractFile, oldPath: string) {
        if (!(file instanceof TFile)) return;
        this.change(oldPath, { removed: { file, renderedPath: oldPath } });
        this.change(file.path, { shown: file });
    }

    loadMoreNotes(): Promise<void> {
        if (this.loadPending) return this.queue;
        this.loadPending = true;
        return this.enqueue(async () => {
            try {
                await this.loadBatch();
            } finally {
                this.loadPending = false;
            }
        });
    }

    private async loadBatch(): Promise<void> {
        // A batch holds only checked notes (D-255).
        if (!this.service.isChecked(this.service.streamLength + BATCH_SIZE)) await this.settle();
        const batch = this.service.extendStream(BATCH_SIZE);
        if (batch.length === 0) {
            // No recheck: checking again after an empty batch would loop
            // forever.
            if (this.service.streamLength === 0) this.showEmptyState();
            return;
        }

        this.blocks.hideEmptyState();

        for (const file of batch) {
            this.blocks.append(file.path, this.window.add(file));
        }

        this.scroll.recheck();
    }

    /**
     * Waits until every note is checked, and leaves out the notes past the
     * stream that the check hides (D-255).
     */
    private async settle(): Promise<void> {
        if (await this.service.settle()) this.notesChanged();
    }

    private showEmptyState(): void {
        this.blocks.showEmptyState(this.service.hidesAny() ? ALL_HIDDEN : NO_NOTES);
    }

    /**
     * Scrolls to the newest note dated on or before `target`, loading batches
     * until it is in the stream.
     */
    jumpToDate(target: Moment): Promise<void> {
        return this.revealOrTell(() => this.service.indexForDate(target), NO_NOTE_FOR_DATE);
    }

    /**
     * Scrolls to the note dated `day` as a jump does. Returns whether it did:
     * false, with no notice, if the stream has no note that day.
     */
    async showDay(day: Moment): Promise<boolean> {
        const find = () => this.service.indexOnDay(day);
        return find() !== -1 && (await this.revealIndex(find)) !== null;
    }

    /**
     * Scrolls to the note at the index `find` gives, or shows `notice` if there
     * is none. A note not found now is not found later either: settling only
     * leaves notes out.
     */
    private async revealOrTell(find: () => number, notice: string): Promise<void> {
        const block = find() === -1 ? null : await this.revealIndex(find);
        if (!block) new Notice(notice);
    }

    /**
     * Loads `file` into the stream and draws all of it, without scrolling to
     * it. Returns its block, or null if the note is gone.
     */
    ready(file: TFile): Promise<HTMLElement | null> {
        const index = this.service.indexOf(file.path);
        if (index === -1) return Promise.resolve(null);
        this.moveOn();
        return this.readyIndex(() => this.service.indexOf(file.path));
    }

    /**
     * Scrolls the note at the index `find` gives to the pane's top, as Back
     * returns to a place, before the note is drawn (D-289). Returns its block,
     * or null if there is none. Scrolls nowhere if the reader or another move
     * went elsewhere before the jump's turn.
     */
    private async revealIndex(find: () => number): Promise<HTMLElement | null> {
        const superseded = this.moveOn();
        let block: HTMLElement | null = null;
        await this.enqueue(async () => {
            await this.settle();
            const file = await this.loadThrough(find());
            block = (file && this.blocks.get(file.path)) ?? null;
            if (!block || superseded()) return;
            // Before the scroll, so the jump's own scroll events name it.
            this.held = block.dataset.sourcePath!;
            await this.scrollToBlock(block, 0);
        });
        return block;
    }

    /**
     * Renders the note and waits for its Bases, so a search step can center
     * its match once, in the note as it will stay (D-082). Loading
     * is one queued task: mixing with a load started by scrolling would put the
     * blocks out of step with the service's list. `find` gives the note's
     * index in that task, once every note is checked: an index read earlier
     * could name another note by then (D-255).
     */
    private async readyIndex(find: () => number): Promise<HTMLElement | null> {
        let file: TFile | undefined;
        await this.enqueue(async () => {
            await this.settle();
            file = await this.loadThrough(find());
        });
        const path = file?.path;
        const block = path ? this.blocks.get(path) : null;
        if (!block) return null;
        const letGo = this.window.keepDrawn(block);
        try {
            return (await this.drawn(path!, block)) ? block : null;
        } finally {
            letGo();
        }
    }

    /**
     * Draws `block`, the note at `path`, and waits for its Bases. Returns
     * false if the note left the stream first.
     */
    private async drawn(path: string, block: HTMLElement): Promise<boolean> {
        this.window.render(block);
        await this.layout.drain();
        await basesLoaded(block);
        // While still far away, it may have been hidden, or its draw stopped,
        // in the meantime (ADR 0023). The caller needs it shown and drawn.
        this.window.render(block);
        while (!this.window.isDrawn(block)) {
            await this.layout.drain();
            if (this.blocks.get(path) !== block) return false;
            await basesLoaded(block);
            this.window.render(block);
        }
        return true;
    }

    /**
     * Centers `range`, inside a note, in the pane. Keeps it there while the
     * stream renders and, once centered, while the Bases around it fill in.
     */
    async center(range: Range): Promise<void> {
        const superseded = this.moveOn();
        // From the first scroll, as a jump does.
        this.held =
            range.startContainer.parentElement!.closest<HTMLElement>("[data-source-path]")?.dataset.sourcePath ?? null;
        // Held from the first scroll: a Base hidden far away lays out again a
        // frame after it is shown, while the scroll is still settling.
        this.letGoOfCentered = keepInPlace(range, this.scrollRoot, this.blocks.el, this.timers, this.layout);
        await scrollIntoPlace(range, this.scrollRoot, this.layout, superseded);
        if (superseded()) return;
        // Held again, so it is kept for its full time after the scroll settles.
        this.letGoOfCentered();
        this.letGoOfCentered = keepInPlace(range, this.scrollRoot, this.blocks.el, this.timers, this.layout);
    }

    /**
     * Whether the reader sees all of `range`: the pane shows both its top and
     * bottom edges, and nothing covers them, such as a phone's floating header
     * or navbar. iOS's keyboard is not in the page, so the edges must also be
     * in the visual viewport, which shrinks above it (D-179).
     */
    isOnScreen(range: Range): boolean {
        const rect = range.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        // A pixel inside each edge, so the line itself is tested, not the one
        // next to it.
        return this.seesAt(x, rect.top + 1) && this.seesAt(x, rect.bottom - 1);
    }

    private seesAt(x: number, y: number): boolean {
        const viewport = this.scrollRoot.win.visualViewport;
        if (viewport && (y < viewport.offsetTop || y >= viewport.offsetTop + viewport.height)) return false;
        return this.scrollRoot.contains(this.scrollRoot.doc.elementFromPoint(x, y));
    }

    /** The block `file` is shown in; null when it is not loaded. */
    blockOf(file: TFile): HTMLElement | null {
        return this.blocks.get(file.path);
    }

    /**
     * The first note that is at least partly in the pane, or null if there is
     * none.
     */
    firstVisibleNote(): TFile | null {
        const place = this.place();
        const index = place ? this.service.indexOf(place.path) : -1;
        return index === -1 ? null : this.service.getBatch(index, 1)[0]!;
    }

    /**
     * Keeps `note` as the note being read until the reader scrolls, before a
     * change the reader didn't make. A note already held stays (D-273).
     */
    hold(note: TFile): void {
        this.held ??= note.path;
    }

    /**
     * The note being read (D-220): the note held, until the reader scrolls
     * (D-256, D-273). Null in an empty stream.
     */
    readingNote(): TFile | null {
        // Stryker disable next-line ConditionalExpression: indexOf(null) is -1, as for a note no longer listed.
        const held = this.held !== null && this.service.indexOf(this.held) !== -1;
        const path = held ? this.held : readingPathAt(this.blocks.el, this.scrollRoot);
        // Stryker disable next-line ConditionalExpression: no listed note's path is null, so indexOf(null) is -1 too.
        const index = path === null ? -1 : this.service.indexOf(path);
        return index === -1 ? null : this.service.getBatch(index, 1)[0]!;
    }

    /**
     * Where the reading line crosses `file`'s drawn text, read once the
     * changes queued before it are applied (ADR 0004). Null if `file` is not
     * drawn, or the stream closes first.
     */
    async readingSpot(file: TFile): Promise<ReadingSpot | null> {
        let spot: ReadingSpot | null = null;
        await this.enqueue(async () => {
            const content = this.blocks.get(file.path)?.querySelector<HTMLElement>(`:scope > .${NOTE_CONTENT_CLASS}`);
            if (content) spot = spotIn(content, readingLine(this.scrollRoot));
        });
        return spot;
    }

    /**
     * Where the pane is scrolled to, or null if no note is in it. Back builds
     * the view again, and its empty blocks get the heights the notes measured
     * (ADR 0010).
     */
    place(): StreamPlace | null {
        return readPlace(this.blocks.el, this.scrollRoot);
    }

    /**
     * Scrolls back to `place` before a frame is drawn. Does not move if its
     * note is gone. A note never measured in this layout is rendered at a new
     * height, and the scroll anchor keeps the place.
     */
    restorePlace(place: StreamPlace): Promise<void> {
        return this.enqueue(() => this.returnTo(place));
    }

    private async returnTo(place: StreamPlace): Promise<void> {
        // Its loads could leave out notes above the place's index (D-255).
        await this.settle();
        const index = this.service.indexOf(place.path);
        // Stryker disable next-line ConditionalExpression: -1 is not a note's index, and loadThrough finds no note there either.
        const file = index === -1 ? undefined : await this.loadThrough(index);
        const block = file && this.blocks.get(file.path);
        if (block) await this.scrollToBlock(block, place.offset);
    }

    /**
     * Scrolls so `block`'s top is `offset` below the pane's visible top, in one
     * step, through the window, which keeps the place as notes are drawn.
     */
    private async scrollToBlock(block: HTMLElement, offset: number): Promise<void> {
        const root = this.scrollRoot;
        await this.loadUntilScrollable(
            root.scrollTop + block.getBoundingClientRect().top - visibleRect(root).top - offset
        );
        this.window.moveScroll(() => scrollBlockTo(block, offset, root));
    }

    /**
     * Loads batches until the pane can scroll to `scrollTop`. If notes were
     * only loaded up to the place's note, the stream might end too soon below
     * it, and the scroll would stop short. Only empty blocks are added; nothing
     * is rendered here.
     */
    private async loadUntilScrollable(scrollTop: number): Promise<void> {
        const root = this.scrollRoot;
        while (root.scrollHeight - root.clientHeight < scrollTop) {
            const before = this.service.streamLength;
            await this.loadBatch();
            if (this.service.streamLength === before) return;
        }
    }

    /**
     * Counts the window manager's renders, and waits for them through the queue
     * they run on.
     */
    private readonly layout: StreamLayout = {
        layoutChanges: () => this.window.layoutChanges,
        drain: () => this.enqueue(async () => {}),
        moveScroll: (move) => this.window.moveScroll(move),
        streamScrolled: () => this.window.streamScrolled(),
        onLayoutMoved: (listener) => this.window.onLayoutMoved(listener),
    };

    /**
     * Loads batches until `index` is loaded, and returns the note there.
     * Undefined if the stream ends first, because the list got shorter during
     * the jump.
     */
    private async loadThrough(index: number): Promise<TFile | undefined> {
        while (this.service.streamLength <= index) {
            const before = this.service.streamLength;
            await this.loadBatch();
            if (this.service.streamLength === before) return undefined;
        }
        return this.service.getBatch(index, 1)[0];
    }

    /**
     * Renders every note again. If a setting changed which notes the service
     * lists, it reloads instead, and returns to the reader's place (D-074).
     */
    refresh(): Promise<void> {
        return this.enqueueChange(async () => {
            if (!(await this.reloadAtPlace())) await this.rerenderAll();
        });
    }

    /**
     * If what the service lists changed, reloads the stream and returns to the
     * reader's place. Returns whether it reloaded.
     */
    private async reloadAtPlace(): Promise<boolean> {
        // While the stream is shifted, the notes are not where the scroll
        // position says.
        this.window.handOver();
        const place = this.place();
        const date = place && this.service.dates()[this.service.indexOf(place.path)];
        if (!(await this.service.refreshIfSettingsChanged())) return false;
        await this.reload();
        // Stryker disable next-line LogicalOperator: a place is read from a listed note, which always has a date.
        if (place && date) await this.returnNear(place, date);
        return true;
    }

    /**
     * Returns to `place`. If its note is no longer listed, goes to the top of
     * the next older note, or to the end of the stream if there is none.
     */
    private async returnNear(place: StreamPlace, date: Moment): Promise<void> {
        if (this.service.indexOf(place.path) !== -1) return this.returnTo(place);
        const index = this.service.indexForDate(date);
        // Stryker disable next-line ConditionalExpression: -1 is not a note's index, and getBatch finds no note there either.
        const older = index === -1 ? undefined : this.service.getBatch(index, 1)[0];
        if (older) return this.returnTo({ path: older.path, offset: 0 });
        await this.returnToEnd();
    }

    /**
     * Loads every note and scrolls to the end. An empty stream stays at the
     * top.
     */
    private async returnToEnd(): Promise<void> {
        if (!(await this.loadThrough(this.service.length - 1))) return;
        const root = this.scrollRoot;
        this.window.moveScroll(() => (root.scrollTop = root.scrollHeight));
    }

    /**
     * A change to the settings can change which files are daily notes, so the
     * list and every rendered note may be wrong. It can also find a change to
     * the plugin's own settings before `refresh` does.
     */
    onDailyNoteSettingsChange: Debouncer<[], void> = this.timers.debounce(
        () => {
            void this.enqueueChange(async () => {
                // Any write in the config folder comes here. Handing over the
                // scroll would stop a glide on iOS, so only for a new list.
                if (this.service.listOutdated()) await this.reloadAtPlace();
            });
        },
        CONFIG_DEBOUNCE_MS,
        true
    );

    /**
     * Throws away the stream and loads the first batch of the new list of
     * notes.
     */
    private async reload(): Promise<void> {
        this.blocks.empty();
        this.scrollRoot.scrollTop = 0;
        this.scroll.detach();
        this.resetWindow();
        this.attachScroll();
        this.notesChanged();
        await this.loadBatch();
    }

    /**
     * Builds the stream again as empty blocks with the remembered heights, and
     * lets the window manager render what is near the screen. Nothing is
     * rendered here, so a refresh costs the same with ten notes loaded or a
     * thousand.
     */
    private async rerenderAll(): Promise<void> {
        const notes = this.service.streamedNotes();
        const place = this.place();

        this.blocks.empty();
        this.scroll.detach();
        this.resetWindow();

        for (const file of notes) {
            this.blocks.append(file.path, this.window.add(file));
        }

        this.attachScroll();

        const block = place && this.blocks.get(place.path);
        if (block) scrollBlockTo(block, place.offset, this.scrollRoot);
    }

    /**
     * Runs `task` after every queued change, so no two changes mix at an await.
     * The reader's own loads, renders and jumps come here, without catching up
     * on a new day, so the notes at the top do not move while the reader
     * scrolls.
     */
    private enqueue(task: () => Promise<void>): Promise<void> {
        this.queue = this.queue
            .then(() => (this.closed ? undefined : warnIfStalled("A change to the stream", task, this.timers)))
            .catch((e) => console.error("DailyNotesStream: Failed to update the stream", e));
        return this.queue;
    }

    /**
     * When the sentinel becomes visible, the next batch loads.
     */
    private attachScroll(): void {
        this.scroll.attach(this.scrollRoot, this.blocks.el, () => this.loadMoreNotes());
    }

    private readonly loadedToEnd = () => this.service.streamLength >= this.service.length;

    /** Frees every note and starts the observers again. */
    private resetWindow(): void {
        this.window.detach();
        this.window.attach(this.scrollRoot, this.blocks.el, this.loadedToEnd);
    }
}
