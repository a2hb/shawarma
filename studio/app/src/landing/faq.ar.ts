// The site's questions, in Saudi Arabic (faq.ts picks the page's language), written fresh, with the same facts as
// faq.en.ts. Same lists: the home page's five, then /pricing's and /learn's.
import type { Faq } from './faq';
import { DEFAULT_PRICES, PRO_CHANGES_PER_MONTH, STUDIO_CHANGES_PER_MONTH, STUDIO_PRICES, TOP_UPS, TRIAL_DAYS, usd } from './proPrices';
import { FREE_TRIAL_REPLIES } from './faq';
import { RIGHTS_BRIEF, RIGHTS_SHORT } from '@shawarma/shared';

/** The home page's questions in Arabic, built when asked (the prices and numbers are filled in then). */
export const faqAr = (): Faq[] => [
  {
    q: 'هل هو ببلاش؟',
    a: `إيه، للبداية. سوّ ألحان وشاركها وسوّ فيديوهات TikTok ببلاش، بدون بطاقة. ومعك ${FREE_TRIAL_REPLIES} تعديلات في الشات كل أسبوع.`,
  },
  {
    q: 'مين يكتب الموسيقى؟',
    a: 'الذكاء الاصطناعي يكتب النغمات، وتعزفها آلات مسجّلة وآلات مبنية. وتقدر تغيّر أي نغمة.',
  },
  {
    q: 'لازم أعرف برمجة؟',
    a: 'لا. اطلب التعديل في الشات واسمع. والكود موجود لو حبيت تغيّر رقم بنفسك.',
  },
  {
    q: 'أقدر أستخدمه في فيديوهاتي وألعابي؟',
    a: `إيه. ${RIGHTS_BRIEF.ar}`,
  },
  {
    q: 'وإذا ما عجبني التعديل؟',
    a: 'اضغط «تراجع». التعديل ينحفظ لحاله ويشتغل، و«تراجع» يرجّع النسخة اللي قبله. وكل نسخة محفوظة، فتقدر ترجع لها.',
  },
];

/** The pricing page's questions in Arabic. */
export const pricingFaqAr = (): Faq[] => [
  {
    q: 'وش أقدر أسوي ببلاش؟',
    a: `سوّ ألحان بالأصوات الجاهزة، وشاركها، وسوّ فيديوهات TikTok. معك 3 مشاريع و200 MB للملفات، و${FREE_TRIAL_REPLIES} تعديلات في الشات كل أسبوع. التعديل في الشات كل يوم وومعك 3 تنزيلات MP3 كل شهر. وملفات WAV وتنزيلات أكثر مع باقة Pro.`,
  },
  {
    q: 'وش يصير لما تخلص تجربة Pro؟',
    a: `أول ${TRIAL_DAYS} أيام من باقة Pro ببلاش، وتضيف بطاقتك عند الدفع. لما تخلص التجربة تندفع الباقة اللي اخترتها من البطاقة: ${usd(DEFAULT_PRICES.month)} بالشهر أو ${usd(DEFAULT_PRICES.year)} بالسنة. وإذا ألغيت قبلها، ما تدفع شي.`,
  },
  {
    q: 'وش يصير لو خلّصت تعديلات الشهر؟',
    a: `مع باقة Pro تقريبًا ${PRO_CHANGES_PER_MONTH} تعديل في الشات كل شهر. لو خلّصتها، المحرر والتشغيل والتنزيل يشتغلون عادي. وعشان تكمّل في الشات، اشحن. الشحن بـ ${usd(TOP_UPS[0].price)} يضيف تقريبًا ${TOP_UPS[0].changes} تعديل، وبـ ${usd(TOP_UPS[1].price)} تقريبًا ${TOP_UPS[1].changes}. الشحن يشتغل على كل الباقات ويبقى لك لين تستخدمه. أو انتظر شهرك الجاي.`,
  },
  {
    q: 'وش تضيف باقة Studio؟',
    a: `فيها تقريبًا ${STUDIO_CHANGES_PER_MONTH} تعديل في الشات كل شهر، يعني ثلاثة أضعاف Pro. ومعها 1,000 مشروع و20 GB للملفات، ووضع الدقة شغّال من البداية. ووكلاء الذكاء الاصطناعي ياخذون ثلاثة أضعاف حدود Pro اليومية. ${RIGHTS_SHORT.studio.ar}. سعرها ${usd(STUDIO_PRICES.month)} بالشهر أو ${usd(STUDIO_PRICES.year)} بالسنة، بدون تجربة مجانية. مشترك في Pro؟ غيّر باقتك من «إدارة الدفع والفواتير» وادفع بس الفرق.`,
  },
  {
    q: 'لمين ألحاني؟',
    a: 'لك أنت: الكود، والأصوات اللي ترفعها، والصوت اللي تنزّله، والتعديلات اللي تخلّيها. نحفظها بس عشان نشغّل لك شاورما.',
  },
];

/** The Learn page's questions in Arabic. */
export const learnFaqAr = (): Faq[] => [
  {
    q: 'وش الكود اللي ورا اللحن؟',
    a: 'نص قصير يقول أي صوت يشتغل ومتى. اللحن يعيد نفسه، فأي تغيير صغير في النص تسمعه بعد لحظة. تقدر تفتحه وتعدّله، أو تخلّيه على الشات.',
  },
  {
    q: 'هل هو زي Suno؟',
    a: 'نوعًا ما. زي Suno، توصف لحنك بكلامك. بعدها تكمّل تعدّل فيه: اطلب باص أعمق أو طبول أبطأ، واسمع التغيير واللحن شغّال. وتحته كود تقدر تفتحه.',
  },
];
