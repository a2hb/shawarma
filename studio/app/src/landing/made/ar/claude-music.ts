import { AGENT_SONGS_AR } from './songs';
import { clientsFor, MCP_URL } from '../../../developer/setup';
import type { Words } from '../../layOver';
import type { MadeFor } from '../types';
import { CREDITS_AR, OWN_IT_AR } from './own';

// The setup cards' words come from developer/setup.ts in Arabic (the same lines /developers shows), in the English
// page's order: Claude Code, then Claude.ai.
const claudeClients = clientsFor('ar').filter((c) => c.id === 'claude-ai' || c.id === 'claude-code');

export const CLAUDE_MUSIC_AR: Words<MadeFor> = {
  name: 'سوّ موسيقى مع Claude',
  blurb: 'يسوي Claude الألحان ويغيّرها عن طريق شاورما.',
  title: 'هل يقدر Claude يسوي موسيقى؟ سوّ لحن مع Claude',
  description:
    'ما يقدر Claude يطلّع صوت لحاله. أضف خادم MCP من شاورما، ويقدر يسوي لحن، ويغيّر بس الجزء اللي تطلبه، ويعطيك MP3.',
  h1: 'هل يقدر Claude يسوي موسيقى؟ إيه، مع شاورما',
  h1Tail: 'مع شاورما',
  intro: [
    'ما يقدر Claude يطلّع صوت لحاله. أضف شاورما إلى Claude، ويقدر يسوي لحن ويغيّره ويعطيك ملف MP3.',
    `شاورما خادم MCP للموسيقى على ${MCP_URL}. تطلب من Claude لحن بكلامك العادي. ويستدعي Claude أداة make_song، وبعدها change_song لكل تغيير. ويتغيّر هالجزء من اللحن بس.`,
  ],
  songsHeading: 'نفس اللحن، بعد طلب واحد زيادة',
  songs: [
    { own: { name: 'أول طلب', sound: 'سرعة 86 BPM، كيبورد دافي وإيقاع ناعم، من طلب لـ Claude' } },
    { own: { name: 'طبول أنشط', sound: 'نفس اللحن، وتغيّرت الطبول بس', ask: 'خلّ الطبول أنشط، والباقي على حاله' } },
  ],
  sections: [
    {
      heading: 'يشتغل داخل Claude، أضف شاورما في دقيقة',
      text: `أضفه إلى Claude كموصّل مخصص بالعنوان ${MCP_URL}. وبعدها اطلب من Claude لحن.`,
      cards: claudeClients.map((c) => ({ title: c.name, text: c.where, steps: c.steps })),
      link: { text: 'كل أسطر الإعداد والأدوات للوكلاء' },
    },
  ],
  kept: AGENT_SONGS_AR,
  points: {
    heading: 'وش يسوي Claude',
    items: [
      { title: 'تطلب من Claude', text: '«سوّ لحن هادي لفيديو الصباح.» كلام عادي، مثل أي طلب ثاني.' },
      { title: 'يستدعي Claude أداة make_song', text: 'يكتب شاورما اللحن ويرجّع رابط يشتغل، ولحن يقدر Claude يغيّره.' },
      { title: 'تطلب تغييرات', text: '«طبول أنشط.» يستدعي Claude أداة change_song، وتتغيّر الطبول بس. اطلب ملف MP3، ويستدعي Claude أداة export_audio.' },
    ],
  },
  asks: ['خلّ الطبول أنشط، والباقي على حاله', 'خلّه 30 ثانية مع نهاية', 'رجّعني لأول نسخة', 'عطني ملف MP3', 'شارك رابط أقدر أرسله'],
  faq: [
    { q: 'هل يقدر Claude يسوي موسيقى؟', a: 'مو لحاله، لأن Claude يكتب كلام وكود، مو صوت. لما تضيف خادم MCP من شاورما، يقدر يسوي ألحان تشغّلها وتغيّرها وتنزّلها.' },
    { q: 'كيف أطلب من Claude يسوي لحن؟', a: 'أضف شاورما إلى Claude مرة وحدة. في Claude.ai من Settings ثم Connectors، وفي Claude Code بسطر واحد. بعدين قل «سوّ لحن لفيديوي»، ويكمّل Claude الباقي.' },
    { q: 'هل يقدر Claude يغيّر لحن سوّاه؟', a: 'إيه. كل لحن يحتفظ بنسخه. اطلب طبول أنشط أو نهاية أطول، ويتغيّر هالجزء بس. اطلب ترجع، وترجع النسخة اللي قبل.' },
    { q: 'لازم أدفع؟', a: 'لا. في الباقة المجانية، يكتب Claude كود الموسيقى بنفسه، ويفحصه شاورما ويحفظه ويشغّله. وتنزّل 3 ملفات MP3 كل شهر. ومع باقة Pro، يكتب شاورما اللحن بنفسه، وتنزّل كل ألحانك MP3 أو WAV.' },
    { q: 'هل فيه غناء في اللحن؟', a: 'لا، شاورما يسوي موسيقى بدون كلام بس.' },
    { q: 'لمين الألحان؟', a: `${OWN_IT_AR} ${CREDITS_AR}` },
  ],
  box: {
    heading: 'أو سوّ لحن هنا على طول',
    text: 'ما تحتاج Claude، فيه لحن هادي مكتوب جاهز. اضغط الزر، أو قل وش تحتاج.',
    request: 'لحن هادي لفيديو الصباح، كيبورد دافي وإيقاع ناعم',
  },
};
