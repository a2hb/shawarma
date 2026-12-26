// The transactional emails, in the person's language: plain text plus a simple HTML copy of the same words. They hold dates, prices,
// percentages and sign-in codes only, never song content or chat text. One exception: the "Send to my laptop" link
// (laptop_link) names the song it opens in its subject (the person's own request or song name, sent to the
// address they typed), so they can tell it apart in their inbox.
import { DIRS, formatDate, formatNumber, localePath, type Lang, type Vars } from '@shawarma/shared';
import { FREE_TASTE, PRICES, TRIAL } from '../billing/plans';
import { SAR_PRICES } from '../billing/localPrice';
import { t, type Key } from '../i18n';

export type EmailKind = 'welcome' | 'trial_started' | 'trial_ending' | 'allowance_80' | 'allowance_100' | 'payment_failed' | 'canceled' | 'desktop_link' | 'sign_in_code' | 'comp_pro' | 'laptop_link' | 'comp_ending';
export const EMAIL_KINDS: readonly EmailKind[] = ['welcome', 'trial_started', 'trial_ending', 'allowance_80', 'allowance_100', 'payment_failed', 'canceled', 'desktop_link', 'sign_in_code', 'comp_pro', 'laptop_link', 'comp_ending'];

export interface EmailData {
  /** ISO time: when the trial ends (trial_started, trial_ending). */
  trialEnd?: string;
  /**
   * What Polar charges when it is not US dollars (trial_started, trial_ending): the currency code ('sar') and the
   * amount in its cents. Absent: the dollar price of the interval.
   */
  charge?: { currency: string; amount: number };
  /** Billing interval of the subscription, for the price (trial_started, trial_ending). */
  interval?: 'month' | 'year';
  /** ISO time: when the allowance resets (allowance_80, allowance_100). */
  resetsAt?: string;
  /** The allowance is the trial's (allowance_80, allowance_100). */
  trial?: boolean;
  /** The paid plan, when it is Studio (payment_failed, canceled); absent means Pro. */
  plan?: 'studio';
  /** ISO time: Pro stays on until then while the payment is retried (payment_failed). */
  graceUntil?: string;
  /** ISO time: when canceled Pro (or the canceled trial) ends (canceled). */
  endsAt?: string;
  /** The six digits (sign_in_code). */
  code?: string;
  /** Minutes the code works for (sign_in_code). */
  minutes?: number;
  /** ISO time: Pro is free until then (comp_pro, comp_ending). */
  compUntil?: string;
  /** The operator's own words, added as its own paragraph (comp_pro), at most 500 characters. */
  note?: string;
  /** The track the link opens: its request or name (laptop_link). */
  title?: string;
  /** The one-time sign-in link (laptop_link). */
  url?: string;
  /** Days the link works for (laptop_link). */
  days?: number;
}

export interface Rendered { subject: string; text: string; html: string }

// the words come from the server catalogue (i18n/en.ts email.*) in the person's language; dates and prices through Intl
const day = (lang: Lang, iso: string | undefined) => (iso ? formatDate(lang, new Date(iso), { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : t(lang, 'email.soon'));
// Pro's prices from the one source the app and /pricing use (plans.ts PRICES)
const price = (lang: Lang, i: 'month' | 'year' | undefined, charge?: EmailData['charge']) => {
  // a charge in another currency (riyals): the amount Polar has, and "VAT included" only for a riyal price of ours
  if (charge && i && /^[a-z]{3}$/i.test(charge.currency) && charge.amount > 0) {
    const sar = charge.currency.toLowerCase() === 'sar';
    const amount = charge.amount / 100;
    const text = t(lang, i === 'year' ? 'email.price.other.year' : 'email.price.other.month', {
      code: sar ? t(lang, 'email.price.sar') : charge.currency.toUpperCase(),
      price: formatNumber(lang, amount, { maximumFractionDigits: Number.isInteger(amount) ? 0 : 2, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }),
    });
    return sar && SAR_PRICES[`pro-${i}`] === amount ? `${text}${t(lang, 'email.price.vatIncluded')}` : text;
  }
  const p = PRICES;
  const read = { month: t(lang, 'email.price.month', { price: String(p.month) }), year: t(lang, 'email.price.year', { price: String(p.year) }) };
  return i ? read[i] : t(lang, 'email.price.both', { month: read.month, year: read.year });
};
/**
 * The grant-end reminder, 7 days before a comped Pro grant ends: the end date and what happens then, no offer. Its
 * words live here, in English and Saudi Arabic, next to its one use.
 */
const COMP_ENDING: Record<Lang, { subject: string; p1: string; p2: string }> = {
  en: {
    subject: 'Your free Shawarma Pro ends on {date}',
    p1: 'Your free Pro ends on {date}. After that, your account goes back to Free. Your tracks and projects stay.',
    p2: "To keep Pro, choose a plan in Shawarma before then. If you do nothing, you won't be charged.",
  },
  ar: {
    subject: 'باقة Pro المجانية تخلص يوم {date}',
    p1: 'باقة Pro المجانية حقتك تخلص يوم {date}. بعدها يرجع حسابك للمجاني، وألحانك ومشاريعك تبقى زي ما هي.',
    p2: 'إذا تبي تكمل على Pro، اختر باقة في شاورما قبل هذا اليوم. وإذا ما سويت شي، ما راح ينخصم منك شي.',
  },
};
const fill = (text: string, date: string) => text.replaceAll('{date}', date);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Body { subject: string; paragraphs: string[]; link?: { label: string; url: string }; button?: boolean }

/** A track's name for a subject line: one line, at most 60 characters. */
export const subjectTitle = (t: string | undefined) => {
  const one = (t ?? '').replace(/\s+/g, ' ').trim();
  return one.length > 60 ? `${one.slice(0, 59).trimEnd()}…` : one;
};

function body(kind: EmailKind, d: EmailData, publicUrl: string, lang: Lang): Body {
  const w = (key: Key, vars?: Vars) => t(lang, key, vars);
  // links to our pages go to the same page in the person's language (/ar/... in Arabic)
  const page = (p: string) => `${publicUrl}${localePath(lang, p)}`;
  const manage = { label: w('email.manageBilling'), url: page('/billing/manage') };
  const open = { label: w('email.open'), url: page('/') };
  const date = (iso: string | undefined) => day(lang, iso);
  switch (kind) {
    case 'sign_in_code':
      return {
        subject: w('email.code.subject', { code: d.code ?? '' }).trim(),
        paragraphs: [
          w('email.code.p1', { code: d.code ?? '' }),
          w('email.code.p2', { minutes: d.minutes ?? 10 }),
        ],
      };
    case 'laptop_link': {
      const title = subjectTitle(d.title);
      return {
        subject: title ? w('email.laptop.subjectTitle', { title }) : w('email.laptop.subject'),
        paragraphs: [w('email.laptop.p1'), w('email.laptop.p2', { days: d.days ?? 7 })],
        link: { label: w('email.laptop.button'), url: d.url ?? page('/') },
        button: true,
      };
    }
    case 'comp_pro':
      return {
        subject: w('email.comp.subject'),
        paragraphs: [
          w('email.comp.p1', { date: date(d.compUntil) }),
          ...(d.note?.trim() ? [d.note.trim().slice(0, 500)] : []),
          w('email.comp.p2'),
        ],
        link: open,
      };
    case 'comp_ending': {
      const words = COMP_ENDING[lang] ?? COMP_ENDING.en;
      const short = d.compUntil ? formatDate(lang, new Date(d.compUntil), { month: 'long', day: 'numeric', timeZone: 'UTC' }) : w('email.soon');
      return {
        subject: fill(words.subject, short),
        paragraphs: [fill(words.p1, date(d.compUntil)), words.p2],
        link: open,
      };
    }
    case 'desktop_link':
      return { subject: w('email.desktop.subject'), paragraphs: [w('email.desktop.p1')], link: open };
    case 'welcome':
      return {
        subject: w('email.welcome.subject'),
        paragraphs: [w('email.welcome.p1'), w('email.welcome.p2', { replies: FREE_TASTE.replies, days: TRIAL.days })],
        link: open,
      };
    case 'trial_started':
      return {
        subject: w('email.trialStarted.subject'),
        paragraphs: [
          w('email.trialStarted.p1', { date: date(d.trialEnd), price: price(lang, d.interval, d.charge) }),
          w('email.trialStarted.p2'),
          w('email.trialStarted.p3'),
        ],
        link: manage,
      };
    case 'trial_ending':
      return {
        subject: w('email.trialEnding.subject'),
        paragraphs: [w('email.trialEnding.p1', { date: date(d.trialEnd), price: price(lang, d.interval, d.charge) }), w('email.trialEnding.p2')],
        link: manage,
      };
    case 'allowance_80':
      return {
        subject: d.trial ? w('email.allowance80.subjectTrial') : w('email.allowance80.subject'),
        paragraphs: [d.trial
          ? w('email.allowance80.trial', { date: date(d.trialEnd ?? d.resetsAt) })
          : w('email.allowance80.month', { date: date(d.resetsAt) })],
        link: open,
      };
    case 'allowance_100':
      return {
        subject: d.trial ? w('email.allowance100.subjectTrial') : w('email.allowance100.subject'),
        paragraphs: [
          d.trial ? w('email.allowance100.trial', { date: date(d.trialEnd ?? d.resetsAt) }) : w('email.allowance100.month', { date: date(d.resetsAt) }),
          w('email.allowance100.p2'),
        ],
        link: open,
      };
    case 'payment_failed':
      return {
        subject: w('email.paymentFailed.subject'),
        paragraphs: d.plan === 'studio'
          ? [w('email.paymentFailed.p1Studio'), w('email.paymentFailed.p2Studio', { date: date(d.graceUntil) })]
          : [w('email.paymentFailed.p1'), w('email.paymentFailed.p2', { date: date(d.graceUntil) })],
        link: manage,
      };
    case 'canceled':
      return {
        subject: d.trial ? w('email.canceled.subjectTrial') : d.plan === 'studio' ? w('email.canceled.subjectStudio') : w('email.canceled.subject'),
        paragraphs: [
          d.trial ? w('email.canceled.trial', { date: date(d.endsAt) }) : d.plan === 'studio' ? w('email.canceled.studio', { date: date(d.endsAt) }) : w('email.canceled.pro', { date: date(d.endsAt) }),
          w('email.canceled.p2'),
        ],
        link: manage,
      };
  }
}

/** An email in `lang` (default English); Arabic HTML is right-to-left (`dir="rtl" lang="ar"`). */
export function renderEmail(kind: EmailKind, data: EmailData, publicUrl: string, lang: Lang = 'en'): Rendered {
  const b = body(kind, data, publicUrl, lang);
  const signature = t(lang, 'email.signature');
  const text = [...b.paragraphs, ...(b.link ? [`${b.link.label}: ${b.link.url}`] : []), `-- ${signature}`].join('\n\n');
  const html = [
    `<!doctype html><html lang="${lang}" dir="${DIRS[lang]}"><body dir="${DIRS[lang]}" style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1c1e21;max-width:560px">`,
    ...b.paragraphs.map((p) => `<p>${esc(p)}</p>`),
    ...(b.link ? [b.button
      // one plain button: dark pill, white words (inline styles: email clients drop style sheets)
      ? `<p style="margin:24px 0"><a href="${esc(b.link.url)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#1c1e21;color:#ffffff;text-decoration:none;font-weight:600">${esc(b.link.label)}</a></p>`
      : `<p><a href="${esc(b.link.url)}">${esc(b.link.label)}</a></p>`] : []),
    `<p style="color:#6b7280">${esc(signature)}</p>`,
    '</body></html>',
  ].join('\n');
  return { subject: b.subject, text, html };
}
