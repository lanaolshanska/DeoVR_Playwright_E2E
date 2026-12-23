import { test, expect, type Locator } from '@playwright/test';

interface VideoCandidate {
  index: number;
  isVisible: boolean;
  title: string | null;
  href: string | null;
  isPremium: boolean;
}

const TIME_FORMAT_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;

const parseTimeToSeconds = (text: string): number => {
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
};

const findTitleLinkElement = (art: Element): HTMLAnchorElement | undefined => {
  return Array.from(art.querySelectorAll('a')).find((a) => {
    const href = a.getAttribute('href') || '';
    return /^\/[a-zA-Z0-9]+$/.test(href) && (a.textContent || '').trim().length > 0;
  }) as HTMLAnchorElement | undefined;
};

const collectTitleHrefs = async (cards: Locator): Promise<(string | null)[]> => {
  return cards.evaluateAll((articles, findTitleLinkSrc) => {
    const findTitleLink = new Function(`return (${findTitleLinkSrc});`)() as (art: Element) => HTMLAnchorElement | undefined;
    return articles.map((art) => {
      const titleLink = findTitleLink(art);
      return titleLink ? titleLink.getAttribute('href') : null;
    });
  }, findTitleLinkElement.toString());
};

const waitForStableFeed = async (cards: Locator): Promise<void> => {
  const page = cards.page();
  let previous = await collectTitleHrefs(cards);
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.waitForTimeout(700);
    const current = await collectTitleHrefs(cards);
    const isStable = current.length === previous.length && current.every((href, i) => href === previous[i]);
    if (isStable) return;
    previous = current;
  }
};

const collectEligibleCandidates = async (cards: Locator): Promise<VideoCandidate[]> => {
  const candidates: VideoCandidate[] = await cards.evaluateAll((articles) =>
    articles.map((art, index) => {
      const rects = art.getClientRects();
      const style = window.getComputedStyle(art);

      const isVisible = rects.length > 0 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';

      const titleLink = Array.from(art.querySelectorAll('a')).find((a) => {
        const href = a.getAttribute('href') || '';
        return /^\/[a-zA-Z0-9]+$/.test(href) && (a.textContent || '').trim().length > 0;
      });

      const hasPremiumBadge = art.querySelector('[data-feature="premium"]') !== null;
      const hasPremiumAriaLabel = Array.from(art.querySelectorAll('[aria-label]')).some((el) =>
        /premium/i.test(el.getAttribute('aria-label') || ''),
      );

      return {
        index,
        isVisible,
        title: titleLink ? (titleLink.textContent || '').trim() : null,
        href: titleLink ? titleLink.getAttribute('href') : null,
        isPremium: hasPremiumBadge || hasPremiumAriaLabel,
      };
    }),
  );

  return candidates.filter((c) => c.isVisible && c.title && c.href && !c.isPremium);
};

const findEligibleVideo = async (cards: Locator): Promise<VideoCandidate> => {
  const page = cards.page();
  await expect(cards.first(), 'Expected at least one video card to render on the For You feed').toBeVisible();

  let eligible = await collectEligibleCandidates(cards);

  const maxScrollAttempts = 6;
  for (let attempt = 0; eligible.length === 0 && attempt < maxScrollAttempts; attempt++) {
    await page.mouse.wheel(0, 1600);
    await page.waitForTimeout(500);
    eligible = await collectEligibleCandidates(cards);
  }

  expect(
    eligible.length,
    `Could not find any visible, non-Premium video card on the For You feed after scrolling (${maxScrollAttempts} attempts). ` +
      `Total cards found in DOM: ${await cards.count()}.`,
  ).toBeGreaterThan(0);

  const chosenIndex = Math.floor(Math.random() * eligible.length);
  return eligible[chosenIndex];
};

const selectAndOpenVideo = async (cards: Locator): Promise<VideoCandidate> => {
  const page = cards.page();
  const maxAttempts = 4;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await waitForStableFeed(cards);
    const chosen = await findEligibleVideo(cards);
    console.log(`Attempt ${attempt}: selected video "${chosen.title}" -> ${chosen.href}`);

    const chosenTitleLink = cards
      .nth(chosen.index)
      .locator(`a[href="${chosen.href}"]`)
      .filter({ hasText: chosen.title! })
      .first();

    try {
      await chosenTitleLink.click({ timeout: 8_000 });
      return chosen;
    } catch (error) {
      lastError = error;
      console.log(`Attempt ${attempt} failed to open "${chosen.title}" (feed likely re-rendered); retrying...`);
    }
  }

  throw lastError;
};

test('unauthenticated user plays a video via For You Videos page', async ({ page }) => {
  // 1. Unauthenticated visit to the homepage.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page, 'Homepage should load without redirecting to a login page').not.toHaveURL(/login|signin/i);

  // 2. Open Videos from site navigation.
  const videosNavLink = page.getByRole('link', { name: 'Videos', exact: true }).first();
  await expect(videosNavLink, 'Expected a "Videos" link in site navigation').toBeVisible();
  await videosNavLink.click();
  await expect(
    page.getByRole('heading', { name: /Trending VR Videos/i }).first(),
    'Expected the Videos listing page to show its trending heading',
  ).toBeVisible();

  // 3. Select the "For You" tab.
  const forYouLink = page.getByRole('link', { name: 'For You', exact: true }).first();
  await expect(forYouLink, 'Expected a "For You" tab/link to be present').toBeVisible();
  await forYouLink.click();
  await expect(
    page.getByRole('heading', { name: 'VR Videos', level: 1 }).first(),
    'Expected the For You feed heading to become visible',
  ).toBeVisible();

  // 4. Find a visible, non-Premium video card, pick one at random, and open it
  const cards = page.locator('article');
  const chosen = await selectAndOpenVideo(cards);

  // 5. Verify we landed on the selected video's detail page.
  await expect(
    page,
    `Expected to navigate to the selected video's detail page (${chosen.href})`,
  ).toHaveURL(new RegExp(`${chosen.href}$`));

  const detailTitle = page.getByRole('heading', { level: 1 }).first();
  await expect(detailTitle, 'Expected the detail page heading to match the selected video title').toHaveText(
    chosen.title!,
  );

  await expect(
    detailTitle.locator('button:has(svg use[href$="#crown"])'),
    `Selected video "${chosen.title}" unexpectedly requires Premium; the feed-level Premium filter needs updating`,
  ).toHaveCount(0);

  const firstPlayButton = page.locator('[data-testid="first-play-btn"]');
  await expect(firstPlayButton, 'Expected the player\'s initial Play control to be visible').toBeVisible();

  // 6. Start playback via the player's visible Play control.
  await firstPlayButton.click();

  const toggleButton = page.locator('[data-testid="play-pause-btn"]');
  const timeDisplay = page.locator('[data-testid="time-display"] span').first();

  await expect(
    toggleButton,
    'Expected the play/pause toggle to report "Pause" after starting playback',
  ).toHaveAttribute('title', 'Pause');

  await expect(
    timeDisplay,
    'Expected the elapsed-time counter to show a valid time value right after starting playback',
  ).toHaveText(TIME_FORMAT_RE);
  const startText = await timeDisplay.textContent();
  expect(
    startText && TIME_FORMAT_RE.test(startText),
    `Expected a well-formed time value right after starting playback, but got: ${JSON.stringify(startText)}`,
  ).toBe(true);
  const secondsAtStart = parseTimeToSeconds(startText!);

  await expect
    .poll(
      async () => {
        const text = await timeDisplay.textContent();
        return text && TIME_FORMAT_RE.test(text) ? parseTimeToSeconds(text) : null;
      },
      {
        message: 'Expected the player time display to advance past its starting position after starting playback',
        timeout: 20_000,
      },
    )
    .toBeGreaterThan(secondsAtStart);

  // 7. Click directly on the video/player area and verify playback stops.
  const playerOverlay = page.locator('[data-testid="player-overlay"]');
  await expect(playerOverlay, 'Expected the player overlay to be visible before clicking to pause').toBeVisible();
  const playerBox = await playerOverlay.boundingBox();
  expect(playerBox, 'Expected the player overlay to report a bounding box to click on').not.toBeNull();
  await page.mouse.click(playerBox!.x + playerBox!.width / 2, playerBox!.y + playerBox!.height / 2);

  await expect(
    toggleButton,
    'Expected the play/pause toggle to report "Play" (i.e. paused) after pausing playback',
  ).toHaveAttribute('title', 'Play');

  // Give the player a brief settle window: the toggle's title can flip to "Play"
  // a frame or two before the time-display render loop actually halts.
  await page.waitForTimeout(500);

  // Sample the time display a few times over a short, bounded window and confirm
  // playback position is no longer advancing.
  const samples: string[] = [];
  for (let i = 0; i < 4; i++) {
    const text = await timeDisplay.textContent();
    expect(
      text,
      `Expected a non-empty, well-formed time value while sampling for pause, but got: ${JSON.stringify(text)}`,
    ).toMatch(TIME_FORMAT_RE);
    samples.push(text!);
    await page.waitForTimeout(600);
  }
  const allSame = samples.every((s) => s === samples[0]);
  expect(allSame, `Expected playback position to stay constant after pausing, but observed: ${samples.join(', ')}`).toBe(
    true,
  );
});
