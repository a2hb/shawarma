// The chat commands on /learn in Arabic (LearnIndex.tsx draws them; the English source is chatCommands.en.tsx). The list
// itself is the server's, in the page's language (seo/commandsList.ts).
import type { GuideText } from './types';

export const CHAT_COMMANDS_AR: Omit<GuideText, 'Body'> = {
  title: 'أوامر الشات',
  lede: () => <>اكتب <strong>/</strong> في الشات وتطلع لك الأوامر: طريقة أسرع تطلب فيها اللي الناس يطلبونه أكثر شي. الأوامر اللي تغيّر اللحن تعرض لك كل تغيير عشان تخلّيه أو تتراجع عنه؛ وأوامر التطبيق (التنزيل، الحفظ، التشغيل، السرعة) تصير على طول وما تنحسب تعديلات.</>,
};
