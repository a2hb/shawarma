import { expect, test } from 'vitest';
import { legalDate } from './DocPage';

test('legal dates: "16 October 2026" in English, Arabic month names with Western digits in Arabic', () => {
  expect(legalDate('2026-10-16', 'en')).toBe('16 October 2026');
  const ar = legalDate('2026-10-16', 'ar');
  expect(ar).toContain('أكتوبر');
  expect(ar).toMatch(/16/);
  expect(ar).toMatch(/2026/);
  expect(ar).not.toMatch(/[٠-٩]/);
});

test('the Privacy page says what it keeps about "Email me about my track", and its date is not older than that sentence', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  expect(fs.readFileSync(path.join(dir, 'privacy.en.tsx'), 'utf8')).toContain('Emails about your track:');
  expect(fs.readFileSync(path.join(dir, 'privacy.ar.tsx'), 'utf8')).toMatch(/راسلوني عن لحني/);
  expect(LEGAL_VERSIONS.privacy >= '2026-11-10').toBe(true);
});

// The page says so in plain sentences, and carries a newer date so signed-in people are told.
test('the Privacy page says what the come-back mails record and send, in English and Arabic, under a new date', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  const en = fs.readFileSync(path.join(dir, 'privacy.en.tsx'), 'utf8');
  for (const part of [
    'we send you up to three emails about your track',
    'We record when a button in one of these emails is used and when you unsubscribe',
    'tells us when one of these emails bounces or is marked as spam',
    'your track may be sent to our AI provider to make a new version of it',
    'saved in your track only if you keep it',
  ]) expect(en, part).toContain(part);
  const ar = fs.readFileSync(path.join(dir, 'privacy.ar.tsx'), 'utf8');
  for (const part of ['حتى ثلاث رسائل', 'نسجّل متى استُخدم زر', 'إلغاء الاشتراك', 'ارتدّت', 'مزوّد الذكاء الاصطناعي', 'إلا إذا احتفظت بها']) expect(ar, part).toContain(part);
  expect(ar).not.toMatch(/[٠-٩]/);
  expect(LEGAL_VERSIONS.privacy > '2026-11-10').toBe(true);
});

// The weekly mail (server/src/email/weekly.ts): one more kind of mail under the same yes. The page says how often,
// what it holds and who gets it, so it stays true the day the mail is switched on.
test('the Privacy page says the weekly mail: one a week at most, what it holds, and only to people who used a mail or came back', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  const en = fs.readFileSync(path.join(dir, 'privacy.en.tsx'), 'utf8');
  for (const part of ['if the words you ticked said “one idea a week”', 'one email a week at most', 'an idea for a new track', 'only if you used a button in an earlier email or came back to your track', 'a sound you asked for is now there']) expect(en, part).toContain(part);
  const ar = fs.readFileSync(path.join(dir, 'privacy.ar.tsx'), 'utf8');
  for (const part of ['إذا كانت الصيغة التي وافقت عليها تذكر «فكرة كل أسبوع»', 'رسالة واحدة في الأسبوع على الأكثر', 'فكرة للحن جديد', 'إذا استخدمت زرًّا في رسالة سابقة أو عدت إلى لحنك', 'صوتًا طلبته صار متوفرًا']) expect(ar, part).toContain(part);
});

// The page says each in plain sentences, in English and Arabic, and no longer says nobody else ever sees a track;
// its date moved so signed-in people are told. The Terms name sharing only as a feature: they did not change, and
// their date stays.
test('the Privacy page says: a shared track is public at its link under a made-up name you can change; a friend\'s version is stored and shown to you; a test\'s last-day mail is a service notice', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  const en = fs.readFileSync(path.join(dir, 'privacy.en.tsx'), 'utf8');
  for (const part of [
    'When you share a track, it is public at its link',
    'we give your account a made-up public name',
    'It is not your real name or your email address, and you can change it at any time.',
    'Stop sharing takes the page down at once.',
    'a friend who opens your shared track can change it and send the changed version back, without an account',
    'We store that version next to your shared track',
    'The version is shown to you in your track’s chat',
    'When you stop sharing the track or delete it, the versions friends sent are deleted and their links stop working.',
    'When you update the shared track, a version made from the older one is no longer public',
    'their words and your shared track are sent to our AI provider',
    'On the test’s last day we send you one email',
    'This email is a service notice about your account, so it is sent whether or not you ticked “Email me about my track”.',
    'nobody else sees a track unless you share it',
  ]) expect(en, part).toContain(part);
  expect(en).not.toContain('nobody else sees your tracks');
  const ar = fs.readFileSync(path.join(dir, 'privacy.ar.tsx'), 'utf8');
  for (const part of [
    'صار عامًّا على رابطه', 'اسمًا عامًّا مختلَقًا', 'وتستطيع تغييره في أي وقت', 'وإيقاف المشاركة يزيل الصفحة فورًا',
    'يستطيع أن يعدّله ويرجّع لك النسخة المعدّلة، دون حساب', 'ونحفظ هذه النسخة بجانب لحنك المشارَك', 'وتُعرض النسخة عليك في شات لحنك', 'تُحذف النسخ التي أرسلها الأصدقاء', 'لا تبقى النسخة المصنوعة من اللحن الأقدم عامة',
    'وفي آخر يوم من التجربة نرسل إليك رسالة واحدة', 'إشعار خدمة يخص حسابك', 'لا يرى أحد غيرك لحنًا إلا إذا شاركته',
  ]) expect(ar, part).toContain(part);
  expect(ar).not.toContain('ولا يرى ألحانك أحد غيرك');
  expect(ar).not.toMatch(/[٠-٩]/);
  expect(ar).not.toMatch(/أغني|أغان/);
  expect(LEGAL_VERSIONS.privacy >= '2026-11-12').toBe(true);
  expect(LEGAL_VERSIONS.privacy > '2026-11-11').toBe(true);
  expect(LEGAL_VERSIONS.terms >= '2026-11-10').toBe(true);
});

test('the Privacy page says what push messages store and how to turn them off, in English and Arabic, under a newer date', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  const en = fs.readFileSync(path.join(dir, 'privacy.en.tsx'), 'utf8');
  for (const part of ['Push messages:', 'we keep a push subscription for that device', 'the two keys a message is encrypted with',
    'the device’s time zone', 'We send only two kinds of message', 'Turn them off in Settings', 'Signing out on a device removes its subscription',
    'Your browser’s push service', 'the push service cannot read them', 'a small service worker']) expect(en, part).toContain(part);
  const ar = fs.readFileSync(path.join(dir, 'privacy.ar.tsx'), 'utf8');
  for (const part of ['التنبيهات:', 'نحفظ اشتراك تنبيهات لذلك الجهاز', 'خدمة التنبيهات في متصفحك', 'فلا تستطيع خدمة التنبيهات قراءتها', 'service worker']) expect(ar, part).toContain(part);
  expect(LEGAL_VERSIONS.privacy > '2026-11-12').toBe(true);
});

// Both dates move on: terms, privacy.
test('Privacy and Terms say what the new things keep and allow, in English and Arabic, under one newer date', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'legal');
  const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  const pEn = read('privacy.en.tsx');
  for (const part of ['we keep a push subscription for that device', 'A track you take with one payment:', 'Polar’s order number', 'whether it was refunded',
    'That is your receipt, listed in Account', 'A track for someone:', 'Made for a friend · Graduation', 'never from a name or anything you typed',
    'Music for your video:', 'made into a video on your device; it is never uploaded to us',
    'If the track cannot be fitted by rule, “Fit it” sends only the clip’s length and the cut times you marked to the chat, as a request; never the clip.', 'merchant of record for Pro and for a track you take with one payment']) expect(pEn, part).toContain(part);
  const pAr = read('privacy.ar.tsx');
  for (const part of ['نحفظ اشتراك تنبيهات لذلك الجهاز', 'لحن تأخذه بدفعة واحدة:', 'ورقم الطلب لدى Polar', 'وهذا إيصالك', 'لحن لأحد غالي:', 'لحن لصديق · تخرّج',
    'موسيقى لفيديوك:', 'ولا يُرفع إلينا أبدًا', 'لا يرسل «اضبطه» إلى الشات إلا طول المقطع وأوقات القطع التي حدّدتها']) expect(pAr, part).toContain(part);
  // the Terms: who may use what comes from the one source (rightsWords.test.ts renders both pages)
  const tEn = read('terms.en.tsx');
  for (const text of [tEn, read('terms.ar.tsx')]) for (const tier of ['free', 'pro', 'studio', 'track']) expect(text).toContain(`{RIGHTS_TERMS.${tier}.`);
  for (const text of [pEn, tEn]) { expect(text).not.toMatch(/royalty/i); expect(text).not.toMatch(/\bsongs?\b/i); }
  // Each is the earliest date later than the live one on main, so signed-in people are told of both.
  expect(LEGAL_VERSIONS).toEqual({ terms: '2026-12-23', privacy: '2026-12-24' });
});

// a game night's board for another game master (server/src/table/boards.ts). What the page says is what the code
// does.
test('Privacy says what a shared board shows and keeps, in both languages', async () => {
  const { sharedNight } = await import('@shawarma/shared');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const read = (f: string) => fs.readFileSync(path.resolve(here, f), 'utf8');
  for (const part of ['A board you share:', 'Your private notes, the folder, your name and your email address are not in it', 'for 180 days', 'one-way fingerprint', 'are read in your browser, not by an AI']) expect(read('legal/privacy.en.tsx'), part).toContain(part);
  for (const part of ['لوحة تشاركها:', 'لمدة 180 يومًا', 'بصمة أحادية الاتجاه لها', 'ولا يقرؤها ذكاء اصطناعي']) expect(read('legal/privacy.ar.tsx'), part).toContain(part);
  expect(read('../../../../server/src/table/boards.ts')).toContain('BOARD_DAYS = 180');
  const out = sharedNight({ v: 1, id: 'n', name: 'Friday', folder: 'Campaign', at: 1, themes: [], scenes: [{ id: 'a', src: { ready: 'sea/harbour' }, note: 'secret' }] });
  expect(JSON.stringify(out)).not.toMatch(/Campaign|secret/);
});
