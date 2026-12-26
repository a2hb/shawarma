// The song runtime's own words (runtime.html: its errors, its sound button's label, the log notes), in both
// languages. The runtime is its own small page without the app's catalogue, so its few words live here; the app
// sends the page's language with the handshake (CONNECT, protocol.ts) and the runtime answers in it from then on.
// Saudi Arabic as in i18n/ar/GLOSSARY.md (track is «لحن»).
import type { Lang } from '@shawarma/shared';

interface RuntimeWords {
  tapOn: string;
  clickOn: string;
  soundStayedOff: string;
  noSinkId: string;
  sinkFailed: (label: string, reason: string) => string;
  tooHeavy: (ms: number) => string;
  stillLoading: string;
  exportRendering: string;
  noSound: (name: string) => string;
  notAllowed: string;
  soundSlow: (name: string) => string;
  uploadsFailed: string;
  uploadsFailedStatus: (status: number) => string;
  uploadsOffline: string;
  logDropped: (count: number, perSecond: number) => string;
}

const EN: RuntimeWords = {
  tapOn: 'Tap to turn on sound',
  clickOn: 'Click to turn on sound',
  soundStayedOff: 'The sound stayed off: turn on sound, then press Play again.',
  noSinkId: "This browser can't choose the audio output. Pick it in your system sound settings, or use Chrome or Edge (110 or later).",
  sinkFailed: (label, reason) => `Could not switch the audio output${label ? ` to "${label}"` : ''} (${reason}). Check that the device is connected, or choose the system default.`,
  tooHeavy: (ms) => `The track is too heavy to play live (one step took ${ms} ms), so playback stopped.`,
  stillLoading: 'The track is still loading its sounds. Try again in a moment.',
  exportRendering: 'A download is being made. Wait for it to finish, then try again.',
  noSound: (name) => `No sound called "${name}" is loaded. Refresh the sound list.`,
  notAllowed: 'The browser has not allowed sound yet. Press Play once, then try again.',
  soundSlow: (name) => `"${name}" did not load in time. Check your connection and try again.`,
  uploadsFailed: "Your uploaded sounds couldn't be loaded. Reload the page to try again.",
  uploadsFailedStatus: (status) => `Your uploaded sounds couldn't be loaded (error ${status}). Reload the page to try again.`,
  uploadsOffline: "Your uploaded sounds couldn't be loaded. Check your connection, then reload the page.",
  logDropped: (count, perSecond) => `${count} more message${count === 1 ? ' was' : 's were'} dropped: the track logs faster than ${perSecond} per second.`,
};

const AR: RuntimeWords = {
  tapOn: 'اضغط عشان تشغّل الصوت',
  clickOn: 'اضغط عشان تشغّل الصوت',
  soundStayedOff: 'الصوت ما اشتغل: شغّل الصوت، وبعدين اضغط تشغيل مرة ثانية.',
  noSinkId: 'هذا المتصفح ما يقدر يختار مخرج الصوت. اختره من إعدادات الصوت في جهازك، أو استخدم Chrome أو Edge (110 أو أحدث).',
  sinkFailed: (label, reason) => `ما قدرنا نغيّر مخرج الصوت${label ? ` إلى «${label}»` : ''} (${reason}). تأكد إن الجهاز متصل، أو اختر المخرج الافتراضي.`,
  tooHeavy: (ms) => `اللحن ثقيل على التشغيل المباشر (خطوة وحدة أخذت ${ms} ms)، فوقّفنا التشغيل.`,
  stillLoading: 'اللحن لسّا يحمّل أصواته. جرّب بعد شوي.',
  exportRendering: 'فيه تنزيل يتجهّز. انتظر لين يخلص، وبعدين جرّب مرة ثانية.',
  noSound: (name) => `ما فيه صوت اسمه «${name}» محمّل. حدّث قائمة الأصوات.`,
  notAllowed: 'المتصفح ما سمح بالصوت للحين. اضغط تشغيل مرة، وبعدين جرّب مرة ثانية.',
  soundSlow: (name) => `«${name}» ما تحمّل في وقته. تأكد من الاتصال وجرّب مرة ثانية.`,
  uploadsFailed: 'ما قدرنا نحمّل أصواتك المرفوعة. حدّث الصفحة وجرّب مرة ثانية.',
  uploadsFailedStatus: (status) => `ما قدرنا نحمّل أصواتك المرفوعة (خطأ ${status}). حدّث الصفحة وجرّب مرة ثانية.`,
  uploadsOffline: 'ما قدرنا نحمّل أصواتك المرفوعة. تأكد من الاتصال، وبعدين حدّث الصفحة.',
  logDropped: (count, perSecond) => `انحذف${count === 1 ? 'ت رسالة' : count === 2 ? 'ت رسالتين' : count <= 10 ? `ت ${count} رسائل` : ` ${count} رسالة`} زيادة: اللحن يكتب في السجل أسرع من ${perSecond} في الثانية.`,
};

const WORDS: Record<Lang, RuntimeWords> = { en: EN, ar: AR };
let current: Lang = 'en';

/** The runtime's language (from the handshake); anything but a known language is English. */
export function setRuntimeLang(l: unknown): void { current = l === 'ar' ? 'ar' : 'en'; }
/** The runtime's words in its language. */
export const rw = (): RuntimeWords => WORDS[current];
/** Every fixed sentence of the runtime, both languages: the app may show these as they are (songs/pageError.ts). */
export const runtimeSentences = (): string[] => Object.values(WORDS).flatMap((w) => Object.values(w).filter((v): v is string => typeof v === 'string'));
