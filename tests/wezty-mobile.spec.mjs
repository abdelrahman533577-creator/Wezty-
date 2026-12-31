import { readFileSync } from 'node:fs';
import { expect, openSection, openWezty, test } from './support/wezty-test.mjs';

test('loads on a mobile viewport and enters without a blank screen or fatal error', async ({ page, wezty }) => {
  await openWezty(page);

  await expect(page.locator('#weztyScrollHandle')).toBeVisible();
  await expect(page.locator('.bottom-nav')).toBeVisible();
  expect(wezty.pageErrors).toEqual([]);
  // External requests are blocked by the helper. The important guarantee is
  // that Firebase itself is stubbed, so no real project/quota can be reached.
  expect(wezty.blockedExternal.some((url) => url.includes('firestore.googleapis.com'))).toBe(false);
  expect(wezty.blockedExternal.some((url) => url.includes('identitytoolkit.googleapis.com'))).toBe(false);
});

test('bottom bar keeps all nine sections reachable inside the phone width', async ({ page }) => {
  await openWezty(page);

  const buttons = page.locator('.bottom-nav .nav-btn');
  await expect(buttons).toHaveCount(9);
  await expect(buttons).toHaveText([
    /Our Message/,
    /Know Me/,
    /Study/,
    /Memories/,
    /Chat/,
    /Games/,
    /Photos/,
    /Timeline/,
    /Music/,
  ]);

  const barBox = await page.locator('.bottom-nav').boundingBox();
  expect(barBox.x).toBeGreaterThanOrEqual(0);
  expect(barBox.x + barBox.width).toBeLessThanOrEqual(391);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(845);

  await openSection(page, 'comingPage');
  await expect(page.locator('#privateChatInput')).toBeVisible();
  await openSection(page, 'gamesPage');
  await expect(page.locator('#openFoodMemory')).toBeVisible();
  await openSection(page, 'memoriesPage');
  await expect(page.locator('.memories-title')).toBeVisible();
});

test('Our Message starts closed, opens inside the paper, then scrolls to read score', async ({ page }) => {
  await openWezty(page);

  await expect(page.locator('#message')).toContainText('رسالة تجريبية');
  await expect(page.locator('#weztyScroll')).not.toHaveClass(/open/);
  await expect(page.locator('#messagesPage .read-section')).toBeHidden();
  await expect(page.locator('#readScore')).toBeHidden();

  await page.locator('#weztyScrollHandle').tap();
  await expect(page.locator('#weztyScroll')).toHaveClass(/open/);
  await expect(page.locator('#weztyScrollBody')).not.toHaveText('', { timeout: 15_000 });

  // Tapping the paper completes the letter-by-letter typing immediately.
  await page.locator('#weztyScrollPaper').tap();
  await expect(page.locator('#messagesPage')).toHaveClass(/scroll-opened/);
  await expect(page.locator('#weztyScrollTitle')).toContainText('رسالة تجريبية');
  await expect(page.locator('#weztyScrollBody')).toContainText('الكلام بيظهر جواها');
  await expect(page.locator('#weztyScrollSign')).toBeVisible();

  const card = page.locator('#messagesPage .card');
  const scrollState = await card.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    };
  });
  expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.clientHeight);
  expect(scrollState.scrollTop).toBeGreaterThan(0);

  await expect(page.locator('#messagesPage .read-section')).toBeVisible();
  await expect(page.locator('#readScore')).toBeVisible();
  const scoreBox = await page.locator('#readScore').boundingBox();
  const navBox = await page.locator('.bottom-nav').boundingBox();
  expect(scoreBox.y + scoreBox.height).toBeLessThanOrEqual(navBox.y + 1);
});

test('Chat opens at the bottom and the composer grows, centers send, then shrinks after sending', async ({ page }) => {
  await openWezty(page);
  await openSection(page, 'comingPage');

  const bubbles = page.locator('#privateChatMessages .private-chat-bubble');
  await expect(bubbles).toHaveCount(36);
  await expect(bubbles.last()).toContainText('رسالة شات تجريبية رقم 36');

  const messages = page.locator('#privateChatMessages');
  await expect.poll(async () => messages.evaluate((element) => (
    element.scrollHeight - element.scrollTop - element.clientHeight
  ))).toBeLessThan(180);

  const input = page.locator('#privateChatInput');
  const send = page.locator('#privateChatSend');
  const longText = 'دي رسالة طويلة للاختبار '.repeat(12).trim();
  await input.fill(longText);

  const grownInputBox = await input.boundingBox();
  const grownSendBox = await send.boundingBox();
  expect(grownInputBox.height).toBeGreaterThan(60);
  expect(Math.abs(grownSendBox.width - grownSendBox.height)).toBeLessThanOrEqual(2);
  const inputCenter = grownInputBox.y + grownInputBox.height / 2;
  const sendCenter = grownSendBox.y + grownSendBox.height / 2;
  expect(Math.abs(inputCenter - sendCenter)).toBeLessThanOrEqual(3);
  expect(grownSendBox.x).toBeGreaterThanOrEqual(grownInputBox.x);
  expect(grownSendBox.x + grownSendBox.width).toBeLessThanOrEqual(grownInputBox.x + grownInputBox.width + 1);

  await send.tap();
  await expect(bubbles.last()).toContainText('دي رسالة طويلة للاختبار');
  await expect(input).toHaveValue('');
  await expect.poll(async () => (await input.boundingBox()).height).toBeLessThanOrEqual(46);
  const shrunkSendBox = await send.boundingBox();
  expect(Math.abs(shrunkSendBox.width - shrunkSendBox.height)).toBeLessThanOrEqual(2);
  await expect(send).toHaveText('');
});

test('double-tapping a Chat message opens reactions and saves the chosen reaction', async ({ page }) => {
  await openWezty(page);
  await openSection(page, 'comingPage');

  const bubble = page.locator('#privateChatMessages .private-chat-bubble').last();
  await bubble.dblclick();

  const picker = page.locator('#chatReactionPicker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('button')).toHaveCount(5);
  await picker.getByRole('button', { name: '💗' }).tap();

  await expect(picker).toBeHidden();
  await expect(bubble.locator('.chat-reactions')).toContainText('💗');
  await expect(bubble).toHaveAttribute('data-my-reaction', '💗');
});

test('Food Memory renders 64 squares and a matching pair scores without locking the board', async ({ page }) => {
  await openWezty(page);
  await openSection(page, 'gamesPage');
  await page.locator('#openFoodMemory').tap();

  const cells = page.locator('#foodMemoryBoard [data-food-cell]');
  await expect(cells).toHaveCount(64);
  await expect(page.locator('#foodMemoryStatus')).toContainText('دورك');

  // The fake board is two identical halves, so cells 0 and 32 match.
  await cells.nth(0).tap();
  await expect(cells.nth(0)).toHaveClass(/open/);
  await expect(cells.nth(0)).toContainText('🍓');

  await cells.nth(32).tap();
  await expect(cells.nth(0)).toHaveClass(/matched/);
  await expect(cells.nth(32)).toHaveClass(/matched/);
  // Animation bundle: the matched pair flips in 3D and shines once.
  await expect(cells.nth(32)).toHaveClass(/wezty-flip/);
  await expect(cells.nth(0)).toHaveClass(/wezty-shine/);
  await expect(cells.nth(32)).toHaveClass(/wezty-shine/);
  await expect(page.locator('#foodScoreAdmin')).toHaveText('1');
  await expect(page.locator('#foodMemoryStatus')).toContainText('دورك');
});

test('Food Memory size selector starts 16, 80 and 100 boards with the right columns', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openWezty(page);
  await openSection(page, 'gamesPage');
  await page.locator('#openFoodMemory').tap();

  const cells = page.locator('#foodMemoryBoard [data-food-cell]');
  const board = page.locator('#foodMemoryBoard');
  const sizeButtons = page.locator('#foodMemorySizes [data-food-size]');
  await expect(sizeButtons).toHaveCount(5);
  await expect(page.locator('[data-food-size="64"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(cells).toHaveCount(64);

  const columnCount = () => board.evaluate((element) => (
    getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length
  ));

  // 16 squares: 4 columns, and flipping two cards either matches or flips
  // back and passes the turn — never locks the board.
  await page.locator('[data-food-size="16"]').tap();
  await expect(page.locator('[data-food-size="16"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#foodMemoryNew').tap();
  await expect(cells).toHaveCount(16);
  expect(await columnCount()).toBe(4);
  await expect(page.locator('#foodMemoryStatus')).toContainText('دورك');

  await cells.nth(0).tap();
  await expect(cells.nth(0)).toHaveClass(/open|matched/);
  await cells.nth(1).tap();
  await expect.poll(async () => {
    const status = await page.locator('#foodMemoryStatus').textContent();
    const score = await page.locator('#foodScoreAdmin').textContent();
    return score === '1' || status.includes('دور وزه');
  }, { timeout: 5_000 }).toBe(true);

  // 80 squares: 8 columns x 10 rows.
  await page.locator('[data-food-size="80"]').tap();
  await page.locator('#foodMemoryNew').tap();
  await expect(cells).toHaveCount(80);
  expect(await columnCount()).toBe(8);
  await expect(page.locator('#foodScoreAdmin')).toHaveText('0');

  // 100 squares: 10 columns, cells still tappable on a phone width.
  await page.locator('[data-food-size="100"]').tap();
  await page.locator('#foodMemoryNew').tap();
  await expect(cells).toHaveCount(100);
  expect(await columnCount()).toBe(10);
  const cellBox = await cells.nth(0).boundingBox();
  expect(cellBox.width).toBeGreaterThanOrEqual(28);
  await cells.nth(0).tap();
  await expect(cells.nth(0)).toHaveClass(/open|matched/);
});

test('timeline future entries are hidden from viewer and guest until their date', async ({ page }) => {
  await openWezty(page);
  await openSection(page, 'timelinePage');
  const list = page.locator('#timelineList');
  // Admin sees past, today and future, with the hidden marker on the future one.
  await expect(list).toContainText('ذكرى تجريبية عدت');
  await expect(list).toContainText('يوم تجريبي للاختبار');
  await expect(list).toContainText('مفاجأة تجريبية لسه جاية');
  await expect(list).toContainText('مخفية عن وزه لحد يومها');
  await expect(page.locator('#weztyTimelineAdminList')).toContainText('مخفية عن وزه لحد يومها');

  // Guest preview (view as وزه): future entry gone, past/today still there.
  // The fixture clears the guest flag on each load, so re-arm it via a
  // localStorage marker that a later init script turns back on.
  await page.addInitScript(() => {
    try {
      if (localStorage.getItem('weztyGuestTest') === '1') {
        sessionStorage.setItem('weztyViewAsHer', '1');
      }
    } catch {}
  });
  await page.evaluate(() => localStorage.setItem('weztyGuestTest', '1'));
  await page.reload();
  await expect(page.locator('#weztyAuthGate')).toBeHidden({ timeout: 15_000 });
  await page.locator('#goHomeButton').tap();
  await openSection(page, 'timelinePage');
  await expect(list).toContainText('ذكرى تجريبية عدت');
  await expect(list).toContainText('يوم تجريبي للاختبار');
  await expect(list).not.toContainText('مفاجأة تجريبية لسه جاية');
  await expect(list).not.toContainText('مخفية عن وزه');
});

test('timeline message accepts a very long entry (100k limit)', async ({ page }) => {
  await openWezty(page);
  const box = page.locator('#weztyTimelineMessage');
  await expect(box).toHaveAttribute('maxlength', '100000');
  const long = 'كلام طويل أوي يا وزتي 💗 '.repeat(2000); // ~50k chars, far past old 500
  await box.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, long);
  expect(await box.evaluate((el) => el.value.length)).toBe(long.length);
  await expect(page.locator('#weztyTimelineCount')).toContainText('حرف');
  // Textarea scrolls internally instead of growing the page forever.
  const style = await box.evaluate((el) => { const cs = getComputedStyle(el); return { maxHeight: cs.maxHeight, overflowY: cs.overflowY }; });
  expect(style.overflowY).toBe('auto');
  expect(style.maxHeight).not.toBe('none');
});

test('heart explosion fires once when both read, then never replays that day', async ({ page }) => {
  await openWezty(page);
  // The fake seed has both reads registered today, so the burst fires on load.
  const burst = page.locator('#weztyHeartExplosion .wezty-burst-heart');
  await expect.poll(async () => burst.count(), { timeout: 5_000 }).toBeGreaterThan(10);
  const dedupe = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('weztyHeartExplosion:')));
  expect(dedupe.length).toBe(1);

  await page.reload();
  await expect(page.locator('#weztyAuthGate')).toBeHidden({ timeout: 15_000 });
  await page.waitForTimeout(1200);
  await expect(page.locator('#weztyHeartExplosion')).toHaveCount(0);
});

test('living candle glows on Amber Candle; black rainbow theme is removed', async ({ page }) => {
  await openWezty(page);
  // Seeded theme is amberCandle: the candle glow layer is on.
  await expect(page.locator('html')).toHaveAttribute('data-wezty-theme', 'amberCandle');
  await expect(page.locator('#weztyCandleGlow')).toBeVisible();
  // The black rainbow theme is gone: no admin option, no glow layer.
  await expect(page.locator('#weztyThemeSelect option[value="blackRainbow"]')).toHaveCount(0);
  await expect(page.locator('#weztyRainbowLayer')).toHaveCount(0);
});

test('New Year 2027 theme applies its wallpaper and candle glow', async ({ page }) => {
  await page.addInitScript(() => {
    window.__WEZTY_FAKE_SEED__.docs['wezty_admin/content'].theme = 'newYear2027';
  });
  await openWezty(page);
  await expect(page.locator('html')).toHaveAttribute('data-wezty-theme', 'newYear2027');
  await expect(page.locator('#weztyCandleGlow')).toBeVisible();
  await expect(page.locator('#weztyThemeSelect option[value="newYear2027"]')).toHaveCount(1);
  const bg = await page.evaluate(() => document.body.style.background);
  expect(bg).toContain('data:image/webp');
});

test('golden confetti falls once when someone wins Food Memory', async ({ page }) => {
  test.setTimeout(120_000);
  // Seed a near-finished board (31 of 32 pairs matched) so one real
  // matching tap wins the game without 64 slow taps.
  await page.addInitScript(() => {
    const doc = window.__WEZTY_FAKE_SEED__.docs['shared_pets/food_memory'];
    doc.matched = doc.board.map((_, i) => i).filter((i) => i !== 0 && i !== 32);
    doc.scores = { admin: 31, viewer: 0 };
  });
  await openWezty(page);
  await openSection(page, 'gamesPage');
  await page.locator('#openFoodMemory').tap();
  const cells = page.locator('#foodMemoryBoard [data-food-cell]');
  await expect(cells).toHaveCount(64);

  // Fake board is two identical halves: cells 0 and 32 are the last pair.
  await cells.nth(0).tap();
  await cells.nth(32).tap();
  await expect(cells.nth(0)).toHaveClass(/matched/);
  await expect(page.locator('#foodMemoryStatus')).toContainText('كسب');
  const pieces = page.locator('#weztyGoldConfetti .wezty-gold-confetti');
  await expect.poll(async () => pieces.count(), { timeout: 5_000 }).toBeGreaterThan(20);

  // The win is deduped per device: leaving and re-entering the finished
  // game does not replay the confetti. (The fake Firestore reseeds on
  // reload, so this is checked within one load plus the dedupe key.)
  const dedupe = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('weztyFoodConfetti:')));
  expect(dedupe.length).toBe(1);
  await expect(page.locator('#weztyGoldConfetti')).toHaveCount(0, { timeout: 8_000 });
  // A re-render of the finished game (window focus path) must not replay it.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(800);
  await expect(page.locator('#foodMemoryStatus')).toContainText('كسب');
  await expect(page.locator('#weztyGoldConfetti')).toHaveCount(0);
});

test('golden confetti never falls outside Food Memory; a pre-won round celebrates on entering the game', async ({ page }) => {
  test.setTimeout(120_000);
  // Seed an already-won round before the app opens.
  await page.addInitScript(() => {
    const doc = window.__WEZTY_FAKE_SEED__.docs['shared_pets/food_memory'];
    doc.matched = doc.board.map((_, i) => i);
    doc.scores = { admin: 20, viewer: 12 };
  });
  await openWezty(page);
  // Our Message is active and sections preload in the background: no confetti.
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
  await page.waitForTimeout(2500);
  await expect(page.locator('#weztyGoldConfetti')).toHaveCount(0);

  // Entering Food Memory plays it once, inside the game.
  await openSection(page, 'gamesPage');
  await page.locator('#openFoodMemory').tap();
  await expect(page.locator('#foodMemoryStatus')).toContainText('كسب');
  await expect.poll(async () => page.locator('#weztyGoldConfetti .wezty-gold-confetti').count(), { timeout: 5_000 }).toBeGreaterThan(20);
  await expect(page.locator('#weztyGoldConfetti')).toHaveCount(0, { timeout: 8_000 });
});

test('border beam travels around the hero photo and pauses off-section', async ({ page }) => {
  // Seed one fake photo so Photos renders a hero.
  await page.addInitScript(() => {
    window.__WEZTY_FAKE_SEED__.collections.wezty_photos = [{
      id: 'fake-hero-photo',
      data: {
        dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==',
        addedBy: 'fake-admin',
        role: 'admin',
        createdAtMs: Date.now(),
      },
    }];
    window.__WEZTY_FAKE_SEED__.docs['wezty_photos_text/main'] = { pinnedPhotoId: 'fake-hero-photo' };
  });
  await openWezty(page);
  await openSection(page, 'photosPage');

  const media = page.locator('.photos-hero-media');
  await expect(media).toBeVisible();
  await expect(media.locator('img')).toBeVisible();
  // Beam pseudo-element exists, animates, and ignores taps.
  const beam = await media.evaluate((el) => {
    const cs = getComputedStyle(el, '::after');
    return { animationName: cs.animationName, playState: cs.animationPlayState, pointerEvents: cs.pointerEvents, content: cs.content };
  });
  expect(beam.animationName).toContain('weztyBorderBeam');
  expect(beam.playState).toBe('running');
  expect(beam.pointerEvents).toBe('none');
  // Hero still opens the lightbox (beam does not block the tap).
  await page.locator('.photos-hero').tap();
  await expect(page.locator('#photosLightbox')).toBeVisible();
  // Close via DOM click: the fixed close button sits under the admin/night
  // buttons in this viewport (pre-existing overlap, unrelated to the beam).
  await page.evaluate(() => document.getElementById('photosLightboxClose').click());
  await expect(page.locator('#photosLightbox')).toBeHidden();

  // Leaving Photos pauses the beam; returning resumes it.
  await openSection(page, 'messagesPage');
  const paused = await media.evaluate((el) => getComputedStyle(el, '::after').animationPlayState);
  expect(paused).toBe('paused');
  await openSection(page, 'photosPage');
  const resumed = await media.evaluate((el) => getComputedStyle(el, '::after').animationPlayState);
  expect(resumed).toBe('running');
});

test('shipped copies stay identical and removed features stay removed', async () => {
  const rootIndex = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const wwwIndex = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
  expect(wwwIndex).toBe(rootIndex);

  for (const removed of [
    'Do You Love Me',
    'Wish Star',
    'نجمة الأمنية',
    'Mystery Room',
    'غرفة التحقيق',
    'Wheel of Surprises',
    'عجلة المفاجآت',
    'Secret Zone',
    'checkWishStar',
    'checkLoveSurprise',
  ]) {
    expect(rootIndex).not.toContain(removed);
  }

  for (const marker of ['weztyScrollHandle', 'chatReactionPicker', 'openFoodMemory', 'timelinePage', 'weztyCallTimer', 'startRingVib', 'setSpeakerNative(true)']) {
    expect(rootIndex).toContain(marker);
  }
});

test('section switch is instant: new section visible well under the old fade delay', async ({ page }) => {
  await openWezty(page);
  for (const target of ['comingPage', 'photosPage', 'musicPage', 'messagesPage']) {
    const ms = await page.evaluate(async (pageId) => {
      const btn = document.querySelector(`.nav-btn[data-page="${pageId}"]`);
      const start = performance.now();
      btn.click();
      return await new Promise((resolve) => {
        const check = () => {
          const el = document.getElementById(pageId);
          if (el.classList.contains('active') && getComputedStyle(el).opacity === '1') {
            resolve(performance.now() - start);
          } else requestAnimationFrame(check);
        };
        check();
        setTimeout(() => resolve(99999), 5000);
      });
    }, target);
    // Old sequence waited 350ms before even showing the section, then faded
    // 360ms. Budget keeps the switch feeling instant on fake data.
    expect(ms, `${target} switch`).toBeLessThan(600);
  }
});

async function swipe(page, fromX, fromY, toX, toY) {
  await page.evaluate(([fx, fy, tx, ty]) => {
    const target = document.elementFromPoint(fx, fy) || document.body;
    const mk = (type, x, y) => new TouchEvent(type, {
      bubbles: true, cancelable: true,
      touches: type === 'touchend' ? [] : [new Touch({ identifier: 1, target, clientX: x, clientY: y })],
      changedTouches: [new Touch({ identifier: 1, target, clientX: x, clientY: y })],
    });
    target.dispatchEvent(mk('touchstart', fx, fy));
    target.dispatchEvent(mk('touchmove', fx + (tx - fx) / 2, fy + (ty - fy) / 2));
    target.dispatchEvent(mk('touchmove', tx, ty));
    target.dispatchEvent(mk('touchend', tx, ty));
  }, [fromX, fromY, toX, toY]);
}

test('swipe right goes to next section, swipe left to previous, stops at ends', async ({ page }) => {
  await openWezty(page);
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
  await swipe(page, 70, 400, 270, 395); // right = next
  await expect(page.locator('#gamePage')).toHaveClass(/active/);
  await swipe(page, 320, 400, 120, 405); // left = previous
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
  await swipe(page, 320, 400, 120, 405); // left at first section: stays
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
});

test('vertical swipe and swipe starting on chat composer do not change section', async ({ page }) => {
  await openWezty(page);
  await swipe(page, 200, 600, 210, 300); // vertical scroll gesture
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
  await page.locator('.nav-btn[data-page="comingPage"]').click();
  await expect(page.locator('#comingPage')).toHaveClass(/active/);
  const box = await page.locator('#comingPage textarea, #comingPage input').first().boundingBox();
  if (box) {
    await swipe(page, box.x + box.width - 20, box.y + box.height / 2, box.x + 20, box.y + box.height / 2);
    await expect(page.locator('#comingPage')).toHaveClass(/active/);
  }
});

test('offline notice shows when network drops and hides when back', async ({ page, context }) => {
  await openWezty(page);
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.locator('#weztyOfflinePill')).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#weztyOfflinePill')).toBeHidden();
});

test('photos: camera button back in Photos, no streak, no filters, cancel works', async ({ page }) => {
  await page.addInitScript(() => {
    const stream = new MediaStream();
    navigator.mediaDevices.getUserMedia = async () => stream;
  });
  await openWezty(page);
  await openSection(page, 'photosPage');
  await expect(page.locator('#photosAddBtn')).toBeVisible();
  await expect(page.locator('#photosCameraBtn')).toBeVisible();
  await expect(page.locator('#photosCameraBtn')).toContainText('صوّروا دلوقتي بالكاميرا');
  // Streak and filters are gone entirely.
  await expect(page.locator('#streakTabBtn')).toHaveCount(0);
  await expect(page.locator('#streakTabPanel')).toHaveCount(0);
  await expect(page.locator('.photos-tabs')).toHaveCount(0);
  await expect(page.locator('#weztyCamFilters')).toHaveCount(0);
  await expect(page.locator('[data-cam-filter]')).toHaveCount(0);
  await page.locator('#photosCameraBtn').tap();
  await expect(page.locator('#weztyCamera')).toBeVisible();
  await expect(page.locator('#weztyCameraShot')).toBeVisible();
  await expect(page.locator('#weztyCameraSend')).toContainText('ضيفها في صورنا');
  await page.locator('#weztyCameraClose').tap();
  await expect(page.locator('#weztyCamera')).toBeHidden();
});

test('listen-together invite rings over any section with accept/decline', async ({ page }) => {
  await openWezty(page);
  await page.evaluate(() => {
    const store = window.__WEZTY_FAKE_STORE__;
    store.docs.set('shared_pets/listen_invite', {
      state: 'ringing', from: 'viewer', at: Date.now(), song: null,
    });
    for (const l of [...store.listeners]) {
      if (l.target.path === 'shared_pets/listen_invite') {
        l.callback({ exists: () => true, data: () => store.docs.get('shared_pets/listen_invite') });
      }
    }
  });
  await expect(page.locator('#weztyListenOverlay')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#weztyListenTitle')).toContainText('تسمعوا سوا');
  await page.locator('#weztyListenDecline').tap();
  await expect(page.locator('#weztyListenOverlay')).toBeHidden();
  const state = await page.evaluate(() =>
    window.__WEZTY_FAKE_STORE__.docs.get('shared_pets/listen_invite')?.state);
  expect(state).toBe('declined');
});

test('music grid items do not overlap at mobile width', async ({ page }) => {
  await openWezty(page);
  await openSection(page, 'musicPage');
  await expect(page.locator('.music-grid .music-row').first()).toBeVisible();
  const overlaps = await page.evaluate(() => {
    const bad = [];
    const rect = (el) => el.getBoundingClientRect();
    const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    document.querySelectorAll('.music-grid .music-row').forEach((row, i) => {
      const parts = {
        title: row.querySelector('.music-meta strong'),
        heart: row.querySelector('.music-fav'),
        play: row.querySelector('.music-row-btn'),
        art: row.querySelector('.music-art'),
        dur: row.querySelector('.music-dur'),
      };
      const names = Object.keys(parts);
      for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
        if (hit(rect(parts[names[a]]), rect(parts[names[b]]))) bad.push(i + ':' + names[a] + '/' + names[b]);
      }
    });
    return bad;
  });
  expect(overlaps).toEqual([]);
});

// ===== Domino (2026-12-29) =====
async function dominoStore(page, fn, arg) {
  return page.evaluate(([src, value]) => {
    const store = window.__WEZTY_FAKE_STORE__;
    // eslint-disable-next-line no-new-func
    return new Function('store', 'value', `return (${src})(store, value);`)(store, value);
  }, [fn.toString(), arg]);
}
async function setDominoState(page, state) {
  await dominoStore(page, (store, value) => {
    if (value === null) store.docs.delete('shared_pets/domino');
    else store.docs.set('shared_pets/domino', value);
  }, state);
}
async function getDominoState(page) {
  return dominoStore(page, (store) => store.docs.get('shared_pets/domino') || null);
}
async function openDomino(page) {
  await openSection(page, 'gamesPage');
  await page.locator('#openDomino').tap();
  await expect(page.locator('#dominoGame')).toBeVisible();
}
function dominoState(overrides = {}) {
  return {
    version: 1, roundId: 'test-domino', roundNumber: 1, phase: 'playing',
    hands: { admin: [[6, 1]], viewer: [[5, 5], [0, 3]] },
    boneyard: [[0, 2], [1, 3]], board: [[6, 6]],
    turn: 'admin', starter: 'admin', consecutivePasses: 0,
    scores: { admin: 10, viewer: 4 }, winner: null, winReason: null, roundPoints: 0,
    moveSeq: 3, lastMove: { by: 'viewer', type: 'play', tile: [6, 6], end: 'right', atMs: Date.now() },
    startedBy: 'admin', updatedAtMs: Date.now(), ...overrides,
  };
}

test('Domino renders board, hidden opponent backs, score and turn; drag tile to an end, tap-end fallback', async ({ page }) => {
  await openWezty(page);
  await openDomino(page);

  await expect(page.locator('#dominoScore')).toContainText('عبدالرحمن 💙 12 — 8 💗 وزه');
  await expect(page.locator('#dominoTurn')).toContainText('دورك');
  await expect(page.locator('#dominoOppHand .dom-back')).toHaveCount(7);
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(7);
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(3);
  await expect(page.locator('#dominoBoard .dom-last')).toHaveCount(1);
  await expect(page.locator('#dominoDraw')).toBeDisabled();
  await expect(page.locator('#dominoPass')).toHaveCount(0);
  await expect(page.locator('#dominoGame .center-subtitle')).toHaveCount(0);
  await expect(page.locator('#dominoMyHand .playable')).toHaveCount(0);
  await expect(page.locator('#dominoPileTiles .dom-pile-tile')).toHaveCount(11);
  await expect(page.locator('#dominoDraw')).toContainText('اسحب');

  // Illegal tile (2|4 against ends 6 and 5) explains itself, nothing moves.
  await page.locator('[data-dom-tile="2-4"]').tap();
  await expect(page.locator('#dominoStatus')).toContainText('ما تطابقش الطرفين');
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(3);

  // No left/right choice buttons anymore.
  await expect(page.locator('#dominoChoice')).toHaveCount(0);
  // 6|5 matches both ends (6 left, 5 right): drag it onto the left end.
  const tileBox = await page.locator('[data-dom-tile="6-5"]').boundingBox();
  const leftBox = await page.locator('#dominoBoard [data-dom-end="left"]').boundingBox();
  await page.evaluate(([x0, y0, x1, y1]) => {
    const btn = document.querySelector('[data-dom-tile="6-5"]');
    const fire = (type, x, y) => btn.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 7, clientX: x, clientY: y, isPrimary: true,
    }));
    fire('pointerdown', x0, y0);
    fire('pointermove', (x0 + x1) / 2, (y0 + y1) / 2);
    fire('pointermove', x1, y1);
  }, [tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2,
      leftBox.x + leftBox.width / 2, leftBox.y + leftBox.height / 2]);
  await expect(page.locator('.dom-drag-clone')).toHaveCount(1);
  await expect(page.locator('#dominoBoard [data-dom-end="left"]')).toHaveClass(/dom-end-target/);
  await page.evaluate(([x1, y1]) => {
    document.querySelector('[data-dom-tile="6-5"]').dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, pointerId: 7, clientX: x1, clientY: y1, isPrimary: true,
    }));
  }, [leftBox.x + leftBox.width / 2, leftBox.y + leftBox.height / 2]);
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(4);
  await expect(page.locator('#dominoBoard [data-dom-board="0"]')).toHaveAttribute('aria-label', 'قطعة 5 و 6');
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(6);
  await expect(page.locator('#dominoTurn')).toContainText('دور وزه');
  await expect(page.locator('#dominoStatus')).toContainText('آخر حركة');
  const state = await getDominoState(page);
  expect(state.turn).toBe('viewer');
  expect(state.board[0]).toEqual('5-6');
  expect(state.hands.admin).toHaveLength(6);
});

test('Domino deal gives 7/7 with a 14-tile boneyard and the starter plays first', async ({ page }) => {
  await openWezty(page);
  await setDominoState(page, null);
  await openDomino(page);
  await expect(page.locator('#dominoNewRound')).toHaveText('↻');

  await page.locator('#dominoNewRound').tap();
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(7);
  await expect(page.locator('#dominoOppHand .dom-back')).toHaveCount(7);
  await expect(page.locator('#dominoTurn')).toContainText('دورك');
  const dealt = await getDominoState(page);
  expect(dealt.hands.admin).toHaveLength(7);
  expect(dealt.hands.viewer).toHaveLength(7);
  expect(dealt.boneyard).toHaveLength(14);
  // Stored tiles must be "a-b" strings: Firestore rejects nested arrays,
  // which is why starting a round failed on the phone.
  expect(dealt.hands.admin.every((t) => typeof t === 'string')).toBe(true);
  expect(dealt.boneyard.every((t) => typeof t === 'string')).toBe(true);
  const all = [...dealt.hands.admin, ...dealt.hands.viewer, ...dealt.boneyard]
    .map((t) => t.split('-').sort().join('-'));
  expect(new Set(all).size).toBe(28);

  await page.locator('#dominoMyHand [data-dom-tile]').first().tap();
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(1);
  await expect(page.locator('#dominoTurn')).toContainText('دور وزه');
});

test('Domino draw until playable, then play the drawn tile', async ({ page }) => {
  await openWezty(page);
  await setDominoState(page, dominoState({
    hands: { admin: [[0, 1], [2, 4]], viewer: [[3, 3]] },
    boneyard: [[0, 6], [1, 1]],
  }));
  await openDomino(page);
  await expect(page.locator('#dominoPileCount')).toHaveText('2');
  await expect(page.locator('#dominoDraw')).toBeEnabled();

  await page.locator('#dominoDraw').tap(); // draws 1|1, still stuck
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(3);
  await expect(page.locator('#dominoDraw')).toBeEnabled();

  await page.locator('#dominoDraw').tap(); // draws 0|6, now playable
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(4);
  await expect(page.locator('#dominoDraw')).toBeDisabled();
  await page.locator('[data-dom-tile="0-6"]').tap();
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(2);
  await expect(page.locator('#dominoTurn')).toContainText('دور وزه');
});

test('Domino blocked round: both pass, lower pips win the difference, rematch keeps match score', async ({ page }) => {
  await openWezty(page);
  await setDominoState(page, dominoState({
    hands: { admin: [[0, 1]], viewer: [[0, 2]] }, boneyard: [],
  }));
  await openDomino(page);
  await expect(page.locator('#dominoDraw')).toBeDisabled();
  // No pass button: stuck with an empty boneyard auto-passes.
  await expect(page.locator('#dominoTurn')).toContainText('دور وزه');

  // Simulate her pass through the same pure logic, then reopen the panel
  // (listener only lives while domino is open, so reopening resyncs).
  await page.evaluate(() => {
    const store = window.__WEZTY_FAKE_STORE__;
    const cur = window.weztyDominoLogic.decode(store.docs.get('shared_pets/domino'));
    store.docs.set('shared_pets/domino',
      window.weztyDominoLogic.encode(window.weztyDominoLogic.applyPass(cur, 'viewer')));
  });
  await page.locator('#dominoGame [data-center-back]').tap();
  await page.locator('#openDomino').tap();

  await expect(page.locator('#dominoStatus')).toContainText('اتقفلت الجولة');
  await expect(page.locator('#dominoScore')).toContainText('عبدالرحمن 💙 11 — 4 💗 وزه');
  await expect(page.locator('#dominoNewRound')).toHaveText('↻');

  await page.locator('#dominoNewRound').tap();
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(7);
  await expect(page.locator('#dominoScore')).toContainText('عبدالرحمن 💙 11 — 4 💗 وزه');
  await expect(page.locator('#dominoTurn')).toContainText('دورك'); // winner starts
  const next = await getDominoState(page);
  expect(next.roundNumber).toBe(2);
  expect(next.boneyard).toHaveLength(14);
});

test('Domino win by emptying hand scores opponent pips; logic rejects illegal moves', async ({ page }) => {
  await openWezty(page);
  await openDomino(page);

  const logic = await page.evaluate(() => {
    const L = window.weztyDominoLogic;
    const dealt = L.deal('admin', { admin: 0, viewer: 0 }, 1, 'admin', 0);
    const out = {
      counts: [dealt.hands.admin.length, dealt.hands.viewer.length, dealt.boneyard.length],
      illegal: null, notTurn: null, blockedTie: null,
    };
    try {
      L.applyPlay({ ...dealt, board: [[6, 6]], hands: { admin: [[0, 1]], viewer: [] }, turn: 'admin' }, 'admin', [0, 1], 'right');
    } catch (e) { out.illegal = e.message; }
    try { L.applyPass(dealt, 'viewer'); } catch (e) { out.notTurn = e.message; }
    const tie = L.applyPass({
      ...dealt, board: [[6, 6]], boneyard: [], consecutivePasses: 1, turn: 'viewer',
      hands: { admin: [[0, 3]], viewer: [[1, 2]] }, scores: { admin: 5, viewer: 5 },
    }, 'viewer');
    out.blockedTie = [tie.phase, tie.winner, tie.roundPoints, tie.scores.admin];
    return out;
  });
  expect(logic.counts).toEqual([7, 7, 14]);
  expect(logic.illegal).toBe('illegal');
  expect(logic.notTurn).toBe('not-turn');
  expect(logic.blockedTie).toEqual(['roundOver', 'tie', 0, 5]);

  await setDominoState(page, dominoState());
  await page.locator('#dominoGame [data-center-back]').tap();
  await page.locator('#openDomino').tap();
  await page.locator('[data-dom-tile="6-1"]').tap();
  await expect(page.locator('#dominoStatus')).toContainText('خلّص قطعه وكسب الجولة');
  await expect(page.locator('#dominoStatus')).toContainText('13 نقطة');
  await expect(page.locator('#dominoScore')).toContainText('عبدالرحمن 💙 23 — 4 💗 وزه');
});

test('Domino guest preview sees her side but cannot play or write', async ({ page }) => {
  await page.addInitScript(() => {
    try { sessionStorage.setItem('weztyViewAsHer', '1'); } catch {}
  });
  await openWezty(page);
  await openDomino(page);
  await expect(page.locator('#dominoTurn')).toContainText('معاينة بعين وزه');
  const before = await getDominoState(page);
  await page.locator('#dominoMyHand [data-dom-tile]').first().tap();
  await expect(page.locator('#dominoTurn')).toContainText('معاينة بعين وزه');
  await page.locator('#dominoNewRound').tap();
  const after = await getDominoState(page);
  expect(after.moveSeq).toBe(before.moveSeq);
  expect(after.roundId).toBe(before.roundId);
});

test('Domino long chain snakes to fit: both open ends fully inside the board, no scrolling', async ({ page }) => {
  await openWezty(page);
  // 16-tile chain like his screenshot (ends were clipped at screen edges).
  const chain = [[6,5],[5,5],[5,4],[4,4],[4,3],[3,3],[3,2],[2,2],[2,1],[1,1],[1,0],[0,0],[0,6],[6,4],[4,2],[2,0]];
  await setDominoState(page, dominoState({
    board: chain, hands: { admin: [[6, 0], [1, 4]], viewer: [[3, 6]] },
    boneyard: Array.from({ length: 11 }, (_, i) => [i % 7, (i + 2) % 7]),
  }));
  await openDomino(page);
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(16);
  const fit = await page.evaluate(() => {
    const board = document.getElementById('dominoBoard').getBoundingClientRect();
    const tiles = [...document.querySelectorAll('#dominoBoard [data-dom-board]')];
    const boxes = tiles.map((t) => t.getBoundingClientRect());
    return {
      allInside: boxes.every((b) => b.left >= board.left - 1 && b.right <= board.right + 1
        && b.top >= board.top - 1 && b.bottom <= board.bottom + 1),
      noScroll: document.getElementById('dominoBoard').scrollWidth
        <= document.getElementById('dominoBoard').clientWidth + 1,
      rows: new Set(boxes.map((b) => Math.round(b.top / 10))).size,
      // Connected chain: consecutive tiles in a row touch (<=2px seam),
      // and stacked rows sit directly on each other (<=6px).
      maxSeam: Math.max(...boxes.slice(1).map((b, i) => {
        const a = boxes[i];
        const sameRow = Math.abs(a.top - b.top) < a.height / 2;
        return sameRow ? Math.abs(Math.max(a.left, b.left) - Math.min(a.right, b.right)) : 0;
      })),
      // Elongated classic tiles: length ~2x width (board + hand).
      ratios: boxes.map((b) => Math.max(b.width, b.height) / Math.min(b.width, b.height)),
      handRatio: (() => { const h = document.querySelector('#dominoMyHand [data-dom-tile]').getBoundingClientRect(); return h.width / h.height; })(),
      maxRowGap: (() => {
        const tops = [...new Set(boxes.map((b) => Math.round(b.top)))].sort((x, y) => x - y);
        const heights = tops.map((t) => Math.max(...boxes.filter((b) => Math.round(b.top) === t).map((b) => b.height)));
        return Math.max(...tops.slice(1).map((t, i) => t - (tops[i] + heights[i])));
      })(),
    };
  });
  expect(fit.allInside).toBe(true);
  expect(fit.noScroll).toBe(true);
  expect(fit.rows).toBeGreaterThan(1); // wrapped into a snake, not one clipped row
  expect(fit.maxSeam).toBeLessThanOrEqual(2); // tiles touch end to end
  expect(fit.maxRowGap).toBeLessThanOrEqual(30); // elongated 2:1 tiles + full-length doubles set row pitch
  for (const r of fit.ratios) { expect(r).toBeGreaterThan(1.9); expect(r).toBeLessThan(2.1); }
  expect(fit.handRatio).toBeGreaterThan(1.9);
  // Open-end halves glow gold (one per chain end).
  await expect(page.locator('#dominoBoard .dom-half.dom-open')).toHaveCount(2);
  await page.screenshot({ path: process.env.HOME + '/workspace/wezty-domino-preview5.png' });
});

test('Domino invalid drag flies back; tap both-ends tile then tap pulsing end plays it', async ({ page }) => {
  await openWezty(page);
  await openDomino(page);
  // Drag 6|5 to empty space below the board: nothing plays, tile returns.
  const tileBox = await page.locator('[data-dom-tile="6-5"]').boundingBox();
  await page.evaluate(([x0, y0]) => {
    const btn = document.querySelector('[data-dom-tile="6-5"]');
    const fire = (type, x, y) => btn.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 9, clientX: x, clientY: y, isPrimary: true,
    }));
    fire('pointerdown', x0, y0);
    fire('pointermove', x0 - 90, y0 + 30);
    fire('pointerup', x0 - 90, y0 + 30);
  }, [tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2]);
  await page.waitForTimeout(600);
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(3);
  await expect(page.locator('.dom-drag-clone, .dom-fly-clone')).toHaveCount(0);

  // Tap fallback: select the both-ends tile, both ends pulse, tap right end.
  await page.locator('[data-dom-tile="6-5"]').tap();
  await expect(page.locator('#dominoBoard .dom-end-pulse')).toHaveCount(2);
  await page.locator('#dominoBoard [data-dom-end="right"]').tap();
  await expect(page.locator('#dominoBoard [data-dom-board]')).toHaveCount(4);
  const state = await getDominoState(page);
  expect(state.board[3]).toBe('5-6');
});

test('Domino draw flies a tile from the pile into the hand; winner gets gold confetti inside Domino only', async ({ page }) => {
  await openWezty(page);
  await setDominoState(page, dominoState({
    hands: { admin: [[0, 1]], viewer: [[3, 3]] }, boneyard: [[0, 6], [1, 1]],
  }));
  await openDomino(page);
  await page.locator('#dominoDraw').tap();
  await expect(page.locator('.dom-fly-clone')).toHaveCount(1);
  await expect(page.locator('#dominoMyHand [data-dom-tile]')).toHaveCount(2);
  await expect(page.locator('#dominoMyHand .dom-drawn')).toHaveCount(1);

  // Win the round: gold confetti appears inside the domino board wrap only.
  await setDominoState(page, dominoState());
  await page.locator('#dominoGame [data-center-back]').tap();
  await page.locator('#openDomino').tap();
  await page.locator('[data-dom-tile="6-1"]').tap();
  await expect(page.locator('#dominoStatus')).toContainText('كسب الجولة');
  await expect(page.locator('#dominoBoardWrap .dom-confetti i')).toHaveCount(40);
  await expect(page.locator('#foodMemory .dom-confetti')).toHaveCount(0);
});

test('Domino drag stays smooth: transform-only clone, blur off, no layout thrash', async ({ page }) => {
  await openWezty(page);
  await openDomino(page);
  await expect(page.locator('body.wezty-domino-open')).toHaveCount(1);
  const blur = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.game-center-page')).backdropFilter);
  expect(blur === 'none' || blur === '').toBe(true);
  // Board tiles positioned by transform, never left/top transitions.
  const tileStyle = await page.evaluate(() => {
    const t = document.querySelector('#dominoBoard [data-dom-board]');
    return { transform: t.style.transform, transition: getComputedStyle(t).transitionProperty };
  });
  expect(tileStyle.transform).toContain('translate3d');
  expect(tileStyle.transition).not.toContain('left');
  // Simulate a fast drag and measure frame gaps.
  const gaps = await page.evaluate(async () => {
    const btn = document.querySelector('[data-dom-tile="6-5"]');
    const r = btn.getBoundingClientRect();
    const fire = (type, x, y) => btn.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 11, clientX: x, clientY: y, isPrimary: true,
    }));
    fire('pointerdown', r.left + 29, r.top + 16);
    const stamps = [];
    await new Promise((resolve) => {
      let i = 0;
      const step = (t) => {
        stamps.push(t);
        fire('pointermove', r.left + 29 + i * 4, r.top + 16 - i * 6);
        if (++i < 30) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
    fire('pointerup', r.left + 29, r.top - 160);
    return stamps.slice(1).map((t, i) => t - stamps[i]);
  });
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  expect(median).toBeLessThan(50);
});

test('open-when advances only on open: same day stays, days unopened do not skip', async ({ page }) => {
  // Viewer with legacy (date-rotation) history: section 0 last opened at
  // index 10 long ago, section 3 opened today at index 26.
  await page.addInitScript(() => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const today = `${v.year}-${v.month}-${v.day}`;
    window.__WEZTY_FAKE_SEED__.user = { uid: 'eKw6zaBwDXP5g6wMyhbhoUBXf2D2', email: 'fake-viewer@wezty.test' };
    window.__WEZTY_FAKE_SEED__.docs['shared_pets/open_when_opens'] = {
      totalCount: 2,
      sectionCounts: {},
      events: [
        { id: 'old-1', title: 'افتحي لما تكوني زعلانة', sectionIndex: 0, dayIndex: 10, dateKey: '2026-12-15', openedAtMs: 1 },
        { id: 'old-2', title: 'افتحي لما المذاكرة تتعبك', sectionIndex: 3, dayIndex: 26, dateKey: today, openedAtMs: 2 },
      ],
    };
  });
  await openWezty(page);
  await openSection(page, 'gamesPage');
  await page.locator('#openOpenWhen').tap();
  const state = () => page.evaluate(() => structuredClone(
    window.__WEZTY_FAKE_STORE__.docs.get('shared_pets/open_when_opens'),
  ));
  const openSectionLetter = async (index) => {
    await page.locator(`[data-open-when="${index}"]`).tap();
    await expect(page.locator('#openWhenModal')).toBeVisible();
    await expect(page.locator('#openWhenModalBody')).not.toHaveText('💌');
    const body = await page.locator('#openWhenModalBody').textContent();
    await page.locator('#openWhenClose').tap();
    return body;
  };

  // Migration: pending is right after the last seen message (11, not
  // today's old rotation index), opening advances exactly one step.
  const first = await openSectionLetter(0);
  let doc = await state();
  expect(doc.progress['افتحي لما تكوني زعلانة'].lastOpenedIndex).toBe(11);
  expect(doc.progress['افتحي لما تكوني زعلانة'].nextIndex).toBe(12);
  expect(doc.events).toHaveLength(3);
  // All five sections migrated explicitly, study locked on today's open.
  expect(Object.keys(doc.progress)).toHaveLength(5);
  expect(doc.progress['افتحي لما المذاكرة تتعبك'].nextIndex).toBe(27);

  // Reopening the same day shows the same message, no new event/advance.
  expect(await openSectionLetter(0)).toBe(first);
  doc = await state();
  expect(doc.events).toHaveLength(3);
  expect(doc.progress['افتحي لما تكوني زعلانة'].nextIndex).toBe(12);

  // Section opened today under the old system stays on that message.
  const study = await openSectionLetter(3);
  doc = await state();
  expect(doc.events).toHaveLength(3);
  expect(doc.progress['افتحي لما المذاكرة تتعبك'].lastOpenedIndex).toBe(26);
  expect(study.length).toBeGreaterThan(10);

  // Simulate many days passing without opening: the pending message is
  // still the very next one (12), exactly one step, never skipped.
  await page.evaluate(() => {
    const store = window.__WEZTY_FAKE_STORE__.docs.get('shared_pets/open_when_opens');
    store.progress['افتحي لما تكوني زعلانة'].lastOpenedDateKey = '2020-01-01';
  });
  const afterGap = await openSectionLetter(0);
  expect(afterGap).not.toBe(first);
  doc = await state();
  expect(doc.progress['افتحي لما تكوني زعلانة'].lastOpenedIndex).toBe(12);
  expect(doc.progress['افتحي لما تكوني زعلانة'].nextIndex).toBe(13);
  expect(doc.events).toHaveLength(4);
});
