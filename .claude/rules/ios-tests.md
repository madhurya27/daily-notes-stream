---
paths:
    - "e2e-tests/ios/**"
    - "src/stream/scroll-anchor.ts"
---

# iPhone and iPad tests

`test:ios` and `test:ipados` are in `CLAUDE.md`. The other commands:

```bash
IOS_DEVICE=iPad pnpm run test:ios:harness   # the tests of the iOS test tools: when `e2e-tests/ios/` helpers or `scroll-anchor.ts` change (D-292)
IOS_SEED_DAYS=1825 pnpm run test:ios   # the same on five years of notes (D-158); each test takes as long as on 21 days
pnpm run test:ios:explore   # random real swipes and taps on Scroll to top, on the device on USB (IOS_DEVICE=iPad for the iPad); not in test:ios (D-216)
EXPLORE_SEED=<seed> pnpm run test:ios:explore   # the same gestures again; a failure prints its seed. EXPLORE_GESTURES sets how many (40)
IOS_DEVICE=iPad pnpm run probe:ios   # record the stream in the Obsidian already open, while you scroll where it stops; restarts nothing. PROBE_SECONDS (30)
REPLAY_CAPTURE=1 pnpm run test:ipados replay/capture.spec.ts   # save real flicks from the top as pages in .dev/replay/ that play back the stream's changes
                        # REPLAY_WHERE=lane flicks deep in the stream instead; REPLAY_UNTIL_CUT=1 saves only the first cut glide and the one before it
REPLAY_CHECK=1 pnpm run test:ipados replay/check.spec.ts   # flick those pages in Safari, playback on and off; REPLAY_PAGES names them
GLIDE_SWEEP=1 pnpm run test:ipados stream.spec.ts -g sweep --max-failures=0
                        # one kind of embed at a time rendering in a glide's path, to find what disturbs it (D-191)
```

- `phone.type()` taps each key on iOS's keyboard, which takes about 3 s for a
  six-letter search. Use it only when the test is about typing (the keyboard
  appears, the keys reach the input) or when the typing is filmed (a recording).
  When text only prepares a test, set it with a script.
- **Set up the screen by script, the same in every run** (D-216). A real touch
  is only for what the test is about. A flick's glide ends somewhere else each
  run, so a flick for setup makes the test pass or fail by chance. Random real
  swipes belong in `e2e-tests/ios/explore/`.
