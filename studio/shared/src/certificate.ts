// A track's rights certificate: what the person may do with this track, on which plan, from which day. One place for its
// words (the text file in the zips, the page anyone can open by its id, the agents' answer), and every rule on it is the
// Terms' own sentence (rights.ts): it repeats them and promises nothing more. The server keeps the certificates
// (server/src/certificates).
import { CREDIT_LINE } from './embed';
import { soundCreditLine } from './gameFiles';
import type { Lang } from './i18n';
import { creditNeeded, RIGHTS_AI, RIGHTS_AI_LIMITS, RIGHTS_KEPT, RIGHTS_OWN, RIGHTS_TERMS, type RightsTier } from './rights';
import type { SoundCredit } from './soundPacks';

/** What the public page may know. Nothing in it names the account: `maker` is there only when the person chose to show it. */
export interface Certificate {
  id: string;
  track: string;
  version: number;
  /** The day it was given, YYYY-MM-DD. */
  date: string;
  tier: RightsTier;
  /** The version of the Terms it repeats. */
  terms: string;
  credits: SoundCredit[];
  maker: string | null;
}
/** What GET /api/certificates/<id> answers. Withdrawn: the payment behind it was given back, so nothing else is told. */
export type CertificateAnswer = Certificate | { id: string; withdrawn: true };

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no I, L, O, 0, 1
export const CERTIFICATE_LETTERS = LETTERS;
/** "SH-7KQM-2XRT-9WPB" from what a person typed or pasted (any case, spaces, no dashes); null: not an id. */
export function certificateId(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^SH(?=.{12}$)/, '');
  if (s.length !== 12 || [...s].some((c) => !LETTERS.includes(c))) return null;
  return `SH-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
export const certificatePath = (id: string | null, lang: Lang = 'en') => `${lang === 'ar' ? '/ar' : ''}/certificate${id ? `/${id}` : ''}`;

const WORDS = {
  en: {
    title: 'Rights certificate', track: 'Track', version: 'Version', date: 'Date', plan: 'Plan', terms: 'Terms of', id: 'Certificate', maker: 'Made by',
    use: 'Where this track may be used', credit: 'Credit line',
    needed: `A free game shows this line, in the game or on its page: “${CREDIT_LINE}”`, notNeeded: 'The credit line is not needed.',
    sounds: 'Sound credits', noSounds: 'No sound in this track asks for a credit.',
    ai: 'An AI writes the notes', aiLead: 'In Shawarma, an AI model writes the notes of a track.',
    withdrawn: 'This certificate was withdrawn.',
    about: 'Every certificate has a number. Type it here to see what its track may be used for.', number: 'The number', see: 'Check it', file: 'Save as text',
    foot: 'This certificate repeats the Terms and promises nothing more.', check: 'Check this certificate', full: 'The full Terms',
  },
  ar: {
    title: 'شهادة حقوق الاستخدام', track: 'اللحن', version: 'النسخة', date: 'التاريخ', plan: 'الباقة', terms: 'شروط يوم', id: 'رقم الشهادة', maker: 'صانع اللحن',
    use: 'وين مسموح تستخدم هذا اللحن', credit: 'سطر الشكر',
    needed: `اللعبة المجانية تكتب هذا السطر داخلها أو في صفحتها: «${CREDIT_LINE}»`, notNeeded: 'لا يلزم سطر الشكر.',
    sounds: 'حقوق الأصوات', noSounds: 'ما فيه صوت في هذا اللحن يطلب ذكر مصدره.',
    ai: 'النغمات يكتبها ذكاء اصطناعي', aiLead: 'في شاورما، نموذج ذكاء اصطناعي يكتب نغمات اللحن.',
    withdrawn: 'هذه الشهادة انسحبت.',
    about: 'كل شهادة لها رقم. اكتبه هنا وشوف وين مسموح تستخدم اللحن.', number: 'الرقم', see: 'تأكد منه', file: 'احفظها كملف نص',
    foot: 'هذه الشهادة تكرر كلام الشروط، وما تعد بشي زيادة.', check: 'تأكد من هذه الشهادة', full: 'الشروط كاملة',
  },
} as const satisfies Record<Lang, Record<string, string>>;
export const certificateWords = (lang: Lang) => WORDS[lang];

/** The rules a tier stands on: "everything Pro allows" needs Pro's line beside it, and that one Free's. */
const UNDER: Record<RightsTier, RightsTier[]> = { free: ['free'], pro: ['pro', 'free'], studio: ['studio', 'pro', 'free'], track: ['track', 'free'] };

export interface CertificateSheet {
  facts: { label: string; value: string }[];
  /** Each rule: the plan's name and what it allows, the Terms' own line. The first is this track's. */
  use: { label: string; text: string }[];
  kept: string;
  own: string;
  credit: string;
  sounds: string[];
  ai: string[];
}
/** Everything the certificate says, in one language: the page and the text file draw the same. */
export function certificateSheet(c: Certificate, lang: Lang): CertificateSheet {
  const w = WORDS[lang];
  return {
    facts: [
      { label: w.track, value: c.track }, { label: w.version, value: String(c.version) },
      { label: w.plan, value: RIGHTS_TERMS[c.tier][lang].label.replace(/:$/, '') }, { label: w.date, value: c.date },
      { label: w.terms, value: c.terms }, { label: w.id, value: c.id }, ...(c.maker ? [{ label: w.maker, value: c.maker }] : []),
    ],
    use: UNDER[c.tier].map((t) => RIGHTS_TERMS[t][lang]),
    kept: RIGHTS_KEPT[lang],
    own: RIGHTS_OWN[lang],
    credit: creditNeeded(c.tier) ? w.needed : w.notNeeded,
    sounds: c.credits.map(soundCreditLine),
    // the Terms' own words; the sentence there goes on about the assistant's mistakes, so it is closed here
    ai: [w.aiLead, RIGHTS_AI[lang], `${RIGHTS_AI_LIMITS[lang]}.`],
  };
}

const CRLF = '\r\n';
/** certificate.txt: the same sheet in English and then in Arabic. `base`: https://shawarma.example. */
export function certificateText(c: Certificate, base: string): string {
  const part = (lang: Lang) => {
    const w = WORDS[lang]; const s = certificateSheet(c, lang); const site = `${base}${lang === 'ar' ? '/ar' : ''}`;
    return [
      w.title, '', ...s.facts.map((f) => `${f.label}: ${f.value}`), '',
      w.use, ...s.use.map((u) => `- ${u.label} ${u.text}`), s.kept, s.own, '',
      w.credit, s.credit, '', w.sounds, ...(s.sounds.length ? s.sounds.map((x) => `- ${x}`) : [w.noSounds]), '',
      w.ai, ...s.ai, '', w.foot, `${w.check}: ${base}${certificatePath(c.id, lang)}`, `${w.full}: ${site}/terms#use-by-plan`,
    ];
  };
  return [...part('en'), '', '----', '', ...part('ar'), ''].join(CRLF);
}
