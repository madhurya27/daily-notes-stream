# CLAUDE.md

An Obsidian plugin that shows all daily notes as one read-only page that loads
more as you scroll. The design and a map of the files are in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The rules in `.claude/rules/` load
when you work on the files each one names.

## Commands

```bash
pnpm install
pnpm run dev            # rebuild main.js on every save
pnpm run build          # check types, then build main.js for release (esbuild, CommonJS; `obsidian` is not bundled)
pnpm run build:device   # the same, but the plugin shows a two-word name for the build when it loads, so you can tell builds apart on a phone
pnpm run install:vault <vault>   # build:device, then copy it into <vault>'s plugin folder; notes and settings are not touched
pnpm run lint           # ESLint
pnpm run format         # Prettier --write; format:check only checks. Markdown wraps at 80 columns, except README.md (never wrapped, D-155) and AGENTS.md.
                        # Prettier never wraps comments: wrap them by hand at 80 columns, indentation included. Lint checks it (D-175).
pnpm test               # check the types in tests/ (tests/tsconfig.json), then run vitest
pnpm run test:coverage  # the same, and require 100% coverage
pnpm run test:mutation  # Stryker on src/, only what changed; results in reports/ (D-141); on macOS, under the utility clamp (D-275);
                        # no mutant may survive (D-149)
                        # Run it once per change, after its tests are final. After changing a test: --force --mutate <the src file it tests>; almost never a bare --force.
                        # To compare surviving mutants, copy reports/ first. Never run it again on main.
pnpm run test:e2e       # build, check e2e types, then run Playwright against real Obsidian; downloads Dataview into .dev/ the first time
pnpm exec playwright install webkit   # once, for e2e-tests/webkit.spec.ts
pnpm run test:ios       # build, then run e2e-tests/ios/ on a plugged-in, unlocked iPhone (ADR 0016); setup is in docs/TESTING.md
pnpm run test:ipados    # the same on a plugged-in iPad, keyboard attached or not (D-169, D-174), in landscape, then the @portrait tests upright (D-193)
IOS_DEVICE=iPad pnpm run test:ios:harness   # the tests of the iOS test tools: when `e2e-tests/ios/` helpers or `scroll-anchor.ts` change (D-292)
IOS_SEED_DAYS=1825 pnpm run test:ios   # the same on five years of notes (D-158); each test takes as long as on 21 days
pnpm run test:ios:explore   # random real swipes and taps on Scroll to top, on the device on USB (IOS_DEVICE=iPad for the iPad); not in test:ios (D-216)
EXPLORE_SEED=<seed> pnpm run test:ios:explore   # the same gestures again; a failure prints its seed. EXPLORE_GESTURES sets how many (40)
IOS_DEVICE=iPad pnpm run probe:ios   # record the stream in the Obsidian already open, while you scroll where it stops; restarts nothing. PROBE_SECONDS (30)
REPLAY_CAPTURE=1 pnpm run test:ipados replay/capture.spec.ts   # save real flicks from the top as pages in .dev/replay/ that play back the stream's changes
                        # REPLAY_WHERE=lane flicks deep in the stream instead; REPLAY_UNTIL_CUT=1 saves only the first cut glide and the one before it
REPLAY_CHECK=1 pnpm run test:ipados replay/check.spec.ts   # flick those pages in Safari, playback on and off; REPLAY_PAGES names them
xcrun devicectl list devices   # which device is connected? Don't use system_profiler: it misses it
GLIDE_SWEEP=1 pnpm run test:ipados stream.spec.ts -g sweep --max-failures=0
                        # one kind of embed at a time rendering in a glide's path, to find what disturbs it (D-191)
pnpm run test:memory    # tests of memory, render cost and edit cost, on a five-year test vault (E2E_SEED_DAYS)
SCROLL_COST=1 E2E_SEED_DAYS=365 pnpm exec playwright test scroll-cost --project=desktop
                        # scrolls with a real mouse wheel on a slowed CPU; RATES, SPEEDS, DOWN_UP=1, SCREEN=4k175 and EMBEDS=1 change the test
# Every test script saves its full output in .dev/logs/<script>-<start time>.log and prints the path at the end (D-294). Don't save it again.
# Every test run stops at the first failure. To see every failure: --max-failures=0 (Playwright), --bail=0 (vitest)
pnpm run test:e2e webkit.spec.ts --repeat-each=10   # flags and files go straight after the script: after a `--`, Playwright ignores them

pnpm run demo                     # open .dev/demo-vault/ (gitignored) and reload the plugin on every save; Ctrl-C closes it
                                  # it fills the vault again each time and builds if needed; --desktop, --ipad; --help lists the flags
pnpm run build && pnpm run seed   # fill .dev/demo-vault/ again with a realistic journal, and install the build in it
# --test on demo and seed: use .dev/vault/ instead, the vault of edge cases that docs/TESTING.md is written for
```

## Releases

Work branches from `dev` and is squash-merged into `dev` with my approval.
`main` moves at a release, or earlier when `dev` holds nothing readers see
(D-260).

1. On a branch from `dev`:
   `pnpm version <patch|minor|major> --no-git-tag-version`, committed as
   `chore: release <version>`.
2. On that branch, take again the README screenshots the release changes
   (D-260). If a directory image changed, run `capture:screenshots:ios` and
   `capture:listing`, and ask me to upload them.
3. Squash-merge into `dev`; on `main`, `git merge --ff-only dev`.
4. Push `main`; a failed CI run stops the release.
5. `git tag -a <version> -m <version>` on `main`, and push the tag (D-214). The
   workflow drafts the release.
6. Write the notes from `git log --first-parent <last tag>..`, following
   `.claude/rules/release.md`. Publish only once I approve them (D-115).

## Quality gates

Run all of `pnpm run test:e2e` only when you change what ships to users or what
every test uses: `src/`, `styles.css`, `manifest.json`, the build
(`esbuild.config.mjs`, `tsconfig.json`, dependencies), `e2e-tests/obsidian.ts`,
`e2e-tests/global-setup.ts` or `playwright.config.ts`. When you change other e2e
code, run the tests that use it. Any other change needs the other checks, and a
run of whatever it affects.

CI (`.github/workflows/ci.yml`) runs every check on Linux, e2e included (D-227).
The iPhone, iPad and memory tests run on this Mac.

## Tests

- `e2e-tests/ios/` controls Obsidian on a real iPhone, with real touches, real
  scrolling and real rotation
  ([ADR 0016](docs/adr/0016-drive-a-real-iphone.md)). Run it for any change to
  how the stream scrolls, loads or rotates, on whichever device is on USB:
  `test:ios` for the iPhone, `test:ipados` for the iPad. In
  `xcrun devicectl list devices --json-output <file>`, a device on USB has
  `transportType` `wired`. Ask me to plug in the other one only when the change
  touches what differs between them (the navbar, an iPad's keyboard) or how the
  tests touch the screen, and then once, at the end.
- When an iOS run prints "glides cut short with no fault", a streak of cuts has
  begun and lasts only minutes. Run `.dev/hunt.sh` at once, before anything
  else: it flicks the stream and a plain note in turn, to show whether the
  plugin is needed for a cut.
- **Look at a change to the screen before you hand it over.** Take screenshots
  with the e2e tests, on desktop and mobile, and look at them. Measurements
  prove that a rule was followed, not that the result looks right.

## Documentation

Update the docs in the same branch as the change that makes them out of date:

- `docs/adr/` — one numbered record for each decision that is not obvious. The
  reasons and the rejected options are written _only_ here; everything else
  links to it.
- `docs/DECISIONS.md` — smaller decisions: the decision, why, and what was
  rejected. Refer to one by its ID, such as `D-023`.
- A new `D-` entry or ADR takes the next number after the last one on `dev`,
  never after another branch's. When two branches take the same number, the one
  merged second renumbers its own.
- `README.md` — features, install and use, for users.
- `docs/TESTING.md` — a list of things to check by hand.
- `docs/LISTING.md` — the descriptions in the plugin directory. Copy a change
  into the listing by hand.
- `docs/TODO.md` — work still to do. Delete an item when it is merged into
  `dev`; the merges record what shipped.
- `AGENTS.md` — copied word for word from the sample plugin. Change the code to
  match it, never the other way round. The exception is its npm commands: this
  repo uses pnpm.
- `docs/ARCHITECTURE.md` — layers, which part owns what, how data flows, and a
  map of the files.
- `docs/plans/` — plans and design notes. Gitignored, so never committed. Before
  a plan is deleted, move what should last into an ADR or a `D-` entry.
- This file and `.claude/rules/` — commands, rules that must always hold, and
  instructions.

`README.md`, `docs/LISTING.md` and release notes are for people who use the
plugin and don't code:

- No code terms.
- Check each claim against the tests or the decision records.
