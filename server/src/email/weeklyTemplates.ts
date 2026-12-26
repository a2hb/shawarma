// The weekly mail, in English and Saudi Arabic. It looks like the come-back mails (comebackTemplates.ts): the system
// font, one dark pill button, the grey signature, the small grey line at the foot that says why the person gets it
// and carries the unsubscribe link.
//
// What it holds: this week's idea (the same for everyone), a one-time sign-in link that makes the track, the
// person's own track's name with a second one-time link that opens it, this week's free changes, and at most one
// line of news that is about this person (a sound they asked for, now in the library). Never chat text, never
// another person's data, no picture that reports an open.
import { DIRS, ideaHeading, type Lang, type WeekIdea } from '@shawarma/shared';
import { t } from '../i18n';
import { esc, fill, freeCountLine, plural, stopWords, TICK_WORDS, unsubscribeHeaders, type Plural } from './comebackTemplates';
import { subjectTitle, type Rendered } from './templates';

export interface WeeklyData {
  idea: WeekIdea;
  /** The idea's week: the Monday's date. */
  week: string;
  /** The button: the one-time sign-in link, with the week (the app makes the week's track when it opens). */
  makeUrl: string;
  /** The person's own track (the one worked on last) and a second one-time link that opens it; null: none. */
  track: { title: string; url: string } | null;
  /** Days the links work for. */
  days: number;
  unsubscribeUrl: string;
  /** This week's free changes (null on a paid plan). */
  free: { total: number; left: number } | null;
  /** A sound this person asked for that the library now has (their own word for it), or null: no news line. */
  news: string | null;
}

interface Words {
  subject: string;
  meta: string;
  lead: string;
  button: string;
  own: [before: string, link: string, after: string];
  ownText: string;
  freeBack: Plural;
  news: string;
  why: string;
  linkNote: Plural;
}

const WORDS: Record<Lang, Words> = {
  en: {
    subject: 'This week: {idea}',
    meta: 'This week’s idea',
    lead: 'One tap makes your own track from this idea: no code and no password.',
    button: 'Make this week’s track',
    own: ['Or go on with your own track, {title}: ', 'play it', '.'],
    ownText: 'Or go on with your own track, {title}: {url}',
    freeBack: { one: 'Your free change is back for this week.', other: 'Your {n} free changes are back for this week.' },
    news: 'New in Shawarma: you asked for “{sound}”, and you can now use it.',
    why: 'You get this mail once a week because you ticked “{tick}” when you signed up.',
    linkNote: { one: 'Each link works once, for {n} day.', other: 'Each link works once, for {n} days.' },
  },
  ar: {
    subject: 'هالأسبوع: {idea}',
    meta: 'فكرة هالأسبوع',
    lead: 'بضغطة وحدة يصير عندك لحن من هالفكرة، بدون كود ولا كلمة مرور.',
    button: 'سوّ لحن هالأسبوع',
    own: ['أو كمّل على لحنك {title}، ', 'شغّله من هنا', '.'],
    ownText: 'أو كمّل على لحنك {title}، وهذا رابطه: {url}',
    freeBack: {
      one: 'رجع لك تعديلك المجاني لهالأسبوع.', two: 'رجع لك تعديلين مجانيين لهالأسبوع.', few: 'رجعت لك تعديلاتك المجانية الـ {n} لهالأسبوع.',
      many: 'رجع لك {n} تعديل مجاني لهالأسبوع.', other: 'رجع لك {n} تعديل مجاني لهالأسبوع.',
    },
    news: 'جديد شاورما: طلبت صوت «{sound}»، والحين تقدر تستخدمه.',
    why: 'يوصلك هذا الإيميل مرة بالأسبوع لأنك علّمت على «{tick}» يوم سجّلت.',
    linkNote: { one: 'كل رابط يشتغل مرة وحدة، لمدة يوم واحد.', two: 'كل رابط يشتغل مرة وحدة، لمدة يومين.', few: 'كل رابط يشتغل مرة وحدة، لمدة {n} أيام.', other: 'كل رابط يشتغل مرة وحدة، لمدة {n} يوم.' },
  },
};

/**
 * The line about free changes: "are back" only when all of this week's are there (true on a Monday for everyone
 * who has not used one yet); else the plain count, as every mail says it.
 */
function freeLine(lang: Lang, free: WeeklyData['free']): string[] {
  if (!free) return [];
  return [free.left >= free.total ? plural(lang, free.total, WORDS[lang].freeBack) : freeCountLine(lang, free)];
}

/** The weekly mail in `lang`; Arabic HTML is right-to-left. Inline styles only: mail apps drop style sheets. */
export function renderWeekly(d: WeeklyData, lang: Lang = 'en'): Rendered & { headers: Record<string, string> } {
  const w = WORDS[lang] ?? WORDS.en;
  const idea = (lang === 'ar' ? d.idea.ar : d.idea.en).trim();
  const head = lang === 'ar' ? idea : ideaHeading(idea);
  const title = d.track ? subjectTitle(d.track.title) || (lang === 'ar' ? 'لحنك' : 'your track') : '';
  const free = freeLine(lang, d.free);
  const news = d.news ? [fill(w.news, { sound: d.news })] : [];
  const signature = t(lang, 'email.signature');
  const why = fill(w.why, { tick: TICK_WORDS[lang] });
  const stop = stopWords(lang);
  const note = plural(lang, d.days, w.linkNote);
  const text = [
    w.meta, head, w.lead, `${w.button}: ${d.makeUrl}`,
    ...(d.track ? [fill(w.ownText, { title, url: d.track.url })] : []),
    ...free, ...news, note, `-- ${signature}`,
    `${why} ${stop[0]}${stop[1]}${stop[2]} ${d.unsubscribeUrl}`,
  ].join('\n\n');
  const html = [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1c1e21;max-width:560px">`,
    `<p style="margin:0;color:#6b7280">${esc(w.meta)}</p>`,
    `<p style="margin:2px 0 0;font-size:22px;font-weight:600;line-height:1.3">${esc(head)}</p>`,
    `<p>${esc(w.lead)}</p>`,
    `<p style="margin:24px 0"><a href="${esc(d.makeUrl)}" style="display:inline-block;padding:16px 36px;border-radius:999px;background:#1c1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:17px">${esc(w.button)}</a></p>`,
    ...(d.track ? [`<p>${esc(fill(w.own[0], { title }))}<a href="${esc(d.track.url)}" style="color:#1c1e21">${esc(w.own[1])}</a>${esc(w.own[2])}</p>`] : []),
    ...free.map((x) => `<p>${esc(x)}</p>`),
    ...news.map((x) => `<p style="color:#6b7280">${esc(x)}</p>`),
    `<p style="color:#6b7280">${esc(signature)}</p>`,
    `<p style="color:#6b7280;font-size:13px;border-top:1px solid #e5e7eb;padding-top:12px">${esc(why)} ${esc(stop[0])}<a href="${esc(d.unsubscribeUrl)}" style="color:#6b7280">${esc(stop[1])}</a>${esc(stop[2])} ${esc(note)}</p>`,
    '</body></html>',
  ].join('\n');
  return { subject: fill(w.subject, { idea }), text, html, headers: unsubscribeHeaders(d.unsubscribeUrl) };
}
