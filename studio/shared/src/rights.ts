// Where a track may be used, plan by plan: the ONE source. The Terms, /pricing, the home questions, the Made-for
// pages, the app, the API guide, the agent tools and the credits files all take their words from here;
// landing/rightsWords.test.ts fails when any of them says the rule in words of its own.
//
// The rule: Free is for yourself, for social videos, and for free games that name Shawarma. Pro adds your own games,
// apps and other projects, also ones that earn money. Studio adds client work and teams. A track taken with one
// payment covers one game or one video project.
//
// Two registers: `terms` is the legal wording (formal in Arabic), the Terms page's own sentences; the rest is how the
// site and the app say the same thing (Saudi Arabic, the word list in i18n/ar/GLOSSARY.md). No imports from the
// features. A change here that matters needs a new LEGAL_VERSIONS.terms (legal.ts).
import type { Lang } from './i18n';
import { CREDIT_LINE } from './embed';

/** Whose rights a download carries: a plan's, or one track's payment. */
export const RIGHTS_TIERS = ['free', 'pro', 'studio', 'track'] as const;
export type RightsTier = (typeof RIGHTS_TIERS)[number];

type Words = Readonly<Record<Lang, string>>;

/** The Terms' own lines ("#use-by-plan"): the label, and what it allows. Quoted word for word wherever a page needs the full rule. */
export const RIGHTS_TERMS: Readonly<Record<RightsTier, Readonly<Record<Lang, { label: string; text: string }>>>> = {
  free: {
    en: { label: 'Free:', text: `personal use, videos you post on social media and video sites, including ones that earn money there, and games that are free to play and earn no money, with the credit line “${CREDIT_LINE}” in the game or on its page.` },
    ar: { label: 'الباقة المجانية:', text: `الاستخدام الشخصي، والفيديوهات التي تنشرها على منصات التواصل ومواقع الفيديو، بما فيها التي تحقق لك دخلًا هناك، والألعاب المجانية التي لا تحقق دخلًا، مع كتابة السطر «${CREDIT_LINE}» في اللعبة أو في صفحتها.` },
  },
  pro: {
    en: { label: 'Pro:', text: 'everything Free allows, and also use in your own games, apps and other projects, including ones that earn money. The credit line is not needed.' },
    ar: { label: 'باقة Pro:', text: 'كل ما تسمح به الباقة المجانية، وأيضًا الاستخدام في ألعابك وتطبيقاتك ومشاريعك الأخرى، بما فيها التي تحقق لك دخلًا. ولا يلزم سطر الشكر.' },
  },
  studio: {
    en: { label: 'Studio:', text: 'everything Pro allows, in any game or app, and also use in work you do for clients and in the work of a team or a company.' },
    ar: { label: 'باقة Studio:', text: 'كل ما تسمح به باقة Pro، في أي لعبة أو تطبيق، وأيضًا الاستخدام في الأعمال التي تنفذها لعملائك وفي أعمال فريق أو شركة.' },
  },
  track: {
    en: { label: 'A track you take with one payment:', text: 'everything Free allows, and also use in one project of your own: one game or app, or one video project, including one that earns money. The credit line is not needed. This holds for that track and its later versions, for good.' },
    ar: { label: 'اللحن الذي تأخذه بدفعة واحدة:', text: 'كل ما تسمح به الباقة المجانية، وأيضًا الاستخدام في مشروع واحد لك: لعبة واحدة أو تطبيق واحد، أو مشروع فيديو واحد، حتى لو كان يحقق لك دخلًا. ولا يلزم سطر الشكر. ويسري ذلك على ذلك اللحن ونسخه اللاحقة دائمًا.' },
  },
};

/** The Terms: what a changed plan, and a changed version of the Terms, never take away. */
export const RIGHTS_KEPT: Words = {
  en: 'A track you downloaded on Pro or Studio keeps that plan’s use after your plan changes or ends. If an earlier version of these Terms gave a track of yours a wider use, that track keeps it.',
  ar: 'اللحن الذي نزّلته وأنت على باقة Pro أو Studio يبقى له استخدام تلك الباقة بعد تغيير باقتك أو انتهائها. وإذا منحت نسخة سابقة من هذه الشروط أحد ألحانك استخدامًا أوسع، فإنه يبقى له.',
};

/** The Terms: whose the track is. */
export const RIGHTS_OWN: Words = {
  en: 'You own what you make: your code, the sounds you upload, the audio you download, and the suggestions from the assistant that you keep.',
  ar: 'ما تصنعه ملك لك: الكود، والأصوات التي ترفعها، والصوت الذي تنزّله، واقتراحات المساعد التي تحتفظ بها.',
};
/** The Terms: who writes the notes, and what nobody can promise about them. */
export const RIGHTS_AI: Words = {
  en: 'The assistant’s suggestions come from an AI model.',
  ar: 'تأتي اقتراحات المساعد من نموذج ذكاء اصطناعي.',
};
export const RIGHTS_AI_LIMITS: Words = {
  en: 'We cannot promise it is original or free of others’ rights: similar code or melodies can come up for other people',
  ar: 'ولا نستطيع أن نضمن أنه أصلي أو خالٍ من حقوق الآخرين: فقد يظهر كود أو نغمات مشابهة لأشخاص آخرين',
};

/** One line per plan, for a plan's card, the upgrade dialog and the download wall. */
export const RIGHTS_SHORT: Readonly<Record<RightsTier, Words>> = {
  free: {
    en: 'Use it yourself, in social videos, and in free games with a credit line',
    ar: 'استخدمه لنفسك، وفي فيديوهات السوشال، وفي الألعاب المجانية مع سطر شكر',
  },
  pro: {
    en: 'Use it in your own games and apps, also ones that earn money',
    ar: 'استخدمه في ألعابك وتطبيقاتك، حتى اللي تجيب لك فلوس',
  },
  studio: {
    en: 'Use it in client work, and as a team',
    ar: 'استخدمه في شغل العملاء، ومع فريقك',
  },
  track: {
    en: 'Use it yourself, in social videos, and in one game or one video project, also one that earns money',
    ar: 'استخدمه لنفسك، وفي فيديوهات السوشال، وفي لعبة وحدة أو مشروع فيديو واحد، حتى لو يجيب لك فلوس',
  },
};

/**
 * /pricing's first question, "What are you making?": the uses of each kind of project, each with whose rights cover it.
 * In the order they are shown: what costs nothing first.
 */
export const RIGHTS_MAKING = {
  game: [
    { tier: 'free', en: 'A free game, with a credit line', ar: 'لعبة مجانية، مع سطر شكر' },
    { tier: 'track', en: 'One track for one game, also one that earns money', ar: 'لحن واحد للعبة وحدة، حتى لو تجيب لك فلوس' },
    { tier: 'pro', en: 'Every game of yours, also ones that earn money', ar: 'كل ألعابك، حتى اللي تجيب لك فلوس' },
  ],
  night: [
    { tier: 'free', en: 'Music for your own table', ar: 'موسيقى لجلستك مع أصحابك' },
  ],
  video: [
    { tier: 'free', en: 'Social videos, also ones that earn money', ar: 'فيديوهات السوشال، حتى اللي تجيب لك فلوس' },
    { tier: 'track', en: 'One track for one video project', ar: 'لحن واحد لمشروع فيديو واحد' },
    { tier: 'pro', en: 'Every video project of yours', ar: 'كل مشاريع الفيديو حقتك' },
  ],
  client: [
    { tier: 'studio', en: 'Client work, and work as a team', ar: 'شغل العملاء، والشغل مع فريقك' },
  ],
} as const satisfies Record<string, readonly ({ tier: RightsTier } & Words)[]>;

/** The answer to "Can I use it in my …?" and "Who owns it?", the same on every page. */
export const RIGHTS_ANSWER: Words = {
  en: 'You own what you make. Free covers your social videos, and free games with a credit line. Pro covers your own games, apps and other projects, also ones that earn money. Studio covers client work.',
  ar: 'اللي تسويه لك. المجاني يكفي لفيديوهات السوشال، وللألعاب المجانية مع سطر شكر. ومع باقة Pro تستخدمه في ألعابك وتطبيقاتك ومشاريعك الثانية، حتى اللي تجيب لك فلوس. ومع باقة Studio تستخدمه في شغل العملاء.',
};

/** The same in one breath, for the home page's question (an answer there fits a phone screen: i18n/copy.test.ts). */
export const RIGHTS_BRIEF: Words = {
  en: 'You own what you make. Free covers social videos, and free games with credit. Pro covers your own games and apps. Studio covers client work.',
  ar: 'اللي تسويه لك. المجاني لفيديوهات السوشال والألعاب المجانية مع سطر شكر. وباقة Pro لألعابك وتطبيقاتك. وباقة Studio لشغل العملاء.',
};

/** The same for an agent (the MCP server's instructions, the guide, an export's answer): plain English, and what to tell the person. */
export const RIGHTS_AGENT = `Where a track may be used: ${RIGHTS_ANSWER.en} One track paid for once covers one game or one video project. The credit line is "${CREDIT_LINE}". The full rule: https://shawarma.example/terms#use-by-plan`;

/** Whether files of this tier must carry the credit line when a game uses them. */
export const creditNeeded = (tier: RightsTier): boolean => tier === 'free';
