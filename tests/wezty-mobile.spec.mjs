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
