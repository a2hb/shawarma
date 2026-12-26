// "One track a week by email" (trackMail/): the confirmation, the weekly mail and the small signed-out pages of their
// links, in English and Saudi Arabic. They look like the other mails (email/comebackTemplates.ts): the system font, one
// dark pill button, the grey signature, the small line that says why the person gets it. No picture, nothing that
// reports an open.
import { DIRS, ideaHeading, type Lang, type WeekIdea } from '@shawarma/shared';
import { t } from '../i18n';
import { esc, fill, unsubscribeHeaders } from '../email/comebackTemplates';
import type { Rendered } from '../email/templates';

export interface WeekTrackData {
  title: string;
  request: string;
  /** Plays on the site so far; 0: the mail does not call it the most played. */
  plays: number;
  playUrl: string;
  makeUrl: string;
  idea: WeekIdea;
  ideaUrl: string;
  unsubscribeUrl: string;
}

const WORDS = {
  en: {
    confirm: {
      subject: 'Confirm: one track a week by email', head: 'One track a week?',
      lead: 'Someone typed this address on shawarma.example and asked for one track a week. If that was you, press the button.',
      button: 'Yes, send it every week', note: 'If it was not you, do nothing: no more mail comes, and we delete the address after 7 days.',
    },
    week: {
      subject: 'This week’s track: {title}', top: 'The most played daily track this week', plain: 'A daily track from this week',
      made: 'Shawarma’s machine made it from the request “{request}”.', play: 'Play it', button: 'Make your own', idea: 'An idea to try: {idea}', tryIt: 'Make a track from it',
      why: 'You get one mail a week because you asked for it on shawarma.example.', stop: 'Unsubscribe',
    },
    page: {
      confirmTitle: 'One track a week', confirmText: 'One mail every Monday: the week’s daily track, and one idea to make your own.', confirmButton: 'Yes, send it every week',
      confirmed: 'You are on the list', confirmedText: 'The next mail comes on Monday. Every mail has a link that stops them.',
      stopTitle: 'Stop the weekly track?', stopText: 'One tap stops these mails. We also delete your address.', stopButton: 'Unsubscribe',
      stopped: 'No more weekly tracks', stoppedText: 'We stopped them and deleted your address.',
      bad: 'This link does not work', badText: 'It may be older than 7 days. You can ask again on the daily track’s page.', home: 'Open Shawarma',
    },
  },
  ar: {
    confirm: {
      subject: 'أكّد: لحن كل أسبوع على إيميلك', head: 'لحن كل أسبوع؟',
      lead: 'فيه أحد كتب هذا الإيميل في موقع شاورما وطلب لحن كل أسبوع. إذا كنت أنت، اضغط الزر.',
      button: 'إيه، أرسلوه كل أسبوع', note: 'وإذا مو أنت، لا تسوي شي: ما راح يوصلك إيميل ثاني، ونحذف العنوان بعد 7 أيام.',
    },
    week: {
      subject: 'لحن هذا الأسبوع: {title}', top: 'أكثر لحن يومي انسمع هذا الأسبوع', plain: 'لحن يومي من هذا الأسبوع',
      made: 'سوّاه شاورما من الطلب «{request}».', play: 'شغّله', button: 'سوّ لحنك', idea: 'فكرة تجرّبها: {idea}', tryIt: 'سوّ منها لحن',
      why: 'يوصلك إيميل واحد كل أسبوع لأنك طلبته من موقع شاورما.', stop: 'وقّف الإيميلات',
    },
    page: {
      confirmTitle: 'لحن كل أسبوع', confirmText: 'إيميل واحد كل اثنين: لحن الأسبوع، وفكرة تسوي منها لحنك.', confirmButton: 'إيه، أرسلوه كل أسبوع',
      confirmed: 'تم، صرت في القائمة', confirmedText: 'الإيميل الجاي يوصلك يوم الاثنين. وفي كل إيميل رابط يوقّفها.',
      stopTitle: 'توقّف لحن الأسبوع؟', stopText: 'ضغطة وحدة توقّف هذي الإيميلات، ونحذف عنوانك معها.', stopButton: 'وقّف الإيميلات',
      stopped: 'ما راح يوصلك لحن الأسبوع', stoppedText: 'وقّفناها وحذفنا عنوانك.',
      bad: 'الرابط ما يشتغل', badText: 'يمكن مرّ عليه أكثر من 7 أيام. تقدر تطلبه من جديد من صفحة لحن اليوم.', home: 'افتح شاورما',
    },
  },
} satisfies Record<Lang, unknown>;

const shell = (lang: Lang, lines: string[]) => [
  `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1c1e21;max-width:560px">`,
  ...lines, '</body></html>',
].join('\n');
const pill = (url: string, words: string) => `<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:16px 36px;border-radius:999px;background:#1c1e21;color:#ffffff;text-decoration:none;font-weight:600;font-size:17px">${esc(words)}</a></p>`;
const heading = (s: string) => `<p style="margin:2px 0 0;font-size:22px;font-weight:600;line-height:1.3">${esc(s)}</p>`;

export function renderConfirm(url: string, lang: Lang): Rendered {
  const w = WORDS[lang].confirm;
  const signature = t(lang, 'email.signature');
  return {
    subject: w.subject,
    text: [w.head, w.lead, `${w.button}: ${url}`, w.note, `-- ${signature}`].join('\n\n'),
    html: shell(lang, [heading(w.head), `<p>${esc(w.lead)}</p>`, pill(url, w.button), `<p style="color:#6b7280">${esc(w.note)}</p>`, `<p style="color:#6b7280">${esc(signature)}</p>`]),
  };
}

export function renderWeekTrack(d: WeekTrackData, lang: Lang): Rendered & { headers: Record<string, string> } {
  const w = WORDS[lang].week;
  const signature = t(lang, 'email.signature');
  const idea = lang === 'ar' ? d.idea.ar : ideaHeading(d.idea.en);
  const meta = d.plays > 0 ? w.top : w.plain;
  const made = fill(w.made, { request: d.request });
  const try_ = fill(w.idea, { idea });
  return {
    subject: fill(w.subject, { title: d.title }),
    text: [meta, d.title, made, `${w.play}: ${d.playUrl}`, `${w.button}: ${d.makeUrl}`, `${try_}. ${w.tryIt}: ${d.ideaUrl}`, `-- ${signature}`, `${w.why} ${w.stop}: ${d.unsubscribeUrl}`].join('\n\n'),
    html: shell(lang, [
      `<p style="margin:0;color:#6b7280">${esc(meta)}</p>`,
      heading(d.title),
      `<p>${esc(made)} <a href="${esc(d.playUrl)}" style="color:#1c1e21">${esc(w.play)}</a></p>`,
      pill(d.makeUrl, w.button),
      `<p>${esc(try_)}. <a href="${esc(d.ideaUrl)}" style="color:#1c1e21">${esc(w.tryIt)}</a></p>`,
      `<p style="color:#6b7280">${esc(signature)}</p>`,
      `<p style="color:#6b7280;font-size:13px;border-top:1px solid #e5e7eb;padding-top:12px">${esc(w.why)} <a href="${esc(d.unsubscribeUrl)}" style="color:#6b7280">${esc(w.stop)}</a></p>`,
    ]),
    headers: unsubscribeHeaders(d.unsubscribeUrl),
  };
}

export type PageState = 'confirm' | 'confirmed' | 'stop' | 'stopped' | 'bad';
/** The field a page's own button posts (a mail app's one-click POST carries `List-Unsubscribe=One-Click` instead). */
export const PAGE_FIELD = 'via';

/**
 * The page behind a mail's link. Opening it changes nothing (mail scanners open every link): `confirm` and `stop` hold
 * ONE button that posts to `action`.
 */
export function mailPage(lang: Lang, state: PageState, publicUrl: string, action = ''): string {
  const w = WORDS[lang].page;
  const [head, text, button] = {
    confirm: [w.confirmTitle, w.confirmText, w.confirmButton], confirmed: [w.confirmed, w.confirmedText, ''],
    stop: [w.stopTitle, w.stopText, w.stopButton], stopped: [w.stopped, w.stoppedText, ''], bad: [w.bad, w.badText, ''],
  }[state];
  const home = `${publicUrl.replace(/\/$/, '')}${lang === 'ar' ? '/ar/' : '/'}`;
  return [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(head)} · Shawarma</title></head>`,
    `<body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:16px;line-height:1.5;color:#1c1e21;background:#ffffff;margin:0;padding:48px 24px"><main style="max-width:480px;margin:0 auto">`,
    '<p style="margin:0 0 24px;font-weight:600">Shawarma</p>',
    `<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${esc(head)}</h1>`,
    `<p style="margin:0 0 24px;color:#4b5563">${esc(text)}</p>`,
    button
      ? `<form method="post" action="${esc(action)}" style="margin:0"><input type="hidden" name="${PAGE_FIELD}" value="page"><button type="submit" style="display:inline-block;min-height:48px;padding:12px 32px;border:0;border-radius:999px;background:#1c1e21;color:#ffffff;font:inherit;font-weight:600;cursor:pointer">${esc(button)}</button></form>`
      : `<p style="margin:0"><a href="${esc(home)}" style="color:#1c1e21">${esc(w.home)}</a></p>`,
    '</main></body></html>',
  ].join('\n');
}
