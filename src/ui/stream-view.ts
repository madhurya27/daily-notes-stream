import {
    FileView,
    Keymap,
    MarkdownView,
    Platform,
    Scope,
    WorkspaceLeaf,
    setIcon,
    type Hotkey,
    type HoverParent,
    type HoverPopover,
    type Menu,
    type PaneType,
    type TFile,
} from "obsidian";
import type DailyNotesStreamPlugin from "../main";
import { JumpToDateModal } from "./jump-to-date-modal";
import { NoteRenderer } from "../render/note-renderer";
import { CollapsibleManager } from "../render/collapsible";
import { BATCH_SIZE, NoteStream } from "../stream/note-stream";
import { ViewTimers } from "../stream/view-timers";
import type { DailyNoteService } from "../notes/daily-note-service";
import { StreamSearch } from "../stream/stream-search";
import { SearchHighlighter } from "../render/search-highlights";
import { BASE_RESIZED } from "../render/bases/note-bases";
import { SearchBar } from "./search-bar";
import { IdleNoteReader } from "../notes/idle-note-reader";
import { matchesHotkey } from "./hotkey";
import {
    getReadableLineLength,
    getSearchHotkeys,
    getViewTitle,
    onPostProcessorChange,
    onVaultConfigChange,
    reportScroll,
} from "../obsidian-internals";
import { isStreamPlace } from "../stream/scroll-position";
import { sendLostClicks } from "./lost-clicks";
import { ReadingNoteWatch } from "../stream/reading-note-watch";
import { moment, type Moment } from "../notes/moment";
import { shortDate } from "./header-title";
import { centerSpot } from "./edit-place";
import { NewestAboveCue } from "./newest-above";

export const VIEW_TYPE_DAILY_NOTES_STREAM = "daily-notes-stream-view";
// A stack of cards (D-041).
export const STREAM_ICON = "gallery-vertical-end";
const STREAM_NAME = "Daily Notes Stream";

/**
 * A change to the notes makes an open search read every note again. Several
 * quick changes need only one read.
 */
const SEARCH_REFRESH_DEBOUNCE_MS = 500;

/**
 * A file view only because Calendar highlights a `FileView`'s file. Its `file`
 * is null except while the Calendar adapter calls Calendar, so Obsidian sees no
 * open file (ADR 0024, D-029).
 */
export class DailyNotesStreamView extends FileView implements HoverParent {
    allowNoFile = true;
    hoverPopover: HoverPopover | null = null;
    /**
     * Obsidian treats a view that isn't navigable as a sidebar, and keeps the
     * last note active behind it, so its word count stays in the status bar.
     */
    navigation = true;

    private readonly editAction = {
        icon: "pencil",
        title: "Edit current note",
        run: (evt: MouseEvent | KeyboardEvent) => void this.editCurrentNote(Keymap.isModEvent(evt)),
    };
    /**
     * The header's other actions on every device, the rightmost first. On a
     * phone with the native interface, they are only in More options (D-302).
     */
    private readonly menuActions = [
        { icon: "calendar-1", title: "Jump to date", run: () => this.promptJumpToDate() },
        { icon: "file-search", title: "Find in stream", run: () => this.searchBar.open() },
    ];
    /**
     * On a phone, only in More options: its header has no room, and a tap on
     * the title does it too (D-311).
     */
    private readonly toTopAction = {
        icon: "arrow-up-to-line",
        title: "Scroll to top",
        run: () => this.scrollToTop(),
    };
    private plugin: DailyNotesStreamPlugin;
    private renderer: NoteRenderer;
    private collapsible: CollapsibleManager;
    private readonly timers = this.addChild(new ViewTimers());
    private stream: NoteStream;
    private search: StreamSearch;
    private readonly reading: ReadingNoteWatch;
    private searchBar: SearchBar;
    private readonly idleReads: IdleNoteReader;
    private readonly newestAbove: NewestAboveCue;
    /**
     * Checks the cue once the pane is still, in the task after the stream's own
     * work then, which may still move the notes, as when a scroll to the top
     * hands over the anchor's shift.
     */
    private readonly checkNewestAbove = () => this.stream.window.clock.whenStill(this.checkNewestAboveNext);
    private readonly checkNewestAboveNext = () => this.timers.start(() => this.newestAbove.check(), 0);
    /**
     * Obsidian's hotkeys for "Search current file", read again whenever the
     * settings are saved.
     */
    // Stryker disable next-line ArrayDeclaration: set on open, before any key reaches the view.
    private searchHotkeys: Hotkey[] = [];
    /**
     * Obsidian restores the pane before the vault is indexed, and may close it
     * while `onOpen` is still waiting for the notes. Then the stream never
     * opens. It never goes back to "opening": Obsidian builds a new view every
     * time one opens, including for Back and when the layout is rebuilt.
     */
    // Stryker disable next-line StringLiteral: only "open" and "closed" are ever compared.
    private lifecycle: "opening" | "open" | "closed" = "opening";
    /**
     * How many moves to a place handed over on opening are still on their way.
     * The notes they pass are not the reader's (D-254).
     */
    private placing = 0;
    /**
     * The note the header names, which the edit button edits (D-267). Set
     * with the title, so a tap never edits a note the header does not show.
     */
    private named: TFile | null = null;

    /** `service` belongs to this view only (.claude/rules/invariants.md). */
    constructor(
        leaf: WorkspaceLeaf,
        plugin: DailyNotesStreamPlugin,
        private readonly service: DailyNoteService
    ) {
        super(leaf);
        this.plugin = plugin;
        this.collapsible = new CollapsibleManager(plugin.collapseStore);
        const highlighter = new SearchHighlighter();
        this.renderer = new NoteRenderer(
            this.app,
            this,
            this.collapsible,
            // A function, not the object, because loadSettings() replaces
            // plugin.settings.
            () => plugin.settings,
            highlighter,
            plugin.layoutMemory.bases,
            plugin.backlinks,
            (file) => this.service.isToday(file.path)
        );
        this.stream = new NoteStream(this.service, this.renderer, plugin.layoutMemory, this.timers, () => {
            this.refreshSearch();
            this.holdReading();
            this.newestAbove.notesChanged();
            this.checkNewestAbove();
        });
        this.newestAbove = new NewestAboveCue(
            {
                newest: () => this.service.getBatch(0, 1)[0]?.path ?? null,
                indexOf: (path) => this.service.indexOf(path),
                newestInSight: () => {
                    const newest = this.service.getBatch(0, 1)[0];
                    // Until it is drawn, its block holds only an estimate of
                    // its height, which may reach into the pane before the
                    // stream keeps the reader's place. Drawing it moves the
                    // layout, so the cue is checked again then.
                    // Stryker disable next-line ConditionalExpression: a note with no block is never the first visible note either.
                    const block = newest && this.stream.blockOf(newest);
                    if (!block || !this.stream.window.isDrawn(block)) return false;
                    return this.stream.firstVisibleNote() === newest;
                },
            },
            (shown) => this.containerEl.toggleClass("is-newest-above", shown)
        );

        this.reading = new ReadingNoteWatch(
            // A delete or rename can be heard while the notes are still listed.
            () => (this.lifecycle === "open" && !this.placing ? this.stream.readingNote() : null),
            (note, scrolling) => {
                const date = note && this.service.parseNoteDate(note.basename);
                // The tab keeps the stream's name (D-254).
                getViewTitle(this)?.setText(note ? this.headerName(note, date) : STREAM_NAME);
                this.named = note;
                if (!note) return;
                plugin.readingNotes.report({ view: this, note, date, scrolling });
            },
            this.timers
        );

        const notes = {
            notes: () => this.service.getBatch(0, this.service.length),
            read: (file: TFile) => this.app.vault.cachedRead(file),
        };
        this.idleReads = new IdleNoteReader(notes.notes, notes.read, this.timers);
        this.register(() => this.idleReads.stop());
        this.search = new StreamSearch(notes, this.stream, highlighter, this.collapsible, (status) =>
            this.searchBar.setStatus(status)
        );
        this.searchBar = new SearchBar(this, this.timers, {
            search: (query) => void this.search.search(query),
            next: () => this.search.next(),
            previous: () => this.search.previous(),
            close: () => void this.search.close(),
        });

        // The active leaf's scope sees every key first. Keys it does not handle
        // go on to Obsidian's own hotkeys.
        this.scope = new Scope(this.app.scope);
        this.scope.register(null, null, (evt) => this.onKeydown(evt));
    }

    getViewType(): string {
        return VIEW_TYPE_DAILY_NOTES_STREAM;
    }
    getDisplayText(): string {
        return STREAM_NAME;
    }
    getIcon(): string {
        return STREAM_ICON;
    }

    async onOpen() {
        // Outside the scrolling pane, so it does not move while the notes do.
        this.containerEl.insertBefore(this.searchBar.el, this.contentEl);

        const streamContainerEl = this.contentEl.createDiv({ cls: "daily-notes-stream-container" });
        this.syncLineColor();

        // Follows Obsidian's "Readable line length" setting.
        const syncReadableWidth = () => {
            this.contentEl.toggleClass("is-readable-line-width", getReadableLineLength(this.app));
        };
        syncReadableWidth();
        this.registerEvent(this.app.workspace.on("css-change", syncReadableWidth));

        // Obsidian's daily notes format and folder decide what the stream
        // contains, and nothing else reads them again. A changed hotkey is
        // saved in hotkeys.json.
        this.searchHotkeys = getSearchHotkeys(this.app);
        this.registerEvent(
            onVaultConfigChange(this.app, () => {
                this.searchHotkeys = getSearchHotkeys(this.app);
                this.stream.onDailyNoteSettingsChange();
            })
        );

        // Events heard while the notes are listed are applied once the stream
        // opens, so a note synced or deleted in the meantime is not missed.
        // metadataCache "changed", not vault "modify": the cache is updated
        // after the file is written, and the renderer reads the cache for the
        // frontmatter's position and the properties.
        const { metadataCache, vault } = this.app;
        this.registerEvent(metadataCache.on("changed", (f) => this.stream.onFileModify(f)));
        this.registerEvent(vault.on("create", (f) => this.stream.onFileCreate(f)));
        this.registerEvent(
            vault.on("delete", (f) => {
                this.stream.onFileDelete(f);
                this.reading.announceSoon();
            })
        );
        this.registerEvent(
            vault.on("rename", (f, old) => {
                this.stream.onFileRename(f, old);
                this.reading.announceSoon();
            })
        );
        // Calendar showed the tab that was active before.
        this.registerEvent(
            this.app.workspace.on("active-leaf-change", (leaf) => {
                if (leaf === this.leaf) this.reading.announceSoon();
            })
        );
        // A Base file has no metadata to wait for.
        this.registerEvent(vault.on("modify", (f) => void this.renderer.onBaseModified(f)));
        this.registerEvent(onPostProcessorChange(this.app, () => void this.refresh()));
        // A link to an empty note shows it. When its last link is removed, it
        // is hidden again (ADR 0011).
        this.register(
            this.plugin.linkChanges.subscribe((paths) => {
                const files = paths.map((path) => vault.getFileByPath(path)).filter((file) => file !== null);
                void this.stream.onLinksChanged(files);
            })
        );

        // Not in onload(), because the vault may not have indexed its files
        // yet. It is awaited because the first batch must already leave out
        // hidden notes (ADR 0011). Only that batch is checked first (D-255).
        await this.service.initialize(BATCH_SIZE);
        if (this.lifecycle === "closed") return;

        this.collapsible.delegate(this, streamContainerEl);
        this.renderer.delegate(this, streamContainerEl);

        // Added first, so it is the rightmost, where a note's own header has
        // its button to edit (D-267).
        this.addAction(this.editAction.icon, this.editAction.title, this.editAction.run);
        for (const { icon, title, run } of this.menuActions)
            this.addAction(icon, title, run).addClass("daily-notes-stream-menu-action");
        // In iOS apps, a tap on the title bar scrolls to the top. A phone's
        // header has no room for the button. Elsewhere the title is a label:
        // on an iPad it sits under the tabs (D-215).
        const title = getViewTitle(this);
        if (!Platform.isPhone) {
            const toTop = this.addAction(this.toTopAction.icon, this.toTopAction.title, this.toTopAction.run);
            toTop.addClass("daily-notes-stream-to-top");
            toTop.createSpan({ cls: "daily-notes-stream-newest-above" });
        } else if (title) {
            // Before the title, which is set again as the reader scrolls.
            const arrow = createSpan({ cls: "daily-notes-stream-newest-above" });
            setIcon(arrow, "arrow-up");
            title.before(arrow);
            this.registerDomEvent(title, "click", () => this.scrollToTop());
            // Raised like the buttons beside it, as the text scrolls under it
            // (D-249).
            title.parentElement?.addClass("mod-raised");
        }
        // The header too: a tap on its title is lost as well.
        if (Platform.isIosApp) sendLostClicks(this, this.containerEl, this.timers);

        this.registerDomEvent(this.contentEl, "scroll", () => {
            this.stream.onScroll();
            this.reading.onScroll();
            this.checkNewestAbove();
            reportScroll(this.app, this.contentEl, this.stream.readerStep());
        });
        this.registerDomEvent(this.contentEl, "pointerdown", (evt) => this.stream.onTouch(evt.target));
        this.registerDomEvent(this.contentEl, BASE_RESIZED, (evt) => this.stream.window.onBaseResized(evt.target));
        this.registerDomEvent(this.contentEl, "wheel", () => this.stream.onWheel(), { passive: true });
        this.registerDomEvent(this.contentEl, "touchstart", () => this.stream.window.onFingerDown(), { passive: true });
        for (const lift of ["touchend", "touchcancel"] as const)
            this.registerDomEvent(this.contentEl, lift, () => this.stream.window.onFingerUp(), { passive: true });
        // A note above may change height with no scroll, moving another note
        // under the line (D-254).
        this.stream.window.onLayoutMoved(() => {
            this.holdReading();
            this.checkNewestAbove();
        });
        this.stream.open(this.contentEl, streamContainerEl);
        this.newestAbove.start();
        this.lifecycle = "open";
        this.reading.announceSoon();
        this.readNotesWhileIdle();
    }

    /**
     * Reads every note while the reader does nothing in the window, so the
     * first search finds them in memory (D-263).
     */
    private readNotesWhileIdle(): void {
        const win = this.containerEl.win;
        // Capture, so a scroll of any element is heard, though it does not
        // bubble.
        for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const)
            // Stryker disable next-line BooleanLiteral: passive only lets the browser scroll without waiting for the listener.
            this.registerDomEvent(win, type, () => this.idleReads.interrupted(), { capture: true, passive: true });
        this.idleReads.start();
    }

    /**
     * Without its `file`, so Back and the saved layout open the stream again,
     * not a note.
     */
    getState(): Record<string, unknown> {
        const { file: _file, ...state } = super.getState();
        return state;
    }

    /**
     * Obsidian's history keeps a view's scroll position here, not in its state.
     * Back opens the stream again from its state, then passes this back.
     */
    getEphemeralState(): Record<string, unknown> {
        const place = this.lifecycle === "open" ? this.stream.place() : null;
        return place ? { ...super.getEphemeralState(), place } : super.getEphemeralState();
    }

    /**
     * Back and Show in stream hand over a place as the view opens (D-289).
     */
    setEphemeralState(state: unknown): void {
        super.setEphemeralState(state);
        const { place } = (state ?? {}) as { place?: unknown };
        if (isStreamPlace(place)) this.moveTo(() => this.stream.restorePlace(place));
    }

    /**
     * Names no note in the header until `move` arrives, then names the note
     * there at once (D-254).
     */
    private moveTo(move: () => Promise<void>): void {
        this.placing++;
        void move()
            .catch((e) => console.error("DailyNotesStream: Failed to move to a place", e))
            .finally(() => {
                this.placing--;
                this.reading.announceSoon();
            });
    }

    /**
     * Obsidian fills a view's menus here. It has nothing of its own for the
     * stream's More options, and an empty menu does not open. The items are in
     * the header's order, from the left (D-311).
     */
    onPaneMenu(menu: Menu, source: string): void {
        if (source === "more-options") {
            const rightmostFirst = [this.editAction, ...this.menuActions, this.toTopAction];
            for (const { icon, title, run } of rightmostFirst.reverse())
                menu.addItem((item) => item.setTitle(title).setIcon(icon).setSection("action").onClick(run));
        }
        super.onPaneMenu(menu, source);
    }

    /**
     * Obsidian calls this when a pane is resized, including at startup, while
     * `onOpen` is still waiting for the notes. Then the stream has no container
     * to lay out in yet. The note being read stays: a phone's keyboard
     * shortens the pane without the reader moving (D-257).
     */
    onResize(): void {
        if (this.lifecycle !== "open") return;
        this.stream.onResize();
    }

    async onClose() {
        this.lifecycle = "closed";
        this.stream.close();
    }

    /**
     * Obsidian's hotkey for "Search current file" opens the search bar.
     * Returning false stops the key from going further.
     */
    private onKeydown(evt: KeyboardEvent): false | undefined {
        if (!this.searchHotkeys.some((hotkey) => matchesHotkey(evt, hotkey))) return undefined;
        this.searchBar.open();
        return false;
    }

    /** An open search reads the notes again once the stream's notes change. */
    private readonly refreshSearch = this.timers.debounce(
        () => void this.search.refresh(),
        SEARCH_REFRESH_DEBOUNCE_MS,
        true
    );

    /**
     * The layout moved, or the notes changed, without the reader. The header
     * keeps its note until the reader scrolls (D-273), unless the note is
     * gone, so it is checked again once still.
     */
    private holdReading(): void {
        const shown = this.reading.noteShown();
        if (shown) this.stream.hold(shown);
        this.reading.recheckSoon();
    }

    /** Asks for a date, then jumps to it. */
    promptJumpToDate(): void {
        new JumpToDateModal(this.app, this.service, (target) => void this.jumpToDate(target)).open();
    }

    private async jumpToDate(target: Moment): Promise<void> {
        await this.stream.jumpToDate(target);
        // A jump to a note already at the top scrolls nothing (D-256).
        this.reading.recheckSoon();
    }

    /**
     * Scrolls to the note dated `day`, as a jump does. Returns false if there
     * is none.
     */
    async showDay(day: Moment): Promise<boolean> {
        const shown = await this.stream.showDay(day);
        this.reading.recheckSoon();
        return shown;
    }

    scrollToTop(): void {
        this.stream.scrollToTop();
    }

    /**
     * Opens the note the header names in this tab, or in the pane a Ctrl/Cmd-
     * click asks for (D-284), in editing view, whatever the default for new
     * tabs, at the spot being read in it (D-268). Back returns to the stream's
     * place. Does nothing while the header names no
     * note. The spot is read in the stream's queue, so the edit is dropped if
     * the stream closes or the note is deleted meanwhile: the header catches
     * up only once things are still.
     */
    async editCurrentNote(pane: PaneType | boolean = false): Promise<void> {
        const note = this.named;
        if (!note) return;
        const spot = await this.stream.readingSpot(note);
        if (this.lifecycle === "closed" || this.app.vault.getFileByPath(note.path) !== note) return;
        const leaf = pane ? this.app.workspace.getLeaf(pane) : this.leaf;
        try {
            await leaf.openFile(note, { state: { mode: "source" } });
        } catch (error) {
            console.error("DailyNotesStream: Failed to open a note to edit", error);
            return;
        }
        // The reader may have gone elsewhere while the note opened.
        const { view } = leaf;
        if (spot && view instanceof MarkdownView && view.file === note) centerSpot(view, spot);
    }

    /**
     * Before the stream opens, there is nothing to forget: its notes get
     * estimated heights as they load.
     */
    forgetHeights(): void {
        if (this.lifecycle === "open") this.stream.window.forgetHeights();
    }

    /** Colors the line between notes as the plugin's setting says (D-259). */
    /**
     * `note`'s name in the header: its date, short, if the setting asks and
     * the name is a date (D-266).
     */
    private headerName(note: TFile, date: Moment | null): string {
        return this.plugin.settings.shortHeaderDates && date ? shortDate(date, moment()) : note.basename;
    }

    private syncLineColor(): void {
        this.contentEl.toggleClass("is-neutral-line", this.plugin.settings.lineColor === "neutral");
    }

    async refresh(): Promise<void> {
        this.syncLineColor();
        await this.stream.refresh();
        this.reading.announceSoon();
    }
}
