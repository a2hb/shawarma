// The phone's review bar: a finished change is kept by itself, and the bar docked on the composer has Before /
// After, Undo and Try another, always in reach. On an iPhone 13 (WebKit) and a small Android (360x640, Chromium),
// English and Arabic: above the keyboard; the change gives a "Version N · kept" card at once; Undo leaves one faint
// line; the first change on a new track is kept like any other; a new request while the bar is up just goes out (the
// change before it is kept already). There is no Keep.
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { assertSilent } from '../e2e/silence';
import { expectTappable, home, LANGS, noSoundLayer, openTrack, PHONES, send, seededBudgets, signedIn, word, type Lang } from './phoneKit';
import { launch } from '../e2e/browsers';

test.afterAll(seededBudgets);

const CODE = 'setcpm(30)\n\ns("bd sd hh*8").gain(.8)\n';   // the fake assistant's change: a clap after the snare

const bar = (page: Page) => page.locator('.player-change-phone.review-bar');
const again = (page: Page, lang: Lang) => bar(page).getByRole('button', { name: word(lang, 'studio.change.tryAnother'), exact: true });
const undo = (page: Page, lang: Lang) => bar(page).getByRole('button', { name: word(lang, 'studio.change.undo'), exact: true });
const allTappable = async (page: Page, lang: Lang, when: string) => {
  await expectTappable(page, again(page, lang), `Try another, ${when}`);
  await expectTappable(page, undo(page, lang), `Undo, ${when}`);
  await expectTappable(page, bar(page).getByRole('button', { name: word(lang, 'studio.change.before'), exact: true }), `Before, ${when}`);
  await expectTappable(page, page.locator('.composer textarea'), `the input, ${when}`);
};
/** The change is never in the chat as a card with code, nothing asks to be kept, and the chat never sends you to a player. */
const noLostChange = async (page: Page, lang: Lang) => {
  await expect(page.locator('.chat .diffcard')).toHaveCount(0);
  await expect(page.locator('.chat')).not.toContainText(/decide in the player|في المشغّل/);
  await expect(page.getByRole('button', { name: lang === 'ar' ? 'خلّه' : 'Keep', exact: true })).toHaveCount(0);
};

for (const phone of PHONES) {
  for (const lang of LANGS) {
    test.describe(`${phone.name}, ${lang}`, () => {
      let browser: Browser;
      test.beforeAll(async () => { browser = await launch(phone.type, { headless: true, args: phone.args }); });
      test.afterAll(async () => { await browser?.close(); });
      const start = (baseURL: string | undefined, tag: string) => signedIn(browser, phone, baseURL, `approve-${tag}-${phone.type.name()}-${lang}-${Date.now()}@example.com`);

      test(`the change is kept by itself (a version card); the bar stays on screen and tappable at keyboard heights; kept for good after a reload`, async ({ baseURL }) => {
        const { context, page } = await start(baseURL, 'keep');
        try {
          await openTrack(page, lang, `Keep ${lang}`, CODE);
          await send(page, 'add a clap');
          await expect(bar(page)).toBeVisible();
          await expect(bar(page).locator('.review-kept')).toHaveText(word(lang, 'studio.change.kept'));
          await expect(page.locator('.msg-kept .track-card')).toContainText(word(lang, 'chat.phone.keptN', { n: 2 }));
          await allTappable(page, lang, 'at full height');
          await noLostChange(page, lang);
          const size = page.viewportSize()!;
          for (const height of [508, 360]) {
            await page.setViewportSize({ width: 390, height });
            await allTappable(page, lang, `at 390x${height}`);
          }
          await page.setViewportSize(size);
          await noSoundLayer(page);
          // kept for good: still there after a reload, and the bar (this visit's) is gone
          await page.reload();
          await expect(page.locator('.msg-kept .track-card')).toContainText(word(lang, 'chat.phone.keptN', { n: 2 }));
          await expect(bar(page)).toHaveCount(0);
          await noSoundLayer(page);
          await noLostChange(page, lang);
          if (phone.type.name() === 'webkit') await assertSilent(page);
        } finally { await context.close(); }
      });

      test(`Undo leaves one faint line and the track as it was`, async ({ baseURL }) => {
        const { context, page } = await start(baseURL, 'undo');
        try {
          await openTrack(page, lang, `Undo ${lang}`, CODE);
          await send(page, 'add a clap');
          await expect(bar(page)).toBeVisible();
          await undo(page, lang).click();
          await expect(bar(page)).toHaveCount(0);
          await expect(page.locator('.msg-note')).toHaveCount(1);
          await expect(page.locator('.msg-note')).toContainText(word(lang, 'chat.phone.undone', { what: '' }).trim());
          await expect(page.locator('.msg-note')).toContainText(word(lang, 'chat.phone.undoneN', { what: 'X', n: 1 }).split('X').pop()!.trim());   // "Playing version 1 again."
          await expect(page.locator('.msg-kept')).toHaveCount(0);
          await noSoundLayer(page);
          await page.reload();
          await expect(page.locator('.msg-note')).toHaveCount(1);
          await expect(bar(page)).toHaveCount(0);
        } finally { await context.close(); }
      });

      test(`the first change on a new track is kept by itself too, with the bar`, async ({ baseURL }) => {
        const { context, page } = await start(baseURL, 'first');
        try {
          await page.goto(home(lang));
          await openTrack(page, lang, `First ${lang}`, CODE);
          // a new track from My tracks' +: the question (e2e/ask.spec.ts); the request makes the track from the untouched
          // starter and is its first change
          await page.locator('.phone-bar .phone-round').click();
          await page.locator('.phone-tracks .phone-sheet-head .phone-round').last().click();
          await expect(page.locator('.phone-tracks')).toHaveCount(0);
          // ideas to tap, and the text box (on the Arabic pages Arabic mode starts on and its pickers take the ideas' place)
          await expect(page.locator(lang === 'ar' ? '.start-page .arabic-mode.on' : '.start-page .idea-chip').first()).toBeVisible();
          await page.locator('.start-page textarea').fill('e2e:beat double the hats');
          await page.locator('.start-page .ask-make').click();
          await expect(page.locator('.start-page')).toHaveCount(0);
          await expect(page.locator('.composer .play-bar-text, .chat .track-card').first()).toBeVisible();
          await expect(bar(page)).toBeVisible();
          await expect(page.locator('.msg-kept .track-card')).toBeVisible();
          await allTappable(page, lang, 'on a new track');
          await noLostChange(page, lang);
        } finally { await context.close(); }
      });

      test(`a new request while the bar is up goes out; both changes are kept, each with its card`, async ({ baseURL }) => {
        const { context, page } = await start(baseURL, 'next');
        try {
          await openTrack(page, lang, `Next ${lang}`, CODE);
          await send(page, 'add a clap');
          await expect(bar(page)).toBeVisible();
          await expect(page.locator('.msg-kept .track-card')).toHaveCount(1);
          await expect(page.locator('.chat .msg.ai:not(.msg-hint)').last()).not.toBeEmpty();
          await send(page, 'e2e:room add some room');
          // the second change lands on top of the first, with the bar now for it
          await expect(page.locator('.msg-kept .track-card')).toHaveCount(2);
          await expect(bar(page)).toHaveCount(1);
          await allTappable(page, lang, 'for the second change');
          await page.reload();
          await expect(page.locator('.msg-kept .track-card')).toHaveCount(2);
          await expect(bar(page)).toHaveCount(0);
        } finally { await context.close(); }
      });
    });
  }
}

test('iPhone: a tap on the bar\'s words is the tap that turns sound on: no grey layer, then it plays', async ({ baseURL }) => {
  const phone = PHONES[0];
  // its own args: without them the test runner adds the config's Chromium flags, and WebKit exits at launch
  const browser = await launch(phone.type, { headless: true, args: phone.args });
  const { context, page } = await signedIn(browser, phone, baseURL, `approve-tap-${Date.now()}@example.com`);
  try {
    await openTrack(page, 'en', 'Tap to hear', CODE);
    await send(page, 'add a clap');
    await expect(bar(page)).toBeVisible();
    // the change landed while the sound is locked: it says so, and did not bring up the layer
    await expect(page.locator('.player-change-text > span')).toHaveText('Kept. Tap to hear it');
    await noSoundLayer(page);
    // the runtime lies over the bar's words, never over its buttons
    await expect(page.locator('iframe.runtime-frame.prime')).toHaveCount(1);
    await allTappable(page, 'en', 'with the runtime over the words');
    const box = (await page.locator('.player-change-text').boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('.player-change-text > span')).toHaveText('Kept. Playing the new version', { timeout: 20_000 });
    await noSoundLayer(page);
    await assertSilent(page);
  } finally { await context.close(); await browser.close(); }
});
