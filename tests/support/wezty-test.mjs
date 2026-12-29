import { readFileSync } from 'node:fs';
import { expect, test as base } from '@playwright/test';

// The two account ids are already public constants in index.html; the tests
// use the admin id so every section and control is reachable. No credential
// is involved: Firebase Auth/Firestore are replaced with local stubs.
export const ADMIN_UID = 'DmbbqyG9t2SauNcV2v9LJGFXvYE3';
export const VIEWER_UID = 'eKw6zaBwDXP5g6wMyhbhoUBXf2D2';

const stub = (name) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const firebaseAppStub = stub('firebase-app-stub.js');
const firebaseAuthStub = stub('firebase-auth-stub.js');
const firebaseFirestoreStub = stub('firebase-firestore-stub.js');

function cairoDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function fakeSeed() {
  const today = cairoDateKey();
  const now = Date.now();
  const foods = [
    '🍓', '🍕', '🍔', '🍟', '🌭', '🍿', '🧀', '🥞',
    '🍩', '🍪', '🍰', '🧁', '🍦', '🍫', '🍬', '🍭',
    '🍎', '🍐', '🍊', '🍋', '🍉', '🍇', '🍒', '🍑',
    '🥭', '🍍', '🥥', '🥑', '🍆', '🥕', '🌽', '🍞',
  ];
  const messages = Array.from({ length: 100 }, (_, index) => [
    `رسالة تجريبية رقم ${index + 1} 💗`,
    'دي رسالة وهمية للاختبار بس، ومش من رسائل WEZTY الحقيقية.',
    'بنستخدمها عشان نتأكد إن الورقة بتفتح والكلام بيظهر جواها،',
    'وإن الصفحة بتنزل بالسكرول لحد تسجيل القراءة والاسكور.',
    'لو السطر ده ظهر بره الورقة أو السكرول وقف، الاختبار يقع قبل النشر.',
  ].join('\n'));

  return {
    user: { uid: ADMIN_UID, email: 'fake-admin@wezty.test' },
    docs: {
      'wezty_admin/content': {
        theme: 'amberCandle',
        messages,
        hiddenNavPages: [],
      },
      [`message_reads/${today}_her`]: { person: 'her', read: true, dateKey: today },
      [`message_reads/${today}_me`]: { person: 'me', read: true, dateKey: today },
      'read_scores/current': { total: 19, streak: 19, lastCountedDate: today },
      'shared_pets/miss_you_hearts': { adminCount: 12, viewerCount: 34 },
      'shared_pets/heart_catch': { adminBest: 40, viewerBest: 55 },
      'shared_pets/app_opens': { totalCount: 3, byDay: { [today]: 1 }, events: [] },
      'shared_pets/open_when_opens': { totalCount: 0, sectionCounts: {}, events: [] },
      'shared_pets/timeline': {
        entries: [
          { id: 'fake-timeline-past', date: '2026-06-22', message: 'ذكرى تجريبية عدت 💗' },
          { id: 'fake-timeline', date: today, message: 'يوم تجريبي للاختبار 📅' },
          { id: 'fake-timeline-future', date: '2099-12-31', message: 'مفاجأة تجريبية لسه جاية 🙈' },
        ],
      },
      'shared_pets/food_memory': {
        board: [...foods, ...foods],
        open: [],
        matched: [],
        scores: { admin: 0, viewer: 0 },
        turnUid: ADMIN_UID,
        roundId: 'fake-food-round',
        startedBy: ADMIN_UID,
        resolving: false,
        updatedAtMs: now,
      },
      'shared_pets/domino': {
        version: 1, roundId: 'fake-domino-round', roundNumber: 2, phase: 'playing',
        hands: {
          admin: [[6, 5], [5, 5], [0, 6], [3, 3], [2, 4], [1, 4], [0, 1]],
          viewer: [[4, 4], [2, 2], [1, 1], [0, 0], [2, 6], [1, 5], [3, 4]],
        },
        boneyard: [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 6], [2, 3], [2, 5], [4, 5], [4, 6]],
        board: [[6, 6], [6, 3], [3, 5]],
        turn: 'admin', starter: 'viewer', consecutivePasses: 0,
        scores: { admin: 12, viewer: 8 }, winner: null, winReason: null, roundPoints: 0,
        moveSeq: 9, lastMove: { by: 'viewer', type: 'play', tile: [3, 5], end: 'right', atMs: now },
        startedBy: 'viewer', updatedAtMs: now,
      },
      'wezty_photos_text/main': { pinnedPhotoId: null },
    },
    collections: {
      private_messages: Array.from({ length: 36 }, (_, index) => ({
        id: `fake-message-${String(index + 1).padStart(2, '0')}`,
        data: {
          text: `رسالة شات تجريبية رقم ${index + 1}`,
          senderUid: index % 2 ? VIEWER_UID : ADMIN_UID,
          senderName: index % 2 ? 'Viewer' : 'Abdelrahman',
          createdAt: now - (36 - index) * 60_000,
        },
      })),
      wezty_photos: [],
      study_race_progress: [],
    },
  };
}

export const test = base.extend({
  // Auto fixture: every test gets the fake seed and network stubs, even when
  // it does not destructure `wezty` for assertions.
  wezty: [async ({ page }, use) => {
    const pageErrors = [];
    const consoleErrors = [];
    const blockedExternal = [];

    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });

    await page.addInitScript((seed) => {
      window.__WEZTY_FAKE_SEED__ = seed;
      try {
        localStorage.setItem('weztySignedIn', '1');
        sessionStorage.removeItem('weztyViewAsHer');
      } catch {}
    }, fakeSeed());

    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
        await route.continue();
        return;
      }
      if (url.pathname.endsWith('/firebase-app.js')) {
        await route.fulfill({ contentType: 'text/javascript', body: firebaseAppStub });
        return;
      }
      if (url.pathname.endsWith('/firebase-auth.js')) {
        await route.fulfill({ contentType: 'text/javascript', body: firebaseAuthStub });
        return;
      }
      if (url.pathname.endsWith('/firebase-firestore.js')) {
        await route.fulfill({ contentType: 'text/javascript', body: firebaseFirestoreStub });
        return;
      }
      if (url.hostname === 'fonts.googleapis.com') {
        await route.fulfill({ contentType: 'text/css', body: '' });
        return;
      }
      // Apps Script instant ping, fonts, CDNs and anything else external:
      // record it and stop it here so tests can never touch real services.
      blockedExternal.push(url.href);
      await route.abort('blockedbyclient');
    });

    await use({ pageErrors, consoleErrors, blockedExternal });
  }, { auto: true }],
});

export { expect };

export async function openWezty(page) {
  await page.goto('/');
  await expect(page.locator('#weztyAuthGate')).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('#goHomeButton')).toBeVisible();
  await page.locator('#goHomeButton').tap();
  await expect(page.locator('.bottom-nav')).toBeVisible();
  await expect(page.locator('#messagesPage')).toHaveClass(/active/);
}

export async function openSection(page, pageId) {
  await page.locator(`.nav-btn[data-page="${pageId}"]`).tap();
  await expect(page.locator(`#${pageId}`)).toHaveClass(/active/);
}
