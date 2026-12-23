# deovr-playback-test

An autonomous Playwright (TypeScript) end-to-end test that simulates an
unauthenticated visitor on [deovr.com](https://deovr.com/):

1. Visits the homepage.
2. Navigates to **Videos → For You**.
3. Picks a random, visible, non-Premium video card.
4. Opens it and verifies it's the expected (non-Premium) video.
5. Starts playback via the player's UI and verifies it actually advances.
6. Pauses playback via the UI and verifies it actually stops advancing.

The chosen video is logged to the console on every run, and the random
selection is bounded to whatever eligible (visible, non-Premium) cards are
available, scrolling the feed if none are found at first.

## Prerequisites

- [Node.js](https://nodejs.org/) 18 or newer
- No account/login required — the test always runs as an unauthenticated
  visitor in a fresh browser context.

## Setup

```bash
# 1. Clone the repo
git clone https://github.com/lanaolshanska/DeoVR_Playwright_E2E.git
cd DeoVR_Playwright_E2E

# 2. Install dependencies
npm install

# 3. Install the Playwright browser binaries (one-time)
npx playwright install chromium
```

## Running the test

By default the test runs **headed** (a visible Chromium window), so you can
watch the browser navigate and play the video:

```bash
npm test
```

To run headless instead (e.g. in CI or without a display):

```bash
npm run test:headless
```

### Viewing results

On failure, Playwright captures a screenshot, video, and trace under
`test-results/`. To inspect a trace:

```bash
npx playwright show-trace test-results/<failed-test-folder>/trace.zip
```

An HTML report can also be generated/viewed with:

```bash
npx playwright show-report
```

## Type-checking

```bash
npx tsc --noEmit
```

## Project structure

```
playwright.config.ts        Playwright configuration (headed by default, timeouts, tracing)
tests/deovr-playback.spec.ts  The end-to-end test
```

## Notes

- The test targets the live production site (https://deovr.com), so results
  can vary slightly depending on the content currently available in the "For
  You" feed. Retries are enabled (1 retry) to absorb occasional network/site
  flakiness.
- Video/card selection logic avoids brittle, hashed CSS class names in favor
  of roles, test IDs, and stable attributes (e.g. `data-testid`,
  `data-feature="premium"`, `aria-label`).
