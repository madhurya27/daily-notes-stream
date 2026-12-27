# Decisions

Smaller design decisions. A decision that would need data to be moved, or code
to be rewritten across layers, to undo it belongs in [`adr/`](adr/) instead.

Entries are numbered in order, and the numbers never change. Refer to one by its
ID alone (`D-023`). When a decision is superseded, the old entry is marked as
superseded by the new one, not rewritten.

## D-001 — Editing is an action on the note, not an editor in the stream (2026-09-15)

**Decision:** the stream stays read-only. To edit, the reader acts on one note:
open the file in a split, or add to today's note.

**Why:** live updates, folding and the e2e tests all depend on the stream
rendering the Markdown itself.

**Rejected:** an editor inside each note, as
[Daily Notes Editor](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor)
does — it needs four changes to Obsidian's prototypes, which is also why its
view cannot react to vault events.

**Rejected:** no way to edit at all — a typo the reader spots has nowhere to go.

## D-002 — The stream reloads on the vault's "raw" config event (2026-09-15)

**Decision:** listen to the undocumented `vault.on("raw")` event, filtered to
`vault.configDir`, and build the list again when Obsidian's daily notes format
or folder really changed. This is kept in `src/obsidian-internals.ts`.

**Why:** the format decides which files are daily notes, and nothing read it
again after `onOpen()`. No public event says that a core plugin's settings
changed, and the config file is the only signal that arrives before the next
vault event.

**Rejected:** checking `getDailyNoteSettings()` on a timer — waking up every few
seconds forever, to catch a change made once a year.

**Rejected:** checking again on `active-leaf-change` or on the next vault event
— costs nothing, but the stream stays wrong until the user happens to do
something.

## D-003 — An empty block's height is a CSS custom property (2026-09-20)

**Decision:** `NoteWindowManager` sets `--daily-note-placeholder-height` on an
empty block, and `styles.css` decides what to do with it. The compliance rule
against styling from JavaScript now allows `style.setProperty("--…")` and, since
D-172, `style.removeProperty("overflow-x")`.

**Why:** the height is whatever the note measured before it was unloaded, so no
class can hold it, and the rule is worth keeping for everything else.

**Rejected:** setting `style.height` directly — the same inline style, but
without the one place where a reader can see which rule uses it.

**Rejected:** the same height for every empty block — the scroll bar jumps by
the difference as soon as a note is rendered.

## D-004 — Task checkboxes cannot be ticked (2026-09-21)

**Decision:** `pointer-events: none` on a rendered task's checkbox. It shows the
file's state and ignores the click.

**Why:** `MarkdownRenderer.render` makes a real `<input>`, which the browser
ticks, and only Obsidian's own reading view saves that to the file. Here the
tick only exists in the DOM, and unloading the note or re-rendering it quietly
undoes it.

**Rejected:** saving the tick to the file — the stream is read-only, and finding
the line of the file that a rendered element came from is a feature of its own.

## D-005 — The stream moves the checkbox the way reading view does (2026-09-21)

**Decision:** `top: 0.2em` on a task checkbox in `styles.css`, the value
`.markdown-preview-view` sets.

**Why:** the stream renders under `markdown-rendered` only, so the preview
pane's own styles never apply, and the box sits 3px above its label.

**Rejected:** adding `markdown-preview-view` to the content element — it brings
the whole pane's stylesheet, including padding and line width.

## D-006 — A list item's fold arrow fills the line box, moved down by the list padding (2026-09-21)

**Decision:** the arrow gets `height: calc(var(--line-height-normal) * 1em)` at
`top: var(--list-spacing)`, as reading view does, instead of a 16px box centered
by hand.

**Why:** a line box and its text have the same center, so centering on the line
box centers on the words. `top` skips the list item's padding, because absolute
positioning measures from inside the padding.

**Rejected:** using half the difference between the line height and the icon
size — it ignores the padding and ends up 1.5px too high.

## D-007 — The properties panel is Obsidian's, with a heading like a note heading (2026-09-21)

**Decision:** the panel uses Obsidian's own stylesheet, not a copy of it. The
stream uses Obsidian's classes, and only adds what Obsidian cannot give a
read-only panel: the text styles for keys and values that its `input` selectors
miss, folding, the heading's place among the note's headings, and showing that
the panel is read-only. The heading is a sibling above `.metadata-content`, laid
out like a content heading, with the same negative margin, padding and arrow
position, and folding hides the whole box. Obsidian's own rules do the rest: the
arrow is hidden until the pointer is over the row, and a click on the row folds
it.

**Why:** down the note, the headings form one column, and their arrows form
another next to it. Obsidian's positions assume the margin its editor pane keeps
empty, and its own icon size. With them kept, the panel was a step in from the
note, and its arrow slightly away from the word.

**Rejected:** setting Obsidian's sizes again (`font-size`, row padding, key
width, icon size) — the panel ended up with 13px text in rows made for a 28px
field.

**Rejected:** a margin of its own (`margin-left: var(--size-4-6)`) — it puts
Obsidian's layout inside the note, indented further than every heading around
it.

**Rejected:** the heading inside the box — it looks like one more property row,
and Obsidian puts it above.

**Rejected:** only the arrow folds, as for headings and list items — it needs
the arrow forced visible, which Obsidian hides on purpose.

**Rejected:** `tabindex="0"` on the heading, so the keyboard can reach it —
Obsidian renders a ring around it on `:focus`, so a click left that ring around
the row. The arrow takes the focus instead, and shows itself on
`:focus-visible`.

## D-008 — The development loop reloads the plugin through the debugging port (2026-09-21)

**Decision:** `pnpm run dev:vault` links the build into the test vault, watches
those files, and reloads the plugin by turning it off and on through the
`--remote-debugging-port` that `pnpm run open` already opens.

**Why:** `seed` installs copies, so a new build never reached the vault, and
Obsidian only reads a plugin's files once, when it loads. Linking the files
fixes the first problem, and reloading the plugin fixes the second.

**Rejected:** the Hot Reload community plugin — the same thing from inside, at
the cost of a second plugin in the vault.

**Rejected:** Cmd+R — a window emulating a phone has no such hotkey, and
reloading the window loses the scroll position, which the change is usually
about.

## D-009 — Emulating a device waits for the new document after the reload (2026-09-21)

**Decision:** `emulateDevice` marks the window before calling `emulateMobile`,
and waits for a document that no longer has the mark.

**Why:** the reload is asynchronous, and the old document answers `layoutReady`
until the reload is done. So waiting for that alone returned while the window
was still switching, and it switched seconds after the script reported the
layout it was leaving.

**Rejected:** waiting for the reload as a navigation — the same result, but it
reads like page internals, not like the thing being waited for.

**Rejected:** a second command that switched the open window in place instead of
starting it again — 1.6s instead of 3s, for one more script to learn and
maintain.

## D-010 — The e2e window is hidden from inside Obsidian (2026-09-21)

**Decision:** the tests add `show` and `focus` listeners to the window through
Electron's remote bridge, so the app hides itself from its own page. The window
no longer stays hidden: D-124 shows it again, transparent.

**Why:** Obsidian brings itself to the front at first paint, when the vault
opens, and on the `emulateMobile` reload. A hidden app can still be in front, so
on a machine with one screen, a run took the keyboard for about a second at a
time.

**Rejected:** the AppleScript watcher this replaces — finding the process by its
Unix id blocked for 1.3s, long after the first time it took the focus. Watching
the process in front instead took 800ms to answer, against the guard's 100ms.

**Rejected:** changing a copy of the app bundle with `LSUIElement`, the only way
to catch the first time it comes to the front — Obsidian opens its debugging
port 30ms _after_ it comes to the front, so nothing outside the app can be ready
in time. Not worth copying and signing again 1GB to save one 150ms flash per
launch.

## D-011 — List properties are rendered as Obsidian's pills (2026-09-21)

**Decision:** `tags` and other list properties use the `multi-select-pill`
markup, with `data-property-type="tags"` on a tag value so its pills get the tag
colors. A tag pill whose text is not a valid tag name, including a single value
like `tags: a, b`, is `is-invalid`, crossed out, and searches nothing, as in
Obsidian's own panel. Only `tags` is treated as tags: Obsidian 1.9.10 stopped
treating the singular `tag` that way, and draws it as text.

**Why:** the panel sets no styles of its own
([ADR 0002](adr/0002-real-obsidian-e2e.md) compares it with Obsidian's), and
using the same markup was enough to get pills.

One rule is the stream's own: Obsidian pads one side of a pill's word and leaves
the other side to the remove button's margin, so without that button the last
letter touched the border.

**Rejected:** styling the rest of a pill in `styles.css` — every other rule is
already in Obsidian's stylesheet, and setting one again could end up different.
Splitting `tags: a, b` into two pills — Obsidian never splits a single value, so
the stream would show tags that the vault's own panel calls not valid.

## D-012 — More space above the line between notes than below it (2026-09-21)

**Decision:** 4rem above the line between notes (`--size-4-16`), and 3rem below
it (`--size-4-12`), except on a phone (D-308).

Below the date, 1rem to "Properties" or to the note's text, and 1.5rem below the
properties panel (D-232), on every screen. Off a phone, the panel has 8 px of
padding above and below, which the stream removes, as Obsidian does on a phone.

**Why:** at 3rem above the line, the stream looked like a pile, not a series of
days. Closer to the next note's date than to the note it ends, the line reads as
the top of the next day. Below the line is twice the space below the properties,
so the date starts a new note and does not read as one more line of the header.
Off a phone, the panel's padding set "Properties" 1.5rem below the date, but a
note's text 1rem below it. On a phone, both were 1rem. Measured between the
letters, 1rem below the date looks as far as 1.5rem below the panel, because the
date's large text leaves space below its letters.

**Rejected:** space alone, with no line — the line is what marks where a note
ends when it ends in the middle of a thought.

**Rejected:** 4rem below — the line belonged to neither note. 2rem below — on a
phone, the date was about halfway between the line and its properties. 2.5rem
below — barely more than below the properties, so the header looked evenly
spaced.

**Rejected:** 1rem below the panel — too close to the note's text. 1.5rem and
1.25rem below the date — the date looked further from "Properties" than the
panel from the text. 0.5rem below every date — a note without properties had its
first heading 9 px below the date. Pulling the panel up by its padding — the
note's text then started further below the panel than the panel below the date
(D-232).

**Rejected:** 6rem below — on a phone, it pushes the next note under the
floating navigation bar.

**Rejected:** a date header that stays at the top — sticky positions are
measured from the padded scroll area, so it sticks too low on desktop and in
mid-air on mobile, and would need a position read from Obsidian's own interface.

Changed by D-258: the line is 1 px, in a softened accent color.

## D-013 — A click on a tag opens the search pane (2026-09-21)

**Decision:** clicking a tag in the stream, in the note's text or as a pill in
the properties panel, opens Obsidian's search for `tag:#name`. It uses the core
global search plugin, found by its id in `src/obsidian-internals.ts`.

**Why:** a tag is a link everywhere else in Obsidian, but in the stream it did
nothing. No public API gives access to the search pane, so the core plugin is
found by its id, and a user who turned it off gets nothing instead of an error.

**Rejected:** opening the tag pane, or a filtered stream of our own — neither is
what a click on a tag does in the rest of the app.

A Ctrl/Cmd-click opens it in a pane of its own instead, through
`Keymap.isModEvent`: a tab, split or window, as everywhere else. The core plugin
only controls the sidebar pane, so a new leaf gets the `search` view, and its
query is set directly.

## D-014 — Properties are shown by default (2026-09-21)

**Decision:** `showProperties` is on by default, and the setting stays.

**Why:** the panel matches Obsidian's own reading view, and a stream of notes
whose frontmatter is hidden looks as if the notes have none.

**Rejected:** removing the setting — a vault whose daily notes have frontmatter
used only for bookkeeping wants it off.

## D-015 — A jump goes to the nearest older note (2026-09-22)

**Decision:** `jumpToDate` loads batches until the target is in the stream, then
scrolls to it. If that day has no note, it goes to the newest note before it. If
no note is that old, it shows a notice and doesn't move.

**Why:** a continuous stream has to leave the reader at a real note, and the
usual case is a date the reader half remembers. Batches cost little under
[ADR 0006](adr/0006-unload-off-screen-notes.md): what is passed over stays as
empty blocks. The jump list shows the fallback before it happens; this is still
what happens behind it.

**Rejected:** an error instead of the older note.

**Rejected:** rendering only the target — it breaks the rule that `state.notes`
and `_sorted` load in the same order.

## D-016 — The jump sets its scroll again until the stream stops rendering (2026-09-22)

**Decision:** up to eight tries. It ends when the target is at the top of the
pane _and_ `NoteWindowManager.layoutChanges` did not change during the try, or
when a scroll moves nothing and nothing changed since the last try. Search
centers a match the same way (`scrollIntoPlace`).

**Why:** a note above the target grows taller than its estimated height and
pushes it down. One `scrollIntoView` left the target 1600–1850px too low in e2e,
on desktop and mobile. This settles the item about correcting `scrollTop` in
[`TODO.md`](TODO.md) for jumps; the item stays open for scrolling in general.

**Rejected:** stopping once the target stops moving — it is at the top the
moment it is scrolled to, and the renders that move it finish later. Waiting a
frame when the scroll is stuck — the hidden e2e phone window draws no frame when
nothing changed, and the search waited forever for one.

## D-017 — Property icons come from Obsidian's type manager (2026-09-22)

**Decision:** `getPropertyIcon` takes the icon from the widget that
`metadataTypeManager.getTypeInfo(key, value)` finds. The map from property names
to icons is only used if Obsidian removes this internal.

**Why:** Obsidian draws the icon for the property's _type_, whether set or
guessed from the value, so guessing from the name disagreed with the note's own
panel everywhere except tags: `aliases` is an arrow, and text is `lucide-text`,
not `file-text`.

**Rejected:** our own table from types to icons — Obsidian's registry adds new
types.

## D-018 — The obsidian mock gives tests the real moment (2026-09-22)

**Decision:** `tests/mocks/obsidian.ts` exports moment, a development
dependency, instead of a fake written by hand. `depend/ban-dependencies` allows
it in `package.json` only.

**Why:** the fake ignored the format argument and only understood ISO, so every
test of a vault dated `DD-MM-YYYY` passed while the plugin failed. The bundle is
not affected: `obsidian` is not bundled, and the app provides moment.

**Rejected:** teaching the fake each format — writing moment again to test code
that calls moment.

## D-019 — The jump prompt lists the dates the vault has (2026-09-22)

**Decision:** a `SuggestModal` over every note's date, written and matched in
the vault's own daily note format, with `YYYY-MM-DD` as a second text to match
in. A query that reads as a date no note has is offered as one entry, which says
it will go to the nearest older note. A calendar icon opens the device's date
picker. The date input itself is invisible over the icon, because iOS only opens
its picker from a tap on the input, and does nothing on `showPicker()`. A click
also calls `showPicker()`, which desktop needs.

**Why:** a date field accepts days the vault has nothing for, so the fallback to
the nearest older note happened without any sign, and the reader could not tell
a jump from a miss. Listing the real dates makes the usual case a choice from
the list, and makes the fallback a visible choice. The format is read for each
vault, because file names differ: a reader using `DD-MM-YYYY` should not be
offered ISO dates.

**Rejected:** a date field with the fallback left hidden — what this replaces.

**Rejected:** `prepareFuzzySearch` — fuzzy matching on digits matches far too
loosely.

## D-020 — The stream does not create notes (2026-09-22)

**Decision:** the view has no "create today's note" action.

**Why:** the core Daily notes plugin already creates it from its ribbon icon and
command. If today's note is missing, a read-only stream is simply showing the
vault as it is.

**Rejected:** a create button above the stream when today's note is missing — it
would repeat what the core plugin does, and add state to keep correct through
creating, deleting and midnight.

## D-021 — e2e tests run fully in parallel on four workers (2026-09-22)

**Decision:** `fullyParallel` with `workers: 4`. A setup that runs before every
test resets the plugin settings, the fold state and the pointer.

**Why:** the run went from 3.7 min to 1.2 min. Each worker already has its own
copy of Obsidian and its own vault. The only things that broke when tests ran in
a different order were left over by earlier tests in the same copy.

**Rejected:** running whole files in parallel — `stream.spec.ts` holds most
tests, so it only got down to 2.3 min. More workers — the copies do not get
enough CPU, and timing tests become unreliable.

## D-022 — Search the stream, counted by note (2026-09-23)

**Decision:** the vault's "Search current file" hotkey opens Obsidian's own
search bar above the pane. The hotkey is read from `hotkeyManager` when the view
opens and whenever the settings are saved (a changed hotkey is saved in
`hotkeys.json`). A button in the header also opens it, for phones. Search
matches each note's title and text, including frontmatter, counts notes ("3 /
12"), and moves through the visible highlights (CSS highlight API) from note to
note. Typing marks the highest match on screen and never scrolls.

**Why:** notes off screen have no DOM (ADR 0006), so the browser's find in page
only sees a few days. A note's text and what is rendered from it differ, so only
a count of notes stays correct. Obsidian searches hidden frontmatter too
(checked 2026-09-23).

**Rejected:**

- A count of matches — it stops matching what is highlighted.
- `<mark>` wrapper elements — they change the DOM that folding walks through.
- A fixed Mod+F, or a command of our own — the first ignores a changed hotkey,
  and the second adds another hotkey.
- Jumping to the first match while typing — a half-typed word goes years away.
- A longer typing pause — 1095 notes are searched in 1–3 ms.
- Skipping frontmatter when properties are hidden — it would disagree with
  Obsidian.
- A tag or heading filter — core search does it.
- Matching the "Properties" label, as reading view does — it is in no note's
  text, and "prop" would match every note with frontmatter.
- Highlighting what a Base, an embed or linked mentions show — that text belongs
  to another file or to Obsidian, so no note counts it, and the bar would say
  "No results" over a highlight.

## D-023 — Kebab-case files, grouped into folders (2026-09-23)

**Decision:** every `.ts` file in `src/`, `tests/` and `e2e-tests/` is named in
kebab-case. `src/` groups them into `ui/`, `stream/`, `render/` and `notes/`.
Class names did not change. `tests/repo/compliance.test.ts` checks the case.

**Why:** Obsidian's plugin guidelines ask for folders once there is more than
one `.ts` file, and the official sample plugin and Minimal Settings name files
in kebab-case. One case for everything needs no judgment, so a test can check
it.

**Rejected:** PascalCase for files that export a class — nothing can check it,
and it was already used inconsistently. A lint plugin for the rule — the
compliance test already reads every file.

## D-024 — Search unfolds sections without saving, and labels what it cannot show (2026-09-23)

**Decision:** moving to a match inside a folded heading, list item or properties
panel unfolds it without saving that. Re-rendering the note folds it again.
Typing never unfolds anything. A note that matches but has nothing drawn to mark
(hidden frontmatter, Markdown syntax) is counted as `3 / 12 · hidden`.

**Why:** Obsidian's reading view does the same, and going to a note and marking
nothing looks like a bug.

**Rejected:**

- Skipping folded matches — the note is counted but shows nothing.
- Saving the unfolding — a search would change the reader's layout.

## D-025 — Tests are type-checked against the mocks, which use the real API's types (2026-09-23)

**Decision:** `tests/tsconfig.json` maps `obsidian` to the mock, as vitest's
alias does. The mock takes its signatures from the real type declarations
(`obsidian/obsidian`), so the types in `src/` are checked against it too. Tests
reach private members with `view["stream"]`, and fakes go through `fake<T>` or
`asApp`, never `any`. ESLint checks `tests/` without the rules that protect the
shipped plugin.

**Why:** with types from the mock, a test that calls something the mock does not
have fails before it runs. The real types keep the mock from moving away from
the API.

**Rejected:**

- Tests against the real types — the API that only the mock has
  (`new TFile(path)`, `Setting.created`) would need a cast at every use.
- Turning off `no-explicit-any` for tests — it hid about 600 accesses that were
  not checked.

## D-026 — The note list is built from the vault, not from `getAllDailyNotes()` (2026-09-23)

**Decision:** the list keeps the vault's Markdown files whose path, read as a
date and written back, gives the same path, the same check as for a newly
created file.

**Why:** `getAllDailyNotes()` indexes by date whatever the file type, so
`2024-01-01.png` could replace that day's note, and it accepts subfolders that
the check for a new file refuses. It was also the only thing in `initialize()`
that could throw an error.

**Rejected:** filtering its result — a note that was replaced is already gone.

## D-027 — Old fold state is removed a day after the note was last written (2026-09-23)

**Decision:** when a note is rendered without errors, saved sections the note no
longer has are forgotten, once its change time is 24 hours old. The properties
key is kept.

**Why:** daily notes are rarely renamed or deleted, so that cleanup never ran. A
day is long enough to cover typing a heading again, and checking the change time
needs no timer.

**Rejected:**

- On every render — `## Mee`, typed on the way to `## Meeting`, would lose its
  state.
- Expiring by when it was last viewed — old notes keep valid state for years.
- A size limit — limits size, not how old the state is.
- Frontmatter — every fold would change the file.

## D-028 — Titles and links react like Obsidian's links (2026-09-23)

**Decision:** changes D-001. Titles and links open the way Obsidian's links do:
clicks with modifier keys, the file menu, and Page preview when the pointer is
over them. One difference: a plain click focuses a tab that already shows the
note.

**Why:** Obsidian's reading view replaces its own tab. The stream can't, so with
the API alone, every click opens a new tab.

**Rejected:**

- A new tab for every click — tabs of the same note pile up.
- A pencil button for each note — the title does it.
- Adding to today's note — needs the editor inside the stream that D-001
  rejects.
- Rename and delete in the menu — not in the public API.

## D-029 — The stream is a navigable view (2026-09-23)

**Decision:** `navigation = true`. The stream's own clicks still open next to
it. Obsidian's ways of opening notes (quick switcher, file explorer, the daily
note command), used from the stream, replace it in its tab, as they replace the
graph.

**Why:** Obsidian treats a view that is not navigable as a sidebar, and keeps
the last note active behind it, so the status bar showed that note's word count
and backlinks. As a navigable view, the stream has no active file, so every
status bar item about a note is cleared, including other plugins' items.

**Rejected:**

- Overriding the leaf's `canNavigate` so the stream cannot be replaced — it
  changes a method that is not supported.
- Hiding the core items with CSS while the stream has focus — it relies on core
  class names, and other plugins' items would stay out of date.

## D-030 — A plain click opens in the stream's tab (2026-09-23)

**Decision:** changes the two entries above. A plain click on a title or link
replaces the stream in its tab, as a link in reading view or the graph does.
Back returns to the note the stream was scrolled to. A Ctrl/Cmd-click keeps the
stream and opens a new tab.

**Why:** the stream is a navigable view, and Obsidian's other navigable views
navigate on a click. Keeping the stream open had needed a flag set around an
Obsidian call that happened to choose its tab immediately, and a rule for
reusing tabs that the rest of the app does not have.

**Rejected:**

- Opening next to the stream — the difference described above, and its reliance
  on Obsidian's internals.
- Reusing a tab that already shows the note — not what Obsidian's links do.

## D-031 — Views share the dates read from file names, not the note list (2026-09-23)

**Decision:** the plugin keeps one `ParsedDates`, which maps each path to its
date, and is marked with the daily notes format. Each view's service builds its
own list from it, and only reads the dates of paths it has not seen.

**Why:** a date only depends on the path and the format, so an entry cannot go
out of date, and nothing needs to watch the vault. Opening a view again at 6×
slower CPU builds the list in 4 ms instead of 52 (a 10-year vault with 5,000
other notes).

**Rejected:**

- One list for the whole plugin — each view's queue must control the changes to
  its list, or loading in batches breaks (.claude/rules/invariants.md).
- One list for the plugin, kept up to date by vault listeners and copied for
  each view — it does work while no stream is open, and keeps state that nothing
  shows.

## D-032 — Unloading notes waits for scrolling to stop (2026-09-23)

Superseded in part by [ADR 0023](adr/0023-hide-far-content-as-it-leaves.md):
hiding no longer waits, but unloading still does. Superseded in part again by
D-228: outside iOS, a hidden note no longer waits to unload either.

**Decision:** a rendered block that goes past the unloading distance waits until
scrolling has stopped for `SCROLL_IDLE_MS` (300 ms). If it comes back before
then, it stays rendered.

**Why:** on an iPhone, a third of the recorded flicks stalled mid-glide when
notes were unloaded, and none did with unloading turned off. A scroll moves on
every frame, so a pause means it ended.

**Rejected:**

- A larger unloading distance — a long scroll goes past any distance, so it only
  delays the stall.
- Empty blocks with exact heights — not proven to be the cause.
- Scrolling an element inside `.view-content` — not needed once unloading waits
  (tested on a phone).

## D-033 — A Base too wide for its note is drawn as cards, on mobile (2026-09-24)

**Decision:** on mobile, a Base follows the rule for Markdown tables: cards when
its table is wider than the note, checked again when the width changes. Desktop
draws Bases as Obsidian does (ADR 0008). Each `base` code block, and each
`![[X.base]]` on a line of its own, is rendered into its own placeholder, so one
Base can be re-rendered on its own. If the headers alone are wider than the
note, cards are drawn straight away (measured once, from Bases' header font and
padding). Otherwise the table is drawn and measured when it is first laid out.
The result is kept for each Base and layout (D-194).

The cards are a copy only for display: Bases only saves a code block through an
editor, and a save would write `type: cards` into the file. A copy of an
embedded Base is re-rendered when its file changes. An embed drawn as a table
stays the real embed, and changes made in its toolbar save to the `.base` file,
as in reading view.

**Why:** to be consistent with Markdown tables. The measured cost of
re-rendering, with 7 columns over a 3–10 year vault: table 100 ms (205–235 at 4×
slower CPU), cards 62–64 ms (84–104). The size of the vault adds less than 30
ms. The check on the headers skips drawing the table in the usual case: many
columns in a narrow note.

**Rejected:**

- Cards on every phone (`Platform.isPhone`) — cards even where the table fits.
- Cards on desktop too — desktop has no stalls, and a scroll bar keeps the
  table.
- Taller rows with `rowHeight` — the table is still cramped.
- Styling the table as cards with CSS — Bases positions its rows absolutely.
- Re-rendering the whole note when switching between table and cards — renders
  everything else in the note again too.
- Drawing every embed as a copy, so no change saves — inline embeds and Bases in
  callouts would still save, and every copy would need drawing again on every
  change.

## D-034 — The stream gets a note's margins from the theme (2026-09-24)

**Decision:** the pane is padded with `--file-margins`, and the stream is a
column inside it, no wider than the line width, as reading view lays out a note.

**Why:** the stream added 20px on each side of its own, on top of the theme's
width. So with Minimal (88% line width), a phone lost about 43pt on each side,
against about 24pt in reading view.

**Rejected:** full width on phones — wider than every other note.

## D-035 — A Base re-rendered keeps its last height until Bases fills it in (2026-09-24)

Superseded in part by D-054: heights are no longer saved.

**Decision:** `NoteBases` saves the height each Base last had, for each note,
layout and digest of its source. When the Base is drawn again, it is held at
that height as `min-height` until the drawn view reaches it, or for 2s. A height
is saved once nothing in its note has changed size for 300ms without a held
height, and never when the note is unloaded or before it is re-rendered: a
closing view is not laid out, and a Base left half filled keeps the height it
had. The heights, and which Bases were too wide, are kept between sessions in
`LayoutMemory` ([ADR 0010](adr/0010-layout-memory.md)), because Back builds the
view again, which forgot them. They follow the same rules as notes: the 4 most
recently used layouts, moved with a note when it is renamed, and removed when it
is deleted. An earlier limit of 500 Bases only kept an eighth of a vault whose
template embeds a Base in every note, and keys that held whole `.base` files
were kilobytes long each.

**Why:** Bases fills a view after it is drawn. A note coming back into view, or
a table drawn again as cards, got shorter by the Base's height for a few frames
and then grew back. iOS does not keep the scroll position, so the text jumped
away and back.

**Rejected:**

- Holding the whole block until it settles — nothing says when a note is done,
  and only Bases were measured causing a dip.
- Each Base waiting only for its own size changes — tried: on a phone, notes
  flickered as they scrolled back into view.

## D-036 — The stream keeps its own scroll position where the platform does not (2026-09-24)

Superseded in part by D-053, which changes what is moved, and by D-090, which
moves the shift into the scroll when a bounce at the top ends.

**Decision:** in the iOS app, and wherever
`CSS.supports("overflow-anchor", "auto")` is false, `ScrollAnchor` turns the
browser's own anchoring off. It watches the height of every block, and makes up
for the change of any block entirely above the pane: first as a `transform` on
the stream, and then, once scrolling stops, as `scrollTop` in the same frame.

**Why:** a note above the reader that was rendered taller than its estimated
height pushed the text down: e2e mobile, with anchoring off, measured 2673px.
Chromium's own anchoring absorbs this. iOS's WebKit says yes to `CSS.supports`.
Up to iOS 26 it kept no place: a trace from a phone's Web Inspector showed the
anchor never turned on. From iOS 27 it keeps the place, but WebKit stops after 9
corrections in a row until the next touch, and a glide past notes rendering
above makes more than that. On an iPad on iOS 27.0, with its anchoring left on,
the text on screen jumped 171–534 px in 7 frames of one flick (2026-12-07).
Chromium has no such limit. Playwright's WebKit stops after 9 the same way, so a
new WebKit can be checked without a device. Tested on a phone, the shift kept
the place, while setting `scrollTop` during scrolling still jumped.

**Rejected:** setting `scrollTop` during scrolling — it jumped on a phone. Only
correcting once scrolling stops — the jump shows first. Also making up for
blocks that reach into the pane — a fold arrow tapped there makes the note grow
below the reader's place, and moving the scroll would take that place away.
Keeping the place on every platform — it doubles Chromium's own correction.
Leaving the place to iOS 27's WebKit — it stops correcting partway through a
glide.

## D-037 — A tap on the header title scrolls smoothly to the top, on mobile (2026-09-24)

**Decision:** on mobile, a tap on the view header's title scrolls the stream
smoothly to its top. `ScrollAnchor` is told first, and a scroll that reaches the
top drops what it owes instead of moving it into the scroll position.

**Why:** in iOS apps, a tap on the title bar scrolls to the top. Notes above the
reader are rendered on the way up, and moving their growth into the scroll
stopped the scroll 23,386px before the top in e2e.

**Rejected:**

- Jumping to the top at once — iOS animates it.
- Desktop too — there the title is a label, and nothing suggests it can be
  tapped.

## D-038 — Text next to a block element is wrapped in a span (2026-09-25)

**Decision:** after a note is rendered, each piece of loose text that shares its
parent with a block element, such as a list item's words above its nested list,
is wrapped in `span.daily-note-text-run`, before sections are made foldable.

**Why:** WebKit paints no CSS highlight on such text, and no layout of the
parent changes that, so search on iOS marked nothing in list items with
children. The wrapping happens once each time a note is rendered, so folding,
keys (`textContent`) and search see the same DOM from the start, unlike the
`<mark>` wrappers for each search that D-022 rejects.

**Rejected:**

- A CSS layout for the item — with flow-root, flex, grid or block, WebKit paints
  no highlight.
- Wrapping only on WebKit — two different DOM structures, and desktop e2e would
  test the other one.
- Wrapping inline elements too — WebKit already paints highlights inside them.

## D-039 — Release tags are annotated from 1.0.0 (2026-09-25)

**Decision:** from `1.0.0` on, each release is tagged with
`git tag -a <version> -m "<version>"`.

**Why:** annotated tags are the usual choice for releases: they record who made
the tag and when, and `git describe` and `git push --follow-tags` only use
annotated tags.

**Rejected:**

- Signed tags (`-s`) — no signing key is set up.

## D-040 — The stream opens in the current tab (2026-09-25)

**Decision:** the ribbon icon and `Open stream` open the stream in the current
tab, even when another tab has one. A Ctrl/Cmd-click on the icon opens it in the
kind of pane the modifier key asks for. Run from a stream, the command leaves
that stream as it was.

**Why:** the graph and canvas do exactly this, as checked in the app, so the
stream opens like Obsidian's other views.

**Rejected:**

- Showing an open stream instead — the graph opens a second one, and each view
  has its own service (.claude/rules/invariants.md), so a second one is safe.
- A new tab every time — tabs pile up. This was the earlier behavior.

## D-041 — The stream's icon is a stack of cards (2026-09-25)

**Decision:** the ribbon icon and the view's tab use `gallery-vertical-end`.

**Why:** `calendar-days` was in the ribbon next to the core Daily notes plugin's
`calendar`, and looked like the same action. A stack of cards looks like a feed,
and nothing in the core ribbon looks like it.

**Rejected:**

- `rows-3` — too close to Bases' `layout-list`.
- `scroll-text`, `notebook-text`, `book-open-text` — look like one document.

## D-042 — Tests use the same folders as the code they test (2026-09-25)

**Decision:** `tests/` has the same folders as `src/`. Tests of `scripts/` are
in `tests/scripts/`, and checks on files at the root (README, manifest, styles,
release workflow) are in `tests/repo/`. Mocks, setup and the shared test setup
stay at the top.

**Why:** there were 41 files in one folder, next to a `src/` grouped by what the
files do.

**Rejected:** tests next to their source — the types in `src/` are checked
against the real API, and those in `tests/` against the mocks, through separate
tsconfigs.

## D-043 — Scroll to top is only offered in the stream (2026-09-25)

**Decision:** the command is only in the command palette while the most recent
leaf holds a stream, and it scrolls that stream.

**Why:** a stream that was just opened is already at its top, so opening one
first, as Jump to date does, would do nothing useful.

**Rejected:**

- `getActiveViewOfType` — the tests' mock `ItemView` cannot pass as a `View`,
  whose protected `onOpen` makes the type check by name.

## D-044 — A separate demo vault for screenshots (2026-09-25)

**Decision:** `seed:demo` writes `.dev/demo-vault/`, a realistic journal whose
notes are made from their date. `seed` stays the test vault.

**Why:** `seed`'s notes are made around edge cases the checklist names, and look
artificial in screenshots. Making each note from its date means a recording can
be made again.

**Rejected:**

- Realistic content in `seed` — docs/TESTING.md depends on its notes.
- Random content on each run — every new recording would be different.

## D-045 — The README recording is an animated PNG, made with ImageIO (2026-09-25)

Superseded by D-116: the recordings are animated WebPs.

**Decision:** the e2e tests record the scene, and `scripts/frames-to-apng.swift`
encodes the frames with macOS's ImageIO. It writes the APNG chunks itself, each
frame only being the rectangle that changed.

**Why:** an animated PNG keeps every color, so text stays sharp, and it plays in
GitHub's image tags. ImageIO comes with macOS, so there is nothing to install.
Its own APNG writer saves whole frames: a recording of typing a sentence took 8
MB that way, and 2.5 MB as changed rectangles.

**Rejected:**

- GIF — 256 colors make smoothed text look rough.
- MP4 — GitHub only plays videos uploaded by hand, not ones in the repo.
- ffmpeg or gifski — something to install for what the system already does.

## D-046 — A note is re-rendered on every save, even while typing (2026-09-25)

**Decision:** the stream re-renders a note on each metadataCache `changed`
event, even while someone is typing in it. It catches up save by save, about two
seconds behind the editor.

**Why:** the README promises live updates, and Obsidian's own panes update as
you type. The cost of the extra rendering has not been measured.

**Rejected:**

- Waiting to re-render until typing stops (`editor-change` plus a 2.5 s timer) —
  a minute of steady typing would leave the stream out of date for that minute.
  Think again if re-rendering is seen to shake the stream next to an editor.

## D-047 — A build for a phone shows its name when it loads (2026-09-25)

**Decision:** `pnpm run build:device` puts a two-word name into the bundle as
`BUILD_LABEL`, made from a hash of the commit and any changes not committed
(`scripts/build-name.mjs`). The plugin shows it in a notice when it loads. The
plain `build`, which releases use, puts in an empty name and shows nothing.

**Why:** iCloud syncs the plugin to the phone late and without any sign, so a
test could run on the previous build.

**Rejected:**

- A setting or command that shows the version — the manifest version is the same
  for every test build.
- The branch, commit and time — on a phone, they would have to be compared
  character by character.

## D-048 — Back returns to its place in one scroll (2026-09-25)

**Decision:** the place saved in Obsidian's history is the note that is at least
partly in the pane, and how far it is from the pane's top. The empty blocks in
the rebuilt view get the heights that `LayoutMemory` remembers
([ADR 0010](adr/0010-layout-memory.md)). Back scrolls once, before the first
frame. The iOS scroll anchor is then told the place is set, so growth that the
scroll already includes, reported one frame late, is not added again. Back loads
notes past the place until the pane can scroll to it; otherwise a place near the
end of what was loaded stops too early.

**Why:** Back builds the view again from nothing. With estimated heights, each
note drawn moved the place, and each correction showed on screen: the newest
note flashed on desktop, and older ones on a phone.

**Rejected:**

- Hiding the stream until it settles — up to a second of blank screen on a
  phone.
- Opening titles in a new tab so the stream stays open — then Back no longer
  returns to it.
- Saving the heights in the place — superseded by ADR 0010, which keeps them for
  every view and session.
- Only note heights, without what Bases measured — a Base inside a note is still
  drawn empty and fills in again, whatever height its note has. (Superseded by
  D-054.)

## D-049 — A note's height is remembered once it settles (2026-09-25)

**Decision:** a rendered note's height is saved in `LayoutMemory` once nothing
in it has changed size for 300ms, as a Base's is. When a note is unloaded, it
keeps the height it measures then, and that height is only remembered if the
note had stopped changing.

**Why:** a Base that is filling in, or an image that is loading, is too short
until it is done. If that short height were saved, it would be the next
session's empty block height, and the growth would become a scroll that the
anchor owes.

**Rejected:** saving when scrolling stops, on Back and on refresh — each
measured whatever was on screen, including notes that were still filling in.

## D-050 — The pane keeps space for a scroll bar even while it cannot scroll (2026-09-25)

**Decision:** the stream's pane sets `scrollbar-gutter: stable`.

**Why:** heights are remembered by the column's width
([ADR 0010](adr/0010-layout-memory.md)). With classic scroll bars (macOS with a
mouse, and Windows), a stream that opened empty read a width 15px wider than the
width its notes were measured at, and so found no remembered height.

**Rejected:** leaving the scroll bar out of the layout key — it makes the text
narrower, so heights measured with and without it differ.

## D-051 — The mobile e2e tests use an iPhone Pro's screen (2026-09-26)

**Decision:** the phone viewport is 402 × 874, an iPhone Pro's screen in points.

**Why:** the README's phone screenshots should show a phone's layout. At 402 px,
Bases measures as it does on an iPhone 16 Pro: two cards per row, 187 px wide,
in Obsidian's reading view (2026-10-05).

**Rejected:**

- The old 420 × 800 — no phone has that screen.
- A Pro Max's 440 — rejected at the time because it fit two cards, based on the
  reading corrected below.

Corrected 2026-10-05: this said a phone shows one card per row. It shows two, in
Obsidian's reading view and in the stream.

## D-052 — A wide equation shrinks to fit on mobile (2026-09-26)

**Decision:** on mobile, a display equation wider than its note is zoomed down
to the note's width (`src/render/wide-equations.ts`).

**Why:** the page may not scroll sideways, and nothing in a note may scroll (ADR
0008). MathJax draws HTML, which CSS cannot scale to fit, so it is measured.

**Rejected:**

- `overflow: clip`, as for code blocks — it clips the end of the equation.
- Inline math — it is part of a line of text, and shrinking it there would
  change the line's text size in the middle of a sentence.

Updated 2026-10-07: MathJax 4 (Obsidian 1.14) adds 2px of padding on each side
of the container, so the equation fits inside the padding.

## D-053 — The scroll anchor is the element at the pane's top (2026-09-26)

**Decision:** where `ScrollAnchor` runs, it shifts the stream by however far the
element at the pane's top moved. It chooses that element again on each scroll,
and each time the shift is moved into the scroll, with `elementsFromPoint`,
going up to the element's block. When no part of the stream is at that point, it
finds the block by binary search on the list of blocks.

- It stops at anything with a held height, because a held note's text is not yet
  where Back measured the place. Changed by D-197: only until the reader
  scrolls.
- Before each new choice, it records what moved as owed, because a note rendered
  between frames reaches the scroll event before its resize report.
- If the element is replaced, the anchor uses its block instead.

**Why:** a Base filling in above the pane, in a note that reaches into the pane,
pushed the text down, because only notes entirely above the pane were corrected.
Nothing above the pane's top was done by the reader. A fold arrow tapped on
screen only changes what is below it.

**Rejected:**

- Holding a Base's growth — the same move happens later, with rows clipped in
  the meantime.
- Going down through the note — reads every paragraph on each scroll frame.
- `IntersectionObserver` — reports one frame late.

## D-054 — Notes and Bases are held until they settle (2026-09-26)

**Decision:** each is held at `min-height` until nothing in it changes size for
300ms, and for 2s at most:

- a rendered note, at a height it measured before (remembered, or shown before
  it was re-rendered), never at a guess. A touch releases it, so a fold shows at
  once.
- a Base, at the height it showed, when it is re-rendered, or when it shrinks by
  itself (a live Bases refresh). It grows without a hold.

Base heights are no longer saved: a Base that comes back is held by its note.

**Why:** waiting until nothing changes is the signal that holding whole notes
was missing (D-035), and it covers everything that fills in late, so heights for
each Base were a second cache.

**Rejected:**

- Holding at a guessed height — a short note shows a gap.
- Only holding notes — a live Bases refresh makes a dip inside a note on screen.

## D-055 — A new width does not change an empty block's height (2026-09-26)

Superseded in part by ADR 0014: empty blocks get new heights once scrolling
stops. The anchor is still kept when the distances are computed again.

**Decision:** when the width changes, an empty note keeps its height until it is
rendered. Only the height it is held at when it is rendered comes from the new
width. The scroll anchor is kept when the distances are computed again.

**Why:** shrinking empty blocks makes the stream shorter under the scroll. The
browser pulls the scroll back at once, `ScrollAnchor` counted that as the
reader's own scroll, and a phone turned in the middle of the stream ended up
several notes away. An anchor created again with the distances has no place to
keep while the notes on screen reflow, and the reader's place moved 120 px.

**Rejected:**

- New heights for every empty note — the pull-back described above.
- Only for those above the pane — the browser pulls the scroll back once they
  shrink by more than the content below the pane.

## D-056 — A Base re-rendered under the pane's top keeps the reader the same fraction of the way through (2026-09-27)

**Decision:** when the pane's top is inside a Base, `ScrollAnchor` keeps the
reader the same fraction of the way through the Base, not at the Base's top. The
fraction is of what the Base draws, not of the box held at a fixed height for
it. When the browser pulls the scroll back to the stream's end, that is not the
reader's own scroll.

**Why:** a turned phone re-renders cards as a table, so the entry being read is
gone, and kept at the Base's top, the reader ended up anywhere. Cards and rows
are in the same order, so the fraction still works. Below a note the reader had
jumped to, the stream shrank by more than the content below the pane, and the
anchor undid the pull-back as if the reader had scrolled.

**Rejected:**

- Keeping the same entry, from card to row — Bases fills the table after drawing
  it.
- Keeping the Base's top at the pane's top — the reader loses their place in the
  Base.
- A fraction of the held box — the table fills the top of the box, and the
  reader was in the blank space below until the hold was released.

## D-057 — During a reflow, the anchor keeps the block that starts in the pane (2026-09-27)

**Decision:** once the pane's width changes, `ScrollAnchor` keeps the first
block that starts inside the pane until the shift is moved into the scroll: the
block at the pane's top if it starts at or below it, or else the first below the
text there. It skips inline text, anything next to that text, and anything that
takes no space. Otherwise it keeps the text at the top, as before. A Base at the
top is kept by its fraction either way, never by what it draws. The anchor keeps
the place it read before the width changed: it measures that place again on each
frame, but chooses no new place until the shift is moved into the scroll.

**Why:** a turned phone reflows the text at the top, and keeping its top moved a
title just below it out of view. The browser's own anchoring prefers what is
fully visible for the same reason.

**Rejected:**

- Always keeping the block that starts in the pane — a fold arrow tapped in the
  text above it would scroll away.
- The next element in the document — often a span in the reflowing text, and
  dozens of reads in a highlighted code block.
- Only the first report after the width changes — the text reflows over several
  frames.
- A card, or a heading below a Base — on a phone, the cards reflow before the
  Base is re-rendered, and a card's position says nothing about the reader's.
- Reading the place again on each frame — during a turn, the place read was a
  Base emptied to be drawn again, and then the Base's note, whose top never
  moved as the Base shrank.

## D-058 — A search keeps its match in place while the Bases around it fill in (2026-09-27)

**Decision:** once centered, a match is centered again whenever the stream, or
anything above the match in its note, changes size, until nothing changes for
`SETTLE_MS`, or the reader touches the pane or uses the mouse wheel on it
(`keepInPlace`, `src/stream/scroll-position.ts`). A note with a remembered
height is held at it, so a Base filling in inside it changes the size of nothing
outside it.

**Why:** Bases fill in after the note is rendered, which `scrollIntoPlace` does
not count, and a Base above the match pushed it off screen, leaving the reader
on the Base.

**Rejected:**

- Counting Bases filling in as layout changes — `scrollIntoPlace` would wait for
  them, and so would every step.
- Scroll anchoring — it keeps the note's top, not the match.
- Checking the match's position on each frame — a change made after that frame's
  `requestAnimationFrame` callback is painted with the match off screen for one
  frame, while a resize report comes before the frame is painted.

## D-059 — A Base's header and summaries scroll with it, on mobile (2026-09-27)

**Decision:** on mobile, a Base table's header is `position: static`, and its
summary row is `bottom: auto`, sticky with no inset (`styles.css`, D-153).

**Why:** Bases pins both to its own scroll container. ADR 0008 removes that box,
so they were pinned to the stream's instead, and floated over the notes.

**Rejected:**

- Leaving them pinned to the stream — they cover other notes' text.
- Giving the Base back its scrolling box — ADR 0008.

## D-060 — Submission rules are in ESLint where a lint rule can check them (2026-09-27)

**Decision:** `eslint.config.mts` checks the submission rules that a lint rule
can express, including for `manifest.json`. `tests/repo/compliance.test.ts` only
keeps the others (file names, the license, an error message's prefix, sentence
case).

**Why:** a lint rule reads the syntax, while a test's regular expression also
matched comments, and the editor shows a lint error while you type.

**Rejected:**

- Both — two places to update, and one fails after the other.
- Tests only — they search the text, and only fail when the tests run.

## D-061 — Linked mentions are the stream's own, using the public API (2026-09-28)

**Decision:** each note ends with a footer built from `resolvedLinks`, turned
around once on each `resolved` event by a `BacklinkIndex` shared by the whole
plugin (`src/render/linked-mentions.ts`). Unlinked mentions are left for later.

**Why:** our footer knows when it has finished drawing, so the note's height can
be held until then, and it needs no internals.

**Rejected:**

- Using Obsidian's internal backlinks component — it brings Better Search Views
  and unlinked mentions, but fills in on its own schedule, and can only be
  reached through internals.
- Going through every note's links for each rendered note — the index answers
  from one pass.

## D-062 — Rendering a note never waits for its footer; the held height does (2026-09-28)

**Decision:** `renderInto` returns while the footer is still reading the linking
notes. `NoteWindow` keeps the note's `HeightHold` until the footer finishes,
then waits for the note to settle as before. The footer renders itself again on
`resolved`, for each note, until the note is unloaded.

**Why:** the render queue also handles vault events, and a footer reads other
notes. Ending the hold before the footer draws let a returning note dip, which
jumps on iOS.

**Rejected:**

- Waiting for the footer in the queue — every render and vault event would wait
  while other notes are read.
- Queuing the footer's rendering through the view (ADR 0004) — a footer changes
  no stream state, and unloading its note already stops it.

## D-063 — The demo vault is the default; the test vault needs `--test` (2026-09-28)

**Decision:** `seed`, `open` and `demo` work on `.dev/demo-vault/`, and on
`.dev/vault/` with `--test` (`scripts/vaults.mjs`).

**Why:** the demo vault is the one used every day. The test vault is for the
checklist's edge cases.

**Rejected:**

- Separate `seed:demo` and `seed:test` scripts — `open` and `demo` would each
  need a pair, while one option works the same for all three.

## D-064 — One command opens a vault and keeps it up to date (2026-09-28)

**Decision:** `pnpm run demo` builds if there is no build, fills the vault
again, links the build in, opens the window, and reloads the plugin on every
save (`scripts/dev-vault.mjs`). It replaces `dev:vault`, `open` and `reload`,
which had to be run in the right order. The seed scripts still install a copy of
the build, because the phone's iCloud vault needs files, not links.

**Why:** the loop of editing and reloading took three commands in the right
order. The vaults are thrown away each time, so filling them again on each run
costs nothing, and keeps their notes up to date with the seed script and the
date.

**Rejected:**

- Only filling the vault when the seed script or the date changed — it would
  need a fingerprint, only to protect notes nobody keeps.
- Keeping `dev:vault`, `open` and `reload` as well — four commands for one loop.

## D-065 — The demo vault deals its lines from decks (2026-09-28)

**Decision:** each list of lines is a deck, shuffled each time through and dealt
by day or week, so no line comes back until its deck is used up, and not within
three days across a reshuffle. Each week has one piece of news, told once and
remembered on Sunday. The default run is 90 days.

**Why:** choosing each line independently put one line in 16 of 60 notes, some
on days in a row, and repeated events that should happen once.

**Rejected:**

- Only longer lists — random choices still bunch together.
- Tracking what earlier days used — a date's note would depend on the run.

## D-066 — The search button uses the `text-search` icon (2026-09-28)

**Replaced by D-304.**

**Decision:** the header's Search button shows lines of text with a magnifying
glass.

**Why:** on a phone, Obsidian's own search, a plain magnifying glass, is in the
navigation bar just under the header, and one icon for two different searches
looks like a duplicate.

**Rejected:**

- Search in the ⋯ menu, where Obsidian keeps Find — it takes a second tap on the
  phone. D-302 does this where iOS draws the header.
- `text-search` only on mobile — a separate case for each platform, just for an
  icon.
- `scan-search`, a magnifying glass in a viewfinder — recognized as search
  faster, but says less about what it searches.

## D-067 — Search reads notes with `cachedRead`, and has no cache of its own (2026-09-28)

**Decision:** stream search still reads every note on each query and refresh.

**Why:** across 1,095 notes (`pnpm run test:memory`), with the CPU slowed 4x to
a phone's speed, the first query after opening reads every note in 585–707 ms.
Later queries, and a refresh after an edit, take 5 ms. So `cachedRead` answers
from memory once it has read the notes, and it sees the edit. A cache of our own
would be just as empty when the view opens. Its documentation only promises
"better performance", so the timing test is what protects this. The first
query's reads now happen while the reader is idle (D-263).

**Rejected:**

- A cache of each note's text, cleared on `modify` — repeats Obsidian's.
- Dropping a search once a newer one replaces it — at 5 ms there is nothing to
  save. Later reversed for the first search, which reads every note (D-262).

## D-068 — Bases and wide content stay part of rendering the note (2026-09-28)

**Decision:** on mobile, rendering a note still waits for each Base, then
measures its tables and equations in place.

**Why:** scrolling through 40 notes, each embedding a Base over 1,825 notes,
plus equations and a wide table (`e2e-tests/render-cost.spec.ts`, CPU slowed 4x
to a phone's speed, on an M5, in the on-screen window of D-124): a Base held up
the queue for 19 ms (median), and 29–74 ms at most. The plugin forced 797–857
layouts, 266–290 ms in total, about 7 ms per note. The test's limits are about
twice these.

**Rejected:**

- Bases outside the queue, held by a `HeightHold` — saves 16 ms per Base, at the
  cost of a hold for each Base.
- Reading widths together in one `requestAnimationFrame` — at most 1 ms of
  layout per note (2026-10). With width reads removed, the plugin forced 80 ms
  less over 40 notes, but total layout only fell by 40 ms, because the rest
  moved to the next frame.

## D-069 — The first open reads every date in one task (2026-09-28)

**Decision:** `buildSorted` still reads every Markdown file's name at once.

**Why:** over 4,096 files, 1,095 of them daily notes, with the CPU slowed 4x to
a phone's speed (`pnpm run test:memory`), reading the dates for the first time
takes 17–20 ms, or 30–36 ms with no daily notes folder set. From opening to the
first note, it takes 50–88 ms. Reading the dates takes less than the 50 ms that
makes a task long.

**Rejected:**

- Reading in parts, giving the thread back between them — it splits a task that
  is not long.

## D-070 — Prettier wraps Markdown at 80 (2026-09-29)

**Decision:** Prettier formats every `*.md` file with `proseWrap: "always"` at
80 columns, the width Prettier and markdownlint use by default. `AGENTS.md` is
still ignored, because it is the sample plugin's copy, word for word.

**Why:** docs wrapped by hand had ended up at two widths: about 80 in
`DECISIONS.md` and the ADRs, and about 120 elsewhere, and nothing checked
either.

**Rejected:**

- 120, the code's width — text wider than 80 is hard to read in a terminal or a
  side-by-side diff.
- Wrapping by hand at a written width — a rule that nothing checks drifts again.
- `proseWrap: "never"`, one line per paragraph — a diff then shows a whole
  paragraph for one changed word.

## D-071 — A failure only breaks one thing, and is logged (2026-09-28)

**Decision:** every asynchronous entry point catches errors, logs them to the
console, and carries on. A note that cannot be rendered says so, a read that
fails shows its note, saved state that cannot be read counts as none, and a list
that fails to build lists nothing until the next refresh. Only a failed jump
shows a notice. A refused save needs nothing: Obsidian's `saveLocalStorage`
catches the error itself (D-195).

**Why:** a stream has many notes, and one bad note, or a full localStorage, must
not make the rest blank. When unsure, the stream shows too much, but it never
hides anything written.

**Rejected:**

- A notice for every failure — a full localStorage refuses every later save, so
  the notices would never stop.
- Hiding what could not be checked — writing would disappear without any sign.

## D-072 — Whether a note is empty is cached on each device, and trusted by its change time (2026-09-28)

**Decision:** `EmptyNotes`, of which the plugin has one, keeps each path's
result together with its change time. It is filled as the list is built (D-255)
and updated on the `metadataCache` `changed` event. Only notes no bigger than
the template plus 1 KB are read. It saves, in the vault's localStorage on this
device, the template it checked against, when its last check of every note
started, and each empty note's change time. The next session trusts any note not
changed since that check: empty if it was saved with that change time, and
otherwise written. A note that cannot be read is shown, and read again in the
next check. A check that left any note unread saves nothing.

**Why:** the first open only reads the notes that could be empty, and a later
open only reads what changed. A written note costs nothing to save, and an empty
one about 40 bytes. A note unloaded on another device, and synced with a change
time older than the last check, is shown until it next changes.

**Rejected:**

- Reading every note — thousands of reads when the view opens, for a few hundred
  notes that could be empty.
- Saving every note's result — the check's start time already shows that the
  other notes have writing.
- Trusting a saved empty note by the check's start time — a synced edit can have
  an older change time, and a written note would stay hidden.
- Limiting how many reads run at once — on an iPhone 16 Pro, 1,095 first reads
  at once take 344–398 ms, with no frame over 15 ms. Reading 8 or 32 at a time
  is no faster.

## D-073 — Views only check again the notes whose incoming links changed (2026-09-28)

**Decision:** `LinkChanges`, of which the plugin has one, compares each note's
links into the daily notes folder on every `resolve`. Once `resolved` fires,
each view checks again the notes that gained or lost a link (ADR 0011: an empty
note with a link to it is shown).

**Why:** adding or removing a link shows or hides its target without opening the
stream again. A stream open at startup hides an empty note with links until the
links are resolved, then shows it.

**Rejected:**

- Checking every hidden note again on `resolved` — the service would have to
  keep track of what it hid, for the same result.
- Checking backlinks only when the view opens — a new link would wait for the
  next open.

## D-074 — A setting that changes what is listed keeps the reader's place (2026-09-29)

**Decision:** turning Hide empty notes or Show linked mentions on or off reloads
the stream, then returns to the note being read. If that note is now hidden, the
reader goes to the top of the next older note, or, if there is none, to the end
of the stream. Only a stream with no notes left starts at the top.

**Why:** the next older note is the one the reader was scrolling towards, and
the end is closest when nothing older is left.

**Rejected:**

- Back to the top — what a reload did, and it takes the reader years away.
- The next newer note — it is behind the reader, above where they were.

## D-078 — Settings are grouped under headings; a hidden section hides its fold switch (2026-09-30)

Superseded in part by D-114: groups instead of heading rows, and nothing is
re-rendered.

**Decision:** the settings tab puts Properties and Linked mentions under
`Setting.setHeading()` rows, with Hide empty notes above them. A section's
"Collapse by default" is only drawn while its "Show" switch is on, and that
switch draws the tab again.

**Why:** each fold switch means nothing without its show switch, and a flat list
did not make that clear.

**Rejected:**

- `SettingGroup` cards — they need `minAppVersion` 1.11.0, up from 1.8.7.
- Disabling the fold switch — a greyed-out row still looks like a choice.

## D-079 — An empty block never measured here gets a height estimated from its text (2026-09-30)

Superseded by D-092.

**Decision:** a note with no height saved for the layout gets the first of these
that applies:

- its height at the closest width with the same text size, plus the change in
  its number of wrapped lines × the line height;
- otherwise the template's measured height here, plus its lines beyond the
  template's × a height per line learned from notes with only text, plus its
  embeds × a height per embed learned in this layout (the pane's height until
  one is learned);
- otherwise the layout's median. The number of lines comes from the metadata
  cache, so adding a block stays synchronous. Benchmark:
  `e2e-tests/estimates.spec.ts`, scored by `scripts/score-estimates.mjs`.

**Why:** a turn only changes a text note by wrapping it again, and every note is
its template plus writing (ADR 0011). After a turn, the average error for text
notes falls from 85px (the height at the other width) to 18px, and for notes
never measured, from about 330px (a fixed 400px) to about 50px.

**Rejected:**

- The template's height alone — only a minimum, 443–624px too short on average.
- A fixed amount for each embed — no single value fits Bases drawn as cards in
  portrait and as tables in landscape.
- Saving a height for each Base — a vault's Bases differ, and one Base's height
  changes with what it draws.

## D-080 — After a turn, a note's Bases change by what the same Base changed in other notes (2026-10-01)

Superseded by D-092.

**Decision:** a note estimated from its height at another width (D-079) adds,
for each Base it embeds, the median change for that Base, apart from text
wrapped again, in other notes that embed the same Base and were measured at both
widths. If no such note was measured at both widths, it adds nothing.

**Why:** only a Base that switches between table and cards changes much on a
turn (up to about 1400px), and the same Base switches the same way in every
note. The error for embeds after a turn went from 378px to 35px.

**Rejected:**

- One change for each embed, or for each Base — images barely change, and Bases
  differ, so a single median comes out near zero, or half of what a switching
  Base changes.
- Only adjusting Bases marked too wide (`BaseMeasurements`) — that is only known
  for a note once it is drawn at the new width, and learning for each Base gets
  there without it.

## D-081 — After a turn to a wider screen, a note with an unknown Base is estimated from its template (2026-10-01)

Superseded by D-092.

**Decision:** a note measured only at a narrower width, embedding a Base whose
change D-080 has not learned yet, is estimated from the template and its lines
(D-079's last option) once the template has been measured in this layout. Until
then, it is estimated as D-080 says.

**Why:** cards at the narrower width may be a table here, up to about 1,400px
shorter, and until a note with that Base has settled at both widths, nothing
says so. In the demo journal, with notes containing Bases turned to landscape,
the average error went from 782px to 224px, and the worst overestimate from
1,408px to 353px.

**Rejected:**

- Also when turned to a narrower screen — a table there may become cards here,
  but the template's estimate is too tall for notes whose Base does not, by up
  to 1,131px.
- Only Bases marked too wide at the old width (`BaseMeasurements`) — a Base
  predicted to be too wide from its headers is drawn as cards without being
  marked.

## D-082 — A jump or search step draws its whole note before scrolling (2026-10-01)

**Decision:** the target note is rendered off screen, and the jump waits for its
Bases' queries (`is-loading` removed, one frame later, at most
`BASES_LOAD_LIMIT_MS`). Then it scrolls once: a jump to the note's top, and a
search step to the match (`basesLoaded`, `NoteStream.ready`). Show in stream
(D-289) and jumps (D-290) no longer do.

**Why:** when it scrolled first, a Base showed "0 results" and then filled in,
on screen. A search step also showed the note's top for two frames before
centering.

**Rejected:**

- Hiding a Base until it fills in — blank space, then cards suddenly appearing.
- Remembering each Base's height — the space is right, but the "0 results" bar
  still shows.
- Also rendering the notes around it first — the Bases that matter are in the
  match's own note, and the notes around it are rendered as on any scroll.

## D-083 — On mobile, a PDF embed shows its first page, and a tap opens it (2026-10-01)

**Decision:** under `.is-mobile`, a PDF embed is clipped like a Base, with its
toolbar hidden, and a tap anywhere on it opens the PDF at the embed's page,
through the link handlers (`NoteRenderer.linkAt`). An `iframe` is limited to the
note's width everywhere.

**Why:** once clipped, Obsidian's viewer shows page 1, and its toolbar cannot
reach any other page. A pasted video embed's fixed width made the page scroll
sideways on a phone.

**Rejected:**

- Every page at full height — a long PDF would become the whole stream.
- Obsidian's file card (icon and name) — loses the page a reader recognizes.
- Leaving the viewer working — it is a scrolling box, which stops iOS's
  scrolling (ADR 0008).

## D-084 — Dataview's queries are clipped and stacked like the note's own content (2026-10-01)

**Decision:**

- On mobile, the stylesheet clips Dataview's blocks, which Dataview's own
  stylesheet makes scroll.
- `stackWideTables` stacks a table whenever one is added or filled in, not only
  when the note is rendered.
- e2e uses a pinned Dataview release, downloaded once into `.dev/`
  (`e2e-tests/dataview.ts`).

**Why:** Dataview draws after the note is drawn, in several passes. Its wide
tables were clipped instead of stacked, and each block was a scrolling box until
the guard caught it after scrolling stopped.

**Rejected:**

- Only the scroll box guard — it clips blocks once scrolling stops, so a block
  drawn while scrolling scrolls during that scroll.
- A fake plugin that draws tables late in e2e — proves nothing about Dataview's
  own stylesheet or render passes.
- Dataview saved in the repo — 2.3 MB of someone else's build.

## D-085 — No equation gets its own layer (2026-10-02)

**Decision:** the stylesheet sets `will-change: auto` on every `mjx-container`
in the stream, undoing MathJax 3's `will-change: opacity`, which only applies in
WebKit.

**Why:** with the layers, an iPhone stopped 34 of 58 flicks completely within
0.4 s, whether the math was in a table or in a line of text. Without them, 0 of
30, the same as with no math at all. MathJax added the rule for a pinch-zoom
flicker in 2020
([MathJax#2435](https://github.com/mathjax/MathJax/issues/2435)), and removed it
in v4 as not needed. Obsidian came with v3.

**Rejected:**

- Keeping MathJax's fonts in use — the fonts were never removed, and 28 of 54
  flicks still stopped.
- Overriding with the same specificity as MathJax — its stylesheet comes later
  and wins.

Superseded 2026-10-07: Obsidian 1.14 comes with MathJax 4, which sets no
`will-change`, and the plugin needs 1.14 (D-100). The rule is gone. The WebKit
check stays, in case MathJax brings the layers back.

## D-086 — The iPhone tests leave Auto-Lock to the tester (2026-10-02)

**Decision:** `test:ios` changes no setting on the phone. `docs/TESTING.md` says
when to set Auto-Lock to Never, and when to set it back.

**Why:** a run takes under a minute, and a locked phone fails setup at once.
Only many runs in a row need the phone kept awake, and setting that on someone's
phone for them left it never locking if they forgot `pnpm run ios:release`.

**Rejected:**

- Setting Never through the Settings app, kept until `pnpm run ios:release` — it
  went through Settings pages that have Delete buttons, failed in Low Power Mode
  and on an iPad, and took about 18 s each session.

## D-087 — On mobile, an `iframe` loads its page once scrolling stops (2026-10-03)

**Decision:** `FrameDeferral` removes the `src` from each `iframe` a note
renders, using a mutation observer, and puts it back once scrolling has stopped
for `SCROLL_IDLE_MS`. Meanwhile, the frame has a background color, as a
placeholder.

**Why:** a YouTube frame rendered mid-glide stopped 10–13 of 20 iPhone flicks
completely. With its `src` held back, 0 of 20. A page that is already loading
when a flick starts stops none. The same frame on `about:blank`, or a box of the
same size, stops none: starting to load the page is what stops the glide.

**Rejected:**

- `scrolling="no"` on the frame — 8 of 20 still stopped.
- A tap to load every frame, like the PDF (D-083) — hides a page that can work
  in place. YouTube's player does not work in the app, so it is a thumbnail
  (D-088).
- Changing `src` in the Markdown before rendering — a code block that shows a
  frame would show the change.

## D-088 — On mobile, a YouTube embed is its thumbnail, which links to the video (2026-10-03)

**Decision:** on mobile, `FrameDeferral` replaces a YouTube embed's `iframe`
with `youtubeThumbnail`: the video's thumbnail under the play button of
YouTube's player, at the player's size, linking to the video at the embed's
start time. The thumbnail is the 1,280 px one, or otherwise the 480 px one every
video has. Desktop keeps the player.

**Why:** in the iOS app, the player only shows "Error 153", and a frame held
back (D-087) is a gray box that names nothing. A tap opens YouTube, or its app.
The thumbnail is an image, and 0 of 20 flicks stopped over it.

**Rejected:**

- The gray placeholder, then the player once scrolling stops — the player does
  not work anyway.
- A wrapper with a label over the held frame — more DOM, and still a player that
  does not work.
- A still image with YouTube's button drawn in — YouTube provides none; its
  still images and oEmbed are plain.
- Only the 480 px thumbnail — stretched 2.2x across a phone's 3x screen, it
  looks blurred.

## D-089 — On mobile, a Base's cards and header line up with the note's text (2026-10-03)

**Decision:** under `.is-mobile`, a cards view keeps 1px of
`--bases-view-padding` on each side, for the cards' ring, and the header removes
its own padding and its first button's, so card borders and the first icon line
up with the edges of the text.

**Why:** Bases moves the cards in by 12px and the icon by 6px inside a note's
text column, which looks like an extra margin under a heading.

**Rejected:**

- From edge to edge, as Obsidian's reading view draws a Base — wider than the
  text column on both sides, unlike everything else in the stream's notes.

## D-090 — When a glide bounces at the top, the shift moves into the glide as the bounce ends (2026-10-03)

**Decision:** after the scroll goes past the top, `ScrollAnchor.onScroll` moves
what it owes into the scroll position at the first scroll event back at or below
the top, instead of waiting until scrolling has stopped for `SCROLL_IDLE_MS`.

**Why:** scrolling up past notes that are rendered taller than their estimated
height runs out of scroll first, and bounces at the top while still owing their
growth (ADR 0010). On a phone, moving the shift into the scroll came 328 ms
after the bounce, and a flick made in the meantime reached the same top and
delayed it again. A bounce ends the scroll anyway, so setting the scroll
position does not cut a scroll short.

**Rejected:**

- Moving the shift into the glide as the glide reaches the top — iOS undid it in
  the next frame, during the bounce, and the stream jumped 3,000 px.

## D-091 — A glide stops at the stream's top while the stream is shifted (2026-10-03)

**Decision:** while `ScrollAnchor` owes a shrink, a scroll that will bring the
stream's top into the pane within two more steps the size of its last step sets
the scroll to the top and removes the shift. It also freezes the pane for that
frame (`is-scroll-frozen`, `overflow: hidden`), so the scroll stops with the
newest note at the top. Changed by D-198: a glide no longer goes straight to the
top. When the browser pulls the scroll back to the stream's end, that does not
count as a step.

**Why:** when notes above are rendered shorter than their estimated height, the
scroll has more room left than there is content above. The glide reached the
newest note with room left, and went on into empty space: 1.7–4.6k px in the
iPhone tests. iOS keeps scrolling after the scroll position is set, and undoes
it in the next frame, but with nothing left to scroll, the scroll ends. The
first version, merged without the freeze, let the newest note jump back 1.5–1.7k
px after setting the scroll, and its test only checked for blank space. Stopping
only on arrival, a recording showed the top drawn about 65 px too far for one
frame, then back, because iOS draws a frame before the page hears about the
scroll. Stopping one step early still went 43 px too far when a dropped frame
doubled the step.

**Rejected:**

- Only setting the scroll position — iOS undid it in the next frame, whatever
  value it set: 0, a value in the middle, or with the shift added or removed.
- Moving the shift into the scroll once scrolling stops — the empty space is on
  screen until then.

## D-092 — A note never measured gets the height that 90% of measured notes are below (2026-10-04)

**Decision:** a note with no height saved for the layout gets the height that
90% of the heights saved there are below. Where nothing is saved, it keeps the
height it has: after a turn, its height at the old width, and if it was never
measured, two pane heights. Saving a height schedules new heights for empty
blocks for the next time scrolling stops (ADR 0014), so after a turn or when the
view opens, the notes on screen give the heights within moments. It replaces
D-079–D-081's estimates from each note's text, template and Bases.

**Why:** an estimate only matters away from the usual path: after a jump,
search, Back or turn, when scrolling up through notes not drawn yet. Scrolling
down from the top measures every note before it is passed. There, too tall is
safe, because D-091 stops the glide on the newest note, while too short costs
one more flick (D-090). It only uses the vault's own notes, so nothing is tuned
to a journal we made up.

**Rejected:**

- D-079–D-081's estimates for each note, made to lean tall — each rule, for each
  Base and each kind of embed, only worked on our generated journals, and was
  never tested on anything else.
- The height that 75% are below — on those journals, a third to a half of a
  week's runs of notes came out too short in portrait.
- Extra space above the newest note — the space above can only change while
  scrolling is stopped, because setting the scroll while scrolling is undone or
  stops the scroll (D-090, D-091).
- The same value from the closest width, scaled by the widths — the notes on
  screen are measured at the new width within moments of a turn.
- A fixed 400px before anything is measured — the notes ADR 0006 measured were
  about 709px.

## D-093 — No file menu from a long-press on a note's title on iOS (2026-10-05)

**Replaced by D-299.**

**Decision:** the note menu only opens on a right-click. On iOS, a long-press on
a title selects its text, and a tap opens the note, whose own menu has the same
file actions.

**Why:** iOS fires no `contextmenu` on a long-press, and Obsidian only makes one
up for elements its drag manager handles. The menu adds a shortcut, not a new
action, and a touch listener on the stream would be in the path of scrolling,
which is what breaks most often on iOS.

**Rejected:**

- Our own long-press — a timer that must tell a press apart from the start of a
  flick, and the title's text selection would have to be blocked.
- Registering titles with Obsidian's drag manager — private API.

## D-094 — One width observer for each view; the anchor keeps its own (2026-10-05)

**Decision:** tables, equations and Bases hear about a note's width change
through one `ResizeObserver` for each view (`note-widths.ts`), not one each for
every rendered note. `NoteWindowManager` and `ScrollAnchor` keep one observer
each.

**Why:** the three width observers were the same code written three times,
waking up on every height change only to find the width the same. A screen of
notes on a phone ran about 24 observers, and now runs about 6. The pinned
heights and the anchor watch different sets: the anchor watches every block, and
the pinned heights only rendered ones. So one observer would need to count who
watches what.

**Rejected:**

- One observer for the pinned heights and the anchor — saves one observer per
  view, at the cost of rewriting the anchor's tests and sharing bookkeeping in
  ADR 0013's code.

## D-095 — ResizeObserver callbacks never change the size of what was observed (2026-10-05)

**Decision:**

- A pinned block is not observed: a rendered note held at a fixed height (ADR
  0013). Its height only changes in `repin`, which tells the scroll anchor
  directly. The anchor only observes a block while it is not pinned.
- A Base is held at the tallest height it has had since it was first laid out. A
  shrink is then already covered by the hold, so nothing has to change size in a
  callback. The Base's callback only raises the hold. A timer releases the hold
  once the Base stops changing, or after `HOLD_LIMIT_MS`.
- When a Base must be re-rendered because its width changed or Bases reported
  its layout, it is re-rendered in the next task, not in the callback.

Superseded in part by D-159: a Base's box now has a fixed height, and grows in
the next task instead of in its callback.

**Why:** WebKit logs "ResizeObserver loop completed with undelivered
notifications" as an error when a ResizeObserver callback changes the size of an
element that is no deeper in the page than the highest element already reported
in that round. Each of the cases above did that, on a flick or when the phone
turned. The late size report did no harm; the logged error was the only cost.

**Rejected:**

- Ignoring the error in the iPhone tests' console check — the error is the
  plugin's own, and it came on every scroll.
- Re-pinning one frame later — the block's height would change without the
  anchor being told in the same task, which breaks ADR 0013.
- `requestAnimationFrame` for drawing again — it never runs in the e2e tests'
  hidden window.

## D-096 — No Android check before a release (2026-10-05)

**Decision:** releases are only checked with the desktop e2e tests and a real
iPhone. Android stays supported, and follows the iOS rules (ADR 0008).

**Why:** Android's WebView is Chromium, the browser engine both e2e projects
run. What e2e cannot see are native controls, such as the date picker, and those
are Android's own.

**Rejected:**

- An emulator controlled by Appium — a second device test setup for an engine
  that e2e already runs.
- A check by hand — there is no device, and a check nobody runs is no check.

## D-097 — On mobile, a Base's toolbar has no New button (2026-10-05)

**Decision:** under `.is-mobile`, a Base's New button is hidden. The view name
and result count shrink and end in "…" as in Obsidian, which the stream's
`overflow: clip` had stopped (ADR 0008).

**Why:** a Base in the stream is as wide as the text, 354px on a phone, while
Obsidian's is 402px from edge to edge (D-089). So the toolbar was up to 41px too
wide: New was clipped, and shrinking alone left "Resized" as "R…". Without New,
it shows "Resiz…", and a short name, such as "Books", shows in full with its
count. New creates `Untitled.md` with one tap, without asking, which is easy to
hit while scrolling. Opening the note or the `.base` file still shows it.

**Rejected:**

- Keeping New, with shorter names — the view name is what tells views apart.
- Hiding it on desktop too — desktop has the room, and Sort, Filter and
  Properties change the `.base` file anyway.
- Wrapping the toolbar onto two lines — adds a row's height to every Base.

## D-098 — On mobile, a web page in an `iframe` is a preview that links to the page (2026-10-05)

**Decision:** on mobile, an `iframe` in the stream gets no touches
(`pointer-events: none`), and `FrameDeferral` wraps a frame showing an `http(s)`
page in a link to it (`webPageLink`). The page loads once scrolling stops, as
before (D-087). Desktop keeps frames working.

**Why:** on an iPhone, a flick over a page taller than its frame scrolled the
page inside it, about 5,400 px, and never the stream. Flicking back only worked
while the page was at its top. The scroll box guard cannot reach a frame's page
(ADR 0008). A PDF (D-083) and a video (D-088) are already previews that a tap
opens.

**Rejected:**

- A preview that does nothing when tapped — it looks like a link.
- A link instead of the frame — loses the preview, which is the point of a map
  or a calendar.
- Leaving the page working — any frame taller than the screen can catch a flick,
  which matters more than D-087's reason, "a page that can work in place".

## D-099 — An iOS problem that lasts one frame is only fixed once a recording shows it (2026-10-05)

**Decision:** three such problems, found by a probe or only predicted, are not
fixed:

- A Base's table draws rows blank for one frame when a note above it is drawn
  mid-glide, because Bases only chooses its visible rows again after the frame
  is drawn. Found by `src/probe.ts` in commit `d9cdb4f`.
- An image loading inside the note at the pane's top may jump for one frame (ADR
  0013's consequences). Never seen, because notes are rendered a screen ahead,
  so their images have usually loaded.
- D-091's stop may set the scroll while a finger is on the screen, during a slow
  drag past the newest note. The tests only use flicks.

**Why:** each lasts one frame, while things are moving. A fix depends on
undocumented Bases or iOS behavior, and only a phone recording can confirm it,
because the tests take their measurements before the re-pin.

**Rejected:**

- Sending `scroll` to each Base near the screen in `repin`'s task — depends on
  undocumented Bases behavior, and every other listener hears it too.
- Measuring notes never measured in a hidden copy while scrolling has stopped —
  about 16 ms per Base, across 1,095 notes in a three-year vault, with no
  `requestIdleCallback` on iOS. Bases and images also size themselves again
  where they are drawn (ADR 0010).

## D-100 — Before 1.0, the plugin needs the latest Obsidian (2026-10-07)

**Decision:** until 1.0, `minAppVersion` is the latest public Obsidian version,
raised at the next version change, and the stream removes what only older
versions need. `1.0.0` is the first public release, and `versions.json` keeps no
`0.x` entry after it (2026-10-09). The `0.x` drafts and tags are deleted
(D-125).

**Why:** nothing is released publicly before 1.0, so no reader runs an older
Obsidian, and a workaround for one is code that never runs. Obsidian offers an
app below `minAppVersion` an older version from `versions.json`, and a `0.x`
entry would point to a draft nobody can download.

**Rejected:**

- Keeping 1.8.7 — keeps rules like D-085's for readers who do not exist.
- Publishing the `0.x` drafts — releases that nobody outside the project ever
  ran.

## D-101 — A scroll change caused by turning the screen is never the reader's (2026-10-07)

**Decision:** once the pane's width changes, `ScrollAnchor` reads again the
scroll position at which the place was read, so whatever moved the place since
then is owed.

**Why:** turning a phone upright makes the pane taller, and near the stream's
end the browser pulls the scroll back. On a phone, the stream had grown 62px by
the time the pulled-back scroll was read, so `clamped()` returned false, and the
873px pull-back was taken for the reader's own scroll. About one turn in three
lost the place.

**Rejected:**

- Showing the shift first, as ADR 0015 does — the browser pulls the scroll back
  before any plugin code runs.
- A spacer at the stream's end — a second thing that must be removed at the
  right moment (ADR 0014).

## D-102 — A refresh reads the place after the anchor has moved its shift into the scroll (2026-10-07)

**Decision:** `NoteStream.refresh()` has `ScrollAnchor` move what it owes into
the scroll position before it reads the reader's place.

**Why:** while something is owed, the stream is shifted, not where the scroll
position says. At the stream's end, a pulled-back scroll kept as a shift
rendered every note above the pane, so `place()` found no note in the pane, and
hiding empty notes there reloaded at the top.

**Rejected:**

- Reading the place through the shift — at the end, the shift leaves nothing in
  the pane to read.

## D-103 — At the stream's end, the anchor only owes what the scroll can take (2026-10-07)

**Decision:** once every note is loaded, `ScrollAnchor` limits what it owes to
how far the scroll can still go down. When the browser pulls the scroll back at
the end, the place moves at once.

**Why:** a shift past the scroll's end shows empty space below the stream until
scrolling stops, and moving the shift into the scroll is pulled back anyway.
Before the end, the next batch fills the space, and the hold keeps the place
(ADR 0015).

**Rejected:**

- Limiting it everywhere — a jump to a note with little below it would lose its
  place.

## D-104 — A task's checkbox is centered on its words (2026-10-07)

**Decision:** the box gets the text's font size, `vertical-align: middle`, and
`top: -0.12em`. Tests keep it within 0.5px of the center at 12–28px in Chromium
on macOS, and within 1px at 16px and 28px on an iPhone.

**Why:** Obsidian moves the box by a fixed 0.2em of its own 13.33px font, and
the box grows with the text. On an iPhone, that left it 1.8px too high at 16px
and 5.3px too high at 28px. Centered, it is within 0.8px. Edit view is off too,
in the other direction.

**Rejected:**

- Matching reading view — copies an error that grows with the text.
- Only `font-size: inherit` — scales Obsidian's move, but does not center the
  box, so desktop is then off by 1.2–1.9px.

## D-105 — Note heights are kept to 1/64 of a pixel (2026-10-07)

**Decision:** `NoteHeights` keeps heights rounded to 1/64px, the unit browsers
lay out in, not to whole pixels.

**Why:** an empty block got a whole-pixel height, and its note was rendered up
to half a pixel different. The anchor owed the difference, and scrolling up by
hand stopped 1px before the top. With exact heights, a note not changed since it
was measured owes nothing. An edited note is estimated (ADR 0017), and a changed
embed owes whatever it changed, either way. Keeping sizes as measured is normal
practice: browsers add up anchoring corrections smaller than a pixel
(web-platform-tests' `device-pixel-adjustment.html`), and TanStack Virtual keeps
`getBoundingClientRect()` sizes without rounding.

**Rejected:**

- Whole pixels (`a5c9f52`) — saves about 26KB of a three-year journal's layout
  memory of about 160KB, against a 5MB store. No reader sees the difference
  either way.
- Allowing a pixel of difference in the tests — keeps the rounding they caught.

## D-106 — A wrapped task's lines start under its first line (2026-10-07)

**Decision:** the checkbox sits outside the line by its width and the gap after
it, so a task's words start at the item's edge on every line.

**Why:** Obsidian puts it 1.5 widths outside the line, which only lines up for a
12px box. The box grows with the text, so the first line starts left of the
others: 3px at 16px, and 10px at 28px on an iPhone, in reading view too.

**Rejected:**

- Matching reading view — copies a gap that grows with the text, the same
  problem as D-104.

## D-107 — On mobile, a kanban Base too wide for its note is drawn as cards (2026-10-07)

**Decision:** a kanban view follows D-033. Measured by the width Bases sets on
its board, it is re-rendered as cards, with its `groupBy` kept, so each column
becomes a group.

**Why:** when clipped (ADR 0008), a phone showed the first of a board's 280px
columns, and none of the others.

**Rejected:**

- Opening the `.base` file on a tap, as for a PDF (D-083) — hides a board that
  cards can show.
- Stacking the columns with CSS — Bases positions them absolutely, as D-033
  found for tables.
- Cards for every kanban, without measuring — a board with one column fits.

## D-108 — When a Base changes its own height, its note re-pins in the same task (2026-10-08)

Superseded in part by D-159: each Base's box now has a fixed height.

**Decision:** a Base's box tells its note, with a synchronous `BASE_RESIZED`
event, when its hold is released, or when a draw that was being measured turns
out to fit. The note then re-pins, and the anchor shifts, in that task (ADR
0013). A Base rendered as written in place of cards, so it can be measured, is
clipped at the cards' height until it is measured.

**Why:** both changes reached the note through a `ResizeObserver` report, which
iOS paints one frame later, so text below a Base in the same note jumped away
and back: 1219px for a table painted again as cards, and 510px each way for a
kanban (D-107).

**Rejected:**

- Pinning every Base's box, as notes are pinned — this would also clip Bases'
  own live growth for a frame, and would be a bigger change to the hold (D-035,
  D-054) than these two cases needed.
- A callback from `NoteBases` to `NoteWindowManager` — connects the renderer to
  the stream, which is created after it. The event needs no reference.

## D-112 — A phone run turns the keyboard's autocorrection and prediction back on (2026-10-09)

**Decision:** the iOS tests end a run by setting both through WebDriverAgent.
Both are on by default. `IOS_KEYBOARD_AUTOCORRECT=off` or
`IOS_KEYBOARD_PREDICTION=off` leaves one off. These can be set on the command
line, or in a gitignored `e2e-tests/ios/.env`, and the command line wins. Tests
still type with both off.

**Why:** WebDriverAgent turns both off each time it starts, on real phones too,
and never turns them back on, so the tester's keyboard stayed changed.

**Rejected:**

- Restoring what the phone had — WebDriverAgent changes it before any session
  can read it.
- Changing how WebDriverAgent starts — a fork of a dependency that installing
  the driver replaces.

## D-113 — Nothing in the stream uses `.clickable-icon` (2026-10-09)

**Decision:** a button in the stream copies how `.clickable-icon` looks, using
the stream's own class instead of Obsidian's.

**Why:** on an iPhone, a flick that started on a `.clickable-icon` never
scrolled. Obsidian's mobile tap handling for the class catches the drag, with no
`preventDefault` or `touch-action` that we could see. The pencil on every title
in the editing experiment (ADR 0018) failed four `e2e-tests/ios/` scrolling
tests.

**Rejected:**

- Undoing what the class does — it is Obsidian's script, which we cannot change.

## D-114 — The settings tab is declared, with each section as a group (2026-10-09)

**Decision:** `getSettingDefinitions()` returns Hide empty notes, then a group
for each section. Obsidian draws each group as a card, hides a fold switch while
its section is off (`visible`), and lists every switch in its settings search.
`setControlValue` saves through `saveSettings()`, which re-renders the streams.

**Why:** the settings search finds them, and Obsidian re-renders the tab itself,
so the tab has no code for rendering, saving or re-rendering.

**Rejected:**

- `SettingGroup` cards, drawn by the tab — the same cards, but missing from the
  settings search, and keeping D-078's drawing again.

## D-115 — Release notes are written by hand when releasing (2026-10-09)

**Decision:** each release's notes are a summary written into the draft before
publishing, from `git log --first-parent` since the last release tag. They say,
in plain words, what a reader notices, and leave out internal work. This starts
with the first public release, 1.0.0.

**Why:** the first-parent log has every change, whether merged or
fast-forwarded. A reader wants to know what changed for them, which needs
judgment that no script has.

**Rejected:**

- A `CHANGELOG.md` — repeats the release notes, and one contributor needs no
  entries for each branch.
- Notes generated from commits (by a script, or GitHub's) — they list commits,
  including tests and docs.

## D-116 — The README recordings are animated WebPs; the phone's is recorded over USB (2026-10-09)

**Decision:** both recordings are animated WebPs encoded by `img2webp`: desktop
is lossless, and the phone's is lossy at quality 80 and 30 frames a second. The
phone's screen is recorded over USB, as QuickTime does
(`scripts/capture-iphone.swift`), 600 px wide, and cut to the scene.

**Why:** WebP keeps the desktop recording's exact pixels in 1.3 MB, against 3.0
MB as an APNG. On the phone, scrolling changes the whole screen every frame:
lossless took 8 MB for the scrolling alone, an APNG 20 MB in total, and lossy
5.3 MB. At ten frames a second, scrolling looks jerky and key bubbles go
missing. Recording over USB draws a clean status bar, the same in every
recording.

Each step of a fade is lossless (`isFade` in `scripts/recording.mjs`). A lossy
frame keeps each 8x8 block that changed by about 4 shades or less, so in a fade
some blocks change and their neighbors don't. The still screen after it then
showed stripes until the page scrolled. Lossless fades cost 1.6 MB.

**Rejected:**

- Quality 90 for the whole phone recording — 2.5 MB more, and the stripes only
  fainter.
- Near-lossless — no stripes, at 11.5 to 15 MB.
- APNG (D-045) — over twice the size on desktop, and four times on the phone.
- WebDriverAgent's screen stream — JPEG frames, with the real clock and battery
  in each recording, and the same size once encoded.
- `sharp` — a Node dependency for what one command does.

## D-117 — A Templater block fills in one line, as its documentation says (2026-10-09)

**Decision:** in the template pattern (ADR 0011), a Templater block matches any
text on its line, like `{{…}}`. `tp.file.cursor()` matches the marker Templater
writes back, or nothing. `-` and `_` trim next to a block, as Templater's
whitespace control does. A block whose output covers several lines
(`tp.file.include`, `tp.web.daily_quote`, `if`/`else`) makes a note that was not
changed show.

**Why:** a block that matched any text across lines swallowed what was written
there: a bullet typed at `tp.file.cursor()` hid the note. A note wrongly shown
is clutter, but a note wrongly hidden is lost writing.

**Rejected:**

- Fingerprints of what Templater wrote, from its `templater:overwrite-file`
  event, kept in plugin data — catches output over several lines, but not notes
  made before the plugin was installed, where hiding matters most. It also
  relies on an undocumented event, and keeps a synced record for each note.
  Think again if users ask (`docs/TODO.md`).

## D-118 — The service counts the stream's notes (2026-10-11)

**Decision:** `DailyNoteService` keeps `streamLength`: how many notes, newest
first, the stream has loaded. `insertSorted` and `removeSorted` change it, and a
rebuild resets it. `NoteStream` keeps no list of its own.

**Why:** `StreamState` copied the list's first notes, and every change to the
list had to be repeated there, or loading in batches skipped and repeated notes
(ADR 0004). Kept in the service next to the list, the count changes with it.

**Rejected:**

- The count in `NoteStream` — each insert and remove would still have to be
  repeated there.

## D-119 — Lookups in the note list stay linear (2026-10-11)

**Decision:** `DailyNoteService.indexOf` goes through the list, and `refresh`
maps every date in order to read one.

**Why:** each runs once for each event, refresh or Back, never once for each
note. Over 1,095 notes, that takes microseconds.

**Rejected:**

- A map from path to index — a second copy of the list's order, which every
  insert and remove must keep in step. That is the kind of copy D-118 removed.

## D-120 — The service reads dates with the format it built the list with (2026-10-11)

**Decision:** `DailyNoteService` keeps the daily notes format of its last build,
and uses it to read, write and add dates. Only `refreshIfSettingsChanged` reads
the settings, each time the settings are saved (D-002). The jump list formats
each choice's label and ISO date once each time it opens.

**Why:** a note made between a format change and the refresh was read with the
new format into a list sorted with the old one. Reading the settings on each
call also cost 1,095 reads each time the jump list opened.

**Rejected:**

- Reading the format once each time the jump list opens — still one read for
  each added note, and still out of step with the list until the refresh.

## D-121 — Fold state is saved in one place, and its old keys are dropped without being read (2026-10-11)

**Decision:** `CollapsibleStateStore` saves every note's sections under
`daily-notes-stream:collapse`. It is read once at load, and notes no longer in
the vault are removed when the layout is ready, as for the layout memory. The
old `collapse:*` and `collapse-idx:*` keys are never read. A device build's
"Forget collapse state" command deletes them together with the rest.

**Why:** with one key for each section, the keys could not be listed, so a note
deleted while the plugin was not listening left its keys forever, without a
prefix, next to other plugins' keys. Every heading, every time a note was
rendered, read and parsed one key.

**Rejected:**

- Moving the old keys over — they cannot be listed, only read path by path, so
  the code to read them would have to stay forever. The plugin was not published
  then, so only test devices have any.

## D-122 — The backlink index rebuilds itself from the cache on each `resolved` event (2026-10-11)

**Decision:** `BacklinkIndex` stays lazy. On its first lookup after a `resolved`
event, it turns all of `resolvedLinks` around. `LinkChanges` keeps its own
comparison for each note.

**Why:** turning it around takes 5 ms at 10,000 notes and 100,000 links on a
2026 Mac, once for each save that a drawn footer is told about. Reading
everything again is right, whatever events Obsidian sent.

**Rejected:**

- One index for both, updated a little at a time — only correct if Obsidian
  fires `resolve` for every note whose links change, including when the notes
  they link to are renamed or deleted. `e2e-tests/linked-mentions.spec.ts`
  checks the delete and rename cases, in case this is tried again.

## D-123 — A new day waits for the stream's next change, or for midnight (2026-10-11)

**Decision:** before each vault event, refresh or settings change it applies,
the stream asks the service whether the day changed since it last checked. If
so, it checks again yesterday's note and any note made in advance for the new
day. One timer for each view also catches up a minute after midnight, once the
reader has stopped scrolling, touching and using the mouse wheel. The reader's
own loads, renders and jumps never start the check.

**Why:** yesterday's note showing until something happens costs the reader
nothing, but a note made in advance for today would stay hidden in a stream
nobody is using. Waiting until the reader is still keeps the pane from moving
under them.

**Rejected:**

- A check every minute — a timer firing all day, for one moment a day.
- Always showing the newest note instead of today's — after a skipped day, an
  untouched note stays shown until the next note is made.

## D-124 — The e2e window stays on screen, transparent (2026-10-12)

**Decision:** the tests show every Obsidian window at opacity 0, ignoring the
mouse, instead of hiding the app, and without the phone layout's vsync options.
Before each test, they lay out the page at the project's size again, from one
session that never disconnects.

**Why:** while hidden, a window whose viewport was set again drew one or two
frames a second once a tab opened, until its worker restarted, which made
whichever test that depends on frames came next time out. On screen, it draws
normally, takes screenshots, and the phone layout scrolls smoothly. When a
session disconnects, its viewport setting goes with it, and the page uses its
300x200 window the next time it lays out, for example when settings open in
their own window.

**Rejected:**

- Drawing without vsync on desktop, as the phone layout does — 4 of 5 full runs
  then failed a menu or settings test.
- Skipping the one desktop test that resizes — it checks real behavior, and the
  slowness lasts beyond it.
- A visible window behind others — the user can still see it, and macOS slows
  down a covered window.

## D-125 — History is rewritten once, before the repo is made public (2026-10-12)

**Decision:** the history only keeps the images at the latest commit of `main`
and `archive/sideways-scroll`, and the `0.x` tags and drafts are deleted. Old
commits show no images.

**Why:** old versions of images were 20 MB of a 29 MB clone. Rewritten commits
need new tags, and no reader ran a `0.x` draft.

**Rejected:**

- One new commit — loses the messages that explain why each change was made (ADR
  0001).
- Making the `0.x` tags again — they would mark releases that nobody outside the
  project ran.

## D-126 — The README's desktop screenshots show the stream's window (2026-10-12, changed 2026-12-20)

**Decision:** each desktop screenshot is the stream's pane, including its tab
bar and header, in a 904 px window, the same as the directory images use, and
960 px tall. It is shown as a window, with rounded corners, a thin edge and a
soft shadow (`scripts/device-frames.mjs`), and so is the desktop recording. Each
one goes from a note's date to the end of what it shows, and below its last
whole line, the page's background is painted. The first screenshot is the stream
itself: one whole note, the line between notes, and the next note's date.

**Why:** the README is there to win readers over. A window looks like Obsidian
at a glance, and a screenshot that starts on a date and shows its feature in
full looks like a daily note, not a piece of one. One height lines the
screenshots up, and 960 px fits the longest, linked mentions. Shown 800 px wide,
the text is at 88% of its size.

**Rejected:**

- Only the note column — looks like a piece, not the app.
- A 1024 px window — at 800 px wide, its text shrinks to 78%.
- 520 px, the top of the column — cut the date off most screenshots, and cut
  lines in half.
- A different height for each screenshot — the screenshots stop lining up.
- A Base as the first screenshot — a reader sees a feature few people use, not
  the stream.

## D-127 — The daily notes settings are read without a library (2026-10-12)

**Decision:** `getDailyNoteSettings(app)` in `src/obsidian-internals.ts` reads
Periodic Notes' daily notes settings while they are on, otherwise the core
plugin's, even while it is off (D-225), and the code that uses them calls it as
a function.

**Why:** `obsidian-daily-notes-interface` was bundled for this one function. It
reached Obsidian through the global `window.app`, had not been maintained since
2021, and its MIT notice was not included anywhere in `main.js`.

**Rejected:** keeping it and adding its notice to `main.js` — it would still be
a dependency for 20 lines, and the only unsupported access outside the internals
file.

## D-128 — The jump list opens on two months, and a query lists a year (2026-10-13)

**Decision:** the jump list shows the newest 62 notes when it opens, and up to
366 matches once a query is typed.

**Why:** over 1,825 notes at phone speed, opening with every date took 313 ms to
the first frame, against 41 ms for 50 notes. On an M5, it was 38 ms against 8. A
typed year can match up to 366 notes, and the old single limit of 50 cut it off
in November.

**Rejected:**

- Every date, when opening and for a query — a third of a second on a phone, and
  more with each year.
- Two calendar months back from today — a journal with few notes would open on
  few notes.

## D-129 — A fixed or empty block's height and the scroll shift are not inherited (2026-10-13)

**Decision:** `styles.css` registers `--daily-note-pinned-height`,
`--daily-note-placeholder-height` and `--daily-notes-scroll-shift` with
`@property`, `inherits: false`.

**Why:** a custom property is inherited by default, so each change restyled
every element under the one it was set on: the whole note at each re-pin, and
the whole stream at each shift. Re-pinning a 10,000-line note took 140 ms on an
M5, and 570 ms with the CPU slowed 4x; not inherited, it takes 2–3 ms. A save of
that note at phone speed froze the page for 4.9 s, and now for 1.8 s. A 200-line
note's save froze it for 55 ms, and now for less than the 50 ms that makes a
task long. A note drawn inside its empty block's height (ADR 0020) drops that
height once it is done; while the property was inherited, that cost one more
restyle of the whole note, about 520 ms at phone speed.

**Rejected:**

- Resetting them on the children, as for `--daily-note-held-height` — just as
  fast (2 ms), but it needs a rule for each property at every level where
  inheriting must stop.

## D-130 — Every saved note is rendered by section, whatever its length (2026-10-13)

**Decision:** there is no length limit. Any note saved while rendered only
re-renders the sections a save changed, from then on (ADR 0019).

**Why:** at phone speed (CPU slowed 4x, `e2e-tests/edit-cost.spec.ts`), a
200-line note's first save by section causes one task of 61–96 ms, against none
when rendered all at once. Each save after that costs nothing, against 35 ms. A
length limit tied who uses this path to an M5's speed, and left the path to the
few readers with long notes, where its problems would only be found late.

**Rejected:**

- From 8,000 characters, where re-rendering the whole note first caused a 50 ms
  task — that number is only true on one machine, and few readers would use the
  path.

## D-131 — Tests are timed on a laptop slowed below every supported iPhone (2026-10-13)

**Decision:** `emulatePhoneCpu` times a fixed piece of work
(`e2e-tests/phone-speed.ts`) on the machine, then slows its CPU until the work
takes 20 ms. That is about 2.3 times as long as an iPhone 16 Pro's 7.6–9.0 ms.
`e2e-tests/ios/phone-speed.spec.ts` checks that a real iPhone is faster.

**Why:** the fixed 4x slowed an M5 to 22–29 ms, and a slower laptop ran slower
still. 20 ms is slower than an iPhone 11 (about 18 ms, half a 16 Pro's
single-core speed on Geekbench 6), the oldest iPhone that runs iOS 26, and close
to the faster mid-range Android phones (about 29 ms estimated for a Galaxy A35).

**Rejected:**

- The fixed 4x, Lighthouse's preset — made for an average desktop, not an M5.
- An A15 iPhone's 13 ms, or 16 ms with some margin — misses the older iPhones
  and every mid-range Android phone.
- A mid-range Android phone's 29 ms — there is no such device here to check the
  number against.

## D-132 — The estimate is never just the tallest note (2026-10-13)

Superseded in part by D-135: a note measured alone no longer sets the estimate.

**Decision:** D-092's height that 90% of notes are below is taken without the
tallest note measured in the layout, unless it is the only one.

**Why:** with fewer than 20 notes measured, `floor(0.9 n)` is the tallest note
or the next one. A 10,000-line note among the first measured gave every note not
yet measured its 235,612px, so a jump past it ended up 1.6 million px down until
scrolling next stopped. With more notes measured, nothing changes.

**Rejected:**

- A limit at a multiple of the median — a number tuned to no real vault, and
  with two notes measured, the median is half the unusual note.
- A limit in pane heights — a vault of long notes would come out too short
  everywhere, the reason D-092 rejected the height that 75% are below.

## D-133 — A frontmatter change only draws the properties again (2026-10-14)

**Decision:** a save that changes a note's frontmatter renders its properties
box again and updates its body in place (ADR 0019). On mobile, a note with a
Base is still rendered all at once.

**Why:** when rendered all at once, a long note lost the elements the anchor
uses to keep the reader's place. On the iPhone, a reader at the end of a
5,000-line note saw 10 blank frames, and the text moved 125 px for good. No
section reads the frontmatter when rendered, but a Base's formulas may, through
`this`.

**Rejected:**

- Keeping the reader's distance from the note's end when rendering the whole
  note — wrong for an edit below the reader, and the blank frames stay.

## D-134 — A drawn note's runs keep their sections (2026-10-14)

**Decision:** once a note is drawn, each run (ADR 0021) keeps the sections it
started with. A save replaces sections inside their run, and only shows the runs
that contain what it removes, and those on either side of what it adds.

**Why:** when runs were grouped again by length on each save, making one section
longer regrouped every run above it, so the save had to show every run first. On
the iPhone, that meant one task of 140–590 ms for each save to a note of
5,000–10,000 lines, wherever the edit was.

**Rejected:**

- Grouping again, then showing each hidden run that the new grouping splits — a
  save that moves the edge of one run still shows every run above it.

## D-135 — A note's estimate is limited by its size, at the highest rate measured (2026-10-14)

**Decision:** a note never measured in the layout gets whichever is smaller:
D-092's height that 90% of notes are below, or its file's size in bytes × the
most pixels per byte of any note measured there. The second is never less than
what a note gets before anything is measured (two pane heights).

**Why:** D-132 still let the first note measured set every estimate. With
heights forgotten, a jump to a 10,000-line note gave each note below it that
note's 234,000px. Scrolling down went faster than drawing through that empty
space, and jumped back as the notes were drawn short. Too tall is not safe below
the reader. The highest rate leans tall, because a Base, which is tall from few
bytes, raises the limit. The minimum stops a note of a few bytes, all title and
frame, from coming out too short.

**Rejected:**

- No estimate until ten notes are measured — with two long notes among them, the
  estimate is long again.
- The median rate — a note with more pixels per byte than the median, as any
  Base has, comes out too short.
- The shortest note measured as the minimum — when the long note is the only one
  measured, it is also the shortest.

## D-136 — A section's fold key includes the heading above it (2026-10-14)

**Decision:** a heading or nested list item gets the key `{heading}/{own key}`,
where `{heading}` is the slug of the nearest heading above it of a higher level
(`h1` over `h2`), or of any level for a list item. A section above every heading
keeps the plain key. Repeated keys are numbered among sections with the same
full key.

**Why:** repeats were numbered across the whole note, so deleting the first
`Errands` passed its saved state to the next one, under another heading. Now
only repeats next to each other shift. The cost: renaming a heading unfolds the
sections folded directly under it, and renaming it back within a day folds them
again (D-027).

**Rejected:**

- The full path of headings — renaming a top heading would unfold every section
  under it.
- Moving saved keys over — the plugin was not published before `1.0.0`, and a
  section saved under a heading just unfolds once.

## D-137 — A note window's flags stay separate, and `FarRuns` belongs to the folding manager (2026-10-14)

Superseded in part by D-230.

**Decision:** `NoteWindow` keeps `component`, `rendering`, `unloadWanted`,
`is-far` and the `leaving` set as separate fields. `CollapsibleManager` creates
`FarRuns`, and the renderer and the window reach it through the renderer.

**Why:** the flags are three separate things that combine: what is drawn,
whether it is out of the layout, and whether unloading is waiting. So a note
being updated in place can be hidden and waiting to be unloaded at the same
time. Passing `FarRuns` down from `StreamView` would add a parameter to two
constructors, only to remove one getter.

**Rejected:**

- One state value for each window — it would have to list every combination of
  the three.
- `StreamView` creating `FarRuns` — longer constructors, for one getter less.

## D-138 — Every drawn note on mobile watches for tables drawn later (2026-10-15)

**Decision:** `stackWideTables` gives each rendered note on mobile its own
MutationObserver, whether or not it has a table.

**Why:** tables arrive after drawing in three ways: Dataview's tables, embeds
loading, and sections a save draws in place (ADR 0019), which nothing else
stacks. A note with no table yet gets one as it is typed.

**Rejected:**

- Only watching notes with a table or a Dataview block — a table typed into
  today's note would scroll sideways.
- One observer for the stream — the same work for each change, saving only a few
  objects.

## D-139 — A far run is watched at both ends (2026-10-15)

**Decision:** `FarRunWatch` watches the first and last element of every shown
run.

**Why:** measured on an iPhone 16 Pro, flicking past a 10,000-line note both
ways, at most 10 ends are watched at once. Watching one end of each run would
save four targets, with no frame time to gain.

**Rejected:**

- Using the next run's first element for a run's end — a run shown while the
  next one stays hidden (after a search step or a save) would have no end
  watched.

## D-140 — A glide stops at the stream's shifted end once every note is loaded (2026-10-15)

**Decision:** once every note is loaded, `ScrollAnchor` stops a scroll two steps
before the stream's end comes into the pane, while the end is shifted higher
than the scroll position puts it. It is the same stop D-091 makes at the top.

**Why:** a shift owed for notes above that grew shows the end too early. On an
iPhone, scrolling to the oldest note showed a blank pane for 1.8 s, until
scrolling stopped.

**Rejected:**

- Stopping while notes are still loading — a batch added below would let the
  glide go on.
- Limiting the shift to the space below on every frame — the reader's text would
  move mid-glide.

## D-141 — Mutation testing runs when asked, and only for what changed (2026-10-15)

**Decision:** `pnpm run test:mutation` runs Stryker on `src/` with workers for
30% of the cores, which use about 40% of the machine, and only runs again the
mutants whose code changed. Its results and report stay in `reports/`, which is
gitignored. It is not a quality gate. Stryker cannot see which file a vitest
test is in, so it misses a change to a test. After one, run again only the
source file it covers, with `--force --mutate <file>`. Only do a full run (a
plain `--force`) after a change to Stryker, vitest or the Stryker config, which
can change every result. Bail is off: with it, mutants that made tests fail at
once were reported as surviving, a different few on each run. A survivor that
the JSON report marks `static` may be wrong: one in `note-window.ts` failed its
test when applied by hand.

**Why:** 100% line coverage says what ran, not what was checked. The first run
left 657 of 5,477 mutants alive (87.9%). A full run takes about 29 minutes on
the 3 workers that 30% of a 10-core Mac gives.

**Rejected:**

- A gate on every task — too slow, and many survivors are mutants that behave
  the same as the real code.
- All cores but one, the default — the laptop gets hot for little gain.
- Half the cores — a worker uses more than one core: 5 workers used 6 of 10
  cores, with the fans at full speed.
- Only the efficiency cores (`taskpolicy -b`) — cool, but the aim is to leave
  cores free, not to choose which ones.
- Committing the results — about 10 MB changed on each run, for one machine and
  no CI. Stryker's own repo downloads them from its dashboard instead.

Changed by D-275: on macOS, under the utility clamp, on 60% of the cores.

## D-142 — The phone tests open the stream again (2026-10-15)

**Decision:** `phone.openStream()` closes the stream and opens it again, at its
top, as a reader would.

**Why:** it used to set the scroll of a stream left open to the top, which
nothing in the app does. The anchor still kept a place from further down, so
over a long newest note, the stream rendered it from its end and ended up about
250,000 px down.

**Rejected:**

- The app's own scroll to the top, the scroll from a tap on the title — notes
  drawn on the way changed what three tests started from.
- A jump to the newest note — it puts the title at the pane's top, 8 px below
  the stream's top, so tests comparing with the top after a title tap would
  differ.

## D-143 — A scroll up that owes growth stops before it runs out of scroll (2026-10-15)

**Decision:** `ScrollAnchor` stops a scroll up two steps before it reaches a
scroll position of zero while the stream is shifted up, and sets the scroll
position to include what it owes, as D-140 does at the end. This does not apply
to a scroll to the top, such as after a tap on the title, which ends there owing
nothing.

**Why:** notes above that grew while scrolling left the stream's top above the
pane at a scroll position of zero. The scroll bounced before the newest note's
top, and a pull on the bounce opened Obsidian's pull-down action, the command
palette, over the stream.

**Rejected:**

- Moving the shift into the scroll once the bounce ends — the bounce, and the
  pull on it, come first.
- Setting what is owed mid-glide, so the glide reaches the top — iOS undoes it
  ([ADR 0013](adr/0013-pin-rendered-note-heights.md)).

## D-144 — The phone tests change Appium to use one console listener (2026-10-15)

**Decision:** setup changes the XCUITest driver's `context.js` so it stops its
console listeners before it starts a new one
(`e2e-tests/ios/console-listener.ts`).

**Why:** the driver adds a listener every time it switches into the web view,
and never removes one. After N switches, each message is logged N times, into a
buffer of 5,000. A full run lost a test's error before the test read it. Tested:
300 switches and 30 lines after an error lost it, and with the change, the error
was caught.

**Rejected:**

- Collecting errors in the page (`error`, `unhandledrejection`, `console.error`)
  — misses what WebKit logs itself, and errors from before a reload sets it up
  again.
- Reading the log after every switch — can still lose messages during one long
  call.
- A new session for each test file — limits the copies for each file, not for
  each test, so a long file can still lose one.

## D-145 — A scroll re-pins the note at the pane's top if its content moved (2026-10-16)

**Decision:** `NoteWindowManager.onScroll` first measures where the content of
the note at the pane's top ends, relative to the note's top, and compares that
with where it ended when the note was pinned. If that moved, the note re-pins
before the anchor reads its place.

**Why:** Bases fills a view in a task of its own, which moves the text below it
inside the pin. When a scroll came before the `ResizeObserver` report, the
anchor read its place in the text that had already moved, so re-pinning later
owed nothing, and the next note dropped by the growth: 603 px in about 1 flick
in 5 (D-108 only covers a Base's own holds).

**Rejected:**

- A `MutationObserver` on each Base — only covers Bases, and misses growth with
  no DOM change.
- Re-pinning every rendered note on each scroll — a forced layout for each note
  on each frame (ADR 0023).
- Notes marked as on screen by the `IntersectionObserver` — it lags behind, so a
  note ending at the pane's top is not yet marked when the scroll arrives.

## D-146 — A glide stopped early is stopped one step further on (2026-10-16)

**Decision:** D-140's and D-143's stops set the scroll position one scroll step
beyond the position the page last heard, plus what is owed.

**Why:** iOS has already drawn one step beyond the scroll position the page
hears. Stopped at the heard position, the text moved back 40–52 px against the
glide in every stop recorded on an iPhone. Stopped one step further, 1 stop in
25 moved back, by 88 px.

**Rejected:**

- Two steps further — no stop moves back, but each moves forward one frame more
  than the glide would have.
- Stopping without setting the scroll, only by freezing it — what is owed is
  moved into the scroll on the next frame, which is a jump of its own.

## D-147 — On desktop, a header button scrolls to the top (2026-10-16)

**Decision:** changes D-037. On desktop, an `arrow-up-to-line` button next to
Search and Jump to date scrolls the stream smoothly to its top. Mobile keeps the
tap on the title, and gets no button.

**Why:** desktop only had the command, and nothing on screen offered it.

**Rejected:**

- The title on desktop too — D-037's reason still holds.
- The button on mobile too — a third icon in a narrow header, for what the title
  already does.
- A floating button over the notes — covers text, and no other view has one.

Changed by D-215: the iPad gets the button, and its title is a label.

## D-148 — CI runs the checks that need no Obsidian, on Linux (2026-10-17)

**Decision:** `.github/workflows/ci.yml` runs formatting, lint, the e2e type
check, the unit tests with coverage, and the build, on `ubuntu-latest`, for
pushes to `main` and for pull requests. e2e, the iPhone tests and the memory
tests are run locally. Changed by D-227: e2e runs in CI too, on Linux.

**Why:** Linux runners are free. The e2e tests start the macOS app through
LaunchServices (`open -g -j`).

**Rejected:**

- e2e on a macOS runner — not on the free tier for a private repo.
- e2e on Linux under Xvfb with Obsidian's AppImage — a second way of starting
  the app to keep working, never checked against the tests' timings.

## D-149 — A mutation run leaves no surviving mutant (2026-10-17)

**Decision:** changes D-141. A surviving mutant gets a test, or, when no test
can tell it apart from the real code, a Stryker directive where it is, with the
reason: `// Stryker disable next-line <mutator>: <why>`. A mutant that only a
real layout shows says so, and names the e2e test that covers it (ADR 0002).
Directives attach to the next node's leading comment, so a `catch` block needs a
`disable` and `restore` pair around its `try`. A mutant that crashes the test
runner counts as caught when the crash comes from the mutant itself, such as a
`TypeError` in the mutated code; any other crash is run again.

**Why:** after a clean run, a new survivor is the only one, so it gets read.

**Rejected:**

- `mutator.excludedMutations` in the config — turns off a mutator everywhere,
  hiding real gaps along with the mutants that behave the same.
- Tests that check things nothing depends on, such as a zoom of 1, or a field's
  first value that is replaced before it is read — they pass the measure, and
  protect nothing.

## D-150 — End-to-end tests are in `e2e-tests/` (2026-10-17)

**Decision:** the Playwright tests move from `e2e/` to `e2e-tests/`.
`tests/repo/compliance.test.ts` checks that every TypeScript folder except
`src/` is under a path the directory's review scanner skips.

**Why:** the scanner skips `e2e-tests/**` and `*.spec.*`, but not `e2e/`, so it
linted the test code as plugin code. That caused the 1.0.0 review's three errors
and most of its warnings
([scanner config](https://github.com/obsidianmd/eslint-plugin/blob/master/docs/configuration.md#community-plugin-scanner-configuration)).

**Rejected:**

- Changing the test code to follow the plugin rules — `fs`, `child_process` and
  `fetch` are what Node test code is for.

## D-151 — Lint fails on a warning (2026-10-17)

**Decision:** `pnpm run lint` runs with `--max-warnings 0`, using the same
`eslint-plugin-obsidianmd` and `typescript-eslint` that the review scanner runs.
Rules that protect the app while it runs (pop-out windows, mobile, the config
folder) are off for `scripts/` and `tests/`, which run in Node.

**Why:** the scanner reports most rules as warnings, and any warning that lint
lets through shows up in the review.

**Rejected:**

- Making each rule an error by name — the list would drift from the scanner's.

## D-152 — Moment's types are written in this repo (2026-10-18)

**Decision:** `src/notes/moment.ts` writes the types of the moment methods the
plugin calls, and is the only file that imports Obsidian's `moment`, which lint
checks. A moment from anywhere else is passed in as its milliseconds. A test
checks that the real moment matches the type.

**Why:** the directory's scorecard lints without moment's types, which
`obsidian.d.ts` imports from its own dependency, so every moment call got a
warning: 91 on 1.0.2, which rated its Review as "Caution". Hiding moment's types
locally shows the same warnings, and with this change there are none.

**Rejected:**

- `@types/moment` — an empty package that depends on `moment`. nldates has it
  and is still flagged.
- Waiting for the scanner to be fixed — the rating stays bad in the meantime.
  Undo this once it is fixed (`docs/TODO.md`).

## D-153 — styles.css avoids what the scorecard flags (2026-10-18)

**Decision:** no `:has`, no custom element selected by its tag name, no
`!important`, and no `display: contents` (D-238). `tests/repo/styles.test.ts`
checks all four.

**Why:** the directory's scorecard warns about each. Every override wins by
being more specific, or, for Bases' sticky summaries, by their inset. The one
inline style it cannot beat is removed from code (D-172).

## D-154 — An amount owed smaller than a layout unit counts as nothing (2026-10-18)

**Decision:** the scroll anchor owes nothing when the amount is less than 1/64
px, WebKit's layout unit (`src/stream/scroll-anchor.ts`).

**Why:** the amount adds up moves of parts of a pixel, which can cancel out to a
tiny remainder such as `2.8e-14`. While that remainder counted as owed, the
stream stayed shifted, and moving the shift into the scroll set the scroll
position, which stops a scroll. `e2e-tests/ios/jump.spec.ts` failed 1 run in 3.

**Rejected:**

- Rounding each move to 1/64 px — makes an error on every move, and the errors
  add up.
- `Number.EPSILON` — a remainder grows with the numbers it comes from.

## D-155 — README.md is not wrapped (2026-10-18)

**Decision:** Prettier writes each README paragraph on one line
(`proseWrap: "never"` in `.prettierrc.json`).

**Why:** Obsidian's community plugin view shows a single newline as a line
break, so a README wrapped at 80 columns broke in the middle of sentences on
narrow screens.

**Rejected:**

- Ending lines with two spaces or `<br>` — Obsidian's renderer is the problem,
  not the kind of break.

## D-156 — Empty notes are shown by default (2026-10-18)

**Decision:** Hide empty notes is off by default (`src/settings.ts`).

**Why:** a new user saw notes disappear with no visible reason, and a missing
day looked like a bug. Hiding them is still one switch away.

**Rejected:**

- On by default, explained in the README — the stream itself gives no hint.

## D-157 — One card per row is a setting (2026-10-19)

**Decision:** **One card per row** (off by default) sets `cardSize: 800`, Bases'
largest size, on the cards that a Base too wide for its note is drawn as
(D-033), so one card fills any row. A view written as cards keeps its own size.
Turning the setting on or off leaves remembered heights out of date until each
note is re-rendered, as turning Show note properties on or off does.

**Why:** on a phone, Bases fits two cards in a row, which cuts each card's
values short.

**Rejected:**

- A card size slider — how many cards fit in a row still depends on the screen.
- Cards per row, from 1 to 3 — needs a size worked out from each width, and
  re-rendering whenever the width changes.
- Resizing cards that the note itself wrote — the note chose that size.
- Including the setting in the layout key — a second set of heights for one
  setting.
- Forgetting every height when the setting changes — most notes have no Base,
  and would lose a correct height.

## D-158 — The iPhone tests run on five years of notes only when asked (2026-10-19)

**Decision:** `IOS_SEED_DAYS` sets the length of the iPhone vault's journal: 21
days unless set, and 1825 for five years. Each test costs the same either way:
the test Bases list one month of the journal (`A_MONTH`), and a trip to the
oldest note starts 21 notes above it (`stream.spec.ts`). The tests wait for
Obsidian's layout and index before the first test.

**Why:** the README says the stream stays fast over years of notes. Desktop
measured that (`pnpm run test:memory`), but the phone did not.

**Rejected:**

- Always five years — each run fills the phone's vault again, about 1,800
  writes.
- Bases that list every file — a note a million pixels tall tests a Base's size,
  not the stream's length. Tracked in `docs/TODO.md`.
- Trips through every note — 11.5 min one way, about 23 min there and back, to
  check what a 21-note trip checks.

## D-159 — A Base is held at a fixed height (2026-10-19)

**Decision:** the box each Base is drawn in has a fixed height: the tallest the
Base has been since it last settled. Anything taller is cut off. When the Base
grows, the box grows to match in the next task, and tells its note, which then
updates its pinned height (ADR 0013). A Base drawn as a table to measure whether
it fits grows the same way once that is decided. A Base in a note far from the
screen (ADR 0023) has no box, so it keeps its hold instead of letting go.

**Why:** Bases adds a table's rows from inside its own ResizeObserver callback.
This happens when a note hidden far off screen (ADR 0023) is shown again after
its Base's data arrived while it was hidden. ResizeObserver had already reported
the note's size in that frame, so the note growing then made WebKit log the
D-095 error. With a box of fixed height, the rows grow inside the box, and the
note only changes size in the next task. The cost: a Base's growth shows one
frame late. A glide can draw a note and carry it out of the layout before Bases
lays out its rows. Letting go there held nothing, so the rows grew the note
inside Bases' callback when it came back (`e2e-tests/ios/bases.spec.ts`).

**Rejected:**

- A `min-height` hold raised from the callback (D-095) — growth inside Bases'
  own callback goes past it.
- Not observing the note's content — the scroll anchor and fitting to the width
  need it.
- Calling Bases' `onResize` ourselves, outside a callback — it is an Obsidian
  internal, and Bases' own observer still fires.

## D-160 — Empty notes only get new heights after the turn has been moved into the scroll (2026-10-19)

**Decision:** while `ScrollAnchor` keeps the place it read before the pane's
width changed (D-057), `NoteWindowManager` waits to give empty notes new heights
(ADR 0014) until the next time scrolling stops. Asking whether the anchor is
keeping a place also reads the width, so a turn that no resize has reported yet
counts.

**Why:** giving new heights ends with moving the shift into the scroll, which
also stops keeping that place. On a phone, new heights due as the phone turned
were set in the first frames of the turn. The anchor then read its place again
on each frame, ended up on a Base emptied to be drawn again, and the reader
ended up 409px below their place in 5 turns out of 60.

**Rejected:**

- Moving the shift into the scroll while still keeping the place read before the
  reflow — changes what every caller of `handOver` gets, to fix one.

## D-161 — The directory's screenshots are images with headlines (2026-10-19, changed 2026-12-20)

**Decision:** each of the plugin directory's images has a headline in Avenir
Next on a warm paper-colored background. The five desktop images show the
stream's tab alone, with the sidebar closed, and the second one shows a light
and a dark phone. The five mobile images show one whole phone each, the last one
in the dark theme. Each phone is drawn as in the README (D-281).

**Why:** a plain window says nothing on its own, and its sidebar took a third of
the image. A headline names the feature the picture shows. The mobile image
slots are 9:16, shorter than a phone's screen, so a plain screenshot was cut off
or had empty bars. The phones come second because the plugin works on a phone as
well as on desktop, which a reader would not expect.

**Rejected:**

- The phones last — a reader browsing the images may stop before them.
- The whole window with the sidebar open — mostly Obsidian's file list, not the
  plugin.
- Plain phone screenshots cut to 9:16 — cuts off the phone's own bars.
- White text on black next to the window — looks like a copy of other listings.
- A serif headline — looked out of place next to Obsidian's interface.

## D-162 — The plugin's name is in title case (2026-10-19)

**Decision:** the plugin is named "Daily Notes Stream" in the manifest, and the
same wherever the interface names the plugin: its tab, and Page preview's
settings. Commands, settings and buttons stay in sentence case.

**Why:** Obsidian's guidelines ask for sentence case in the interface, but
capitalize proper nouns, and a plugin's name is one. The directory's popular
plugins use title case, and Obsidian puts the name in front of each command.

**Rejected:**

- Sentence case everywhere — in the directory, it looks like a description, not
  a name.
- Title case only for the name, and sentence case in the tab — two spellings of
  one name.

## D-163 — The desktop recording is made at 2x and 30 frames a second (2026-10-19)

**Decision:** the desktop recording's frames are 1600 px wide, the window at the
display's 2x scale, and the README shows it 800 px wide. Movement keeps up to 30
frames a second, like the phone's recording (D-116). It is still lossless.

**Why:** at 1x, a Retina screen doubled each pixel, and the text looked soft. At
ten frames a second, scrolling moved in jumps. The file grows from 1.3 MB to 5.6
MB.

**Rejected:**

- Lossy at 2x — not needed at this size, and it gives up the exact pixels that
  D-116 kept lossless for.

## D-164 — A change to the stream that runs for 5 seconds logs an error (2026-10-19)

Changed by D-199: not after the view closes.

**Decision:** every change in the stream's queue, and the drawing of each note,
logs an error in the developer console once it has run for 5 seconds, with its
name, and again when it ends. The messages are in the published build. It is an
error, not a warning, because the lint only allows `console.error`.

**Why:** every change waits for its turn in one queue (ADR 0004). A reader on a
slow Windows laptop came back with Back to a stream that stayed empty until the
tab was opened again, and it did not happen here. A change that never ends
leaves every note undrawn, and logged nothing, while an error is already logged.

**Rejected:**

- A timeout that gives up on the change — the queue's order is what keeps the
  blocks and the note list in step, and skipping ahead breaks that.
- A debug setting for the logging — a reader can only use the published build,
  and logging cannot be turned on after something has already stopped.
- 10 seconds — a reader may give up and open the tab again before then. The
  slowest work the e2e tests allow, the first search, takes 1.5 s, so 5 s leaves
  room for a slow laptop.

## D-165 — The directory descriptions are kept in docs/LISTING.md (2026-10-20)

**Decision:** the plugin directory's short and long descriptions are in
`docs/LISTING.md`, and are copied into the directory by hand. A test checks that
`manifest.json` and `package.json` match the short one, and that both fit the
directory's limits of 200 and 1000 characters.

**Why:** the directory keeps no history. The manifest's description is what
users see in their installed plugins, and Obsidian expects it to match the
directory's.

**Rejected:**

- Only in the directory — no record of earlier wording.
- A copy in the README — readers would see it twice.

## D-166 — Overrides raise development dependencies past security warnings (2026-10-20)

**Decision:** overrides in `pnpm-workspace.yaml` set a minimum version for each
indirect development dependency that has a security warning, where its parent's
version range already allows the fixed version, or where `@appium/support` fixes
the version (`shell-quote`). An entry is removed once its parent requires the
fixed version itself.

**Why:** pnpm keeps an installed version as long as it is in the range, so
`pnpm update --depth Infinity` left most of them as they were. None of them
ships, because the plugin bundles no dependencies.

**Rejected:**

- Deleting the lockfile — resolves every package again, to fix a dozen.
- Forcing `esbuild` 0.28 — outside the range vite 7 asks for, for a low-severity
  warning.
- Forcing `minimatch` 11 on the packages that ask for 9 or 10 (such as
  `eslint-plugin-n` and Stryker) and `glob` 14 on `@appium/support` 7 (it asks
  for 13.0.6) — a major version past what each was tested with. The `minimatch`
  warning is in `escape()`, which nothing on an old `minimatch` calls. The
  `glob` one can only slow our own tests. Both warnings are dismissed instead;
  appium 4 drops `glob`.

## D-167 — Nothing in the stream fades on mobile (2026-10-20)

**Decision:** on mobile, nothing in the stream has a `transition`. What a touch
changes there changes at once: Obsidian still dims a touched link
(`mobile-tap`), and shows a date's daily note button.

**Why:** a fade that starts under the finger can stop iOS from scrolling. On an
iPad, a swipe starting on a link, a date in a Base, its daily note button, or a
link to a day moved the stream 0 px, and about 620 px without the fade. The
fading element gets its own layer, and because the pane is not a stacking
context, WebKit then composites every positioned element after it. Among them is
a callout, which dark themes blend (`mix-blend-mode: lighten`). If that happens
before iOS starts the pan, about 1 ms after the touch, the touch never scrolls.
Reading view does the same with a blended callout after the link. It only seemed
not to, because it renders few sections at once.

**Rejected:**

- No transition on links only — a date's button fades too.
- Opacity 1 on a touched link — removes Obsidian's feedback, and still leaves
  the button.
- Removing `mobile-tap` from Obsidian's touch handler — changes Obsidian, and
  still leaves the button.
- `isolation: isolate` on the pane — stops the chain of composited layers, but a
  swipe still stopped once in 15.
- No blending on callouts — changes how they look, and any other blended element
  would stop a swipe again.

## D-168 — The iOS tests also run on an iPad (2026-10-20)

**Decision:** `pnpm run test:ios` accepts an iPad as well as an iPhone, and
leaves either in the orientation it found it in, instead of upright.

**Why:** iPad bugs, such as a swipe that stops on a Base, need a real iPad to
reproduce, and an iPad is mostly used in landscape. Tests that assume a phone's
size, or that start upright, fail on it, and `docs/TODO.md` tracks them.

**Rejected:**

- Skipping those tests on an iPad — some failures may be real iPad bugs.
- A separate set of iPad tests — the same touches and checks, twice.

## D-169 — `test:ios` uses the iPhone, `test:ipados` the iPad (2026-10-21)

**Decision:** each command uses the device of its type on the cable, so both can
stay plugged in. A test that is only true on a phone asks which one it uses
(`drivesIPad`), and the tests make strokes below an iPad's header, which is
above the stream's pane. This changes D-168, whose assumptions about phones are
now dealt with.

**Why:** using the first device found meant unplugging the other one before
every run.

**Rejected:**

- A separate set of iPadOS tests — the same touches and checks, twice (D-168).
- One command, with the device named by an option — a command for each device is
  what a reader of `package.json` finds.

## D-170 — The follower reads the text on each scroll event, and allows for a scroll's stop (2026-10-21)

**Decision:** `Phone.followReader` also reads the text when the page gets a
scroll event, before the stream reacts to it. A scroll step against the
scrolling, which moves the text on by no more than the scroll's last step, was
set by the stream and is not drift: `ScrollAnchor.stopGlide` sets the scroll one
step further, because iOS has already drawn that step. A test of the tests grows
a note above the reader mid-glide, without a shift, and the follower must report
it. The test of a glide that owes checks that the glide was stopped while owing,
not that it ended within 400 px of the top.

**Why:** iOS keeps scrolling for frames that the page never hears about. Read
once a frame, that step and the stop's change to the scroll came together, and
the follower reported the whole shift owed as drift, while a screen recording
showed the text moving on smoothly. The recording showed the added growth as a
jump, as the follower does. The 400 px limit failed on a 60 Hz iPad, whose steps
are twice as big as an iPhone's.

**Rejected:**

- A screen recording in the test — it must start before Appium connects, so it
  covers the whole run, and its frames are dropped and repeated (D-099).
- A fixed limit on a step — it only fits one device's speed and one vault.

## D-171 — A glide is judged by how it ends, not by a time (2026-10-21)

Changed by D-186: a glide counts as slowed by its speed at the end.

**Decision:** `Phone.glideEnding` lets a flick's scroll run out, and reads every
frame the page drew from when the finger lifts (`e2e-tests/ios/glide.ts`,
D-173). It passes if the glide slowed to less than a tenth of its fastest speed,
as iOS ends a glide, or if it ended at the top, at the stream's end, or at the
stream's stop. A scroll stopped while still fast anywhere else fails. It
replaces `glidesPast`, which checked whether the stream was still moving 500 ms
after the finger lifted.

**Why:** the stream's own stop (D-143) ended the jump test's scroll 390 ms after
the finger lifted on an iPhone, in every run, and 500–1,100 ms after on an iPad,
so how soon depends on the device and the vault. A stall ends a glide while it
is fast, but the stream's stop and iOS do not, wherever they happen.

**Rejected:**

- Taller empty blocks, or a jump with more notes above — ties the test to the
  vault's size.
- A glide that reaches the top — most flicks end in the middle of the stream.

## D-172 — The scroll box guard removes an inline overflow-x at once (2026-10-25)

**Decision:** on mobile, `ScrollBoxGuard` removes an inline `overflow-x` from
each element as soon as it is added or its style changes, outside a Base, and
clips it (`src/stream/scroll-box-guard.ts`). This is the only exception to
D-003: `style.removeProperty("overflow-x")`.

**Why:** Obsidian's reading view sets `overflow-x: auto` inline on a table's
wrapper, which only `!important` can beat, and the scorecard warns about that
(D-153). Its style rule flags setting a style, not removing one. Reading the
inline style does not make the browser recalculate styles, so the box is clipped
before it is painted, even while scrolling, where the check after scrolling
stopped used to leave it scrolling.

**Rejected:**

- Keeping `!important` — a scorecard warning.
- Removing it in the check once scrolling stops — the box scrolls until then,
  and can stop the scroll it appeared in (ADR 0008).

## D-173 — A glide is read frame by frame, so a stall is not a stop (2026-10-25)

**Decision:** `Phone.glideEnding` reads the scroll position on every animation
frame after the finger lifts, not on scroll events, and judges each step by its
speed. A frame over 100 ms late is a stall. A glide whose last move covers a
stall "ended in a stall", which no test fails. The longest stall is noted on the
test.

**Why:** on an iPad, `2026-08-30`'s Bases block the page for 330–410 ms
mid-glide while iOS keeps scrolling. Read by scroll events, that silence
outlasted the 300 ms wait before the shift moves into the scroll, and 6 of 18
such flicks looked cut short. A scroll that does not move over running frames
has stopped.

**Rejected:**

- A longer wait before moving the shift into the scroll — a longer stall would
  still look like a cut.
- Judging by distance — a glide cut short in a long scroll also goes far.

## D-174 — The iPad tests type on iOS's keyboard, even with one attached (2026-10-25)

**Decision:** `search` and `jump` type on iOS's on-screen keyboard, even with a
keyboard attached to the iPad. If it has not appeared within 5 s,
`Phone.raiseKeyboard` presses Right Arrow through XCTest, which types nothing
and brings it up. The README recording skips on an iPad.

**Why:** with a keyboard attached, iOS hides its own, and these tests failed.
One key pressed through XCTest shows it again, until the keyboard is detached
and attached again. iOS does not always say whether a keyboard is attached, so
the key is pressed whenever the on-screen keyboard is missing.

**Rejected:**

- Skipping the tests with a keyboard attached — search and the jump list would
  go untested on such an iPad.
- Typing on the attached keyboard through XCTest — the first key brings up the
  on-screen keyboard anyway.
- Checking where iOS says its keyboard is — iOS places it below the screen only
  the first time an input is focused after the keyboard is attached.

## D-175 — Comments wrap at 80 columns, and lint checks it (2026-10-25)

**Decision:** comment lines are at most 80 columns, counting indentation; code
stays at Prettier's 120. `@stylistic/max-len` checks comments in every
TypeScript and JavaScript file, and is the only rule in `e2e-tests/` and the
root config files. `eslint.config.mts` lists the lines that may be longer.
`tests/repo/comment-width.test.ts` checks `styles.css` and the Swift scripts.

**Why:** Prettier never wraps comments, so comments wrapped by hand drifted to
different widths. Prose reads best at about 65–75 characters a line, and 80
matches the Markdown docs (D-070). The full rules misfire on `e2e-tests/` and
the config files: about 1,960 problems, mostly type rules on untyped
`page.evaluate` code.

**Rejected:**

- 120 columns — long lines of prose are harder to read.
- `prettier-plugin-jsdoc` — rewraps only `/** */` blocks, in its own style.
- All the lint rules on `e2e-tests/` — fixing those problems is a project of its
  own.
- Stylelint for `styles.css` — it dropped its line length rule.

## D-176 — A glide stops three steps ahead, and may still bounce on an iPad (2026-10-26)

**Decision:** changes D-091, D-140 and D-143. Each stop fires when the stream's
top or end, or a scroll position of zero, is within three steps the size of the
last one (`STEPS_AHEAD`), not two. D-146's step further is still one step. On an
iPad, about 1 glide in 30 still bounces at the top while owing, so the phone
test only checks that the text never jumps.

**Why:** on an iPad, scroll events come unevenly: one brings one frame's move
(about 50 px), the next three or four frames' (170–340 px). With two steps, the
test failed 5 of 98 runs; with three, 2 of 60. A glide stopped a step sooner
still owes thousands of pixels above, so the reader hardly sees it. A bounce
needs notes above far shorter than their heights, which saved heights (ADR 0010)
and a tall estimate (D-092) make rare.

**Rejected:**

- The largest step of the last 150 ms — passed 60 of 60 runs, but needs a list
  of timed steps and rules for a turn. Try it if a bounce opens the pull-down
  action in real use.
- The glide's speed times the longest gap between events — event times are when
  the page ran, not when iOS moved.

## D-177 — Nothing owed, the stream has no transform (2026-10-26)

Superseded in part by D-178: tag pills stopped the glides, not the transform.

**Decision:** `ScrollAnchor` only puts the stream's shift on it while something
is owed. When a move adds up to less than a layout unit, which counts as nothing
owed, the stream is drawn without the transform (`is-scroll-shifted`).

**Why:** a note above that grew by a fraction of a pixel mid-glide gave the
stream `translateY(0px)`. During a burst of stopped flicks on an iPad (see the
TODO), 8 of 10 flicks over a framed web page stopped dead 150–250 ms after it
appeared; just after, without it, 1 of 10 did. Outside a burst, 0 of 30 stopped
with or without it, so it may not be what stops them. A transform that moves
nothing has no use either way.

## D-178 — The stylesheet clips the properties panel on mobile (2026-10-26)

**Decision:** on mobile, `styles.css` clips the properties panel's rows, values,
tag lists and tag pills (`overflow: clip`), in place of Obsidian's
`overflow: hidden`.

**Why:** a tag pill's text is 16 px tall in a 14 px pill, so the pill is a
scroll container that overflows (ADR 0008). The scroll box guard clips such
boxes only once scrolling stops, so a note rendered mid-glide brought them on
screen. In a burst on an iPad, 26 of 30 flicks after a jump stopped 1–4 frames
after a note with tags rendered; clipped, 1 of 30. Outside a burst, the pills
stop nothing.

On 2026-10-27, 22 flicks after a jump on the iPad, in the conditions that cut
before, all glided on, and no pill overflowed during a glide. No burst came, so
a burst is still untested.

**Rejected:**

- Clipping every element in the panel — it would also clip what overflows
  without a scroll container today, such as a focus ring.
- Running the guard on every new note mid-glide — reading computed styles then
  makes the browser recalculate the whole page's styles.

## D-179 — A search marks a match only where nothing covers it (2026-10-27)

**Decision:** a match counts as on screen (D-022) only if the element at the top
and bottom of its line, from `elementFromPoint`, is inside the pane, and both
are inside the visual viewport.

**Why:** opening the bar searches its kept query again at once. On an iPhone,
the navbar still floats over the pane then, so a match under it was marked, and
Enter moved past it. Measured on 2026-10-27: Obsidian then removes the navbar
for the keyboard, and on both an iPhone and an iPad it shrinks the pane above
the keyboard, so typing alone met neither. The visual viewport covers a device
where the keyboard does not shrink the pane.

**Rejected:**

- Subtracting the header and navbar by their class names — it misses anything
  else that floats over the pane, and breaks when Obsidian renames them.

## D-180 — A search step or jump tells the scroll anchor where it placed the scroll (2026-10-27)

**Decision:** every scroll the stream sets goes through the scroll anchor's
`moveScroll`. It moves what the anchor owes into the scroll, sets the scroll,
then reads its place there. Placing clears the shift, so a scroll measured on a
shifted stream lost what was owed: a jump to a note with short notes above it
landed 5,447 px above the note. Back and an iPad test set the scroll themselves
and missed the first step: a unit test shows Back landing off by what was owed,
and the iPad test placed its note 5,147 px off in 1 run of 7 (2026-11-30).

**Why:** the anchor kept the place it read before the step, in the note the
reader left. Once that note was far enough to be hidden (ADR 0023), its place
measured 0, and the anchor shifted the stream by thousands of pixels. That
pushed the match's note past the hiding distance too, so the step centered on a
match with no position. On an iPhone, stepping down through the Demo vault's
notes missed 2 of 20 steps, on later passes; with the fix, 40 of 40 landed.

Unit tests cover it, not a device test. It needs the scroll event to come after
the hide, and nothing to resize in between: a resize makes the anchor read its
place again first. Showing a hidden target is such a resize, so the target must
be under 4 pane heights away while the note left is over 4. Only a jump of about
4 pane heights does that, which depends on each device's exact heights.

**Rejected:**

- Ignoring a hidden element in the anchor's place — it would still keep a place
  the reader has left.
- Each caller handing over before it scrolls, then calling `placed()` — Back and
  a test forgot the first.

## D-181 — A search step holds its match in place from the first scroll (2026-10-27)

**Decision:** `NoteStream.center` starts `keepInPlace` before `scrollIntoPlace`,
and starts it again once the scroll has settled.

**Why:** a note hidden far away (ADR 0023) is shown again for a step, and its
Base lays out its rows again a frame later. It grew above the match while the
step was still scrolling, and nothing held the match, so for 1–7 frames the
match sat 170–180 px lower, under the Base. Seen in a recording on the iPhone.
`e2e-tests/ios/search.spec.ts` steps to such a note: on an iPad it failed 3 of 3
runs before the fix, and passed 3 of 3 after. Starting again after the scroll
keeps the full `SETTLE_MS` after landing.

**Rejected:**

- Waiting for the Bases again after showing the note — Bases gives no signal
  that it has laid out its rows again.

## D-182 — Search matches the text as shown, across links and formatting (2026-10-27)

**Decision:** a note matches if its Markdown holds the query either as written
or as shown: links replaced by their alias or name, and emphasis, highlight,
strikethrough and code without their marks. An underscore inside a word stays.
Highlights match across the inline elements of one paragraph, list item, cell or
heading, but not across an embed or linked mentions.

**Why:** Obsidian's reading view finds "project atlas research" in
`[[Project Atlas]] research`; ours said "No results". Keeping the match as
written means no query finds fewer notes than before. On the five-year vault at
phone speed, a query after the first went from 3–4 ms to 8–9 ms; the first is
unchanged.

**Rejected:**

- Matching only the shown text — a query with Markdown in it, such as
  `[[Project`, would stop matching.
- A cache of each note's shown text — at 9 ms there is nothing to save (D-067).
- Allowing Markdown between any two letters of the query — it matches a link's
  hidden target, and not a Markdown link's text followed by more words.

## D-183 — The test copies of Obsidian run without window animations (2026-10-27)

**Decision:** Obsidian is launched with
`-NSAutomaticWindowAnimationsEnabled NO`, which turns off macOS's window
animations in that copy only.

**Why:** macOS reports a window's size part way through its animation. The
harness tests read the test window at 271 × 181 instead of 300 × 200, and the
settings window at 811 × 631. Sampled for a second after startup, 8 of 16 runs
caught a window part way; with the setting, none of 16 did.

Later: the first full run after a mutation run read 271 × 181 in 3 of 3 tries,
for all of 15 s, while Electron reported 300 × 200. So macOS's window list can
stay wrong, for a reason not found, and the size check asks Electron.

**Rejected:**

- Waiting for the animation to end — macOS gives other processes no signal.
- Retrying the checks for a few seconds — it hides the cause, and every check
  that measures a window would need it. It also would not have helped: see
  above.
- Turning the animations off for the whole system — it changes the user's Mac.

## D-185 — Work that waits for the pane to be still shares one clock (2026-10-28)

**Decision:** `StillClock` notes when the pane last scrolled or resized.
Re-reserving, loading frames' pages and checking for scroll boxes ask it to run
once the pane has been still for `SCROLL_IDLE_MS`. Asked for when the pane is
still already, the work runs in the next task. Unloading and `ScrollAnchor` keep
their own debounces, and a reservation the anchor's turn holds back waits a
whole `SCROLL_IDLE_MS` again.

**Why:** each debounce waited its own 300 ms from when it was asked. A note that
settled at rest asked for a reservation, which came 300 ms later, so its empty
notes changed height about 600 ms after the scroll stopped. The tests' `rest()`
waited out each such chain.

**Rejected:**

- Unloading on the clock — a jump draws its note far away, then scrolls to it.
  The pane is still in between, so the note was unloaded before the jump landed.
- One clock for the anchor too — a re-render after a turn must restart its wait
  (D-160), and a scroll does not cause it.
- A resize that does not restart the wait — dragging a split would plan every
  note's height on each resize event.
- Running the reflow retry on the clock — at rest, it would ask again in each
  task until the anchor settles.

## D-186 — A glide counts as slowed by its speed at the end, not a share of its fastest (2026-10-28)

**Decision:** changes D-171. `glideEnding` calls a glide "slowed" if its last
move is under 0.2 px/ms (`SLOWED_PX_PER_MS`), however fast it started, timed
from the move before it, not the frame before. Faster than that, away from an
edge and not in a stall, it was cut short.

**Why:** iOS slows every glide to about a pixel a frame before ending it. Of 318
glides recorded on 2026-10-28 on an iPhone and an iPad, each that lasted 3 s or
more ended under 0.2 px/ms (0.01–0.11), and each that ended sooner at 0.43 px/ms
or faster. A tenth of the fastest speed let 8 of those cuts pass as slowed: fast
flicks over Base tables stopped at 1.1–2 px/ms, about 1 s into a 3.4 s glide.
Timed from the frame before, an iPhone's last pixel, on a frame 2 ms after
another, read as 0.5 px/ms.

**Rejected:**

- A smaller share of the fastest speed — still depends on how hard the flick
  was, and fails a slow flick that ends naturally.
- The glide's length — a flick into the top or the stream's end is short too.

## D-187 — The scroll anchor holds what is below a gap at the pane's top (2026-10-28)

**Decision:** where the pane's top falls in a gap, `ScrollAnchor` holds what
starts below it: the next part of a note, as between its properties and its
content, or what follows a note's content, below its last Base. It still holds
the pane's top, and a Base there by the fraction scrolled through it (D-056).
Text on screen below what it holds may move down. The phone tests' reader can
follow the pane's top, counts text pushed down by a Base growing on screen above
it as no drift, and only follows text its note shows: a pinned note clips what
grew past its height (ADR 0013).

**Why:** in a gap, the anchor held the note or its content, whose top does not
move when a Base inside fills in. The text below dropped 180 or 898 px in 4 of
45 runs of the iPad's `jump.spec.ts` "hands over what it owes".

**Rejected:**

- Holding the pane's middle — a note's seven Bases filling in on screen were
  owed 15,000 px mid-glide. iOS cut the glide in 5 of 5 flicks, and the Bases
  were pushed off screen unseen.
- Holding what follows a Base that ends above the pane's middle — the Base's new
  rows moved off screen, and the next Base's growth still moved the text.

## D-188 — A glide test fails on what the stream did, not on how the glide ended (2026-10-30)

**Decision:** `phone.glide` returns the glide's faults (`glideFaults` in
`e2e-tests/ios/glide.ts`), and the device tests fail on those alone:

- a write to the pane's scroll position, or a freeze of the pane
  (`is-scroll-frozen`), during the stroke or sooner after the scroll last moved
  than the stream waits before its own writes (`SCROLL_IDLE_MS`), unless the
  stream owed a shift then (D-090, D-091, D-143);
- a box that could scroll (ADR 0008), now watched in every glide.

How the glide ended and its longest frame are noted on the test, and do not fail
it.

**Why:** how far iOS carries a glide depends on the device: the same test cut
15% of its glides one hour and 2% a few hours later. What the stream does to the
scroll does not, so these tests pass or fail the same on any device.

**Rejected:**

- A Safari page as the control — it ran without the change log and Web Inspector
  that Obsidian's page had, so it was not a fair control.
- The same lane in Obsidian's reading view as the control — fairer, but twice
  the flicks, and the verdict would still change with the device.
- A frame later than a limit as a fault — how late depends on the device.
- `scrollend` as the glide's end — iOS fires none for many glides, and none for
  a glide stopped by a freeze.

## D-189 — Every glide test starts from one place, in a lane of plain days (2026-10-30)

**Decision:** the device tests' glides start in a lane of 21 plain days below
the oldest note (`LANE_SLOT` in `e2e-tests/ios/vault.ts`). A test writes what it
flicks over, such as a Base, into the lane's middle day. Before each flick,
`phone.startInLane` forgets stored note heights, opens the stream again and
jumps straight to that day. Each side of the lane is longer than a glide and the
notes rendered ahead of it, and a glide test fails if a note outside the lane
draws, or the glide reaches the stream's edge (`leftLane`).

**Why:** each glide test started somewhere else, reached it by scrolling a
screen at a time, and glided past different notes, so what was loaded, rendered
and measured differed. The same tests cut or stalled 3–17% of their glides; in
the lane, 1 of 135.

**Rejected:**

- Starting each test where its subject is seeded — what is near it varies, and
  rendering starts 1.5 screens ahead (`RENDER_VIEWPORTS`).
- Keeping stored heights — they depend on what earlier runs measured.

## D-190 — Each trip through the stream covers only what its test checks (2026-10-30)

**Decision:** no device test flicks the whole stream. The test of the stream's
end starts 15 notes above it, inside the lane. The test of re-pinning flicks
from the top past `EMBEDS_NOTE` and back. The lane (D-189) shrinks to 10 days
each side, about 14,400 px on an iPad.

**Why:** a test that crosses less fails for fewer reasons, and runs faster.
Glides in the lane travel at most about 10,700 px, plus about 1,800 px rendered
ahead.

**Rejected:**

- Jumping over the lane during full trips — it saved time, but added code to
  keep a trip that nothing needs.
- A shorter lane alone — both trips still took about 90 s.
- Moving the lane above the journal's oldest days — `EMBEDS_NOTE` would have to
  move below it, and the tests that scroll to that note would cross the lane.

## D-191 — Glide tests also render embeds in the glide's path (2026-10-30)

**Decision:** `stream.spec.ts` also writes what a glide meets into a lane day
further along, and fails unless that day was drawn during the glide. A regular
test does it with the mixed stallers. Setting `GLIDE_SWEEP` runs one kind at a
time, with plain text as the control. The lane stays plain apart from the day a
test fills, and each test restores it (D-189). `daysAhead` picks the day from
the pane's and a note's heights: the nearest that starts rendering only after a
screen of scrolling.

**Why:** the slot holds an embed under the finger as a glide starts, and every
note the glide reached was plain, so nothing rendered an embed mid-glide.

**Known risk:** on an iPad, the second day first drew only 50–104 ms after the
lift (72 glides, plain text), and all 72 glides with embeds there passed. If a
test ever fails with `flick N drew <day>` because the day finished drawing
before the lift, raise the one screen of scrolling in `daysAhead`. It is not a
bug in the stream.

**Rejected:**

- Embeds left in the lane's days — every glide would meet different notes, which
  is the variation D-189 removed.
- A fixed number of days — three was drawn on an iPad and missed on an iPhone.
- Sweeping in every run — 22 tests of three flicks each, for a question asked
  only when a glide misbehaves.

## D-192 — A glide stopped before its scroll runs out carries on from its speed (2026-10-30)

**Decision:** changes D-143. After that stop, `GlideCarry` writes the scroll
each frame, from 90% of the glide's speed over the last 100 ms, at iOS's
friction. If that would pass the top, it slows just enough to land there. One
step makes up at most 33 ms. What notes above owe moves into the scroll each
frame. A finger, a tap on the title or a scroll set for the layout ends it.
`ScrollAnchor` observes what a Base drew one frame after a resize report.

**Why:** on an iPad with estimates of 100 px, the stop came with 5,673–6,810 px
owed, so a hard flick ended far from the newest note. Once iOS is stopped, it
leaves writes to the scroll alone. At full speed the stop showed as a stall. At
75% it looked smooth on the iPad, and 90% keeps more of the distance. A step for
a whole slow frame moved the text over 1,000 px at once. Bases swaps its
placeholder at the same depth, so observing the new element during a report
logged a loop error in 4 of 24 runs. It was delivered a frame later anyway.

**Known limit:** the carry runs on the main thread, so rendering can delay its
frames, which an iOS glide does not feel. A gentle flick still ends short of the
top, as iOS would have.

**Rejected:**

- Stopping on the stream's top when within `STEPS_AHEAD` steps while owing — the
  debt was about 20 steps, so it would never fire.
- 50% or 75% of the speed — travel less than 90%.
- Lowering the friction so a slower start travels as far — it would not match
  the rest of iOS's scrolling.
- Holding back renders during the handover — the text stays still for 13–38 ms
  already, about 1–2 frames, and the stop needs one.

## D-193 — A device run sets its orientation (2026-10-30)

**Decision:** a run tests an iPad in landscape, then repeats the tests tagged
`@portrait` in portrait: those that depend on the pane's height. An iPhone runs
in portrait. `IOS_ORIENTATION` runs every test in the one it names. The run
turns the device back at the end. Each test notes the device and its screen's
size in the report (`screen`).

**Why:** a run stayed as the device was left, so results changed with where it
last was, and the report could not say which. Landscape is how an iPad is mostly
used, and portrait lays it out more like an iPhone. The tag adds about 3 min to
an iPad run of about 12.

**Rejected:**

- Failing the run if the device is turned the wrong way — it stops a run for
  something the run can fix.
- Every test in both orientations on an iPad — it doubles a run, to over 20 min.

## D-194 — A Base too wide in one note is drawn as cards in every note (2026-10-30)

**Decision:** "too wide" is shared by every note holding the same Base at the
same layout: the same Markdown and definition. Only the first note draws a table
to find out. The entry belongs to the note that recorded it. If that note is
deleted, the next note measures again.

**Why:** a template repeats a Base in every daily note, so each new note drew a
table only to replace it. With short headers and long values, on a slowed CPU,
each note after the first went from 149 to 82 ms until its cards showed, the
median of three runs.

**Accepted:** a note with shorter values gets cards where its own table would
have fit, which matters most for a Base filtered by `this`. Cards also stay
after the values that made the Base too wide are gone, as they did for one note.

**Rejected:**

- A hidden Bases view that measures the query's values — the query still runs,
  and it misses the padding of pills and links.
- Sharing only Bases that do not use `this` — those are what a template repeats
  most, so most of the gain goes.

## D-195 — Layout memory holds 600,000 characters at most (2026-10-30)

**Decision:** before each save, while what would be saved is over the limit,
`LayoutMemory` forgets the layout used longest ago. In its last layout, it
forgets the tenth of notes changed longest ago, with their Bases. They are
estimated, and measured again when drawn.

**Why:** all of a device's vaults and plugins share localStorage, and a full
store refuses their saves too. Measured by filling it (2026-10-30): about 5.24
million characters on an iPad, and 52.4 million in desktop Obsidian, so this is
about 11% of an iPad's. It counts characters, not bytes. Obsidian's
`saveLocalStorage` catches a refused save's error, on both, so nothing reports a
full store. The limit holds about 7,600 notes in one layout, or about 3,000 in
all four. Its size is counted by adding up path lengths, which takes about 0.01
ms at this size, at most once a second.

**Rejected:**

- A limit on the number of Bases — it failed before (D-035), and heights take
  most of the space.
- Whole-pixel heights — saves about 16%, and brings back a stop 1 px before the
  top (D-105).
- Forgetting the oldest notes by date — `LayoutMemory` only knows paths, and a
  note's change time is close to its date.
- Forgetting one note at a time — every later save would have to shrink again.
- Measuring with `JSON.stringify` — exact, but 35 times slower, about 0.4 ms for
  a string that is thrown away. Obsidian builds it again to save it.

## D-196 — Each e2e worker slot keeps one Obsidian window for the whole run (2026-10-30)

**Decision:** a window belongs to a Playwright `parallelIndex`, not a worker.
The first worker on a slot opens it, and later workers on that slot connect to
it. A project change switches its layout with `emulateMobile`. Global teardown
closes the windows. After a failed test, the window is closed and the next
worker opens a new one.

**Why:** Playwright starts new workers for each project and each set of worker
fixtures, so a passing run opened 16 windows: four each for desktop and mobile,
and four more each for WebKit's fixture. Four is enough.

**Rejected:** opening the windows in global setup — a run of one test would open
four. One window per slot and project — it still opens eight.

## D-197 — The anchor holds the text in a held note the reader scrolled into (2026-10-31)

**Decision:** the place stops at a held note only until the reader scrolls, that
is, after the stream sets the scroll (`ScrollAnchor.placed`). After that, it
goes down to the element at the pane's top, as in any other note. When a Base in
a note says it set a height, the anchor is told in that task, even if the note's
held height stayed the same.

**Why:** the element at the pane's top is what must stay still (D-053). A note
held at its remembered height keeps its height as its Bases fill in, so the
anchor held the note's top while the text at the pane's top moved by what each
Base grew: 36-240 px, in hard flicks on an iPad, and visible in a recording. In
6 filmed runs, the anchor was on a held note in 13 of the 23 frames that
drifted; after this change, in 0 of 10. In what still drifts, the anchor mostly
holds a Base, and what is below that Base has to move.

**Rejected:**

- Holding a new Base at a fixed starting height — the text moved as far.
- Remembering each Base's height — more saved data, and a Base can have
  different rows in different notes.
- Going down into a held note after Back as well — its text is not yet where
  Back measured the place (D-053).

## D-198 — A glide stopped before the stream's top carries on to it (2026-10-31)

**Decision:** changes D-091. The stop at the stream's top sets the scroll a step
on from where it was reported, removes the shift, and carries on with
`GlideCarry` (D-192), which lands on the top. A scroll under a finger or on its
way to the top still goes straight there: a carry would fight the finger, and
may end short of the top.

**Why:** `STEPS_AHEAD` is measured in steps, so at 200-380 px a step the stop
came 600-830 px from the top, and setting the scroll to 0 moved the text that
far in one frame on an iPad, even for 12 px owed. In 12 flick runs the stop
fired twice, moving 833 and 698 px to the top. In 26 runs with the carry it
fired 3 times and never went straight to the top: its largest move in a frame
was 474 px, as large as an ordinary step of these flicks, then it slowed to the
top in about 15 frames. A recording showed no jump and no empty space above the
note.

**Rejected:**

- Fewer steps ahead — still a jump of hundreds of pixels, and iOS's uneven
  events overshot into empty space at two steps (D-176).
- Stopping only for a large shift — a small one still shows that much empty
  space.

## D-199 — A view's timers end with it (2026-10-31)

**Decision:** a view's code starts timers and debouncers only on its
`ViewTimers`, a child component that cancels them as the view unloads. Lint
forbids `setTimeout`, `setInterval` and Obsidian's `debounce` in `src/stream`
and `src/ui`. A note's own timers, in `src/render`, end with its component.
Memory shared by all views (`layout-memory.ts`) has no view to end with.
`detach()` still cancels what must stop for a rebuild, which is not a close.

**Why:** a view closed while `2026-08-30.md` drew left Obsidian's
`MarkdownRenderer.render` unfinished for at least 90 s, in 2 of 2 tries on an
iPad. It then logged a stall, though a new view has its own queue and draws
normally. Device tests failed on that error when `openStream` closed a view
mid-draw.

A hand-kept list in `NoteStream.close()` missed these timers, and also a typed
search, which then ran on the closed view.

**Rejected:**

- Cancelling the render — Obsidian's API has no way to.
- Checking for a closed view when the timer fires — the timer outlives the view.
- A longer stall time — it still fires for a render that never ends.
- `this.register` for each timer — entries cannot be removed, so they would pile
  up until the view closes.
- `FinalizationRegistry` — it runs at an unknown time, or never.
- Frame waits on `ViewTimers` — they run once and check that they are still
  needed.

## D-200 — In a glide, a note drawn off screen grows as it fills in (2026-10-31)

**Decision:** after the reader moved the pane, with a finger, a trackpad, a
mouse or a key, a note drawn off screen, or with only its tail on screen, has no
height hold. It starts at the height of what is drawn, and grows as its Bases
and embeds fill in:

- Above the screen, the scroll anchor cancels that, so it grows upward.
- With its tail on screen, most of it above the pane, the anchor keeps what
  follows it still as it is drawn, then the text at the pane's top, so it also
  grows upward.
- Below the screen, it grows downward.

These are still held at the height they measured:

- any other note on screen as it is drawn. With its start on screen, what is
  below it would jump away and back, and growing upward would move its start off
  screen. Covering the pane, keeping its end still would move it off screen.
- any note drawn when the reader has not moved the pane since the stream set the
  scroll, since Back and a jump are measured against the full height. Without a
  hold, Back came back to the wrong note. The stream says which scrolls are its
  own (`placed`, `streamScrolled`), and a test's script scroll counts as the
  reader's.
- a note drawn again in place, which empties first

`followReader` hears the anchor's own handovers (`settle`, `stopGlide`), since a
note can grow before the next read, and a size change above can take the shift
to 0 with nothing written to the scroll.

**Why:** a hold keeps the next note in place while the text inside the note
moves. Holding the text at the pane's top (D-197) then moved the next note up,
by 60-300 px mid-glide, in 9 of 12 runs of `jump.spec.ts` on an iPad in
portrait. It applies to anything that grows, not only Bases.

**Known limit:** a setting changed within about 300 ms of a glide, with a note
still growing upward, can come back up to the note's growth away (964 px in
`empty-notes.spec.ts`, with a script scrolling). A reader cannot open a setting
that fast.

**Rejected:**

- A spacer below the note's last Base, sized from the saved height — a blank in
  the middle of the screen, chosen against on screenshots. It did not help with
  the pane's top between two Bases, or with what is not a Base.
- Remembering each Base's height (D-197) — more saved data.
- Holding every note on screen as it is drawn — a glide often draws one crossing
  the pane's top, and the next note moved up by 300 px in 3 of 12 runs.
- Only a finger's scroll counting as the reader's — the next note still jumped
  under a trackpad or mouse, which send no touch.
- Following only the text at the pane's top in the test — it hid the next note
  moving, and misread text that had just reached the top.

## D-201 — Waiting notes draw in the order the reader needs them (2026-11-01)

**Decision:** each turn in the queue draws the waiting note the reader needs
next (`nextToDraw`): those on screen from the top down, then those the scroll is
heading for, then those it has passed, each nearest first. Once the pane has
been still for `SCROLL_IDLE_MS`, distance alone decides. This covers which note
starts next, short or long. Between a long note's slices, ADR 0020 still
decides.

**Why:** the queue drew notes in the order they came into range. On an iPad in
portrait, four-stroke flicks through 30 notes with three Bases, a PDF and
Mermaid each, with heights forgotten, left a note blank for 1,110–1,258 ms, up
to the whole screen, with 3 notes off screen drawn ahead of notes on screen. Now
none are, and the longest blank is 867–1,002 ms. A note that started before it
came on screen cannot give way, so up to 510 ms of that is still spent off
screen. Light notes never waited at this speed, in 12 runs on five years of
notes. Most of what is left is PDFs: without one in each note, the longest blank
is 193–274 ms.

**Rejected:**

- Only notes on screen going first, in queue order otherwise — a note about to
  come on screen would wait behind ones already passed.
- A queue per priority — vault events share the queue (ADR 0004), and each turn
  picking a note keeps their order.
- Reading `onScreen` to rank notes — it reports a frame late, and a glide can
  move hundreds of pixels in a frame.

## D-202 — A note does not wait for its PDF to load (2026-11-01)

Superseded in part by D-238: a PDF inside a line of text is drawn apart too.

**Decision:** a PDF on a line of its own is taken out of the note's Markdown,
leaving a slot, and drawn there separately (`pdf-embeds.ts`). The note's draw
waits only until the PDF's box is in place. On mobile, the box has the shape of
a Letter page until the PDF's own height replaces it. A PDF inside a line of
text is still drawn with its note.

**Why:** `MarkdownRenderer.render` finishes only once the PDF has loaded, about
400 ms for a 1 KB file on an iPad, with the note's text ready after 2 ms. The
note stayed hidden and the queue waited, with frames still short. In four-stroke
flicks through 30 notes with three Bases, a PDF and Mermaid each, on an iPad in
portrait, the longest blank note fell from 800–928 ms to 0 ms. A reader now sees
the text, and an empty box for up to about 800 ms, which `main` showed for up to
1,564 ms when heights were forgotten, and not at all when they were remembered.
Obsidian's 800 px box grew to 903 px on load, moving the text below by 103 px; a
page's shape leaves 3 px. An A4 page will still grow by about 84 px.

**Rejected:**

- Not waiting for `MarkdownRenderer.render` at all, for every note — math and
  Mermaid also wait in it, but what follows it (links, Bases, wide tables) needs
  its result, so a note would show half finished.
- Drawing each embed after the note's text — PDFs are nearly all of the wait.
  Three Bases take 23 ms to render.

## D-203 — The anchor keeps a tail on screen before its note changes layout (2026-11-01)

**Decision:** `settleHeight` runs before a note drawn from its end is laid out
from its start. So the anchor reads what follows the note (`keepWhatFollows`)
before the note's text moves.

**Why:** the text moves up by what the note's height is short of its old one.
Read after that, the anchor held that text, and what follows moved. Then the
anchor held what follows there, so the text moved by the same amount as the note
shrank. All of what was on screen ended up moved. In four-stroke flicks up the
stream, through notes of about 9,500 px with three Bases, a PDF and Mermaid, on
an iPad in portrait, the tail and the next note moved 180-357 px in 4 of 8 runs.
Now 1 of 8 moved more than 100 px, by 128 px, with the text held. The text and
the tail are in one element, so they stay still together as the note lands. A
Base filling in on screen still moves what is below it, as it must.

**Rejected:**

- Holding the note at its old height until its Bases fill in — D-200 rejected
  holds for these notes, because the text inside them still moves.

## D-204 — The anchor waits for a finger to lift before setting the scroll (2026-11-01)

**Decision:** when the wait for stillness ends with a finger on the pane, the
shift stays. `fingerUp` starts the wait again if anything is still owed.

**Why:** iOS drops a scroll set after a finger lands, and the shift was cleared
anyway, so what was on screen jumped by all that was owed. Filmed on an iPad in
portrait, in 1 of 8 runs of four hard flicks with heights forgotten: 10,111 px
in a frame, then a blank screen for about 500 ms and the note above. With the
wait forced around a touch, all 5 writes 49-391 ms after `touchstart` were lost,
and all 8 from 440 ms to 3 ms before it were kept.

**Rejected:**

- Cancelling the wait in `fingerDown` — anything that grows under the finger
  starts it again.
- Keeping the shift when the write is seen to be undone — the jump would already
  be on screen.

## D-205 — The iOS follower allows for a Base's own moves (2026-11-02)

**Decision:** `followReader` remembers every Base, on screen or not, and hears
`ScrollAnchor.movedSince`. A Base that grows as it comes on screen, and the
anchor keeping its fraction of a Base (D-056), are not drift. The stream's code
does not change.

**Why:** `ios/jump.spec.ts:126` failed 8 of 34 runs of the portrait tests on an
iPad, and 0 of 12 after this. Traces showed two causes:

- A Base above the pane at one read grew and came on screen by the next, 60 px.
- A Base's drawn height grows a frame before its box. With the pane's top a
  fraction `f` down the Base, the anchor shifts the stream by `f` of the growth:
  30 px at 0.5.

Filmed in its scene, 16 runs on an iPad in portrait, these moves came twice, 25
and 33 px, with the glide moving 130-170 pt a frame. The film shows no step in
the glide at the first. The second falls in a stall that moves more. A Base only
fills in at the pane's top when a fast glide outruns the drawing, so a reader
does not see this (D-099).

**Rejected:**

- Keeping the fraction only for a change between cards and a table — it changes
  how the stream scrolls, with no sign yet that a reader sees this.
- Raising the test's limit of 5 px — it would hide real jumps.

## D-206 — A zoomed diagram keeps Obsidian's touches (2026-11-02)

**Decision:** the stream leaves Pele's zoom as it is on mobile. A swipe on a
diagram scrolls the stream until the reader zooms it. Then one finger moves the
diagram, until the reader resets the zoom.

**Why:** Obsidian's reading and edit views do the same, measured on an iPad.
Zoom is a choice the reader makes, and reset gives the swipe back. Pele moves a
diagram by its `viewBox`, so there is no scroll container for ADR 0008 to stop.

**Rejected:**

- Hiding one finger's moves from Pele, with `pointer-events: none` on the SVG —
  it worked, but relies on Pele's internals, and left a swipe that starts on a
  link stuck.
- Turning off zoom in the stream — a diagram that cannot stack stays too small
  to read on a phone.
- A tap that opens the note — it takes the reader out of the stream, to the top
  of the note.

**Known limits, both Pele's:** after a pan, the first tap on reset is ignored.
On a diagram taller than the screen, the zoom toolbar can be off screen.

## D-207 — The iOS follower reports a scroll that iOS undoes (2026-11-02)

**Decision:** `followReader` treats a step back by what the anchor just handed
over under a finger, within 100 ms, as iOS undoing the write, if the amount is
over twice the scroll's last step. The step must match it to within twice the
larger of that step and what the finger covers at that step's speed since the
scroll last moved. The text's move then counts as drift. Text with no client
rects is dropped for the text then at its line, with no read reported.

**Why:** forced under a finger on an iPad, the anchor's write of 1,702 px showed
for one frame, then the scroll went back by 1,709 px. The follower took that for
scrolling and reported no drift for the jump of D-204. Hidden text measures at
the window's top, which reported 7,967 px for one read in a filmed flick.

The finger's speed was added on 2026-12-01: with the header sliding in under the
finger (D-249), scroll events came 8 ms apart, so the last step was 4 px, while
the written scroll stood still for ~30 ms and the finger moved 16-20 px. The
control in `jump.spec.ts` missed the undoing in 2 of 3 runs.

**Rejected:**

- The same rule without the finger — a script's scroll and a glide's handover
  matched it, failing `harness.spec.ts:205` and `jump.spec.ts:126`.
- Reading the scroll a frame later to count a handover — every read until then
  would mix the handover with the scroll's steps.

## D-208 — A scroll to the top draws each note from its start (2026-11-02)

**Decision:** from a tap on the title until the scroll arrives, or a finger or a
scroll down takes over, `NoteWindowManager` draws a note from its start,
wherever it is met. This narrows ADR 0022.

**Why:** the glide met a long note above the pane and drew it from its end, but
it lands on the note's start. Filmed on an iPad in portrait, what was under the
title stayed blank for 1.16-1.36 s. Now 0.33-0.52 s, most of it the glide.

**Rejected:**

- Choosing each run by where the reader is, with the middle drawn last — nothing
  else reaches a note's top while it draws. Eight strokes over a 10,000-line
  note moved at most 61,000 px of its 218,000 px, and drawing ended first. A tap
  while it draws produces no click (D-209).

## D-209 — On iOS, a tap that gets no click is sent one (2026-11-02)

**Decision:** on iOS, `sendLostClicks` watches each finger's tap in the view,
its header included. A tap under 400 ms that moved at most 10 px, and got no
click within 300 ms, is sent one on what the finger touched. A click from the
platform in the second after it is dropped; a later one is the reader's own,
such as a keyboard's Enter on a focused link.

**Why:** while iOS handles a tap, a link or checkbox drawn on the page makes it
take the tap for a hover, and send no click. A note drawing on screen does that,
so the title, links and fold arrows did nothing: 4 of 4 taps on an iPad. The
platform's click comes 72 ms after the lift. A tap that stops a glide sends no
event at all, so it opens nothing.

**Rejected:**

- Acting on the lift for the title alone — links, fold arrows and Obsidian's own
  controls lose their taps too.
- Acting on every lift and dropping the platform's click — that click also
  focuses an input and opens a date picker, which a sent click does not.

## D-210 — A note does not wait for MathJax's stylesheet (2026-11-03)

**Decision:** a post-processor (`math-at-once.ts`) draws the math in the
stream's notes before Obsidian's own math step, which then finds none left. It
draws each `.math` element with `renderMath`, adds the new characters to
MathJax's stylesheet at once (`MathJax.chtmlStylesheet()`), and calls
`finishRenderMath` without waiting for it. Until MathJax has loaded, it leaves
the math to Obsidian.

**Why:** Obsidian's step waits for `finishRenderMath`, which settles only 100 ms
after the last math was drawn. Each slice of a long note holding math held the
queue that long, with the thread idle. On an iPad, slices with an equation took
113 ms (median), and now 8 ms. In four-stroke flicks down and back through 30
notes with three equations each, on an iPad in landscape, a note on screen
stayed blank for up to 184–316 ms, in up to 181 frames a round; now up to 47–53
ms in the first round, in 3 frames, and not at all after. A character drawn for
the first time has no size until the stylesheet has it (0x0 on desktop), so the
stylesheet is updated at once: 0.1 ms, and it changes only for new characters.

**Rejected:**

- Settling a section's render once its math is drawn, as D-202 does for a PDF's
  box — Obsidian waits for all its post-processors together, so that would also
  skip the waits for embeds and Mermaid.
- Leaving the stylesheet to Obsidian's flush — new characters would be measured
  at no size, and a wide equation would not be fitted.

## D-211 — A note's Bases are drawn without a turn between them (2026-11-03)

**Decision:** a note's Bases are still drawn one after another after its last
slice, without giving the thread back between them (ADR 0020).

**Why:** tried on an iPad in landscape, with nine Bases at the end of a
10,000-line note. Without turns, drawing them took 740 ms, with tasks up to 676
ms. With a turn before each Base, it took 1.7–4.6 s in three runs, and ended
with one task of about 3 s, as the last Base was drawn. What that task does was
not found.

**Rejected:**

- A turn between Bases, as between slices — see above.

## D-212 — scroll-cost checks what most readers meet (2026-11-03)

**Decision:** `scroll-cost` fails only with the CPU slowed 4x and the wheel at
up to 4,000 px/s, if the p90 time a note on screen stays blank reaches 100 ms.
It also runs 6x, 8,000 px/s and 30,000 px/s, and only reports them. The numbers
are estimates meant to cover about 90% of readers, not measurements of reading.

**Why:**

- 4x slows an M5 below every supported iPhone (D-131); 6x is about a low-end
  laptop.
- Recorded on a Mac on 2026-11-03, as fast as the hand would go: a trackpad held
  7,000–11,000 px/s, and a free-spinning mouse wheel 17,000–30,000 px/s. These
  are limits. A reader who cares what the notes say scrolls slower: 4,000 px/s
  moves an 800 px pane five times a second.
- About 100 ms is the usual estimate of when a delay is noticed. A note blank
  that long is what a reader sees; the old check, under 1% of the screen blank
  on average, came with no reason, and could pass a note blank for 300 ms.
- On `main`, with plain notes and with embeds, the checked runs had no note
  blank. With embeds at 6x and 8,000 px/s, 2–10% of the screen was blank; at
  30,000 px/s, 85–88%.

**Rejected:**

- Replaying the recorded trackpad — a constant speed is close enough to a
  free-spinning wheel, and a recording ties the test to one Mac's settings.
- 20x — slower than any real laptop: each draw outlasts a note's time on screen,
  so no draw order can help.
- Checking at 30,000 px/s — no drawing keeps up with a free-spinning wheel.

## D-213 — Every SVG in a note shrinks to fit it, except Obsidian's icons (2026-11-03)

**Decision:** `max-width: 100%` and `height: auto` apply to every `svg` in a
note's content that is not `.svg-icon`, not only to Mermaid's.

**Why:** an `<svg width="2400">` written into a note made the pane 2,640 px wide
on an iPad, and the page scrolled sideways. An SVG file embedded as an image
already fitted.

**Rejected:**

- Listing each source of SVG — every plugin that draws one would need its own
  rule.
- Clipping instead — it hides the drawing's right side.

## D-214 — The release tag is made after the merge, not by pnpm (2026-11-04)

**Decision:** `pnpm version` runs with `--no-git-tag-version`. The annotated tag
(D-039) is made on `main` after the squash merge.

**Why:** a squash merge makes a new commit, so a tag made on the branch points
at a commit `main` never has. pnpm 11 also ignores `.npmrc` and names the tag
`v1.2.5`.

**Rejected:**

- `tagVersionPrefix: ""` in `pnpm-workspace.yaml` — it fixes the name, not the
  commit.
- `--no-ff` merges for releases — they keep the branch's commit, but a release
  is one change and lands like any other (global rule: squash).

## D-215 — On an iPad, the button scrolls to the top, not the title (2026-11-04)

**Decision:** changes D-147. Obsidian gives an iPad the phone layout, but its
header has room, so it gets the Scroll to top button, as on desktop. Only a
phone keeps the tap on the title (`Platform.isPhone`).

**Why:** an iPad's title sits under the tab bar, not at the screen's top edge,
so it reads as a label, and a tap that scrolls would surprise.

**Rejected:**

- The button and the title together — two ways that look different, and the
  title one is a surprise.
- The title only, as on the iPhone — nothing on screen offers it.

## D-216 — Regular tests set up the screen by script; random swipes run apart (2026-11-05)

**Decision:** an iOS test sets up its screen by script, the same in every run,
and touches for real only for what it tests. Random real swipes run on their
own, with `test:ios:explore` (`e2e-tests/ios/explore/`). A seed repeats a run's
gestures. A failure attaches the last frames and anchor calls; a regular test
that sets up that screen then fails every time.

**Why:** a flick's glide ends somewhere else each run. The finger-landing test
in `ios/jump.spec.ts` failed about 1 run in 10 because of where its setup flick
ended, not because of the stream. With a fixed scroll it owed 1,694 px in every
run, and it failed 3 of 3 runs with the D-204 bug back. Real swipes still find
what nobody thought to set up, as the filmed flicks of D-204 did.

**Rejected:**

- Real flicks for setup — a failure cannot be made again on purpose.
- Scripted gestures only — they skip iOS's own glide, its bounce and its
  handover, which is where the stream's iOS bugs have been.
- Random swipes in `test:ios` — a run's result would depend on its seed.

## D-217 — A scroll easing back from past the end is iOS's bounce, not a clamp (2026-11-05)

**Decision:** while the last scroll heard was past the stream's end,
`ScrollAnchor.clamped()` is false. iOS's ease-back onto the end, including its
last step, is the reader's scroll, and the text moves with it.

**Why:** the ease-back goes up and ends on the end, so it read as the browser
pulling the scroll back. Each step was held as a shift, and the text stood still
for about 400 ms. Reaching the end, `stopGlide` dropped the shift, and the text
jumped 41 px on an iPad. Obsidian's reading view eases back smoothly.

**Rejected:**

- A carry at the end, as at the top (D-192) — nothing needs stopping there.
  iOS's own bounce is right once the anchor leaves it alone.

## D-218 — Show in stream replaces the note's tab, and is offered for every daily note (2026-11-05)

**Decision:** the **Show in stream** command and file menu item open the stream
in the current tab, at the note, as **Open stream** does. Ctrl/Cmd-click on the
menu item opens a new tab. Both are offered for every daily note, but not in the
menu of a title in the stream. Once chosen, the note is read
(`DailyNoteService.belongs`). If the stream hides it, a notice names **Hide
empty notes**, and the reader stays on the note.

**Why:** Back then returns from the stream to the note, as from any page.
Whether a note is empty is only known once it is read, and the palette asks
whether to offer a command without waiting. A new note no stream has read yet
would be offered anyway.

**Rejected:**

- Offering it only for notes the stream shows — wrong for notes not yet read,
  and a missing command does not say why.
- Opening the stream, then saying the note is not there — the reader loses the
  note's tab for nothing.
- Switching to a stream already open in another tab — the note's tab stays open
  behind, and the stream jumps away from where it was read.
- A new tab every time — tabs pile up.
- Going to the nearest older note for a hidden one, as a jump does — it lands on
  a note that was not asked for.

## D-219 — A wait for a still pane also checks that the scroll stopped moving (2026-11-05)

**Decision:** when `StillClock`'s wait or `ScrollAnchor`'s wait to settle ends,
each compares the scroll position with the one at the last scroll event. If it
moved, the pane is still gliding, and the wait starts again.

**Why:** rendering a new batch kept an iPad's page busy, and iOS sent scroll
events 340-360 ms apart while a glide went on. After 300 ms with no event,
`reserve` handed the shift to the scroll. iOS undid that write in the next
frame, which the anchor read as a step up of about 12,000 px, and carried the
stream back to its top. It failed `stream.spec.ts` on the iPad about once in 5
to 10 runs.

**Rejected:**

- A longer `SCROLL_IDLE_MS` — every wait gets slower, and a busier page can
  still hold events back for longer.
- Ignoring a step that undoes a write the anchor just made — it would hide the
  undo, but the shift would still be lost.

## D-220 — The note being read is the one under a line a third down the pane (2026-11-04)

**Decision:** the note being read is the note that crosses a line a third of the
way down the stream's pane. In the gap between two notes, it is the note below.
At the stream's top it is the first note, and at its end the last one, even when
they are too short to reach the line. A stream that fits in the pane is at its
top. Calendar highlights it (ADR 0024).

**Why:** with the end of one note and the start of the next on screen, the
reader is reading the next one. A short newest note, such as today's, never
reaches the line, nor does a short oldest one, so the ends of the stream need
their own rule. The line only reads where notes are and moves nothing, so it
does not conflict with the scroll anchor at the pane's top (D-053).

**Rejected:**

- The pane's top, as for Back and search — the last lines of yesterday count as
  yesterday.
- The note taking up the most of the pane — flips between two notes of similar
  height.

Changed by D-241: the line is at the pane's middle.

## D-221 — The reading-note event stays private (2026-11-04)

**Decision:** the `reading-note` event (ADR 0024) is used only by our Calendar
adapter, which is written as if it were another plugin.

**Why:** no other plugin listens. Once published, the event's name and arguments
cannot change, and its first outside user may need something different.
Publishing it later only means documenting the name and adding `readingNote()`
to the plugin.

**Rejected:** publishing it now, for other calendar plugins.

## D-222 — A hidden tab's stream ignores what its observers and resizes report (2026-11-05)

**Decision:** while the pane has no height, `NoteWindowManager` ignores the
hiding and unloading observers and Obsidian's `onResize`.

**Why:** a hidden tab's pane has no size. Every note then seems out of range, so
all were unloaded, and the width seems to be 0, so every empty note got a new
height. Back on the tab, the notes rendered again and the reader's place moved
by a note. Nothing the reader comes back to has changed, so nothing needs to
run.

**Rejected:**

- Unloading as before and restoring the place on return — renders every note on
  screen again for nothing, and the place is only as good as the restore.
- Asking Obsidian whether the view is shown (`containerEl.isShown()`) — the
  pane's height is already read, and needs no view.

## D-223 — A note's render turn is skipped once it is past the hiding distance (2026-11-06)

**Decision:** when a note the render observer queued gets its turn,
`NoteWindowManager` measures it. Past the hiding distance, it is skipped and
watched again, so the observer reports it if it comes back. A note a jump asked
for is always drawn.

**Why:** the notes drawn first above a jump's target grow and push the others
past the hiding distance. The hiding observer reports that a frame later. On an
iPhone, the notes after 09-17 in `ios/jump.spec.ts` were drawn in 3 of 20 runs:
those whose turn came before that report.

**Rejected:**

- Drawing every note that was queued — draws notes far from the reader, and
  holds up the queue every vault event uses (ADR 0004).
- Skipping past the render distance — notes near that edge would be skipped and
  queued again over and over; the hiding distance is further for that reason.

## D-224 — A daily workflow opens an issue when a pinned plugin's version changes (2026-11-06)

**Decision:** `.github/workflows/pinned-plugins.yml` runs
`scripts/pin-check.mjs` every day. For each plugin in
`e2e-tests/pinned-plugin.ts`, it reads the version in the manifest on the plugin
repo's default branch, which is what the community directory installs. If that
is not the pin, it opens an issue, unless one with the same title exists, open
or closed.

**Why:** the e2e tests pin each plugin, so a run fails only for a change in this
repo. Users update the plugin anyway, and a release could break an integration
without any test noticing. Calendar's adapter calls methods it does not publish
(ADR 0024).

**Rejected:**

- Comparing with the newest GitHub release — Dataview's newest is 0.5.70, but
  its manifest, and so the directory, still installs 0.5.68.
- Failing the workflow instead of opening an issue — it would fail every day
  until the pin moved, and a skipped release would never stop failing.
- Running the e2e tests against the new version on every pull request — one
  would then fail for another plugin's release, not its own change. Pull
  requests use the pin (D-227).

## D-225 — The core daily notes settings are read even while the plugin is off (2026-11-07)

**Decision:** `getDailyNoteSettings` falls back to core Daily notes' settings
whether or not that plugin is on. It does not check the plugin's `enabled` flag.

**Why:** Calendar and Periodic Notes read the settings this way, through
`obsidian-daily-notes-interface`. Users who turn the core plugin off and make
their notes with Calendar keep their format and folder. If the stream disagreed,
a click on a Calendar day would not find its note in the stream (ADR 0024).

**Rejected:**

- Default settings while the core plugin is off — they would find another set of
  notes than Calendar, and a stream that worked would empty.
- A message asking the user to turn daily notes on — the same mismatch, for a
  setup that works.

## D-226 — Reads of other plugins' settings stay in obsidian-internals.ts (2026-11-07)

**Decision:** the daily notes settings, from core Daily notes and Periodic
Notes, and tag search through core Search stay in `src/obsidian-internals.ts`.
`src/integrations/` is for code that changes how another plugin behaves, as
Calendar's adapter does (ADR 0024).

**Why:** each is a few lines that reach the plugins through Obsidian's private
API, and that file holds every use of it. Moving them would split that rule for
no change users can see.

**Rejected:**

- One file per daily notes plugin in `src/integrations/daily-notes/`, with an
  ordered list of sources — a list for two plugins. Revisit it when a third
  daily notes plugin is asked for.

## D-227 — CI runs the e2e tests on Linux (2026-11-07)

**Decision:** changes D-148. A second job in `.github/workflows/ci.yml` runs
`pnpm run test:e2e` on `ubuntu-latest`, in Xvfb, against Obsidian's Linux build,
pinned by version and SHA-256. The iPhone, iPad and memory tests stay local. Off
macOS, the harness starts Obsidian directly and does not hide its window, but
lays the page out at the tests' size, as on the Mac. It also makes the display
2x, as a Mac's is, because a 2x screen scrolls in half pixels and the tests'
measures of where a note rests assume it. Off macOS, the tests skip:

- `harness.spec.ts`'s checks that the window stays hidden.
- `webkit.spec.ts` — Linux's WebKit is another port, which paints the current
  match differently, so it cannot stand in for iOS (ADR 0009).
- The checkbox centering tests (D-104) — the nudge is tuned for Apple's system
  font, as Obsidian's own are. Linux's default font leaves the box 1–2px off.

Obsidian emulates the iOS app only on macOS, so on Linux the mobile project
takes the plugin's other mobile path, the one Android takes. Tests about iOS
alone check the `iosApp` fixture, not `mobileLayout`.

**Why:** a pull request should not merge with a broken stream, and a check that
needs this Mac is easy to skip. The repo is public, so runners are free. The
first runs in a Linux container here also found tests that passed on the Mac by
timing alone: Escape pressed before a menu listened for it, and a test that went
on before Obsidian had read the daily notes settings the last one wrote. Both
now wait.

**Rejected:**

- The harness's `E2E_SHOW_WINDOW=1` mode — it lays the page out at the window's
  size, not the tests', so desktop tests ran at 960×539.
- A macOS runner as well, for the iOS path — it emulates iOS in Chromium, which
  every e2e run on this Mac already does, and a scrolling change also runs on a
  real iPhone (ADR 0016). The harness's window hiding was never tried on a
  runner.
- `--no-sandbox` — the sysctl that lets Chromium's sandbox run keeps the app as
  users run it.

## D-228 — Outside iOS, a hidden note past the unloading distance is unloaded mid-scroll (2026-11-10)

Supersedes in part D-032 and the rule on unloading in
[ADR 0023](adr/0023-hide-far-content-as-it-leaves.md).

**Decision:** while the pane scrolls, a hidden note (ADR 0023) that goes past
the unloading distance is unloaded when the observer reports it, except in the
iOS app. Any other note still waits for scrolling to stop (D-032), as does a
hidden note while the pane is still: a jump or search step draws its note far
away, then scrolls to it.

**Why:** a long fast scroll never stops, so every note it drew stayed in the
page, hidden: 960 notes and 134,000 elements after 25 s through five years of
notes. Each style change slowed as they piled up, from 0.7 ms to 4.7 ms. A
hidden note is already out of the layout and keeps its height, so unloading it
moves nothing. A wheel at 30,000 px/s for 40 s (`scroll-cost.spec.ts`, 1,825
notes):

| CPU slowed | Screen blank, before → after | A note blank, p90 |
| ---------- | ---------------------------- | ----------------- |
| 4x         | 7% → 0%                      | 57 → 21–23 ms     |
| 6x         | 23–25% → 4–6%                | 80–90 → 49–56 ms  |

The main thread is busy 10.8 s of 30 s of fast scrolling, down from 17.2 s.

On an iPad, D-032 still holds. Over 48 eight-stroke glides through five years of
notes, in both directions, 19 were cut short against 9 without this change, most
of them 65–216 ms after a note unloaded. Stalls did not change
(`.dev/zunload.spec.ts`). Android runs Chromium, as desktop does, but was not
measured.

**Rejected:**

- Blocks grouped 30 to a container — halves the layout time, but on top of this
  the busy time fell only 0.8 s and the blank share did not change. The scroll
  anchor and the scroll position read blocks as the container's children.
- `content-visibility: hidden` on a hidden note — 34–46% of the screen blank.
- Fewer layout reads: a flag for a hidden tab instead of `clientHeight`, and the
  pinned height instead of a measure — the layout moved to the next read, and
  the busy time fell 2%.

## D-229 — The next batch loads three panes ahead (2026-11-10)

**Decision:** the sentinel's observer has a margin of three pane heights
(`300%`), not 200 px, so the next batch loads while the end is still three panes
away. A share of the pane follows a rotation without reading the layout.

**Why:** an iPad glide toward older notes reached the end of what was loaded
before the batch came in, and stopped there, 40–170 ms after a batch that came
within 200 px of the end. Over 48 eight-stroke glides toward older notes through
five years of notes (`.dev/zcut.spec.ts`), 13 were cut short with 200 px, and 0
with three panes. Stalls did not change.

**Rejected:**

- A larger fixed margin in pixels — it would not follow a rotation or a taller
  pane. Other shares of the pane were not measured.

## D-230 — A note window's draw state is one value (2026-11-11)

Supersedes in part D-137.

**Decision:** `NoteWindow`'s `component`, `rendering` and `unloadWanted` become
one `draw` value: `empty`, `drawing`, `updating` or `drawn`. Only the two busy
states carry `unloadWanted`. `is-far` and the `leaving` set stay separate, as
D-137 says.

**Why:** of the three flags' eight combinations, only five could happen, and the
code relied on that unchecked. Checking `component` before `rendering` hid a
note that came back into view while it updated in place. As states, a busy note
is handled first.

**Rejected:**

- One value that also holds `is-far` and `leaving` — it would list every
  combination, as D-137 says.

## D-231 — A quarter of a paragraph's spacing under a heading (2026-11-15)

**Decision:** whatever a heading starts sits a quarter of a paragraph's spacing
under it. A heading right under another, or under a folded section, is half of
it away. Between other blocks, a heading after one included, is a whole
paragraph's spacing, the block's own bottom margin. The stream sets
`--heading-spacing`, which Obsidian puts above a heading after a block, even a
hidden one, to the heading's own top margin. The note's first heading has no top
margin. A far run's spacer keeps the margins it measured. The rules match every
heading at the top of a note, foldable or not.

**Why:** the editor has little space under a heading, and the stream only
tightened lists: a paragraph's own top margin was larger than the heading's
bottom margin, and margins that meet collapse to the larger one. A long note's
headings become foldable only once it is drawn, and a note drawn from its end is
a flex column, where its first heading's margin does not collapse. Either one
moved the text when drawing finished.

**Rejected:**

- Half a paragraph's spacing above every heading — every block before a heading
  would need a smaller bottom margin, and a gap between blocks should stay
  whole.
- The theme's `--heading-spacing` — two lines or more in Obsidian's default and
  in Minimal's.
- Measuring the editor's space above a heading — it relies on the editor's
  internal class names.
- A negative top margin on what follows a heading — it needs a rule for each
  kind of block and one for a heading under a heading.

## D-232 — The text starts as far below the properties as below the title (2026-11-15)

**Decision:** the properties panel's bottom margin is `--size-4-6` (24 px), not
Obsidian's `2rem`. That is 0.5rem more than below the date (D-012), so the text
starts as far below the panel's edge as "Properties" below the date's letters.

**Why:** the panel is part of the note's header, so turning properties on should
not push the text further down. Since D-231 the stream is tighter around
headings than Obsidian, and 32 px stood out above the first heading.

**Rejected:**

- Obsidian's `2rem`, which its reading view and editor both use — twice the gap
  under the title.

## D-233 — On CI, every e2e test gets one retry, for now (2026-11-13)

**Decision:** `playwright.config.ts` sets `retries: 1` when `CI` is set, so it
applies on GitHub's runners but not on the Mac. CI warns of each test that
passed only on its retry, as it does for the tests with their own retries
(D-227). This is temporary: docs/TODO.md says when to remove it. A failure seen
only on Linux gets a line in docs/TODO.md and stays under the retry. It is
looked into only once it fails on the Mac too, or points at the plugin rather
than the tests.

**Why:** in 4 runs of one commit on GitHub's runner, 3 failed, each on a
different test that had passed in every earlier run. Fixing each before turning
CI on would keep CI off for a long time. A flaky test still shows in each run's
warnings, so it can be found again. Four Linux-only failures (docs/TODO.md) took
the most time of anything CI found, and none was explained.

**Rejected:**

- A retry only on each test seen to fail — a run stops at the next new one.
- Skipping the flaky tests — a skipped test never shows that it still fails.
- More retries — a test that fails twice in a row is more likely broken.
- Looking into every Linux-only failure — see why.
- Running the Linux e2e job nightly instead of on each push — less noise, but a
  change would merge before it ran. The fallback if Linux-only failures keep
  costing time.

## D-234 — The pin check tests a new version weekly and opens a pull request (2026-11-15)

**Decision:** changes D-224. Every Monday,
`.github/workflows/pinned-plugins.yml` takes each new version with no pull
request or issue, open or closed. For each, it moves the pin and runs every e2e
test on Linux. If they pass, it pushes `pin/<id>-<version>`, opens a pull
request and starts CI on the branch. If not, it opens an issue that lists the
failed tests. The tests run in a job that may only read. A second job, which
runs no plugin, moves the pin again and writes. Both workflows set up the e2e
tests through `.github/actions/e2e-setup`. The device tests stay local, and the
pull request asks for them.

It needs **Allow GitHub Actions to create and approve pull requests** turned on
in the repo's Actions settings.

**Why:** an issue only said that a version changed. Moving the pin and running
the tests was always the next step, and the workflow can do it before anyone
looks. A release is someone else's code, so the job that runs it gets no token
that can write. Templater's manifest changed 35 times in the last year; weekly
opens one pull request a week at most, for its newest version.

**Rejected:**

- Daily — up to 35 pull requests a year, each with device tests to run.
- One job that tests and writes — the plugin's code would run beside a token
  that can push.
- One pull request for all new versions — one failing plugin would hold back the
  others.
- A personal access token, so the pull request starts CI itself — a secret to
  renew, for what `gh workflow run` does.
- Committing the test job's moved pin — the plugin's code could have changed it.

## D-235 — The current search match is filled with the accent color (2026-11-15)

**Decision:** the current match is painted with `--interactive-accent` behind
`--text-on-accent` text. The other matches keep the color of marked text.

**Why:** it used `--text-selection`. A theme can make that a faint gray, which
on a black background was hard to find at night. Obsidian's reading view rings
the current match in the accent color, but `::highlight()` cannot draw a ring.

**Rejected:**

- The selection color with an accent underline — still faint where the theme's
  selection color is.
- Marked-text color for the current match, a fainter one for the rest — the
  other matches would no longer look like Obsidian's.
- The other matches 1.5 times as strong in dark mode — next to marked text, the
  difference barely showed.

## D-236 — Observers act on each note's last report, and hidden notes on screen are shown once still (2026-11-18)

**Decision:** each of the window manager's observers acts only on the last
report for each note in a call. Once the pane is still, any hidden note inside
the hiding distance is shown again
([ADR 0023](adr/0023-hide-far-content-as-it-leaves.md)).

**Why:** a busy page, such as a stream opening, can deliver a note's "out of
range" and "back in range" reports in one call. The hiding observer hid the note
for the first, and no later report showed it: on a Windows desktop, the newest
notes stayed blank after Back until scrolled away and back. The check once still
catches any other wrong report, which a reader would not report.

**Rejected:**

- The check alone — it leaves notes blank for 300 ms after a wrong report.
- Checking every hidden note on each frame — layout reads during a glide, for a
  case this rare.

## D-237 — The phone stills are taken on the iPhone (2026-11-18)

**Decision:** `capture:screenshots:ios` takes the README's phone stills on the
iPhone on USB, with WebDriverAgent's screenshot of the whole screen. Each scene
is set up by script, as on desktop. The phone's screen is recorded over USB
during the run, because iOS then draws a clean status bar, at 9:41. Every README
still, desktop and phone, is a lossless WebP, at least twice the width the
README shows it at. The phone stills are at the iPhone's own resolution, three
times their size in points.

**Why:** the stills show iOS's real status bar and WebKit's real rendering.
Chromium's phone-sized window left the status bar's band blank.

**Rejected:**

- Drawing the status bar onto Chromium's stills — an imitation, whose Wi-Fi icon
  was already drawn wrong once.
- Cropping the band off — the header would touch the image's top edge.
- PNG — the same pixels, at three to five times the size.
- pngquant — lossy, which can show as bands in the blurred page behind the jump
  list.

## D-238 — A PDF inside a line is drawn apart from its note too (2026-11-18)

**Decision:** a PDF inside a line of text, in a paragraph, list item, quote or
table cell, is replaced by an empty span and drawn there, as D-202 draws one on
a line of its own. The paragraph Obsidian wraps it in has `display: inline`, so
the words around it lie as in Obsidian's reading view. A PDF stays in the note's
Markdown where Obsidian draws none (code, an indented code block, a `%%`
comment), and in a heading, whose `data-heading` would hold the span's HTML.

**Why:** such a note still waited about 400 ms for its PDF, and held up the
queue.

**Rejected:**

- Ending the note's draw once each PDF has its box, without taking the PDF out —
  the rest of `MarkdownRenderer.render` (math, Mermaid, other embeds) may still
  be running, as in D-202's first rejected option.
- Moving the PDF's box out of its paragraph — Obsidian's PDF viewer still holds
  and changes that box as it loads.
- `display: contents` on the paragraph — the same layout, but the directory's
  scorecard warns that Obsidian only partly supports it (D-153).

## D-239 — The pin check moves CI's Obsidian too (2026-11-20)

**Decision:** extends D-234. The weekly workflow also reads `latestVersion` in
`desktop-releases.json` on `obsidianmd/obsidian-releases`. If it is not the
version in `.github/actions/e2e-setup/action.yml`, it moves that version and the
Linux build's SHA-256, runs the e2e tests, and opens a pull request or an issue
as for a plugin. The test job moves the pin before the setup step, which
installs the Obsidian it pins. The pull request asks for no device tests: the
devices run the Obsidian they have installed.

**Why:** CI pinned Obsidian by hand and fell behind: 1.15.1 was out for a week
while CI tested 1.15.0.

**Rejected:**

- The newest GitHub release — `desktop-releases.json` is what Obsidian's updater
  reads, so it names the version users get.
- A second workflow — it would repeat the find, test and report jobs.

## D-240 — Dependabot moves the pinned actions and the obsidian package (2026-11-20)

**Decision:** `.github/dependabot.yml` checks every Monday for new versions of
the actions each workflow and `.github/actions/` pins by commit, in one pull
request, and of the `obsidian` package. Each pull request runs CI.
`minAppVersion` must equal the `obsidian` package's version, so a pull request
that moves the package fails until it raises `minAppVersion` too.

**Why:** the pin check (D-234, D-239) covers what the e2e tests install. Nothing
watched the actions or the API's types, and a pull request that runs CI is
enough to test them.

**Rejected:**

- Adding them to the pin check — its e2e run and device-test reminder are for
  what Obsidian loads, not for actions or types.
- Every npm package — the build and test tools are moved by hand, with their
  config.
- One pull request per action — the actions are tested together by CI anyway.
- Letting the types run ahead of `minAppVersion` — the code could call an API
  that the oldest Obsidian it allows lacks, and no check would see it.

## D-241 — The note being read is the one crossing the pane's middle (2026-11-20)

**Decision:** changes D-220. The reading line is at the pane's middle, not a
third of the way down. A drawn note starts at the top of its title, so the note
above keeps the gap above a title. A note not drawn yet starts at its top. The
rules for the stream's top and end stay.

**Why:** with a third, a note filling the top 34% won over the next note filling
the other 66%, and the edit button opened it. At the middle, of two notes on
screen, the one with more of the pane wins, title included. The same place
always gives the same note, scrolling up or down.

**Rejected:**

- A buffer, where a note keeps its place until the next one has 53% of the pane
  — at a stop near the middle, the note would depend on the direction of the
  scroll. Nothing flips a line's note while the stream is still.
- Staying at a third, or 40% — it follows the eye, but a note holding most of
  the pane loses to the one above.
- Starting a note below its properties — a note's share would leave out part of
  it, and its title already shows which note it is.

## D-242 — A list item's fold arrow sits just left of its marker (2026-11-22)

Superseded in part by D-246: no gap grows with the text.

**Decision:** each list item's arrow sits the same small distance left of its
bullet, number or checkbox. Beside a bullet or number, its box reaches the text,
so a click on the marker folds too. A number's arrow moves out one digit width
for each digit. A bullet's arrow moves out with the text size, as the bullet
does, and its gap grows with the text. On iOS, it moves out 0.25em more.

**Why:** the arrow stays clear of numbers of any length, and every gap measures
6.5–8.5 px on desktop and an iPad. Bullets and numbers are drawn by the browser,
so their place is estimated: iOS draws a bullet about 3 px further left.

**Rejected:**

- One column per level, as in Obsidian's reading view — a wide gap beside a
  bullet, and the arrow still collides with "100.".
- Drawing bullets and numbers in the plugin, for exact gaps — themes that style
  them would no longer reach the stream.
- Measuring each number's width with a script — the digit count is close enough,
  with no layout read.

## D-243 — The directory's phone images use the iPhone's README screenshots (2026-11-23)

**Decision:** changes D-161. `capture:screenshots:ios` also saves each
screenshot at full size in `.dev/listing/raw/`, and `listing-cards.mjs` lays out
the directory's phone images from those. `capture:listing` takes only the
desktop screenshots.

**Why:** the directory showed Chromium's phone-sized window, without iOS's
status bar or WebKit's rendering, while the README showed the real iPhone
(D-237). One run now gives both.

**Rejected:**

- Keeping Chromium's phone screenshots for the directory — two ways to show the
  same phone, and the directory's looks less like what users see.
- Laying out the README's 520 px copies — too small for the 900x1600 images.

## D-244 — The directory's images are lossless WebP files (2026-11-23)

**Decision:** `listing-cards.mjs` saves each directory image as a lossless WebP,
made with `cwebp`, as the README's screenshots are (D-237).

**Why:** the directory takes JPEG, PNG or WebP up to 5 MB. WebP holds the same
pixels in less space, and keeps one format for every screenshot.

**Rejected:**

- PNG — the same pixels, larger. The biggest image was 2.9 MB, near the limit.
- JPEG, or lossy WebP — can blur text and leave bands in the backgrounds.

## D-245 — A long number's fold arrow stops 6 px from the pane's edge (2026-11-25)

**Decision:** a top-level numbered item's arrow keeps D-242's gap from its
number, unless that puts the arrow closer than about 6 px to the pane's edge.
There it stops, and the gap to the number is smaller, as beside "100." on a
phone.

**Why:** D-242's arrow beside "100." was about 3 px from a phone's edge, with
its icon's box past it. The pane's margin and Obsidian's indent are the only
space left of the number.

**Rejected:**

- More indent for lists with long numbers — the text in those lists would move
  right.
- 8 px measured to the icon's box — the arrow itself then touched the number.
- The limit on phones only — a narrow desktop pane has the same problem with
  longer numbers.

## D-246 — Every fold arrow keeps about 6 px from what follows it, at any text size (2026-11-25)

**Decision:** an open arrow sits about 6 px from a heading's words, a bullet, a
number or a checkbox, from 12 to 30 px text. A heading's column is its arrow's
box and `--size-2-1`. "Properties" and "Linked mentions" share that rule. A
bullet's or number's box reaches as far as the browser draws the marker: part
grows with the text and part is fixed, measured across that range.

**Why:** headings' arrows were 4 px from their words, and the gap beside a
bullet or number grew by about 3.5 px from 16 to 24 px text, while a task's and
a heading's stayed put. The browser places a marker on a whole pixel, so the
gaps still differ by up to 1.5 px.

The marker's widths are measured in macOS's font, and the test runs only on
macOS. Linux's font draws "9. " wider: at 24 px text its arrow is about 1.5 px
from the number. Right on macOS and iOS was judged enough.

**Rejected:**

- `--size-2-2` (4 px) for headings — a folded arrow, 10 px out, looked apart
  from its heading.
- A gap that grows with the text, as bullets had — the arrows no longer matched
  each other.
- Allowing for the widest font — the gap on macOS grows with the text again.
- Measuring the number's width in code — more code for fonts other than macOS's.

## D-247 — The stream's text takes Minimal's size when Minimal sets one (2026-11-29)

**Decision:** the note's text, title, properties and Bases cards use
`var(--font-adaptive-normal, var(--font-preferred-size))`.

**Why:** Minimal sizes a note in editing and reading view by
`--font-adaptive-normal`, which leaves out iOS's text size setting. The stream
used Obsidian's size, which includes it, so on an iPhone at 108% text size a
note was 8% bigger in the stream. Of 47 popular themes checked, only Minimal and
Oxygen, which is built on it, size a note apart from Obsidian's setting. Both
use this variable.

**Rejected:**

- Measuring a hidden reading view element from code — a probe and an observer to
  copy what CSS can read.
- `markdown-preview-view` on the content element — see D-005.

## D-248 — On a touch screen, a list item's fold arrow is tapped within its line (2026-11-29)

**Decision:** a list item's larger tap area reaches left of its arrow but not
above or below its first line. Headings keep the 44 px area.

**Why:** the 44 px area reached about 14 px into the next line, so a tap beside
a sub-bullet folded its parent.

**Rejected:**

- 44 px tall in total — still reaches into the next line at most text sizes.

## D-249 — On a phone, the stream scrolls under the header, which hides as a note's does (2026-11-30)

**Decision:**

- The stream tells Obsidian's navbar each time it scrolls, as a note's view
  does. With Auto full screen on, Obsidian's default, the header and navbar hide
  while scrolling down and show while scrolling up.
- Only the reader's scrolling shows or hides them. The navbar measures each
  report from the last, so the stream puts in its own scroll as the last
  (`reportScroll` in [obsidian-internals.ts](../src/obsidian-internals.ts)), and
  the navbar sees only the step the scroll anchor counts as the reader's
  (`readerStep`). It counts them on every phone, also where the platform keeps
  the place itself, as on Android (D-256). The anchor settling, a jump, a search
  match and Back leave the bars as they are.
- On a phone, the stream's pane starts under the floating header, as a note's
  text does. The header's space is a margin at the stream's top, and the pane's
  `scroll-padding-top`.
- The saved place, the reading line (D-241), placing a note or a search match,
  the scroll anchor, and the heights held above the reader measure from below
  that space (`visibleRect` in
  [stream-blocks.ts](../src/stream/stream-blocks.ts)). Drawing and unloading use
  the pane's edge, since text under the header still shows.
- While search is open, the stream starts below the search bar, as before.
- The header's title gets the buttons' raised look (`mod-raised`), so the text
  under it stays readable. A note hides its title on a phone, but the stream's
  is its scroll to top (D-215).

**Why:** the stream kept both bars while a note hid them. With the pane below
the header, hiding the header left an empty band its height. The stream's own
scrolls keep the text still, so a header that hid or showed with them moved with
nothing the reader did: on the iPhone, it hid again just after a tap had shown
it.

**Rejected:**

- Hiding only the navbar — half the room, and unlike a note.
- Hiding both bars, with the pane still below the header — an empty band where
  the header was.
- Reading the header's height in code — CSS has it, and `scrollIntoView` already
  keeps clear of the scroll padding.
- Hiding the title, as a note does — loses the phone's scroll to top.
- Showing the bars on a jump, a search or Back (`restoreNavigation`) — the
  reader has just tapped a bar to start each, so they already show, and it takes
  one more private method.
- Telling the navbar at each place the stream sets the scroll — about ten places
  in five files; the anchor already tells the reader's steps apart.

## D-250 — The e2e tests run phone mode as iOS and as Android (2026-12-01)

**Decision:** `phoneAs` in [obsidian.ts](../e2e-tests/obsidian.ts) sets
Obsidian's `Platform.isIosApp`, so a test can run phone mode as iOS or as
Android on any machine. It reaches `Platform` through a small plugin that it
writes into the test vault, since only plugins can import it. The Auto full
screen tests run as both.

**Why:** Obsidian's phone mode acts as iOS on a Mac and as Android elsewhere.
The stream takes a different path on each (D-036), so the bars that D-249 hides
never hid as Android. Only CI, on Linux, saw it.

**Rejected:**

- Running the tests in Linux on the Mac (Docker) — a second copy of CI's setup,
  and it still tests only one platform per machine.
- Android's emulator with the real app — large to install, and nothing drives it
  yet.
- Running every phone test as both — doubles the mobile run for code that
  doesn't depend on the platform.

## D-251 — The e2e tests wait for the stream to settle, not for a set time (2026-12-01)

**Decision:** `untilSettled` in [obsidian.ts](../e2e-tests/obsidian.ts) waits
until each stream view's queue is empty and none of its timers is due within 10
s. `ViewTimers` keeps when each timer is due, and `lastDueIn` tells how long
until the last one runs, leaving out background ones (D-280). `untilSettled`
awaits the queue, sleeps that long, and checks again, since either may have
started more work. Tests that waited 500–1500 ms for scrolling to stop use it
instead.

**Why:** everything the stream does once scrolling stops runs on a view timer,
and only the midnight timer is longer than 10 s. A set time is a guess that a
slow machine can outlast, and it can fall short when a new wait is added.

**Rejected:**

- Recording due times from the tests, by replacing `ViewTimers.start` in the
  page — misses the timers of a view opened before the replacement.
- Keeping the set times — none of these tests is flaky yet, but each guess is
  one.
- Waiting for the stream's still clock — only some of the waits use it.
- Checking again on Playwright's poll intervals (100, 250, 500, then 1000 ms) —
  each call waited about 270 ms longer than the timers ran.

Waits for what the stream doesn't run, such as Obsidian reporting a resize late
or Bases filling a table, stay set times.

## D-252 — On Linux, the e2e window ignores the display's own pointer (2026-12-01)

**Decision:** where the harness shows Obsidian's window, as on CI's virtual
display, `ignoreRealPointer` in [obsidian.ts](../e2e-tests/obsidian.ts) makes
every window ignore real mouse events, as the hidden window on the Mac already
does (D-227).

**Why:** the display's pointer sits over the window. Its moves reached the page
between a test's moves and left the link the test was hovering, so Page preview
gave up. In 30 runs of their spec in the Linux container, the hover tests failed
5–7 times; in 30 runs after, never.

**Rejected:**

- Moving the display's pointer away (`xdotool`) — one more tool on CI, and any
  window placed under it later brings the problem back.
- Placing the window away from the pointer — where the pointer starts depends on
  the display.

## D-253 — A wheel stops a glide carrying on, as a finger does (2026-12-01)

**Decision:** a `wheel` event on the pane cancels `GlideCarry` (D-192).

**Why:** on an iPad, a trackpad or mouse scrolls with wheel events, and a carry
went on writing the scroll against them. A test with a person at the iPad's
trackpad showed the carry still running a frame after the first wheel event, and
stopped within a frame after the fix. The overlap is rare: a carry lasts a
second or two, after a hard flick up while notes above still draw.

**Rejected:**

- Keeping that test — the tests cannot drive a trackpad, so it needs a person,
  for a difference too small to see.

## D-254 — The header shows the note being read; the tab keeps the stream's name (2026-12-01)

**Decision:** the view's header title shows the name of the note being read
(D-220), set on the title element (`getViewTitle`) each time the note being read
is reported. `getDisplayText()` stays "Daily Notes Stream", so the tab, the Back
menu and the saved layout keep that name. The header shows it too before the
first note is read, and once no note is left, after scrolling stops. A layout
that moves without a scroll is checked again once still: a note's height
changing (the note window tells the view where it tells the anchor), a note
added, removed or saved, and a resize (changed by D-257). Until things have been
still with a note, a change is shown at once: on a phone, notes settle for about
a second after opening. While the stream moves to a place it was handed on
opening, by Back or by Show in stream, the header names no note; it names the
note there once it arrives. Show in stream hands its note over as the view
opens, as Back does, so the move is known before the notes at the top are
measured.

**Why:** the header says where the reader is, as a note's own header does. On
desktop and iPad the tab sits right above it, and the same date twice is noise.

**Rejected:**

- `getDisplayText()` returning the note's name, with the private
  `leaf.updateHeader()` — puts the date in the tab and the Back menu too.
- A `ResizeObserver` on the stream and the pane, to hear a moved layout — one
  more observer firing for every note drawn while scrolling; the stream already
  knows each change.
- Reading the note at the next frame (`requestAnimationFrame`) — a jump sets its
  scroll from a later frame callback, so the header read the notes it left.
- Showing the first note on the first height change — the notes at the top are
  measured before a jump moves, and the header named the newest note.

Changed by D-273: a change the reader didn't make holds the note.

## D-255 — The first batch is checked for empty notes before the rest (2026-12-02)

**Decision:** on opening, `DailyNoteService.initialize` checks the newest notes,
a batch at a time, until the first batch's notes are known, and lists the rest
unchecked. The filter checks every note in the background. In the view's queue,
`settle` waits for it and leaves out the unchecked notes it hides. A batch that
would reach past the checked notes settles first. Jumps, Back, Calendar and
search steps settle before they read a note's index, which a settle could
change. Vault changes don't wait: they find notes by path, and a settle removes
only notes past the loaded ones. A list built again on a settings change is
checked whole. If the background check fails, every unchecked note shows.

**Why:** with "Hide empty notes" on, a device's first open read every small note
before the first one showed. On 1,825 notes at phone speed, that took 545–645
ms, against about 50 ms with the notes already in memory. Reading the newest few
takes a few milliseconds. A scroll past the first batch, or a jump, in that time
waits for the rest.

**Rejected:**

- Showing every note first and hiding the empty ones after — the newest notes
  are the likely empty ones, such as yesterday's template or a note made in
  advance, and they would show, then vanish under the reader.
- Checking only the notes a load or a jump needs — every index read would have
  to check the notes before it first.

## D-256 — A jump's note is the note being read until the reader scrolls (2026-12-02)

**Decision:** changes D-241. A jump (Jump to date, Show in stream, a day
Calendar shows) makes its note the note being read from its first scroll. The
header and Calendar name it, even when the next note crosses the middle. It
stays until the reader scrolls, by the step the scroll anchor counts as the
reader's (`readerStep`, D-249). A tap that scrolls nothing keeps it. A new jump,
a search step and Scroll to top end it, as does the note leaving the stream. A
jump that finds no note moves nothing and keeps it. A search step needs no rule
of its own: it centers its match, so its note crosses the middle.

Where Chromium keeps the place (desktop, Android), `readerStep` is how far the
block at the top of the pane moved on screen since the last scroll, not how far
the scroll moved. A correction keeps that block still, so a step that mixes one
with the reader's scrolling counts only the reader's part.

**Why:** a short note at the top never reaches the middle, so after a jump to it
the header named the note below, the one the reader did not ask for. Chromium's
own corrections fire scroll events too: in 3 of 20 e2e jumps on desktop, steps
of up to 2616 px came after the jump with no input. Counted as the reader's,
they let the jump's note go, and on Android could show or hide the bars. Now 0
in 30 runs.

**Rejected:**

- Counting a scroll only after the reader's input (touch, wheel, key) — a
  correction after a tap that scrolls nothing still counted, and a correction
  during the reader's scroll was added to their step.
- Watching input in the stream for the jump alone — the bars would still count
  Chromium's corrections.
- Placing a jump's note at the middle — the note's start would not be at the
  top, where every jump puts it.

Changed by D-273: a search step holds its match's note, and so does a change the
reader didn't make.

## D-257 — Resizing the pane alone keeps the note being read (2026-12-02)

**Decision:** changes D-254. A resize no longer checks the note being read
again. A resize that changes the width reflows the notes, and their new heights
are checked as before.

**Why:** on iOS, opening search brings up the keyboard, which shortens the pane
by 328 px on an iPhone. Its middle rose by 130 px, past a title, and the header
named the note above, though the reader had not moved.

**Rejected:**

- Measuring the middle as if the keyboard were not there — the line would follow
  something the reader can't see, and the pane's top still moves with the search
  bar.

Changed by D-273: a new width lets go of a note held.

## D-258 — The line between notes is 1 px, in a softened accent color (2026-12-02)

**Decision:** changes D-012. The line between notes is `1px`, not Obsidian's
`--border-width`, in the accent color (`--text-accent`) at 60%, mixed with
`transparent`, on every device.

**Why:** the gray line was hard to find, and a note's `---` divider, 2 px and
the same gray, could be read as a note's end. On an iPhone, `--border-width` is
one device pixel (0.33 px), against 1 px elsewhere. WebKit stores 0.33 px as
0.328 px, so where a note ends just past the middle of a device pixel, the line
is not drawn at all. At 1 px alone, desktop and iPad were unchanged. Links and
dates use the accent, so themes keep it readable.

**Rejected:**

- Gray at 1 px — fixed the iPhone, but left desktop and iPad as before.
- Full accent — drew the eye on a page of short notes.
- Accent at 40% — close to the old gray in light themes.
- 0.5 px on an iPhone — always drawn, but 1 or 2 device pixels by position.
- A thicker gray line, 2 or 3 px — heavier than needed on the Mac and iPad.
- A shaded band across the pane — faint in light themes, and heavier.
- A gray line with an accent star at its center — drawn with positioned
  pseudo-elements on every note. On an iPad, a glide then failed to hand over
  what it owed in 2 of 17 runs, against 0 of 16 without them.
- An accent bar at the line's center, or faint dots — less clear.

Changed by D-259: the line is neutral by default, and the accent is a setting.

## D-259 — A setting picks the color of the line between notes (2026-12-07)

**Decision:** changes D-258. A dropdown, **Line between notes**, offers
**Neutral**, the default, and **Accent color**, D-258's line. Neutral is the
theme's `--background-modifier-border`. Either way, the line is 1 px. The view
sets `is-neutral-line` on its `contentEl`.

**Why:** in use since D-258, the gray line was easy enough to find in the
default theme, so the accent was not needed by default. Its contrast with the
page is 1.2 to 1.45 in the default theme, Minimal, Border and Obsidian Nord,
light and dark; the accent's is about 2 to 3. In Minimal the day break is still
harder to spot, because the date is smaller and gray. There, or for users who
confuse the line with a note's `---` divider, the accent helps. Neutral follows
a theme that tints its borders. D-258's 1 px, which fixed the line on an iPhone,
stays.

**Rejected:**

- A switch — "off" could read as no line at all.
- "Gray" — wrong in themes that tint their borders.
- "Subtle" — names a look, not a color, next to "Accent color".
- "Default" — says nothing of the color.
- No line — the spacing was set around the line (D-012), and would need its own.
- A custom color — one color rarely suits light and dark themes, and a CSS
  snippet already does it.

## D-260 — Changes wait on `dev`; `main` moves at a release (2026-12-08, changed 2026-12-11)

**Decision:** work is squash-merged into a `dev` branch. At a release, `main`
fast-forwards to `dev`. CI runs on pushes to both. Dependabot and the pin check
open their pull requests against `dev` (2026-12-09). Between releases, `main`
may also fast-forward when nothing on `dev` past it reaches readers: no change
to `README.md`, `docs/images/`, `src/`, `styles.css` or `manifest.json`.
Security alerts and Dependabot's config are read from `main` (2026-12-10).
README screenshots are taken again on the release branch, once for all its
changes: one session on the iPhone and one upload of the directory images
(2026-12-11).

**Why:** Obsidian's plugin directory shows the README on `main`, not the one in
the release. After `6300d27` was pushed, the directory described a setting no
release had. The README test needs every setting listed, so the README can't lag
behind the code on the same branch.

**Rejected:**

- README edits only on the release branch — the README test would have to allow
  missing settings.
- Pushing `main` only at a release — CI would run only then.
- A `--no-ff` merge of `dev` into `main` — a fast-forward keeps the first-parent
  log (D-115) and the tag (D-214) as they are.

## D-261 — Release notes describe each fix as the problem, in the past tense (2026-12-08)

**Decision:** under `### Fixes`, each line says what was wrong, in the past
tense: "The text below a Base jumped when the Base grew."

**Why:** the heading already says each line is a fix.

**Rejected:** starting each fix with "Fixed an issue where…" — it repeats the
heading on every line.

## D-262 — Search drops work the reader has moved past (2026-12-09)

**Decision:** a newer search drops every search, step and refresh still waiting
before it, and a search still reading shows no count once a newer one is asked
for. While Enter's step still runs, the key's repeats are ignored; a separate
press still steps.

**Why:** on a Windows desktop with two or three years of notes, the first search
took about 10 s, and every pause in typing queued another one behind it. Holding
Enter queued about 30 steps a second, each loading and scrolling to its note, so
the stream kept stepping for about a minute after the key was let go.

**Rejected:**

- Cancelling a search mid-read — the reads already asked for still finish, and
  they fill Obsidian's cache for the next search.
- Dropping every step asked for while one runs — quick separate presses would be
  lost.
- A longer typing pause — it slows every search to save the first.

## D-263 — Each stream reads every note while the reader is idle (2026-12-09)

**Decision:** once a stream opens, `IdleNoteReader` reads every daily note with
`cachedRead`, one at a time, newest first. It reads only after 1 s with no
pointer move or press, touch, wheel, key or scroll in the view's window. Any of
those pauses it after the read under way.

**Why:** Obsidian keeps a note's text in memory only once something reads it,
and it reads no unchanged note at startup. So the first search read every note
from disk: about 10 s on a Windows desktop with two or three years of notes. On
1,825 notes in `test:memory`, the first search after the idle reads took 2 ms on
desktop and 7 ms at phone speed, against 151 ms and 526 ms cold.

**Rejected:**

- Reading in `requestIdleCallback` — it counts only the main thread as idle, so
  it runs while the reader scrolls or types.
- Reading at plugin load — it competes with the first notes drawn, and is wasted
  in a session with no stream open.
- Reading several notes at once — one at a time lets input pause it sooner, and
  a read from memory is quick anyway.

## D-264 — Dependabot waits 14 days before it moves the obsidian package (2026-12-09)

**Decision:** extends D-240. Dependabot opens a pull request for a new
`obsidian` version only 14 days after it is published on npm.

**Why:** Obsidian publishes the package when a version enters early access. The
version reached users 11 days later for 1.15.0 and 9 days later for 1.15.1.
Until then, the pull request could not be merged: `minAppVersion` must equal the
package's version, and raising it would leave out every reader without early
access.

**Rejected:**

- Moving the package in the pin check, which reads the version users have
  (D-239) — npm has no package for some app versions, such as 1.15.x, so the
  check would need code to find the newest package users can run.
- Closing each early pull request by hand — it happens at every Obsidian
  release.

## D-265 — The css-what warning is dismissed (2026-12-10)

**Decision:** extends D-166. The warning on `css-what` 6 is dismissed, not
overridden.

**Why:** the fix is in `css-what` 8, a major version past the 6 that
`cheerio-select` asks for. `css-what` only misreads selectors it is given, and
webdriverio's come from our own tests.

**Rejected:**

- An override to `css-what` 8 — untested with `cheerio-select`, for a warning
  our tests cannot trigger.

## D-266 — A setting shows short dates in the header (2026-12-10)

**Decision:** extends D-254. **Short dates in the header**, off by default,
names the note being read by its day and month, such as `10 Sep`, with the year
only when it is not this year. Month names follow Obsidian's language. A note
whose name is not a date keeps its name. The tab, the Back menu and Calendar are
not changed.

**Why:** on an iPhone the header leaves the title about 150 px beside its
buttons, and a name that does not fit is cut with "…". A format such as
`Wednesday, 10 September 2026` showed `Wednesda…`, which names no day. The short
form is the narrowest that still names one. It is read from the date already
parsed for Calendar, so scrolling does no more work.

**Rejected:**

- The short form on by default, or only when the name is long — no width fits
  every text size and zoom, and the reader's own format is what they chose.
- Measuring whether the name fits, and shortening it only then — a layout read
  at each note crossed while scrolling.
- Always with the year (`10 Sep 2026`) — about as wide as `2026-09-10`.

## D-267 — A pencil in the header edits the note the header names (2026-12-10)

**Decision:** a pencil, the rightmost of the stream's header buttons, and the
command **Edit current note**, open the note the header names (D-254) in the
stream's tab, in editing view, at the text being read (D-268). The view keeps
the note it last wrote to the title, and the pencil opens that one. While the
header names no note, or once that note is deleted, it does nothing. On an
iPhone the pencil leaves the title about 100 px, enough for `YYYY-MM-DD`; a
longer name is cut with "…", as Obsidian cuts a long note title, unless **Short
dates in the header** (D-266) is on.

**Why:** the header's title says which note a tap edits, even on a touch screen.
Reading the note being read again at the tap could open a note the header does
not show: after a jump (D-256), or before the header catches up once still. The
rightmost place is where a note's own header has its button to edit. "Current"
is Obsidian's word, as in Search current file. Keeping the note costs one
assignment per report, so scrolling does no more work.

**Rejected:**

- A pill floating over the notes, with the note's date — it covered text, needed
  lifting above the status bar on desktop, and a layout to change its date.
- A pencil in each note, sticky at its top — it covered the ends of lines, and
  the scroll anchor's shift moved it on iOS.
- Opening in the default view for new tabs — reading view, if set, cannot be
  typed in.

## D-268 — Editing opens the note at the text being read (2026-12-10)

**Decision:** the pencil and **Edit current note** (D-267) open the note with
the text under the reading line (D-241) at the editor's middle.

- **The spot:** the text under the line is found in the note's source. On an
  embed, which has no text there, the spot is that many embeds after the text
  above it. How: `src/stream/reading-spot.ts`. When the line is below the note's
  text, as on its linked mentions or after a jump (D-256), the spot is the
  note's end.
- **Centering:** embeds above the spot draw after it and push it down, so the
  editor centers it again each time the note's height changes. It stops at the
  reader's first scroll, tap, click or key, or after a second without change.
- **The cursor** goes to the end of the block being read: a paragraph, a whole
  list, a quote. On an embed, it goes to the start of the next line. When
  another embed starts that line, or the note ends, typing waits for a click.
- **Races:** the spot is read in the view's queue (ADR 0004), so no render or
  jump is halfway through. The edit is dropped if the stream closes or the note
  is deleted first. Once the note opens, the spot is centered only if the tab
  still shows that note. Centering is a child of the note's view, so it ends
  with it.

**Why:** the drawn text is in the source as written, so the match is exact in
every note however it was drawn (ADR 0019, ADR 0020), and whatever the editor
folds. The editor measures the lines it scrolls to, so it lands correctly in
long notes too. Centered once, a paragraph below a note embed, a Base and an
image was off every time on desktop (`e2e-tests/edit-place.spec.ts`). The spot
is read only at the tap, so scrolling does no more work. A Base loading above
the spot still moves the text for one frame: centering in the same frame needs
CodeMirror's view (`editor.cm`), which is not in Obsidian's API.

**Rejected:**

- Opening as far down the editor as the line was down the note — off below a
  Base, a tall embed or a folded section, and in a long note until the editor
  measures it.
- Obsidian's opening at a line (`eState.line`) — it drifts as embeds draw.
- The top of what shows of the note's text when the line is below it — the
  reader had just read the note's end, and the editor opened above it.
- A map from each drawn section to its source lines — only notes drawn one
  section at a time have one.
- Matching the block under the line to Obsidian's list of blocks — the stream
  does not draw one element for each: a comment draws none, and on mobile a Base
  sharing a paragraph with another embed draws two.
- Matching only the characters near the one being read — paragraphs that share
  sentences all matched, and the wrong one was picked below a Base.
- Other cursor places — on an embed's own lines, the editor shows its code or
  link; after the last of embeds on back-to-back lines, it could land screens
  below; with no focus when the block's end is off screen, a reader adding to a
  long list could not just type.

## D-269 — A phone's header gives the title more room (2026-12-10)

**Decision:** on a phone, the stream's header keeps its three pills, 8 px apart
instead of Obsidian's 12, and its buttons on the right are 40 px wide instead of
44, still 44 px tall. A title too long to fit gets 128 px instead of 104. The
icons keep their size, and the sidebar's button keeps Obsidian's square.

**Why:** with the pencil (D-267), four buttons crowd the title. 40 px keeps each
button's tap area 4 px short of Apple's 44 pt minimum, not 8, beside the pencil
and **More options**. The buttons are still narrower than the bottom bar's,
which are about 50 px.

**Rejected:**

- 36 px buttons — 8 px more room, but a tap area 8 px short of 44 pt.
- 32 px buttons — Obsidian's 6 px padding shrinks the icons.
- One pill from the sidebar's button to the last button — gained the most, but
  looked unlike every other header on the phone.
- Hiding **More options** — its **Pin**, and items other plugins add, would be
  lost, and only its translated label or its place could select it.

## D-270 — An iPhone or iPad run prints the glides iOS cut short with no fault (2026-12-13)

**Decision:** a run of `test:ios` or `test:ipados` ends by printing how many
glides iOS cut short with no fault, and where its report is
(`e2e-tests/ios/cut-report.ts`). The run still passes.

**Why:** iOS cuts glides in streaks of a few minutes, then not for hours, and
runs started to catch one have caught it only by chance. A cut with no fault is
one no test explains and no test fails on, so it was seen only by reading the
report. The line says when a streak is happening.

**Rejected:**

- Failing the run on such a cut — the cut comes from iOS, not the stream
  (D-188).
- Logging each script task of 1 ms or more during the glides of half the runs —
  on 2026-12-14 the three cut glides it logged showed nothing in script before
  the stop, and it cannot see WebKit's own style, layout or compositing work.

## D-271 — On iOS, the memory WebKit keeps after the stream is used is accepted (2026-12-14)

**Decision:** nothing is changed to lower the memory Obsidian keeps after the
stream has been opened and scrolled on iOS.

**Why:** measured on an iPad with `.dev/zmemory.spec.ts`, which reads Obsidian's
memory with Instruments and the page's with Web Inspector:

- Opening the stream, scrolling 20 notes and closing it leaves Obsidian's web
  content process about 140 MB larger than at launch (120 to 260 MB). Reading
  the same notes one by one without the plugin adds nothing.
- Only 19 MB of that is the JavaScript heap, mostly compiled code. A forced
  garbage collection frees nothing, and a second cycle adds 3 MB to the heap.
  The plugin keeps no old note alive; the rest is memory WebKit keeps for reuse.
- It levels off: with plain notes, three more cycles stayed at about 246 MB.
  Notes with math, tables or code added 10 to 25 MB a cycle over three cycles.
- Continuous strokes through a year of notes kept 281 MB: no more than 18 notes
  were ever drawn at once, because drawing falls behind a fast scroll.

**Rejected:**

- Unloading hidden notes during a scroll on iOS — few pile up there (D-228's 960
  were on desktop), and unloading could stop the glide.
- Splitting WebKit's memory into layers, images, code and page — nothing found
  would be acted on.

## D-272 — Notes still draw 1.5 panes ahead, to keep drawing out of glides (2026-12-14)

**Decision:** `RENDER_VIEWPORTS` stays at 1.5 panes.

**Why:** glides over notes that draw math, Bases, tables or code are cut short
more often than over plain text (`docs/TODO.md`), so the stream should draw as
little as it can during a glide. Drawing further ahead draws more during it: the
range reaches further in the glide's direction, so a glide brings more notes
into it. On an iPad, 60 flicks through lane days full of embeds
(`.dev/zahead.spec.ts`) drew 3.0 notes per glide at 1.5 panes, 3.9 at 3 and 4.0
at 6. None was cut, so cuts were not compared.

**Rejected:**

- Drawing 3 or 6 panes ahead — more drawing during each glide, and more memory.
- Filling a note's Bases and math before it nears the screen — the same as
  drawing them further ahead: only notes near the start finish before the flick.
- Drawing nothing during a glide — it already draws about the notes it brings on
  screen, so drawing fewer leaves them blank until it stops. Holding changes to
  notes during a glide is another matter: they come from sync, not the scroll.
- Carrying on a glide iOS cut short — a cut shows only once the scroll stands
  still for 4 frames, since 3 happen in glides that go on (65 times in 2,180
  glides). The text stopped for about 80 ms, then glided on, which looked no
  better than the cut (iPad, iPhone).

## D-273 — The header keeps its note until the reader moves the stream (2026-12-15)

**Decision:** changes D-254, D-256 and D-257. The note being read is held, so
the header and Calendar keep naming it, until the reader scrolls, by the step
`readerStep` counts (D-256). It is held:

- after a jump, as before;
- after a search step, on the match's note, even where the match can't be
  centered, as near the stream's top;
- before a change the reader didn't make: a note added, removed or saved, or a
  note's height changing. The view holds the note it last showed, once things
  have been still with a note. Before that, notes still settle from opening.

A note that leaves the stream is let go. A resize that changes the pane's width
lets it go too: resizing is the reader's own action, and the reflow moves
another note under the middle. A new height alone keeps it (D-257).

Where Chromium keeps the place, the first scroll after the stream opened empty
had no block to measure from, so `readerStep` counted it as 0. It now counts the
scroll's own move: at the top, nothing was corrected.

**Why:** a note added above at the top moved the scroll without moving the text,
and the header switched to the next note when the note being read was short. A
note on screen growing, from an edit in another pane, did the same. The header
said the reader had moved when they hadn't, and the edit button (D-267) followed
it. A search step near the top named the first note, not the match's.

**Rejected:**

- Remembering only that a note landed above at the top — fixes one case of the
  same fault.
- Judging the top by what shows: the first note's start at the pane's top — a
  glide passes each note's start, so the title could flicker.
- Holding through a resize — the window was changed by the reader, and a
  narrower pane can put another note in its place.

## D-274 — A new newest note out of sight is marked on Scroll to top (2026-12-15)

**Decision:** when a note newer than any in the stream arrives where the reader
can't see it, as from a sync, a dot shows on Scroll to top. A phone has no such
button, so an arrow shows before the title, which scrolls to the top when
tapped. The mark goes once any of the newest note is in the pane, however the
reader got there. It is checked once the pane is still, and again when
`ScrollAnchor` hands its shift to the scroll, which at the stream's top moves
what shows with no scroll event. A newest note not drawn yet counts as out of
sight: its block holds only an estimate of its height, and drawing it moves the
layout, which checks again.

The reader is never moved. Chromium keeps the place when a note is added above,
except at a scroll of exactly 0, where the note pushes the text down. There
`ScrollAnchor.keepingTop` moves the scroll by the new note's height in the same
task, so nothing on screen moves and the note lands out of sight, as on iOS.
Measured on desktop: at 0 the text moved 216 px; at 1 or 2 px it did not move.
Android uses Chromium too, but was not tested.

**Why:** the stream keeps the reader's place, so a note added above lands out of
sight, at the very top too. The reader thinks they see the newest note, and
nothing says otherwise. On a phone, the header slides away while the reader
scrolls down, so the arrow shows only once they scroll up or reach the top.

**Rejected:**

- Moving the reader to the new note — the text moves under them, unasked.
- Letting a note at the very top push the text down on desktop, as Chromium does
  — the same unasked move, and it differs from iOS.
- Stopping the scroll at 1 px instead of 0, so Chromium keeps the place — every
  way of reaching the top would need to stop there, and code that treats 0 as
  the top would change.
- A pill floating over the stream — clear, but it covers the text it sits on.
- A dot beside a phone's title — too small, and it crowds the date.
- Marking any note added above — an older day created mid-stream is rarely what
  the reader wants to see.
- Deciding at the first check after a note arrives — its block then held an
  estimate reaching into the pane, before the stream kept the reader's place, so
  a note that landed out of sight went unmarked: 2 of 3 iPad runs (2026-12-18).

## D-275 — Mutation testing runs under macOS's utility clamp, on 60% of the cores (2026-12-15)

**Decision:** changes D-141. On macOS, `pnpm run test:mutation` runs Stryker
through `scripts/mutation.mjs`, under `taskpolicy -c utility`, which every
worker inherits, with workers for 60% of the cores. Elsewhere it runs Stryker
plainly, on 30%.

**Why:** utility work runs at lower clock speeds and gives way to the reader's
apps, so it can spread over more cores. On a 10-core M5, the same 786 mutants:

| Setup                        | Time      | Average power | Energy     |
| ---------------------------- | --------- | ------------- | ---------- |
| 3 workers, no clamp (before) | 156–161 s | 35.5–35.8 W   | 1.6 Wh     |
| 6 workers, utility clamp     | 121–141 s | 18.4–28.8 W   | 0.7–1.0 Wh |

Power is the whole system's, from the battery's sensor; idle was 7.3 W. Under
the clamp, 6, 8 and 10 workers were the same within the noise; 4 was slower.

**Rejected:**

- Only the efficiency cores (`taskpolicy -b`) — 4.3 times slower.
- 2 workers without the clamp — a quarter less power, but 40% slower.
- 8 or 10 workers — no measurable gain over 6, and more processes.

## D-276 — Each e2e test starts from the same state (2026-12-18)

**Decision:** after each test, the fixture closes every stream view, which
cancels its timers and the changes still waiting, then waits for the update
already running. Before each test, the phone forgets the plugin's saved state,
as the desktop already did. `restoreNote` waits until the stream is told of the
restore. The phone's `rest()` also waits for the stream's timers, and `placeAt`
goes back to a note not drawn yet.

**Why:** a test could leave work for the next one. On desktop, a create the test
never waited for left its note in the vault. On the iPad, heights remembered
from earlier tests hid four tests that acted before the stream had settled, and
one that looked for a Base before its note was drawn.

**Rejected:**

- Waiting after each test until every stream timer has run — nearly doubled the
  desktop suite's time, mostly for the idle note reader and a config check,
  which change nothing the next test sees.
- Closing without waiting for the update running — an error it logs would fail
  the next test.

## D-277 — Each glide test flicks twice (2026-12-19)

**Decision:** the glide tests in `e2e-tests/ios/stream.spec.ts` make two flicks,
each from the same start, instead of three.

**Why:** each flick takes about 6 to 9 s on an iPad. A fault that hits 6 flicks
in 10, as MathJax's layers once did (D-085), is caught 83% of the time with two
flicks and 93% with three. Most checks also run in both directions and both
orientations, and the suite runs for every change to scrolling. No fault in the
logs was caught only by a later flick. Two saves about a minute a run.

**Rejected:**

- One flick — misses that fault 4 times in 10 in each test.
- Flicks in a row from where the last ended, as the climb probe does — each
  flick would start somewhere else, so a test would pass or fail by chance
  (D-216).
- Stopping the idle note reader before each flick — saved about 0.1 s.

## D-278 — On iOS, changes to notes wait for the pane to be still (2026-12-18)

**Decision:** each note has at most one change waiting, keyed by its path: its
block removed, then the note shown as it is by then. A create and a save merge
into one insert; a delete drops what waited before it. The changes apply 300 ms
after the last one. In the iOS app, they also wait until the pane is still, as
do a link that shows or hides a note and a settings change. A Base that has
settled grows, or is let go, only once the pane is still, clipped at its height
until then. A Base filling in for the first time still grows at once (D-200).

**Why:** a note or a Base row that lands above the reader mid-glide moved the
text on screen. On an iPad in portrait, climbing to the top in gentle swipes
while Sync wrote a note on each lift, the text jumped 4 times in 6 climbs, by up
to about 650 px in one frame; holding changes, 0 times in 12 (2026-12-18).
Holding did not cut fewer glides: 6 in 51 against 7 in 74. A change made while
the reader scrolls usually comes from sync, so showing it a moment later costs
little. Sync writes a new note, then its text, so merging renders it once.

**Rejected:**

- Holding only changes above the reader — where a new or edited note lands is
  known only once it is applied, and the reader cannot edit in the stream.
- A list of waiting changes — a note saved again mid-glide rendered once for
  each save.
- Growing a Base once it comes on screen — the shift would return mid-glide.
- Holding Bases' own redraws — reaches into Bases' internals.
- Keeping the place by setting the scroll mid-glide — iOS stops the glide
  (D-036).

## D-279 — An e2e test waits for a signal, never a poll or a set time (2026-12-19)

**Decision:** lint bans `expect.poll`, `toPass`, `waitForFunction`,
`waitForTimeout`, WebdriverIO's `waitFor...` and `waitUntil`, and a promise
around `setTimeout` in `e2e-tests/`. A test waits for what causes the change:
the stream settling (`untilSettled`, the phone's `rest`), an Obsidian event or
method it wraps, a browser event, or a change to the page (`untilPage` on the
phone, a `MutationObserver`). A loop that acts, then waits on a signal, is
allowed when it is bounded. A real exception disables the rule on its line and
says why: a startup step with no event, a pace that is the test's input, a
deadline, or something with no event, such as macOS hiding a window, iOS's
keyboard layer or its date picker popup. Outside `obsidian.ts` and
`ios/phone.ts`, lint also bans the signals their helpers wait on, naming the
helper.

**Why:** a poll or a sleep passes when the change comes in time, and hides why
it is late. Waiting on signals found tests that acted before the stream settled,
a note drawn before Obsidian indexed it, and a Base scrolled to before it grew.
Desktop e2e ran about a tenth faster, once waits that change nothing on screen
were left out (D-280).

**Rejected:**

- A suppressions file for the polls already there — they would never be fixed.
- Polling with a shorter interval — still passes by chance.
- Flagging a loop with only reads in it — lint cannot tell reads from waits on a
  signal: 2 of the 3 loops it flagged were not polls.
- Banning `detachLeavesOfType` outside the helpers — most uses close tabs with
  nothing opened after.
- Stopping Playwright's checks from retrying (`expect.timeout`) — about 550
  checks wait on Obsidian drawing, and each names what it waits for.

## D-280 — The settle wait leaves out work that changes nothing on screen (2026-12-20)

**Decision:** the idle note reader (D-263) waits on
`ViewTimers.startInBackground`, which `lastDueIn` leaves out, so `untilSettled`
does not wait for it. The config listener ignores `workspace.json` and
`workspace-mobile.json`, so the stream no longer checks its daily notes settings
after each layout save.

**Why:** once `openStream` waited for the stream to settle, each new stream took
2 s to settle, though its notes were drawn in 0.65 s. The reader waits 1 s
before reading, and Obsidian saves the layout about 1 s after a tab opens, which
started the 1 s settings check. Neither changes the screen, and the layout holds
no settings.

**Rejected:**

- `openStream` waiting only until the notes are drawn — tests would start while
  the stream is still busy, the race D-251 ended.
- A shorter idle time for the tests — the tests would run a setting readers
  never have.

## D-281 — The README's phone images are drawn in a phone (2026-12-20)

**Decision:** the phone stills and the phone recording are drawn inside an
iPhone's body, with an 8 px edge at a 226 px screen, circular corners and the
camera cutout (`scripts/device-frames.mjs`). The stills have a soft shadow. The
recording has none, and its outline is hard: each pixel solid or see-through.
The README shows every phone the same size, the stills two to an image (D-309).

**Why:** a plain screenshot is a rectangle, and looked unlike the phone it came
from. The edge is thinner than a real iPhone 18 Pro's, which is 4% of the
screen's width, so the screen stands out. A lossy recording spoils both a shadow
and a soft outline where a frame's changed area reaches the corners: the shadow
smudged, and about 90 outline pixels came out solid outside the curve.

**Rejected:**

- Rounded corners and a shadow, with no body — looks like a card, not a phone.
- The real edge, 9 px — read as heavy next to the screen.
- iPhone-style smoother corners — looked worse than circular ones.
- Two copies of the recording, on GitHub's light and dark page colors — keeps
  the soft outline, at a second 10 MB file.

## D-282 — The phone's stream image shows a short note and the next one (2026-12-20)

**Decision:** the README's phone image of the stream, in light and dark, starts
at the title of 2026-09-17, a short note. It shows all of that note, the line
between notes, and the start of 2026-09-16. The directory's phone images use the
same screenshots (D-243).

**Why:** the image showed one note from its title down, so nothing said the page
was a stream. Starting at a title keeps the clock's row and the header clear of
text, and keeps the header's date on the note at the top (D-241).

**Rejected:**

- Scrolling a longer note so its end shows above the next title — its lines
  showed behind the clock and between the header's buttons.

## D-283 — Phone captures start with the Do Not Disturb moon (2026-12-20)

**Decision:** each phone still, and the phone recording before its scene, waits
until the icon by the clock is the moon (`scripts/status-bar.mjs`). The USB
recording turns Do Not Disturb on, but a location arrow or another Focus can
show there instead. The arrow may still appear during the recording.

## D-284 — A Ctrl/Cmd-click on the pencil edits in a pane of its own (2026-12-21)

**Decision:** the pencil (D-267) reads its click through `Keymap.isModEvent`, as
a note's date does (D-028): Ctrl/Cmd-click opens a tab, Ctrl/Cmd+Alt-click a
split, Ctrl/Cmd+Alt+Shift-click a window. A plain click still opens the note in
the stream's tab. The new pane is made only once the edit goes ahead, and the
note opens there at the text being read (D-268).

**Why:** to edit beside the stream and keep its place on screen. The date opens
a pane of its own, but at the note's top and in the default view.

**Rejected:**

- Middle-click — the header's buttons only hear a left click.
- A setting for where the pencil opens — one more choice than a modifier key.

## D-285 — The place is read 1 px below the pane's top (2026-12-21)

**Decision:** `ScrollAnchor` finds the element at the pane's top 1 px below it
(`READ_BELOW`), and its gap rules count an element whose bottom is above that
line as ended.

**Why:** an element read exactly at the pane's top may show nothing: its bottom
is on that line. The gap rules measured from the pane's top while the hit test
read 1 px below, so with an element's last pixel at the top and a gap below it,
neither matched. The anchor then kept the whole note, and the text moved by
whatever grew above it. The sweep across a note's end found it.

**Rejected:**

- Reading at a third or half of the pane — the platform keeps a place near the
  top on desktop, and a change on screen would push text up out of view.
- Comparing tops against the line too — a hidden part starting exactly at the
  pane's top would no longer be kept.

## D-286 — A hidden title at the pane's top keeps the note's text (2026-12-21)

**Decision:** with the pane's top in the hidden title of a note drawn from its
end (ADR 0022), `ScrollAnchor` keeps the text at the top of the note's content.

**Why:** that text stays put while slices are drawn above it, and lands next to
the title when the note is laid out from its top. The note's top was kept
before: a note estimated taller than it is then moved what shows by the
difference as it landed. The sweep into a note drawn from its end, laid out as
`styles.css` lays it out, found it.

**Rejected:**

- The note's top — it moves when the note lands.
- The title — it rises above each slice, so the text would jump with every
  slice.

## D-287 — Every iOS run records the device's CPU and memory (2026-12-22)

**Decision:** the iOS tests' setup records Instruments' Activity Monitor for the
whole run, into `test-results/ios-runs/<stamp>-activity.trace`.
`.dev/activity.py` prints the seconds around a moment.

**Why:** glides are cut in streaks that come without warning and last minutes,
so only a recording that is always on catches one. The iPad's system log shows
which processes were busy, not how much CPU or memory they used. The recording
costs about 14% of one core on the device, about 1 MB a minute, and a minute
more at the end of a run.

**Rejected:**

- Recording WebKit's timeline — it slowed WebKit too much to trust.
- Recording only when asked — a streak would be over before it started.

## D-288 — In a streak, the hunt flicks the stream and a plain note in turn (2026-12-22)

**Decision:** `.dev/hunt.sh` runs `e2e-tests/ios/trial/control.spec.ts`, which
alternates flicks between the stream and Obsidian's reading view of a plain
note. A cut in the plain note too means the cause is outside the plugin.

**Why:** cuts came with nothing drawn, and strokes failed to glide at all, so
the page's changes cannot explain every cut. The lead, Apple Intelligence's work
on the Neural Engine, affects the whole device. The control answers within the
streak.

**Rejected:**

- Replaying a cut glide in Safari (`e2e-tests/ios/replay/`) — it can find only a
  cause in the page, and it ran after the streak had ended: 0 of 12 cut, 30
  minutes later.

## D-289 — Show in stream opens at its note as Back opens at its place (2026-12-21)

**Decision:** changes D-082 for Show in stream. It hands the view a place, the
note's top at the pane's top, as Back does (D-048). The view scrolls there
before any note is drawn, then draws the note in place, and its Bases fill in on
screen. Jumps and search steps while reading still draw their note first.

**Why:** Show in stream drew its note and waited for its Bases before it
scrolled, so the stream's top showed meanwhile: 4 frames in Chromium, and 1.1 to
1.3 s on an iPad for a note with 7 Bases. There, the note was far from the top
of the pane, so it was unloaded once drawn, then drawn again, and its Bases
loaded twice. Now the iPad shows the note's block from the first frame and its
text within 300 ms. Obsidian's own reading and editing views also draw the text
first: those 7 Bases take 400 to 570 ms to fill in there.

**Rejected:**

- Hiding the stream until the move arrives — an empty pane for up to 1.2 s.
- Keeping the note from being unloaded while it is drawn — the top still shows
  for about 0.8 s.
- Not drawing the top notes while the move is on its way — their empty blocks
  still show for as long.

## D-290 — A jump scrolls to its note first, as Back does (2026-12-21)

**Decision:** changes D-082, as D-289 did for Show in stream. Jump to date and a
day clicked in Calendar scroll the note's top to the pane's top in one step,
before it is drawn, through the code Back uses. The note window then draws it as
for any scroll, and its Bases fill in on screen. Only a search step still draws
its note first: it needs the drawn text to find its match. `scrollIntoPlace` and
`keepInPlace` now only center a match.

**Why:** a jump drew its note while the pane was still elsewhere. A note far
away was then reported far, unloaded once drawn, and drawn again, as Show in
stream was on an iPad before D-289. `tests/stream/jump.integration.test.ts`
shows this on the earlier code: the note drawn twice, and the notes at the
stream's top drawn too. Back, Show in stream and jumps now reach a note the same
way.

**Rejected:**

- Keeping D-082, and keeping the note drawn while the jump waits for its Bases —
  another state in the note window, and the pane stays at the old place while
  the Bases load.

## D-291 — Integration tests run the stream with its real note window (2026-12-21)

**Decision:** `tests/**/*.integration.test.ts` run real parts of the stream
together in jsdom, and fake only Obsidian, the renderer and the layout. Each
note's position follows the pane's scroll, and a fake IntersectionObserver
measures each observed element against the pane every frame, reporting only
changes, as the browser does. They check the order of events between parts,
never what is visible (ADR 0002). One is added where two parts depend on each
other and the unit tests of each fake the other.

**Why:** the double draw of D-289 and D-290 lay between `NoteStream` and
`NoteWindowManager`. The unit tests of each fake the other, mutation testing
only checks each side against its fakes, and e2e in Chromium showed 4 frames at
the stream's top but not the cause. Only the iPad suite found it, in about 20
minutes; the integration test finds it in about 50 ms.

**Rejected:**

- A layer of integration tests across the project — jsdom has no layout, so each
  one needs a layout faked, which only pays off where parts depend on each
  other.
- A fake observer that reports only what each test tells it — the first version
  did, and passed on the code with the double draw.

## D-292 — An iOS run leaves out the tests of its own tools (2026-12-22)

**Decision:** `test:ios` and `test:ipados` run every test of the plugin, and
leave out `harness.spec.ts`, which tests the test tools. `test:ios:harness` runs
it, when the helpers in `e2e-tests/ios/` or the scroll anchor change: the
reader's follower reads the anchor's internals.

**Why:** an iPad run took about 19 min, 2 of them in `harness.spec.ts`, which
can't fail from any other change to the plugin.

**Rejected:**

- A short core run for each change, and the full one before a release — each
  test of the plugin was found to check a valid case, so a change could break
  one unseen.
- Dropping device tests that have a desktop twin — Chromium and iOS's WebKit may
  behave differently.

## D-293 — The keyboard resizes the stream like any other change of height (2026-12-22)

**Decision:** when the on-screen keyboard shortens the pane, the note window
works out its distances and estimated heights again, as for a turn or a split.

**Why:** skipping it gains too little. Measured on an iPad in landscape, where
the pane went from 696 to 213 px, with and without the recalculation:

- Opening and closing search took about as long either way, and the place was
  the same after.
- With it, three far notes were unloaded, and flicking back up drew them again:
  19–24 slow frames (over 25 ms) in the climb, against 16–18, in 3 runs each. No
  empty note reached the screen.
- Flicking down showed no difference, but only one note had been unloaded below.

**Not measured:** an iPhone, where the keyboard takes less of the pane.

**Rejected:**

- Keeping the distances between Capacitor's `keyboardWillShow` and
  `keyboardWillHide`, which came about 370 ms and 80 ms before the resize —
  built, and it worked for search. But Obsidian's API doesn't promise these
  events, and a turn or a split while the keyboard is up would be ignored until
  the next resize.
- Ignoring every resize that only shortens the pane — a pane split for good
  would keep notes drawn too far away.

## D-294 — Every test script saves its full output (2026-12-22)

**Decision:** each `test` and `test:*` script runs through
`scripts/test-log.mjs`, which copies what it prints to
`.dev/logs/<script>-<start time>.log` as well as the terminal. A Playwright
run's log and report share the same time. CI writes no log.

**Why:** a failure should be read from the first run, not from a second one.
Playwright's report leaves out the build and type check before it, and is
missing when a run is stopped early.

**Cost:** the tests write to a pipe instead of the terminal, so progress that
redraws in place is printed as plain lines. Logs are deleted by hand.

**Rejected:**

- `tee` in each script — the shell returns `tee`'s exit code, so a failed run
  would pass, and not every `sh` has `pipefail`.
- macOS's `script`, which keeps the terminal's live progress — it saves the
  codes that move the cursor, and its options differ on Linux.
- A bash script with `pipefail` and `tee -i` — it is shorter and would work, but
  it merges errors into the output, needs another step to keep colors out of the
  log, and the repo's other scripts run on Node.

## D-295 — A drawn note's first resize report still tells the anchor (2026-12-22)

**Decision:** a browser's `ResizeObserver` reports each element once as it
starts watching it. `NoteWindowManager` treats that report like any other, so
the anchor is told `resized()` a second time after a note is drawn, even when
nothing moved.

**Why:** the content may have moved since the note was pinned, with the note's
height unchanged, and then this report is the only notice of it. When nothing
moved, the anchor shifts nothing.

**Not measured:** what the extra call costs. The report already makes the note
measure itself again, which would still be needed.

**Rejected:** staying quiet when the height is unchanged — it would miss that
move, or need more state to tell the two cases apart.

## D-296 — A search step's note is not unloaded while the step waits for it (2026-12-22)

**Decision:** adds to D-082. While `NoteStream.ready` draws a search step's note
and waits for its Bases, `NoteWindowManager.keepDrawn` keeps the note from being
unloaded, however far from the pane it is. The step lets go of it before it
scrolls. A note still far away 300 ms later is unloaded as before.

**Why:** a note loaded for the step was reported far once drawn, and unloaded
300 ms later, while its Bases still filled in. It was then drawn again, and its
Bases loaded twice: in 3 of 3 steps on an iPad to a note with 7 Bases.

**Rejected:**

- Scrolling to the note first, as jumps do (D-290) — the note's top shows before
  the match is centered (D-082).
- A longer wait before any note is unloaded — it only moves the limit, and keeps
  more notes drawn (D-032).

## D-297 — A centered match listens for height changes, and does not observe the stream (2026-12-22)

**Decision:** `keepInPlace` hears that a note changed height from
`NoteWindowManager.onLayoutMoved`, which now takes several listeners and also
tells of a note added. It still observes what is above the match in its own
note.

**Why:** it observed the stream's size. When a note's content changed size, the
note was re-pinned in that resize report, which resized the stream. The stream
is above the content in the DOM, so the browser left its report for the next
frame, and WebKit logged "ResizeObserver loop completed with undelivered
notifications". On an iPad, a search step to a note with 7 Bases logged it in 8
of 8 runs of its test before, and in 0 of 5 after. The scroll anchor stopped
observing pinned notes for the same reason (`SizeWatch.pinned`).

**Nothing is missed:** a note keeps its placeholder's fixed height while it is
drawn, and is pinned in the task that ends the draw. After that, only a re-pin
changes its height (ADR 0013), and each one that does tells the listeners.

**Rejected:**

- Ignoring the error in the tests — the match was checked again a frame late.
- Centering again in the next frame — the match would show out of place for one
  frame.

## D-298 — Obsidian fills the menus of titles and links (2026-12-23)

**Decision:** changes D-028. A link's menu is filled by Obsidian's
`handleLinkContextMenu`, on every version. A title's menu is filled by the
`file-menu` event. Before Obsidian 1.16.1, the plugin first adds "Open in new
tab" and "Open to the right" to it. A link to a missing note offers to create
it, as Obsidian's links do.

**Why:** since 1.16.1, Obsidian adds all of its open items to a file menu or, if
the menu already has one, none. The stream's menus had their own, so "Open in
new window" was gone. Left to Obsidian, they also get the items it adds later,
such as "Copy link".

**Rejected:**

- Adding "Open in new window" in the plugin as well — it copies Obsidian's menu,
  and would fall behind again.
- No open items from the plugin on any version — before 1.16.1, a title's menu
  would offer only a new window.
- `handleLinkContextMenu` for titles too — the menu would lose "Delete", and
  offer "Show in stream" for a note already in it.

## D-299 — On iOS, holding a link or title opens its menu (2026-12-23)

**Replaced by D-305.**

**Decision:** replaces D-093. On iOS, links and titles in the stream cannot be
dragged (`-webkit-user-drag: none`). Obsidian then sends the `contextmenu` event
for a held finger, and the stream opens the same menu as for a right-click.
Nothing in the stream can be selected until the next touch (`HeldMenu`). Holding
any other text still selects it.

**Why:** Obsidian's Reading view does this. D-093 said Obsidian sends
`contextmenu` only for what its drag manager handles. It has a long-press timer
for the whole page, in 1.14.4 too, but iOS starts to drag a link first, and that
cancels the timer. On an iPhone, once the drag was off, iOS's Copy bar covered
the menu, because the held word was selected.

**Rejected:**

- Handing the drag to Obsidian's drag manager, as Reading view does — also one
  menu, but a private API. Its links can be dragged into a note; these cannot.
- Making only the held link unselectable — iOS selects the word beside it, such
  as the "'s" after a name.
- Only clearing the selection as the menu opens — iOS selects the word again
  when the finger lifts.

## D-300 — The notes do not inherit the masks of a phone's bars (2026-12-23)

**Decision:** the stream's container sets `--view-top-fade-mask` and
`--view-bottom-fade-mask` to `none`.

**Why:** as a scroll starts, Auto full screen hides the bars, and Obsidian
changes both variables on the body. Every element inherits them, so the browser
worked out every note's styles again. On an iPhone with Obsidian 1.16.2 that
took 26 ms in the stream, and 7 ms in a plain note. Each of six slow drags
paused for about 40 ms as it started. With the variables set, it took 5 ms, and
none of six drags paused there. Only elements around the container use the
masks, so nothing looks different.

**Rejected:**

- Reporting the scroll to the navbar later — the pause would come later in the
  same scroll.
- Not hiding the bars — a note hides them (D-249).

## D-301 — A place the page is too short for is kept until more notes load (2026-12-23)

**Decision:** drawing a smaller shift can make the page shorter, and iOS then
pulls the scroll back. The scroll anchor checks for that after each shift it
draws. If more notes are still to load, it keeps the place it had, and puts it
back once they do.

**Why:** a jump loads notes only as far as the note jumped to. On an iPhone, the
end of the note above is under the header, so it draws first, and the stream is
shifted down. When the note jumped to then draws shorter than its estimate, that
shift gets smaller. The anchor missed the second pull back, took the note above
as the reader's place, and the jump ended up to a note's height away. On an
iPhone, 4 of 4 jumps past a tall note not yet measured missed.

**Rejected:**

- Loading the next notes before the jump — every jump would wait for them.
- Scrolling again once the notes have drawn — the text would jump on screen.

## D-302 — With the native interface, a phone's header keeps only the pencil (2026-12-23)

**Decision:** on a phone with Obsidian's native interface, the header shows
**Edit current note** beside Obsidian's own two buttons. **Find in stream** and
**Jump to date** are in More options ("⋯"), on every phone. **Edit current
note** is there too, so the menu lists all of them, as a note's menu repeats its
header's button to edit. An iPad and desktop keep all their buttons.

**Why:** iOS draws the buttons itself, about 54 px each, and a plugin cannot
change that width. With all five, 36 px were left for the title, and a full date
needs about 119 px. With three, it fits. More options also did nothing on an
iPhone: the stream's menu was empty, and iOS does not open an empty menu.

**Rejected:**

- Narrower buttons, as in D-269 — the page no longer draws them.
- Moving them to the bottom bar — its buttons are the user's own choice, for the
  whole app.
- Changing the "+" button into a pencil — Obsidian has no public way to do it.

## D-303 — Pick a date is a row above the dates where iOS draws the field (2026-12-23)

**Decision:** when Obsidian gives the list of dates a native search field, the
calendar button moves above the dates, as a row named **Pick a date**. The list
opens with the keyboard up there.

**Why:** Obsidian hides its own search field then, and the calendar button is in
it. iOS opens its date picker only from a tap on the date input itself, so the
button has to stay in the page. The search field gets the date once the picker
closes: Obsidian moves the focus to iOS's field at every change, which closed
the picker as it opened. The keyboard opens for each of Obsidian's own lists
too, and no public API stops it.

**Rejected:**

- Turning the native field off for this list — only through a private API.

## D-304 — Search is named "Find in stream", with Obsidian's icon (2026-12-23)

**Decision:** replaces D-066. The header's button and the item in More options
are named **Find in stream**, with the icon of a page and a magnifying glass
(`file-search`).

**Why:** it does for the stream what **Find in note** in a note's menu does for
a note, so it has the same icon and a matching name. iOS has its own symbol for
this icon, and none for the old one.

**Rejected:**

- Keeping `text-search` (D-066) — nothing else in Obsidian has it, so a reader
  has to learn it.
- A plain magnifying glass — in a phone's navigation bar, it opens a note.

## D-305 — On iOS, a held link or title opens its menu when the finger lifts (2026-12-23)

**Decision:** replaces D-299. iOS picks a held link up to drag it. If the finger
then lifts within 5 px of where it was, the stream opens the menu
(`openMenusOnLift`). From the pick-up until the next touch, nothing in the
stream can be selected. If no menu opens, as for a web link or a tag, iOS
selects the held word, as in Reading view.

**Why:** a link in a note's editing view does this: one vibration as iOS picks
it up, and one as the menu opens. With dragging off (D-299), iOS vibrated as it
selected the word, and again as the menu opened with the finger still down. On
an iPad and an iPhone, a held link in the stream now vibrates and opens its menu
at the same points as a note's.

**Rejected:**

- Handing the drag to Obsidian's drag manager, which does the same — a private
  API.
- Hiding the card iOS shows for a dragged link, with its address inside the app
  (`capacitor://localhost/…`) — Reading view shows it too. It took an empty drag
  image, and a label of the stream's own that follows the finger.
- Letting iOS select the word, as Reading view does — its handles show beside
  the menu.
- A menu for held web links and tags — Obsidian's Reading view opened none on an
  iPad or an iPhone.

## D-306 — With the native interface, the title fades where it is (2026-12-23)

**Decision:** with Obsidian's native interface on, the stream's header blurs and
fades in place, over 0.2 s after a 0.05 s delay. It moves off the screen only
once it cannot be seen, and back before it can.

**Why:** iOS blurs and fades its buttons and bottom bar where they are. The page
draws the title, and Obsidian slides the page's header up. So the title left
upward, and came back later than the buttons beside it. The times come from a
film of an iPhone's screen with Obsidian 1.16.2. In a film of the change, the
title and the buttons fade together.

**Rejected:**

- Not moving the header at all — Obsidian's tap area for showing the bars again
  is placed for a header that has moved.
- The same without the native interface — Obsidian slides all of the header
  there, so the title already matches.

## D-307 — The scroll still pauses for a frame as a phone's bars hide or show (2026-12-23)

**Decision:** left as it is.

**Why:** filmed on an iPhone with Obsidian 1.16.2, the text stops for about one
frame, 20 to 50 ms after the bars start to hide or show, then catches up. That
is at the start of a scroll and at each change of direction. A plain note does
the same, by as much. It stays with the masks, the header's animation and iOS's
own bars all turned off, and goes only when Obsidian does not hide the bars.

**Rejected:**

- Keeping the bars on screen in the stream — a note hides them (D-249), and a
  reader who prefers that can turn off Auto full screen.

## D-308 — On a phone, the line is about midway between two notes (2026-12-23)

**Decision:** changes D-012 on phones: 4rem below the line, not 3rem, and 4rem
and 4 px above it, whatever the note ends with. Other screens keep D-012.

**Why:** a jump puts a note's title just below the floating header, 44 px tall.
With 3rem, the line above the note passed through the top of the header. With
4rem, on an iPhone, the line is about 9 px above the header, and the title 11 px
below it.

Text has blank space under its letters, and a title above them, but a box, such
as a linked mention, a callout or code, has none. So about 71 px shows below the
line, 68 px above it after a box, and 74 px after text.

**Rejected**, the first three seen on an iPhone:

- 3rem, with the header midway between the line and the title: 1 to 3 px on each
  side.
- 3.5rem: clear of the header, but tight.
- A jump that stops with the line below the header: the end of the note above
  shows behind the clock.
- 4rem above the line too: after a box, the line looked closer to the note above
  it.
- More space after each kind of box: exact, but a rule for each kind.

## D-309 — Two phones in the README share one image (2026-12-23)

**Decision:** each pair of phone stills is one image, 650 px wide in the README
(`scripts/readme-phones.mjs`). The single still and the recording are narrower,
so every phone shows the same size (D-281).

**Why:** the plugin directory shows every image as a block, so two images in a
paragraph stack at any width. One image stays whole, and shrinks with the page:
tried on the live directory page and on GitHub, at 1440 and 390 px.

**Rejected:**

- Two smaller images: 350 px, down from 385, still stacked.
- A table: the phones sit side by side, but its lines and headings look odd
  around pictures.

## D-310 — The domutils warnings are dismissed (2026-12-24)

**Decision:** extends D-166. The warnings on `domutils` 3 are dismissed, not
overridden.

**Why:** the fix is in `domutils` 4.1, a major version past the 3 that `cheerio`
1.2.0 asks for. The warnings are about slow work on large or deeply nested
pages. `webdriverio` loads `cheerio` in `getHTML()`, which our tests never call.

**Rejected:**

- An override to `domutils` 4 — untested with `cheerio`, for warnings our tests
  cannot trigger.

## D-311 — More options lists the header's buttons on every device (2026-12-25)

**Decision:** extends D-302. On every device, the stream's More options ("⋯")
lists the header's buttons by name: **Scroll to top**, **Find in stream**,
**Jump to date** and **Edit current note**. The buttons stay in the header, and
the items are in their order, from the left. A phone's header has no **Scroll to
top**, but its menu does, in the same place.

**Why:** Obsidian has no items of its own for the stream's menu, and an empty
menu does not open, so a click on "⋯" did nothing on desktop. With the pencil
last in the header but first in the menu, the order looked wrong. On a phone,
the only other button for **Scroll to top** is a tap on the title, which is easy
to miss.

**Rejected:**

- Hiding "⋯" — other plugins can add items to it.
- **Scroll to top** in a group of its own, below the others — the menu would
  differ from the header.

## D-312 — The settings end with a link to the user guide (2026-12-25)

**Decision:** the last row in the plugin's settings, **User guide**, opens the
README on GitHub in the browser, at its **Use** section.

**Why:** some things cannot be seen in the stream, such as a tap on a phone's
title, or what counts as an empty note. The part above **Use** is for people who
have not installed the plugin yet.

**Rejected:**

- A welcome screen or tips — people close them before they need them.
- The README shown inside Obsidian — its pictures do not come with the plugin.
- An item in More options — the items there are the header's buttons (D-311).

## D-313 — iOS stops a scroll when low memory makes WebKit swap the pane's layer (2026-12-27)

**Decision:** the stream goes on drawing during a scroll as before: drawing is
not the cause. The fix to try is a pane with no background of its own
(`docs/TODO.md`).

**Why:** on iOS, WebKit gives an element that draws something a tiled layer once
it is over 1280 px wide or tall, but over 1024 px while less than 35% of the
device's memory is free (`GraphicsLayerCA::sizeRequiresTiledLayer`). The pane's
longer side is between the two on an 11-inch iPad: 1180 px in landscape, and
about 1056 px in portrait (estimated). So each time free memory crosses 35%,
WebKit makes the pane a new layer and moves the scroll view into it, and iOS
stops any scroll view that is moved.

- **Seen in an app of our own** (`.dev/why`), a WKWebView with a saved copy of
  the stream that logs calls to its scroll view. In both stops it caught,
  WebKit's update of the layers moved the scroll view mid-scroll. The second log
  names the layers: the pane's own was replaced.
- **Brought on at will:** the app used up memory and freed it while the page
  scrolled by script. The layer was swapped at 11 of 11 crossings of 35%, and at
  0 of 4 with no background on the pane.
- **It fits the streaks:** they would be the minutes when free memory stays
  close to 35%. Memory was not measured during a stop.
- **Portrait is likely affected too**, but the swap was tested only in
  landscape. In the saved iOS runs, 45 of 2,001 glides were cut with no fault in
  landscape, and 7 of 412 in portrait. Most do not say which device ran them.
- **Not yet shown in Obsidian**, where the app's logging cannot run. An iPhone's
  pane should be under 1024 px both ways, so this would not explain a stop
  there.

**Measured before the cause was known**, on an iPad:

- **Stops follow iOS's background work.** Of 260 flicks near a Base, 8 of 69
  stopped in the busiest quarter of each run, and 1 of 191 in the rest. Apple
  Intelligence's language model ran at 3 of the 9. Other jobs, such as data sync
  and Spotlight, ran at most of the others.
- **Neither a busy iPad nor Apple Intelligence brought them on when forced.** On
  2026-12-27, over a Base:
    - Installing and removing a small app again and again took the CPU other
      processes used from about 130% to 500%: 0 of 50 flicks stopped with it, 3
      of 50 without.
    - An app of our own ran Apple's on-device model for 10 s before the flicks:
      0 of 48 stopped after it, 4 of 48 after the same app doing nothing. All 4
      came in the first of 8 rounds, so switching apps is not enough either.
    - Both streaks began as heavy background work ended. The flicks of the day
      before did not show that: 1 of 12 stopped after such a drop, 9 of 368
      otherwise.
- **A Base makes a stop likelier, but is not needed.** In turn with the stream
  over a Base (6 of 60), the stream without one and a plain note had 0 of 60
  each. But a glide over plain text was cut on 2026-12-15.
- **The finger can still be down.** 8 of the 9 scrolls had stopped by the lift,
  three of them after one frame at the start of a slow stroke, while the page
  went on receiving the touch.
- **A Base's toolbar button is not the cause.** 0 of 100 flicks from one
  stopped, and 3 of 100 from plain text.
- **Late frames before a flick go with stops.** 20% were cut after 3 or more
  frames over 50 ms in the 5 s before, 5% after fewer. They are not the cause:
  with the page kept busy on purpose before the flick, 5 of 25 were cut, and 4
  of 25 without (2026-12-14).
- **A script can move the page after a stop faked under the finger.** On an iPad
  on 2026-12-27, a frame of `overflow: hidden` mid-drag killed the scroll in 24
  of 24 strokes. In the 12 of them where a script then wrote the scroll, iOS
  undid no write. A glide from the lift went 1,165–1,280 px, against 1,541–1,626
  untouched. Not yet shown after a real stop.
- **Ruled out earlier:** the stream's shift, a new note at the top, scroll
  writes, scrollable boxes, and any difference in the touch. On 2026-12-21, 6 of
  29 glides were cut in minutes when Apple Intelligence was busy, and 8 of 557
  when it was quiet.

**Rejected:**

- Holding Bases' table redraws while the stream scrolls — it relies on
  Obsidian's internals, and showed no gain in the streak of 2026-12-14: 22 of 70
  glides were cut with it, 13 of 72 without. That rules out a large gain where
  notes draw ahead, which had 31 of the 35 cuts. Over a Base already drawn, only
  4 were cut (1 with, 3 without), too few to tell. The hold also began only once
  the pane had scrolled, so the first redraw was probably not held.
- Drawing heavy notes only once the pane is still — 2 of 180 cut with it, 3 of
  180 without (2026-12-21). All 5 came in one streak of about 10 flicks, too few
  to compare. None had anything heavy drawing, so this could not have saved
  them. A note already drawn was not affected.
- Carrying the glide on — looked no better than the cut (D-272).
- Gliding on from the lift when the scroll died under the finger (2026-12-27) —
  filmed on an iPad with a faked stop, it looked better than a dead flick, but
  the text stood still for about 65 ms first. The wait cannot be much shorter: a
  healthy flick stood still for up to 40 ms around the lift. It would add code
  to every flick for a stop that a second flick gets past. The tests' flicks
  stopped 17 times in 576 on 2026-12-26 and 27; how often readers meet one is
  not known.
