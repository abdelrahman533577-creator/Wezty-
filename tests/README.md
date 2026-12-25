# WEZTY mobile tests (Playwright)

Automated mobile-viewport checks that run the real `index.html` before a
change is merged, so layout/scroll/chat/game regressions are caught before
they reach the phones.

## Run

```bash
npm install
npm run test:mobile:install   # one-time Chromium download
npm run test:mobile
```

## What is covered

- App loads and enters on a 390×844 touch viewport without a blank screen
  or fatal page error.
- Bottom bar keeps all nine sections, stays inside the phone width, and
  Chat / Games / Memories are reachable.
- Our Message starts as a closed scroll, opens with the text inside the
  paper, reveals read registration + score only after opening, and the page
  scrolls down to them above the bottom bar.
- Chat opens at the latest message; the composer grows with long text, the
  circular send button stays centered inside it, and the composer shrinks
  back after sending.
- Double-tapping a chat message opens the reaction picker and saves the
  chosen reaction.
- Food Memory renders 64 squares; a matching pair scores and the board does
  not lock.
- `index.html` and `www/index.html` are byte-identical, removed features
  stay removed, and key feature markers are present.

## Fake data guarantee

Firebase Auth and Firestore are replaced with local in-memory stubs
(`tests/support/firebase-*-stub.js`) seeded with fake messages, chat, score
and game state. Every other external request (fonts, CDNs, the Apps Script
instant ping) is blocked by the test helper. The suite therefore cannot
read or write the real Firestore project, send notifications, or consume
quota.

## Limits

These tests prove web behaviour in Chromium at a phone size. They do not
prove Android-specific behaviour: push notification delivery, background
music advance/controls, the hardware back button, or WebView cache picking
up a new version still need confirmation on a real phone.

On failure, Playwright keeps a screenshot, video and trace under
`test-results/` (git-ignored).
