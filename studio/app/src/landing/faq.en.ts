// The site's questions, in English (faq.ts picks the page's language). Plain sentences, one per answer: each page
// shows them in full, and the home page's FAQPage JSON-LD (seo/head.ts) is built from the same list. The home page
// asks five; the money questions are on /pricing, the code questions on /learn.
import type { Faq } from './faq';
import { DEFAULT_PRICES, PRO_CHANGES_PER_MONTH, STUDIO_CHANGES_PER_MONTH, STUDIO_PRICES, TOP_UPS, TRIAL_DAYS, usd } from './proPrices';
import { FREE_TRIAL_REPLIES } from './faq';
import { RIGHTS_BRIEF, RIGHTS_SHORT } from '@shawarma/shared';

/** The home page's questions, built when asked (the prices and numbers are filled in then). */
export const faqEn = (): Faq[] => [
  {
    q: 'Is it free?',
    a: `Yes, to start. Make tracks, share them and make TikTok videos for free, with no card. You also get ${FREE_TRIAL_REPLIES} changes in the chat every week.`,
  },
  {
    q: 'Who writes the music?',
    a: 'An AI writes the notes. Recorded and built instruments play them. You can change every note.',
  },
  {
    q: 'Do I need to know how to code?',
    a: 'No. Ask for changes in the chat and listen. The code is there if you ever want to change a number yourself.',
  },
  {
    q: 'Can I use it in my videos and games?',
    a: `Yes. ${RIGHTS_BRIEF.en}`,
  },
  {
    q: "What if I don't like a change?",
    a: 'Tap Undo. A finished change is kept by itself and plays; Undo brings the earlier version back. Every version is saved, so you can always go back.',
  },
];

/** The pricing page's questions. */
export const pricingFaqEn = (): Faq[] => [
  {
    q: 'What can I do for free?',
    a: `Make tracks with the built-in sounds, share them and make TikTok videos. You get 3 projects, 200 MB of files and ${FREE_TRIAL_REPLIES} changes in the chat every week. You also download 3 MP3s a month. Pro adds changes every day and every track as WAV and MP3.`,
  },
  {
    q: 'What happens when the Pro trial ends?',
    a: `Pro starts with ${TRIAL_DAYS} days free, and you add a card at checkout. When the trial ends, the card pays the price you picked: ${usd(DEFAULT_PRICES.month)} a month or ${usd(DEFAULT_PRICES.year)} a year. Cancel before then and you pay nothing.`,
  },
  {
    q: 'What if I use all of a month\'s changes?',
    a: `Pro comes with about ${PRO_CHANGES_PER_MONTH} changes in the chat a month. When you use them all, the editor, playback and downloads keep working. To keep going in the chat, buy a top-up. ${usd(TOP_UPS[0].price)} adds about ${TOP_UPS[0].changes} changes, and ${usd(TOP_UPS[1].price)} adds about ${TOP_UPS[1].changes}. A top-up works on every plan and stays until you use it. Or wait for your next month.`,
  },
  {
    q: 'What does Studio add?',
    a: `About ${STUDIO_CHANGES_PER_MONTH} changes in the chat a month, three times Pro. You also get 1,000 projects, 20 GB of files and Careful mode on from the start. AI agents get three times Pro's daily limits. ${RIGHTS_SHORT.studio.en}. It's ${usd(STUDIO_PRICES.month)} a month or ${usd(STUDIO_PRICES.year)} a year, with no free trial. On Pro? Change your plan in Manage billing and pay only the difference.`,
  },
  {
    q: 'Who owns my tracks?',
    a: 'You do: your code, the sounds you upload, the audio you download and the changes you keep. We store them only to run Shawarma for you.',
  },
];

/** The Learn page's questions. */
export const learnFaqEn = (): Faq[] => [
  {
    q: 'What is the code behind a track?',
    a: 'A short text that says which sound plays when. The track repeats, so a small change in the text is a change you hear a moment later. Open it and edit it, or leave it to the chat.',
  },
  {
    q: 'Is it like Suno?',
    a: 'Partly. Like Suno, you describe a track in your own words. Then you keep changing it. Ask for a deeper bass or slower drums, and hear it while it plays. Under it is code you can open.',
  },
];
