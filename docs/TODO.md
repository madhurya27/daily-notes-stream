# TODO

## Bugs

Most important first. Problems on iOS that last only a frame or two wait until
there is a screen recording of them (D-099).

- [ ] On an iPad, right after a plugin update while a sync brought in a new
      newest note, scrolling down from that note with the keyboard's trackpad
      stopped at its Base, every time, until it went away minutes later
      (2026-12-20). Maybe the Base's first draw left a box that could scroll. An
      iPad experiment did not bring it back: the plugin reloaded, a new note
      with two Bases synced before, during or after, then gentle flicks both
      ways (0 of 96 cut).
    - **When it happens, stay on that spot; don't scroll on.** Plug the iPad in,
      and run `IOS_DEVICE=iPad pnpm run probe:ios` with the stream there. Scroll
      with the trackpad while the iPad shows "Recording". It prints each stretch
      where the trackpad scrolled and the pane stayed still, and saves what
      changed before it, in `test-results/probe/`.
- [ ] As a long note draws from its end, a Base below the pane's top pushes the
      text up, and the anchor holds the text, which moves the tail and the next
      note down: 128 px in 1 of 8 hard flicks (D-203). With its tail on screen,
      the note could hold its tail instead. On 2026-11-02, 32 runs of two
      four-stroke flicks on an iPad in portrait never moved it 30 px, so wait
      until it shows again.
- [ ] Find why iOS sometimes stops an iPad glide dead within 300 ms of the lift.
      Cuts come in streaks of a few minutes, then none for hours, so a run
      outside a streak rules nothing out. A run that sees one prints it at the
      end (D-270).
    - **In a streak, run `.dev/hunt.sh` at once.** It flicks the stream and
      Obsidian's reading view of a plain note in turn
      (`e2e-tests/ios/trial/control.spec.ts`): a cut in the plain note too means
      the cause is outside the plugin (D-288).
    - Lead: Apple Intelligence's notification summaries, which load a model onto
      the Neural Engine. On 2026-12-21, 6 of 29 glides were cut in minutes when
      it was busy, 8 of 557 when quiet. Not the only cause: two streaks had it
      quiet. Next, turn off Settings → Notifications → Summarize Notifications,
      and see whether streaks still come.
    - Ruled out: the stream's shift, a new note at the top, heavy notes drawing
      during the glide (a trial on the branch `feat/defer-embeds-in-glides`),
      scroll writes, scrollable boxes, and any difference in the touch. Some cut
      strokes never glided at all, with nothing drawn.
    - Still linked: cuts are likelier after late frames, 20% after 3 or more
      frames over 50 ms in the 5 s before the flick, against 5% after fewer.
    - Two tests once had a stroke barely move the stream (0–31 px):
      `stream.spec.ts`'s swipe on a link in a Base (4 times to 2026-12-03) and
      `jump.spec.ts`'s hard flick while owing (once). Neither has failed since.
      If one does, compare it with the recording.
    - To measure a streak: every iOS run records the iPad's CPU and memory in
      `test-results/ios-runs/<stamp>-activity.trace`, read with
      `python3 .dev/activity.py <trace> <HH:MM:SS>` (D-287). In a run with no
      cut, the iPad averaged about 150% CPU (100% is one core of eight) and used
      4.4–5.6 GB of memory, 1.2–1.35 GB of it compressed. The iPad's system log
      needs
      `sudo /usr/bin/log collect --device-udid <udid> --start "<local time>"`,
      run in Terminal.
- [ ] On an iPad, a flick that starts on a Base's toolbar button sometimes never
      scrolls the page: 5 times on 2026-12-13, 4 of them in a row, with nothing
      synced or drawn during the stroke. Every other flick that day started on
      the same button and glided. Obsidian's tap handling may catch the drag, as
      it does for `.clickable-icon` (D-113). Or a streak, as in the glide-cut
      item: 4 in a row, on a day with one. Check the next against the recording.
- [ ] When `GlideCarry` runs near the top while the main thread is busy, as
      during a sync, the text stops for about 330 ms: 2 of 6 iPad flicks on
      2026-12-13 with 300 ms blocks of work. A step makes up at most 33 ms, so a
      busy frame is lost instead of caught up (D-192's known limit).
- [ ] Remove the outline Obsidian draws around a property under the pointer: it
      suggests the property can be edited, which the read-only stream doesn't
      allow. Check desktop and the phone layout.
- [ ] Back sometimes shows the note above the place in the middle for one frame,
      before the restored notes settle their heights: 4 runs in 10 on the phone
      runs in Chromium, none on desktop. Seen only in tests. Show in stream and
      jumps open the same way (D-289, D-290), so they may do the same.

## Flaky tests

Seen only in tests or on CI. Most important first; removing the retry comes
last, once the others are fixed.

- [ ] Remove the retry every e2e test gets on CI (D-233) once 10 commits in a
      row have no test that passed only on a retry. CI runs on `main` and `dev`,
      often on the same commit, so this counts each commit once, flaky if any of
      its runs was:

      ```bash
      gh run list -w ci.yml -s success -L 60 --json databaseId,headBranch,headSha --jq '.[] | select(.headBranch == "main" or .headBranch == "dev") | "\(.databaseId) \(.headSha)"' |
        while read id sha; do
          job=$(gh run view "$id" --json jobs --jq '.jobs[] | select(.name == "e2e") | .databaseId')
          [ -n "$job" ] && echo "$sha $(gh api "repos/{owner}/{repo}/check-runs/$job/annotations" --jq '[.[] | select(.title == "Flaky e2e test")] | length')"
        done | awk '!($1 in seen) { order[++n] = $1 } { seen[$1] += $2 } END { for (i = 1; i <= 10 && i <= n; i++) print substr(order[i], 1, 8), "flaky:", seen[order[i]] }'
      ```

      Tests that passed only on a retry, from 2026-12-02 to 12-21:
    - `stream.spec.ts`'s "takes a note a few panes above out of the layout
      mid-glide", on desktop, in 4 commits, last on 12-15: the 12,143 px note at
      the top was never hidden during the 1.5 s glide. The glide steps on a 16
      ms timer and ends one pane past the hiding distance, but 10 runs each on a
      CPU slowed 6x and 20x passed. It failed the same way on mobile in CI
      run 44383145164. Locally the note is hidden about 80 ms before the glide
      ends. On CI, each failure with the log hid it 100–170 ms after the glide
      ended: late, not never. Hiding waits for a frame, so the log now also
      lists each frame over 50 ms, with the scripts that ran in it, and each
      note read. It became more frequent after `38c51d3` (idle reads): 4 of 12
      runs, against 2 of about 33 before. Delete that log once this is fixed.
    - `view-title.spec.ts`'s "keeps its note as a note above grows" (12-17) and
      "a section above is folded" (12-04), and `jump.spec.ts`'s "puts the date
      input under the calendar icon, where a tap lands" (12-20), on mobile, once
      each.

## Test tooling

How the checks run, not the plugin.

- [ ] Save each `test:*` script's full output to `.dev/logs/<script>-<time>.log`
      by default, still shown in the terminal, so no run overwrites another's
      log. Playwright already keeps each run's report and artifacts apart; the
      log adds the build and type check before it, and a run stopped before its
      report. Not on CI.
- [ ] Decide whether `NoteWindowManager` should stay quiet on a resize report
      where nothing changed. A browser's `ResizeObserver` reports each element
      once as it starts watching it, so after notes are drawn and pinned, the
      anchor is told `resized()` once more with nothing moved (the
      `heard && !told` branch). The unit tests' observer stubs never send that
      first report, so "tells the anchor in that task" passes while Obsidian
      tells it twice. Then make the stubs send it.

## Integration tests

Where two parts depend on each other and the unit tests of each fake the other
(D-291). Most important first. Move `LayoutObserver` out of
`tests/stream/jump.integration.test.ts` once a second file needs it.

- [ ] **Back, with the note window.** `returnTo` scrolls once and leaves the
      place to the note window and its scroll anchor as notes draw around it.
      Reproduce the TODO bug above, where Back shows the note above its place
      for a frame. Also with no heights remembered, and with a place near the
      end of what was loaded.
- [ ] **A search step, with the note window.** Only search still draws its note
      and waits for its Bases before scrolling (D-082), then keeps the match
      centered while Bases fill in. Check that the note is drawn once, and that
      the match stays centered. `stream-search.test.ts` fakes the stream.
- [ ] **A vault change, with the note window.** A note added, removed or saved
      above the place while notes are drawn and pinned: the place stays, and a
      saved note is drawn again once. `note-stream.test.ts` fakes the window.
- [ ] **Loading as the reader scrolls.** The loader adds a batch as its sentinel
      comes near (D-229), and the note window draws what comes on screen.
      `note-stream.test.ts` fakes the loader too.
- [ ] **The note window, with the real renderer.** A long note drawn in slices
      (ADR 0020) or from its end (ADR 0022), and a Base that resizes and re-pins
      its note (D-108). `note-window.test.ts` fakes the renderer. Needs
      Obsidian's `MarkdownRenderer` faked well enough to draw sections.
- [ ] **The header, with the real stream.** The view names no note while it
      moves to a place it was handed, then names the note there (D-254, D-256).
      The view's tests replace the stream's moves with spies.

## To measure

Changes worth making only if a measurement shows a cost.

- [ ] Keep the note distances and estimated heights while the keyboard is open.
      It shortens the pane only for a while, for search or Jump to date, but
      `NoteWindowManager.onResize` recalculates both, as for any new height. On
      an iPad, the pane went from 696 to 213 px, and four drawn notes were
      unloaded. Only for the keyboard: a turn or a resized split still
      recalculates. Measure first what opening and closing search costs, and
      find how to tell the keyboard from another resize. Search must still know
      what the keyboard covers (D-179).
- [ ] One `ResizeObserver` for all of a view's Bases, instead of one each
      (`BaseSlot` in `note-bases.ts`). A tab would have at most six observers,
      however many Bases its drawn notes hold. Measure first with `test:memory`
      and `SCROLL_COST=1 EMBEDS=1` on a note with many Bases: the browser's work
      follows the elements watched, which stay the same. If it shows a gain, map
      each watched element to its Base, tell a Base once per callback, and
      unwatch its elements when its note unloads. Check that a Base still holds
      its height in the round it grows (ADR 0013, D-108), on the iPhone.

## Waiting on others

Each starts when another project ships what it needs.

- [ ] Update to TypeScript 7 once `typescript-eslint` allows it. 8.77.0 allows
      only TypeScript below 6.1.
- [ ] Once Stryker and `typescript-eslint` accept `minimatch` 11.0.1 or later,
      update them and check that the lockfile has no `minimatch` from 7.0.0 to
      11.0.0. That clears Dependabot alert #107, a slow-down from crafted globs,
      dismissed until then: only dev tools use it, on our own globs.
- [ ] Once the directory's scorecard lint understands moment's types, go back to
      Obsidian's `moment` and delete `src/notes/moment.ts` (D-152).

## Known limits

Measured and accepted. Opened again if a reader notices.

- A hard flick up on the iPhone scrolls faster than notes can be rendered: a
  note waits its turn in the render queue (ADR 0004) while the page moves
  200–800 px a frame. On 2026-10-16, four-stroke flicks showed a note not yet
  rendered for 1–4 frames, up to 293 px. That happened in 6 of 6 scrolls with
  heights remembered, and 3 of 6 with them forgotten. Rendering notes up to 3
  panes away was not clearly better. Other blank moments are over text already
  rendered, and Obsidian's own reading view shows those too (up to 185 ms). A
  note not yet drawn shows nothing at all; its date in the empty box might look
  less like a failure, with no drawing cost.
- On the iPad, a glide that renders a note with many Bases leaves part of the
  screen black for about 0.3 s. Longest late frame (2026-10-26):
    - eight Bases: 359 ms, filmed black for 280 ms. Three: 124 ms. One or two:
      none over 100 ms.
    - The target phone is half the iPad's speed (D-131), so expect about double.
      Desktop Chromium can't show it, because Bases is cheap there. Measure on a
      slow iPhone.
    - The pause is Obsidian's Bases code, after our rendering. Only holding back
      each Base until the glide stops would fix it, at the cost of an empty box
      and a new state in the scroll anchor (ADR 0013). Giving the thread back
      between Bases made it worse (D-211). The unmerged branch
      `feat/defer-embeds-in-glides` holds heavy notes back as a trial; measure
      it against this.

## Features

New things the plugin could do, unlike the fixes above. Editors inside the
stream are ruled out by D-001.

Compared in 2026-09 with Obsidian's core plugins and the community directory.
**The rule: anything that works on a _file_ is already done by other plugins.
Only what works on _the stream_ is ours**, and only where it is worth the extra
complexity. Most important first.

- [ ] On this day: the same calendar date in every year. This would be a
      `NoteFilter`, like hiding empty notes.
      [Journal Review](https://github.com/Kageetai/obsidian-plugin-journal-review)
      shows extracts of about 200 characters; ours would show the whole note.
      Better, but not new.
- [ ] Keep the place after Obsidian restarts. `StreamPlace` is only kept in the
      view's temporary state, so Back finds it, but a tab that Obsidian restores
      opens at the newest note. Save it in `getState`. A stream opened new still
      starts at today.
- [ ] Open at today's note, not the newest one. Notes made in advance for future
      days are above it, and scrolling up still reaches them. Do it as a jump
      does (D-082), so the notes above load as for any jump. With no note for
      today, open at the nearest older one (D-015). With no future notes, open
      at the top, as now.
- [ ] Labels on the title line: the day of the week (`2026-03-14 · Saturday`, or
      "Yesterday"), and the time since the note before ("12 days later"). Decide
      first whether they come from the file name, or from a label the reader
      sets up. Creating or deleting a note changes the gap shown on the note
      next to it, so that note must be re-rendered.
- [ ] Fold headings by name: a setting that lists headings (`Tasks`, `Log`) that
      start folded in every note, for template sections the reader rarely reads.
      This would be a default for `CollapsibleManager`; the reader's own fold or
      unfold wins.
- [ ] Fold a whole note to its title, with an arrow on the note's header, kept
      the same way as a section's fold (`CollapsibleManager`).
- [ ] Obsidian's fold commands ("Fold all headings and lists", "Unfold all
      headings and lists") in the stream, as in a note's reading view. Decide
      first whether they act on the note being read (D-220) or on every note,
      and save the result through `CollapsibleManager` like a reader's own fold.
- [ ] Make each note an `article` landmark, labeled with its date, so a screen
      reader can move from note to note.
- [ ] Keyboard navigation: `j` and `k` to move between notes, `g` and `G` to go
      to the top and bottom. No other plugin can add keys inside our view.
- [ ] Jump by month or by a relative date: the prompt accepts `2025-03`,
      `last week` or `a year ago`, and goes to the nearest older note (D-015).
- [ ] Scroll date indicator: while the stream scrolls fast, show the date of the
      note being read beside the scroll bar, as photo apps do. Mostly for a
      phone, where Calendar is a closed drawer and can't show where you are.
- [ ] Month and year dividers: a heading inside the header of a month's newest
      note, not a block of its own, because the window manager and
      `StreamBlocks` treat every block as a note.
- [ ] Leave a note out by a property (`stream: false`). This would be a
      `NoteFilter`, like hiding empty notes, for days that should not show when
      the screen is shared.
- [ ] Under **Hide empty notes**, say whether the daily notes template can be
      matched, and name the block that prevents it (`if`, loops, `tp.web.*`,
      `tp.user.*`). A `tp.user.*` script may write one line or several, so for
      such a script the setting would say the note "may always show".
- [ ] Match `tp.file.include` by copying the included file into the template
      pattern (D-117), and reading its blocks the same way. Wait until a user
      includes a file in their daily template.

Out of scope:

- Random note: a core plugin already does it.
- Collecting tasks from all notes: the Tasks plugin does it, and a read-only
  stream cannot tick a box.
- Folder or tag modes: they would make the plugin about something else.
- A tag or heading filter: search does it.
- A date header that stays at the top: D-012.
- Collapse all notes: that leaves a list of dates, which the file explorer
  already is.
- A timeline down the side to drag: dragging sets the scroll position, which iOS
  ignores or undoes while the page is scrolling (ADR 0013). The jump to a date
  reaches any date.
- Support for Journals, or for Periodic Notes' weekly and monthly notes: that
  needs a second source of notes behind `DailyNoteService`. Think again if users
  ask. Periodic Notes' daily notes settings already work
  (`e2e-tests/periodic-notes.spec.ts`).
- Hiding notes that were not changed, when their Templater blocks write several
  lines: these are D-117's rejected fingerprints. Think again if users ask.
- Showing only a period of time: newest first already opens on this week, and
  the jump to a date reaches older ones.
- Exporting a range, or a header with statistics: few would use them. The core
  Word count plugin and heatmap plugins cover statistics.
- Oldest first: loading in batches, adding notes, and D-091's stop at the top
  all assume newest first.
