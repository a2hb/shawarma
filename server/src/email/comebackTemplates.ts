// The come-back mails: day 1, day 3 (plain, or with a new version of the track) and day 7, in English and Saudi
// Arabic. They look like the other emails (templates.ts): the system font, one dark pill button, the grey signature;
// the button is bigger and a small grey line at the foot says why the person gets the mail (the tick's own words)
// and carries the unsubscribe link.
//
// What a mail holds: the person's own track title, its date, a count of plays of its shared page, the free changes
// left, a one-time sign-in link and the unsubscribe link. Never chat text, never another person's data, no picture
// that reports an open.
import { DIRS, formatDate, type Lang } from '@shawarma/shared';
import { t } from '../i18n';
import { subjectTitle, type Rendered } from './templates';

export type ComebackKind = 'day1' | 'day3' | 'day7';
export const COMEBACK_KINDS: readonly ComebackKind[] = ['day1', 'day3', 'day7'];
export type ComebackVariant = 'plain' | 'version';

export interface ComebackData {
  /** The track's name (the person's own words). */
  title: string;
  /** ISO time: when the track was made. */
  madeAt: string;
  /** The one-time sign-in link that opens the track (auth/laptopLink.ts). */
  url: string;
  /** Days the link works for. */
  days: number;
  /** The signed-out unsubscribe link (email/comeback.ts unsubscribeUrl). */
  unsubscribeUrl: string;
  /**
   * On Free: this week's free changes, as the product counts them (billing/allowance.ts freeChangesThisWeek: 5 a
   * week, new ones every Monday 00:00 UTC). Null on a paid plan. `again` (the day-7 mail only): a new week has
   * started since the person last used a free change and all of this week's are there, so the mail may say so.
   */
  free: { total: number; left: number; again?: boolean } | null;
  /** day3: `version` when the mail carries a new version of the track. */
  variant?: ComebackVariant;
  /** day7: plays of the track's shared page (0 or absent: not shared, or no plays). */
  plays?: number;
  /**
   * day7: friends' versions of the track that were sent back and still wait for the maker's answer in the app
   * (shares/pass.ts versionsSentBack). 0 or absent: the mail says nothing about it.
   */
  sentBack?: number;
}

/**
 * The words of the sign-up sheet's yes-tick, quoted in every mail (studio/app/src/i18n: site.keep.mailTitle; a test
 * keeps them equal).
 */
export const TICK_WORDS: Record<Lang, string> = { en: 'Email me about my track', ar: 'راسلوني عن لحني' };

/** The change the day-3 version asks the model for, and how the mail names it. One fixed change: no model picks it. */
export const VERSION_CHANGE = {
  ask: 'Make it a little slower and make the drums softer. Keep everything else as it is.',
  short: { en: 'slower', ar: 'أبطأ' } as Record<Lang, string>,
  long: { en: 'slower, with softer drums', ar: 'أبطأ، وبطبول أنعم' } as Record<Lang, string>,
};

export type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export const plural = (lang: Lang, n: number, forms: Plural) => (forms[new Intl.PluralRules(lang).select(n)] ?? forms.other).replaceAll('{n}', String(n));
export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

interface Words {
  subject: { day1: string; day3: string; version: string; day7: string; day7Plays: string };
  metaMade: string;
  metaVersion: string;
  metaPlays: string;
  versionHead: string;
  saved: string;
  still: string;
  ready: string;
  version: string;
  played: string;
  sentBack: Plural;
  play: string;
  playVersion: string;
  change: string;
  keepVersion: string;
  keepFree: string;
  freeLeft: Plural;
  freeUsed: string;
  freeAgain: Plural;
  linkNote: Plural;
  why: string;
  whyLast: string;
  stop: [before: string, link: string, after: string];
  plays: Plural;
  times: Plural;
}

const WORDS: Record<Lang, Words> = {
  en: {
    subject: {
      day1: 'Your track is waiting: {title}',
      day3: 'Change {title} with one sentence',
      version: 'A new version of {title}',
      day7: 'Your track is still here: {title}',
      day7Plays: '{plays} for {title}',
    },
    metaMade: 'Your track · made on {date}',
    metaVersion: 'A new version of your track',
    metaPlays: 'Your track · {plays} on its shared page',
    versionHead: '{title}, {short}',
    saved: 'Your track is saved. The button signs you in and opens it: no code and no password.',
    still: 'Your track is still here, as you left it.',
    ready: 'Your track is saved and ready to play.',
    version: 'We made a new version of your track: {long}. Your first version stays as it is.',
    played: 'The track you shared was played {times}.',
    sentBack: { one: 'A friend changed it and sent a version back.', other: '{n} friends changed it and sent versions back.' },
    play: 'Play my track',
    playVersion: 'Play the new version',
    change: 'Change it with one sentence, like “make it slower”.',
    keepVersion: 'Like it? Keep it with one tap. Or change it with one sentence.',
    keepFree: 'Keeping it does not use a free change.',
    // the week is said in every one (the app's own counter words: account.billing.freeLeft, freeUsed)
    freeLeft: { one: 'You have {left} of {n} free change left this week.', other: 'You have {left} of {n} free changes left this week.' },
    freeUsed: "You've used your {total} free changes for this week.",
    freeAgain: { one: 'It is a new week: you have {n} free change again.', other: 'It is a new week: you have {n} free changes again.' },
    linkNote: { one: 'The button works once, for {n} day.', other: 'The button works once, for {n} days.' },
    why: 'You get this mail because you ticked “{tick}” when you signed up.',
    whyLast: 'This is the last mail about this track. You get it because you ticked “{tick}” and opened an earlier mail.',
    stop: ["Don't want it? ", 'Unsubscribe', ' with one tap.'],
    plays: { one: '{n} play', other: '{n} plays' },
    times: { one: 'once', other: '{n} times' },
  },
  ar: {
    subject: {
      day1: 'لحنك ينتظرك: {title}',
      day3: 'عدّل {title} بجملة وحدة',
      version: 'نسخة جديدة من {title}',
      day7: 'لحنك باقي مكانه: {title}',
      day7Plays: 'لحنك {title} {plays}',
    },
    metaMade: 'لحنك · سوّيته يوم {date}',
    metaVersion: 'نسخة جديدة من لحنك',
    metaPlays: 'لحنك · {plays} في صفحة المشاركة',
    versionHead: '{title}، {short}',
    saved: 'لحنك محفوظ. الزر يسجّل دخولك ويفتحه، بدون رمز ولا كلمة مرور.',
    still: 'لحنك موجود مثل ما تركته.',
    ready: 'لحنك محفوظ وجاهز تشغّله.',
    version: 'سوّينا لك نسخة جديدة من لحنك: {long}. ونسختك الأولى باقية مثل ما هي.',
    played: 'اللحن اللي شاركته {times}.',
    sentBack: { one: 'صديق عدّله ورجّع لك نسخة.', two: 'صديقين عدّلوه ورجّعوا لك نسخهم.', few: '{n} أصدقاء عدّلوه ورجّعوا لك نسخهم.', many: '{n} صديق عدّلوه ورجّعوا لك نسخهم.', other: '{n} صديق عدّلوه ورجّعوا لك نسخهم.' },
    play: 'شغّل لحني',
    playVersion: 'شغّل النسخة الجديدة',
    change: 'عدّله بجملة وحدة، مثل «خلّه أبطأ».',
    keepVersion: 'عجبتك؟ خلّها بضغطة وحدة. أو عدّلها بجملة وحدة.',
    keepFree: 'وإذا خلّيتها ما تنحسب من تعديلاتك المجانية.',
    freeLeft: { one: 'باقي لك {left} من تعديل مجاني واحد هالأسبوع.', two: 'باقي لك {left} من تعديلين مجانيين هالأسبوع.', few: 'باقي لك {left} من {n} تعديلات مجانية هالأسبوع.', many: 'باقي لك {left} من {n} تعديل مجاني هالأسبوع.', other: 'باقي لك {left} من {n} تعديل مجاني هالأسبوع.' },
    freeUsed: 'استخدمت تعديلاتك المجانية الـ {total} لهالأسبوع.',
    freeAgain: { one: 'بدأ أسبوع جديد: رجع لك تعديلك المجاني.', two: 'بدأ أسبوع جديد: رجع لك تعديلين مجانيين.', few: 'بدأ أسبوع جديد: رجعت لك {n} تعديلات مجانية هالأسبوع.', many: 'بدأ أسبوع جديد: رجع لك {n} تعديل مجاني هالأسبوع.', other: 'بدأ أسبوع جديد: رجع لك {n} تعديل مجاني هالأسبوع.' },
    linkNote: { one: 'الزر يشتغل مرة وحدة، لمدة يوم واحد.', two: 'الزر يشتغل مرة وحدة، لمدة يومين.', few: 'الزر يشتغل مرة وحدة، لمدة {n} أيام.', other: 'الزر يشتغل مرة وحدة، لمدة {n} يوم.' },
    why: 'يوصلك هذا الإيميل لأنك علّمت على «{tick}» يوم سجّلت.',
    whyLast: 'هذا آخر إيميل عن هاللحن. يوصلك لأنك علّمت على «{tick}» وفتحت إيميل قبله.',
    stop: ['ما تبغاه؟ ', 'وقّف الإيميلات', ' بضغطة وحدة.'],
    plays: { one: 'انسمع مرة وحدة', two: 'انسمع مرتين', few: 'انسمع {n} مرات', many: 'انسمع {n} مرة', other: 'انسمع {n} مرة' },
    times: { one: 'انسمع مرة وحدة', two: 'انسمع مرتين', few: 'انسمع {n} مرات', many: 'انسمع {n} مرة', other: 'انسمع {n} مرة' },
  },
};

/** The count of this week's free changes as every mail says it: "You have 3 of 5 free changes left this week.", or that they are used. */
export function freeCountLine(lang: Lang, free: { total: number; left: number }): string {
  const w = WORDS[lang] ?? WORDS.en;
  return free.left > 0 ? fill(plural(lang, free.total, w.freeLeft), { left: free.left }) : fill(w.freeUsed, { total: free.total });
}
/** The words around the unsubscribe link at a mail's foot: [before, the link's words, after]. */
export const stopWords = (lang: Lang): readonly [string, string, string] => (WORDS[lang] ?? WORDS.en).stop;

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Parts { subject: string; head: string; meta: string; before: string[]; button: string; after: string[]; why: string }

function parts(kind: ComebackKind, d: ComebackData, lang: Lang): Parts {
  const w = WORDS[lang] ?? WORDS.en;
  const title = subjectTitle(d.title) || (lang === 'ar' ? 'لحنك' : 'Your track');
  const date = formatDate(lang, new Date(d.madeAt), { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  // the week's free changes; the day-7 mail says a new week brought them back only when that is true for the person
  const free = !d.free ? []
    : kind === 'day7' && d.free.again && d.free.left >= d.free.total ? [plural(lang, d.free.total, w.freeAgain)]
    : d.free.left > 0 ? [fill(plural(lang, d.free.total, w.freeLeft), { left: d.free.left })]
    : [fill(w.freeUsed, { total: d.free.total })];
  const made = fill(w.metaMade, { date });
  const why = fill(w.why, { tick: TICK_WORDS[lang] });
  if (kind === 'day1') {
    return { subject: fill(w.subject.day1, { title }), head: title, meta: made, before: [w.saved], button: w.play, after: [w.change, ...free], why };
  }
  if (kind === 'day3' && d.variant === 'version') {
    return {
      subject: fill(w.subject.version, { title }),
      head: fill(w.versionHead, { title, short: VERSION_CHANGE.short[lang] }),
      meta: w.metaVersion,
      before: [fill(w.version, { long: VERSION_CHANGE.long[lang] })],
      button: w.playVersion,
      // on a paid plan there are no free changes to speak of
      after: [w.keepVersion, ...(d.free ? [[w.keepFree, ...free].join(' ')] : [])],
      why,
    };
  }
  if (kind === 'day3') {
    return { subject: fill(w.subject.day3, { title }), head: title, meta: made, before: [w.still], button: w.play, after: [w.change, ...free], why };
  }
  const n = Math.max(0, Math.floor(d.plays ?? 0));
  const plays = plural(lang, n, w.plays);
  // a friend's version waits in the app (pass the track): said only when that is true for this person
  const back = Math.max(0, Math.floor(d.sentBack ?? 0));
  return {
    subject: n > 0 ? fill(w.subject.day7Plays, { title, plays }) : fill(w.subject.day7, { title }),
    head: title,
    meta: n > 0 ? fill(w.metaPlays, { plays }) : made,
    before: [[n > 0 ? fill(w.played, { times: plural(lang, n, w.times) }) : w.ready, ...(back > 0 ? [plural(lang, back, w.sentBack)] : [])].join(' ')],
    button: w.play,
    after: [w.change, ...free],
    why: fill(w.whyLast, { tick: TICK_WORDS[lang] }),
  };
}

/** The headers every come-back mail carries: the one-click unsubscribe of RFC 8058 (Gmail's and Yahoo's sender rules). */
export const unsubscribeHeaders = (unsubscribeUrl: string): Record<string, string> => ({
  'List-Unsubscribe': `<${unsubscribeUrl}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});

/** A come-back mail in `lang`; Arabic HTML is right-to-left. Inline styles only: mail apps drop style sheets. */
export function renderComeback(kind: ComebackKind, d: ComebackData, lang: Lang = 'en'): Rendered & { headers: Record<string, string> } {
  const w = WORDS[lang] ?? WORDS.en;
  const p = parts(kind, d, lang);
  const signature = t(lang, 'email.signature');
  const note = plural(lang, d.days, w.linkNote);
  const text = [
    p.head, p.meta, ...p.before, `${p.button}: ${d.url}`, ...p.after, note, `-- ${signature}`,
    `${p.why} ${w.stop[0]}${w.stop[1]}${w.stop[2]} ${d.unsubscribeUrl}`,
  ].join('\n\n');
  const html = [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1c1e21;max-width:560px">`,
    `<p style="margin:0;font-size:22px;font-weight:600;line-height:1.3">${esc(p.head)}</p>`,
    `<p style="margin:2px 0 0;color:#6b7280">${esc(p.meta)}</p>`,
    ...p.before.map((x) => `<p>${esc(x)}</p>`),
    `<p style="margin:24px 0"><a href="${esc(d.url)}" style="display:inline-block;padding:16px 36px;border-radius:999px;background:#1c1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:17px">${esc(p.button)}</a></p>`,
    ...p.after.map((x) => `<p>${esc(x)}</p>`),
    `<p style="color:#6b7280">${esc(signature)}</p>`,
    `<p style="color:#6b7280;font-size:13px;border-top:1px solid #e5e7eb;padding-top:12px">${esc(p.why)} ${esc(w.stop[0])}<a href="${esc(d.unsubscribeUrl)}" style="color:#6b7280">${esc(w.stop[1])}</a>${esc(w.stop[2])} ${esc(note)}</p>`,
    '</body></html>',
  ].join('\n');
  return { subject: p.subject, text, html, headers: unsubscribeHeaders(d.unsubscribeUrl) };
}

/**
 * The pages of the unsubscribe link (signed out). Opening the link changes nothing: mail scanners open every link of
 * a mail, and would stop the mails of people who never asked. The link shows `ask`: what the mails are, and ONE
 * button, "Unsubscribe", that posts. `done` is what the button answers; `bad` a link this server did not sign.
 */
const PAGE: Record<Lang, { title: string; ask: string; askText: string; button: string; done: string; doneText: string; bad: string; badText: string; home: string }> = {
  en: {
    title: 'Emails about your track',
    ask: 'Emails about your track',
    askText: 'These are the emails you get because you ticked “{tick}”. One tap stops them.',
    button: 'Unsubscribe',
    done: 'No more emails about your track',
    doneText: 'We stopped them. If you change your mind, turn them on again in Settings, under Emails.',
    bad: 'This link does not work',
    badText: 'To stop the emails, open Settings in Shawarma and turn off “{tick}”.',
    home: 'Open Shawarma',
  },
  ar: {
    title: 'إيميلات لحنك',
    ask: 'إيميلات لحنك',
    askText: 'هذي الإيميلات اللي توصلك لأنك علّمت على «{tick}». ضغطة وحدة توقّفها.',
    button: 'وقّف الإيميلات',
    done: 'ما راح توصلك إيميلات عن لحنك',
    doneText: 'وقّفناها. وإذا غيّرت رأيك شغّلها من الإعدادات، تحت «الإيميلات».',
    bad: 'الرابط ما يشتغل',
    badText: 'عشان توقّف الإيميلات، افتح الإعدادات في شاورما وشيل العلامة عن «{tick}».',
    home: 'افتح شاورما',
  },
};

/** The field the page's own button posts (a mail app's one-click POST carries `List-Unsubscribe=One-Click` instead). */
export const UNSUBSCRIBE_FORM_FIELD = 'via';
export const UNSUBSCRIBE_FORM_VALUE = 'page';

/**
 * `ask`: the button's page (`action` = the link's own path and token, posted to); `done`: the mails are off; `bad`:
 * the link does not work.
 */
export function unsubscribePage(lang: Lang, state: 'ask' | 'done' | 'bad', publicUrl: string, action = ''): string {
  const w = PAGE[lang] ?? PAGE.en;
  const home = `${publicUrl.replace(/\/$/, '')}${lang === 'ar' ? '/ar/' : '/'}`;
  const tick = { tick: TICK_WORDS[lang] };
  const body = state === 'ask'
    ? [
      `<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${esc(w.ask)}</h1>`,
      `<p style="margin:0 0 24px;color:#4b5563">${esc(fill(w.askText, tick))}</p>`,
      `<form method="post" action="${esc(action)}" style="margin:0"><input type="hidden" name="${UNSUBSCRIBE_FORM_FIELD}" value="${UNSUBSCRIBE_FORM_VALUE}">`,
      `<button type="submit" style="display:inline-block;min-height:48px;padding:12px 32px;border:0;border-radius:999px;background:#1c1e21;color:#ffffff;font:inherit;font-weight:600;cursor:pointer">${esc(w.button)}</button></form>`,
    ]
    : [
      `<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${esc(state === 'done' ? w.done : w.bad)}</h1>`,
      `<p style="margin:0 0 24px;color:#4b5563">${esc(state === 'done' ? w.doneText : fill(w.badText, tick))}</p>`,
      `<p style="margin:0"><a href="${esc(home)}" style="color:#1c1e21">${esc(w.home)}</a></p>`,
    ];
  return [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(w.title)} · Shawarma</title></head>`,
    `<body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.5;color:#1c1e21;background:#ffffff;margin:0;padding:48px 24px"><main style="max-width:480px;margin:0 auto">`,
    '<p style="margin:0 0 24px;font-weight:600">Shawarma</p>',
    ...body,
    '</main></body></html>',
  ].join('\n');
}
