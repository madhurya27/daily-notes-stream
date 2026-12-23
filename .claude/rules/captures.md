---
paths:
    - "docs/images/**"
    - "README.md"
    - "e2e-tests/screenshots.spec.ts"
    - "e2e-tests/ios/screenshots.spec.ts"
    - "e2e-tests/recording.spec.ts"
    - "e2e-tests/screencast.ts"
    - "e2e-tests/ios/recording.spec.ts"
    - "e2e-tests/ios/screen-capture.ts"
    - "scripts/recording.mjs"
    - "scripts/capture-iphone.swift"
    - "scripts/draw-touches.swift"
    - "e2e-tests/listing.spec.ts"
    - "scripts/listing-cards.mjs"
    - "scripts/readme-phones.mjs"
---

# README captures

```bash
pnpm run capture:screenshots   # take the README's desktop screenshots again, into docs/images/, from the demo vault
pnpm run capture:screenshots:ios # take the README's phone screenshots again, on the plugged-in, unlocked iPhone
node scripts/readme-phones.mjs # draw the README's phone stills again from the last screenshots, with no iPhone (D-309)
pnpm run capture:recording     # record only docs/images/demo-desktop.webp again, the README's desktop recording
pnpm run capture:recording:ios # record only docs/images/demo-phone.webp again, on the plugged-in iPhone
pnpm run capture:listing       # the plugin directory's images, into .dev/listing/cards/ (D-161); run capture:screenshots:ios first (D-243)
```

- The directory images are uploaded by hand, under **Edit listing** on the
  directory's dashboard. `scripts/listing-cards.mjs` holds their headlines. It
  takes the raw screenshots in `.dev/listing/raw/` and lays them out as
  2400x1600 desktop images and 900x1600 mobile ones, as lossless WebP files
  (D-244). The desktop screenshots come from `capture:listing`; the phone ones
  are the iPhone's README screenshots at full size, which
  `capture:screenshots:ios` saves there.

- Each desktop screenshot shows the stream's pane in a window 904 px wide and
  960 px tall, scrolled to a date. `scripts/device-frames.mjs` draws a window
  frame around it, and around the desktop recording, which shows the whole
  window (D-126). It draws the phone around the phone's stills and recording
  (D-281).
- The screenshots are lossless WebP files, made with `cwebp`
  (`brew install webp`) (D-237).
- Each phone screenshot is the whole iPhone screen, status bar included, at the
  iPhone's own resolution (D-237). The screen is recorded over USB during the
  run, so iOS draws its clean status bar, at 9:41, with the Do Not Disturb moon.
  Each still, and the recording before its scene, waits for that moon (D-283).
  Recording needs camera access: run it from the app's Terminal panel or your
  own terminal.
- The recordings are animated WebP files. They need `img2webp`
  (`brew install webp`), and the phone's recording needs `swift` (Xcode). D-116
  says why.
- The phone's screen is recorded over USB, starting before Appium connects,
  because starting a recording drops WebDriverAgent's connection. Only the
  frames between the first and last step of the scene are kept. iOS shows a
  Focus banner when the recording starts and stops.
- The scene does its search and jump once before the recording starts. The tests
  look up iOS's keyboard layout and the scene's buttons the first time they use
  them, and that would show as seconds where nothing moves.
- Touch circles are drawn onto the frames from the touches the tests sent
  (`draw-touches.swift`), not from the page's touch events: a touch that stops a
  glide never reaches the page. Key taps get no circle, because iOS already
  shows a bubble over each key.
- `Phone.type` presses at most two keys at a time. WebDriverAgent presses the
  keys of one gesture about 30 ms apart, and each gesture takes 0.5 to 1 s,
  varying from run to run. The screen sits still for that time before each
  gesture, so the scene's pauses are only what it adds.
