import { test, expect, type Locator } from '@playwright/test';

interface VideoCandidate {
  index: number;
  isVisible: boolean;
  title: string | null;
  href: string | null;
  isPremium: boolean;
}

async function collectEligibleCandidates(cards: Locator): Promise<VideoCandidate[]> {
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
}

async function findEligibleVideo(cards: Locator): Promise<VideoCandidate> {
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
}

test('unauthenticated visitor plays a video via For You Videos page', async ({ page }) => {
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

  // 4. Find a visible, non-Premium video card and pick one at random.
  const cards = page.locator('article');
  const chosen = await findEligibleVideo(cards);
  console.log(`Selected video: "${chosen.title}" -> ${chosen.href}`);

  const chosenCard = cards.nth(chosen.index);
  const chosenTitleLink = chosenCard.locator(`a[href="${chosen.href}"]`).filter({ hasText: chosen.title! });

  // 5. Open the selected video's detail page and verify identity.
  await chosenTitleLink.click();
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

  const timeAtStart = await timeDisplay.textContent();
  await expect
    .poll(async () => await timeDisplay.textContent(), {
      message: 'Expected the player time display to advance after starting playback, but it did not change',
      timeout: 20_000,
    })
    .not.toBe(timeAtStart);

  // 7. Click the same toggle control again and verify playback stops.
  const playerOverlay = page.locator('[data-testid="player-overlay"]');
  await expect(playerOverlay, 'Expected the player overlay to be visible before revealing controls').toBeVisible();
  const playerBox = await playerOverlay.boundingBox();
  expect(playerBox, 'Expected the player overlay to report a bounding box for hover-reveal').not.toBeNull();
  // The controls auto-hide after inactivity; move the mouse twice (two distinct
  // positions) so the player registers real pointer movement and reveals the toggle.
  await page.mouse.move(playerBox!.x + playerBox!.width / 2, playerBox!.y + playerBox!.height / 2);
  await page.mouse.move(playerBox!.x + playerBox!.width / 2 + 5, playerBox!.y + playerBox!.height / 2 + 5);
  await expect(toggleButton, 'Expected the play/pause toggle to be visible again after mouse movement').toBeVisible();
  await toggleButton.click();

  await expect(
    toggleButton,
    'Expected the play/pause toggle to report "Play" (i.e. paused) after pausing playback',
  ).toHaveAttribute('title', 'Play');

  // Give the player a brief settle window: the toggle's title can flip to "Play"
  // a frame or two before the time-display render loop actually halts.
  await page.waitForTimeout(500);

  // Sample the time display a few times over a short, bounded window and confirm playback position is no longer advancing.
  const samples: string[] = [];
  for (let i = 0; i < 4; i++) {
    samples.push((await timeDisplay.textContent()) ?? '');
    await page.waitForTimeout(600);
  }
  const allSame = samples.every((s) => s === samples[0]);
  expect(allSame, `Expected playback position to stay constant after pausing, but observed: ${samples.join(', ')}`).toBe(
    true,
  );
});
