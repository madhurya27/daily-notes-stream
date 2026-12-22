# Architecture

An Obsidian plugin that shows every daily note, newest first, on one read-only
page that loads more as you scroll. Rules that involve more than one file are in
[.claude/rules/invariants.md](../.claude/rules/invariants.md). The reasons for
the design are in [adr/](adr/) and [DECISIONS.md](DECISIONS.md). File names are
kebab-case, and files are grouped by what they do (D-023).

## Layers

```
main.ts               the plugin: indexes and stores shared by all views, one of each
├─ integrations/      other plugins; started by main.ts, never called by a view
└─ ui/stream-view     one for each open tab: passes Obsidian's events to the stream
   ├─ notes/          which files are daily notes, in what order, and which are hidden
   ├─ stream/         what is loaded, where blocks are, what is rendered, and scrolling
   └─ render/         one note's DOM: Markdown, properties, Bases and the footer
```

The tree shows who calls whom. `main.ts` also owns the shared parts of `notes/`,
`stream/` and `render/`, listed under [Ownership](#ownership).

`stream/` knows notes as `TFile`s, and gives a block to `render/` to fill. Bases
are the one exception to this direction: `render/bases/` uses the same height
hold and layout memory as `stream/`, and `stream/` finds Base placeholders by
their CSS class.

## Ownership

One for the plugin, shared by all views:

- `ParsedDates` — the date of each path, so opening a view again only reads the
  dates of new files.
- `BacklinkIndex` — `resolvedLinks` turned around: for each note, the notes that
  link to it.
- `EmptyNotes` — which notes hold only their template. `template-match.ts` reads
  the template as a pattern.
- `LinkChanges` — which daily notes gained or lost a link.
- `LayoutMemory` — for each layout: note heights (`note-heights.ts`), Bases that
  are too wide (`layout-table.ts`) and the template's height. Its size is
  limited (D-195).
- `CollapsibleStateStore` — which sections are collapsed.
- `ReadingNotes` — the note each view is reading (D-220), reported to
  `integrations/calendar.ts` (ADR 0024). Private (D-221).

One for each view: `DailyNoteService` (the daily notes, including those in
nested folders, newest first), `NoteStream` with its window, blocks and state,
`NoteRenderer`, `CollapsibleManager`, `StreamSearch`, `SearchBar`,
`IdleNoteReader` (reads every note while the reader is idle, D-263),
`ReadingNoteWatch` (when to report the note being read; `NoteStream` holds it
until the reader scrolls, D-273) and `ViewTimers` (its timers, which end with
it, D-199).

The plugin adds its `vault` and `metadataCache` listeners before any view opens.
So when a view's own handler runs, the shared indexes are already up to date.

## Flow

1. **Open.** The view starts listening for vault changes. Then it waits for
   `service.initialize()`, which lists the vault's daily notes, named as the
   daily notes settings say (`daily-note-format.ts`), and leaves out the empty
   ones ([ADR 0011](adr/0011-hide-template-only-notes.md)): the newest first,
   the rest in the background, left out by `settle` in the view's queue (D-255).
   Then it waits for `stream.open()`. Vault events that arrive in the meantime
   wait in the view's queue until then.
2. **Load.** A sentinel (`infinite-scroll.ts`) comes within three pane heights
   of the screen (D-229). `NoteStream` then adds the next batch of 10 notes as
   empty blocks. `stream-blocks.ts` places them and indexes them by path. The
   service counts how many notes it has loaded: its `streamLength` (D-118).
3. **Render.** `NoteWindowManager` (`note-window.ts`) uses three distances from
   the screen, measured in heights of the pane. It renders blocks within 1.5
   panes, hides blocks further than 4, and unloads blocks further than 12: a
   hidden one at once while the pane scrolls, except on iOS, any other once
   scrolling stops (D-228). Every block keeps its height
   ([ADR 0006](adr/0006-unload-off-screen-notes.md),
   [ADR 0023](adr/0023-hide-far-content-as-it-leaves.md)). A hidden note's
   content is taken out of the layout, while its block keeps its pinned height.
   Parts of a long note far from the screen are replaced by empty spacers
   (`far-runs.ts`, [ADR 0021](adr/0021-hide-far-runs-of-long-notes.md)), and
   `far-run-watch.ts` watches them. Hidden notes and hidden parts show again
   when they come back near the screen. Waiting notes draw in the order the
   reader needs them (`draw-order.ts`, D-201), between a long note's slices too
   (ADR 0020), and a PDF loads after its note is drawn (`pdf-embeds.ts`, D-202,
   D-238). A note's math is drawn without waiting for MathJax's stylesheet
   (`math-at-once.ts`, D-210). Each rendered note owns a child `Component`,
   which is thrown away when the note is unloaded. When the reader scrolls up
   into a long note, it is drawn from its end
   ([ADR 0022](adr/0022-draw-long-notes-from-the-end-met.md)).
4. **Change.** Vault and metadata events become `NoteStream` mutations: insert a
   note, remove one, re-render one, or check again whether a note is hidden.
   Each path has at most one change waiting, applied 300 ms after the last. On
   iOS, changes wait for the pane to be still, and a settled Base grows only
   then (D-278). An open search searches again once the stream says its notes
   changed.

Every mutation of the stream, whether a batch, an event, a render, a jump or a
rebuild, runs through one promise queue, so none interleaves at an `await`
([ADR 0004](adr/0004-serialize-view-mutations.md)). A mutation that runs for 5
seconds logs an error (`stall-warning.ts`, D-164).

## Rendering

- `note-renderer.ts` renders a note with Obsidian's `MarkdownRenderer` into
  `.markdown-rendered`, and re-renders it on the `metadataCache` "changed" event
  ([ADR 0003](adr/0003-metadata-cache-rerender.md)). A note that was saved after
  it was opened is rendered one section at a time (`note-sections.ts`), and a
  save re-renders only the sections it changed
  ([ADR 0019](adr/0019-re-render-only-changed-sections.md)). Any other note of
  6,000 characters or more is rendered in groups of sections, and a shorter one
  is rendered all at once. Either way, after each section or group, the renderer
  gives the thread back once it has used up its slice of time (`time-slice.ts`).
  A note off the screen lets a note waiting on the screen be drawn first, and a
  note on the screen lets one waiting above it
  ([ADR 0020](adr/0020-render-long-notes-in-slices.md)).
- Taps and clicks on titles, links and fold arrows are handled by one listener
  for each kind of gesture, on the stream's container. The view is the hover
  parent that the Page preview plugin attaches its popups to.
- Wide content: tables become cards, including Dataview's as they fill in
  (`wide-tables.ts`, D-084). Equations shrink (`wide-equations.ts`). Each Base
  draws in its own placeholder, as cards when it is too wide (D-033; for a
  kanban, D-107). `ScrollBoxGuard` tells the renderer about Base layouts. Each
  of these fits itself again when its note's width changes. One observer for
  each view reports width changes (`note-widths.ts`).
- On mobile, nothing inside a note scrolls. `ScrollBoxGuard` stops any box from
  scrolling ([ADR 0008](adr/0008-nothing-scrolls-on-mobile.md)), and a PDF shows
  only its first page, which opens the PDF when tapped (D-083). Desktop keeps
  Obsidian's scroll boxes.
- Nothing in the stream uses Obsidian's `.clickable-icon` class: on an iPhone, a
  flick that starts on one never scrolls (D-113).
- On mobile, `FrameDeferral` waits until scrolling stops before it loads the
  page in a frame (D-087). It shows a YouTube video's thumbnail instead of the
  video (`video-thumbnails.ts`, D-088), and turns a web page's frame into a
  preview that links to the page (`web-page-links.ts`, D-098).
- The linked mentions footer is drawn after the note, and draws itself again on
  the metadata cache's `resolved` event. `notes/linked-mentions.ts` finds the
  list item or section that holds each link.

## Scroll position

Heights change all the time: a placeholder's guessed height becomes a real note,
a Base fills in, an image loads. These parts keep the reader's place:

- `LayoutMemory` remembers each note's measured height for each layout, between
  sessions, so placeholders start at the right size
  ([ADR 0010](adr/0010-layout-memory.md)). Editing a note forgets its height
  ([ADR 0017](adr/0017-forget-heights-of-edited-notes.md)). A note not yet
  measured in a layout gets a height that 90% of the heights measured there are
  below (D-092). It never gets more than its file size times the most pixels per
  byte of any note measured there (D-135).
- `HeightHold` keeps a note at its earlier height while it is re-rendered or
  first drawn. In a glide, a note drawn off screen, or with only its tail on
  screen, has no hold and grows as it fills in (D-200). A Base's box keeps a
  fixed height, the tallest it has been, until the Base settles (D-095, D-159).
- `NoteWindowManager` pins each rendered note, and only changes it in the same
  task in which it tells `ScrollAnchor`
  ([ADR 0013](adr/0013-pin-rendered-note-heights.md)). Once scrolling stops, it
  gives unloaded notes the heights they are now expected to have
  (`reservations.ts`, [ADR 0014](adr/0014-re-reserve-placeholders-at-rest.md)).
  Before that, it moves the notes above as one shift
  ([ADR 0015](adr/0015-shift-before-shrinking-above.md)). After the screen is
  turned, it waits until the anchor has finished handling the turn (D-160).
- `StillClock` (`still-clock.ts`), owned by `NoteWindowManager`, knows when the
  pane last scrolled or resized, and counts a scroll that moved with no event as
  a move (D-219). Re-reserving, loading frames' pages, checking for scroll
  boxes, and on iOS changes to notes and Bases growing, wait on it together.
  Work asked for once the pane is still runs in the next task (D-185). Unloading
  and `ScrollAnchor` keep their own waits.
- `ScrollAnchor` undoes changes in height above the reader, on platforms that
  don't do this themselves. Chromium does it itself; iOS's WebKit stops partway
  through a glide (D-036). Where the platform keeps the place, `PlatformAnchor`
  (`platform-anchor.ts`) tells the reader's steps from its corrections (D-256).
  Elsewhere, the anchor keeps the element at the pane's top still, stopping at a
  held note only after the stream sets the scroll (D-197). `PlacePicker`
  (`place-picker.ts`) finds that element, and measures where elements are drawn,
  a Base by what it draws. `SizeWatch` (`size-watch.ts`) tells the anchor when a
  block, or the Base at the place, changes size. `StreamShift`
  (`stream-shift.ts`) shows what is owed to the scroll by shifting the stream
  until scrolling stops. When the anchor stops a glide up before the stream's
  top or the end of the scroll, `GlideCarry` (`glide-carry.ts`) carries on from
  the glide's speed (D-192, D-198).

A note newer than any in the stream that arrives out of sight is marked on
Scroll to top, or before a phone's title (`ui/newest-above.ts`, D-274). The view
checks the mark once the pane is still, and when `ScrollAnchor` hands its shift
to the scroll, which it reports as a layout move. Where Chromium keeps the
place, it doesn't at a scroll of 0, so `NoteStream` adds a note through
`ScrollAnchor.keepingTop`, which moves the scroll by the note's height.

Jumps, search steps and Back (`getEphemeralState`) go through
`scroll-position.ts`. `scrollIntoPlace` sets the scroll again and again until
the stream stops rendering, and `keepInPlace` keeps a centered match in place
while Bases fill in, told by the note window of each new height (D-297). A
search step first draws its whole note, with its Bases filled in (D-082), and
the note window keeps it drawn until then (D-296). Back, Show in stream and
jumps instead scroll a note's top to the pane's top in one step, before it is
drawn (D-289, D-290). A jump starts in `jump-to-date-modal.ts`, which lists the
dates of the vault's notes in the vault's own date format. Show in stream starts
in `main.ts`, from a note (D-218), and hands the view the note's top as a place,
as Back does.

Editing opens a note at the text being read (D-268). `reading-spot.ts` finds
that text in the note's source, read in the stream's queue, and
`ui/edit-place.ts` centers it in the editor while embeds above it draw.

## Search

`note-search.ts` finds notes whose title or text matches, as written or as shown
(D-182). `stream-search.ts` moves from note to note. `search-highlights.ts`
marks matches with CSS highlights, and `text-beside-blocks.ts` wraps loose text
in elements so that WebKit shows the highlights. The search bar opens with the
vault's hotkey for "Search current file" (`hotkey.ts`). `idle-note-reader.ts`
reads every note into Obsidian's cache while the reader is idle, so the first
search reads from memory (D-263).

## Taps on iOS

iOS drops a tap's click when a note drawing on screen adds links or checkboxes
during the tap. `lost-clicks.ts` sends the click itself (D-209).

## Persistence

| What                  | Where                              | Why there                               |
| --------------------- | ---------------------------------- | --------------------------------------- |
| Settings              | plugin data (`data.json`)          | it syncs with the vault (`settings.ts`) |
| Heights, Base widths  | vault localStorage, on each device | differs by device (ADR 0010)            |
| Which notes are empty | vault localStorage, on each device | it is only a cache (D-072)              |
| Collapsed sections    | vault localStorage                 | `collapse-store.ts`, D-121              |

Obsidian's `saveLocalStorage` catches a refused save's error itself. So when
localStorage is full, saves fail silently, and what they held is lost at the
next restart. All of a device's vaults and plugins share it (D-195).

## Obsidian internals

Obsidian APIs that are not officially supported are only used in
`obsidian-internals.ts`: the daily notes settings (D-127), readable line length,
the vault config "raw" event, the "post-processor-change" workspace event,
global search's `openGlobalSearch` and `setQuery`, property icons, hotkeys, a
view's title element, the vault's `appId` for removing its localStorage keys,
and MathJax's stylesheet (D-210). Calendar's unpublished view methods and its
day-click handler are only used in `integrations/calendar.ts` (ADR 0024).
