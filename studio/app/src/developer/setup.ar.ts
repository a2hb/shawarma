// The Arabic words of the agent setup (developer/setup.ts lays them over the English by place). Words only: client
// names, commands, config, tool names and addresses come from the English.
import type { Words } from '../landing/layOver';
import type { AgentClient, AgentTool, PLAN_NOTE } from './setup';

export const CLIENTS_AR: Words<AgentClient[]> = [
  { where: 'شغّل هذا مرة وحدة في الـ terminal.', after: 'بعدها اطلب لحن. ولما تبي تحفظه، اكتب \u2066/mcp\u2069 واختر shawarma وسجّل دخولك.' },
  { where: 'أضف هذا في \u2066~/.codex/config.toml\u2069، وبعدين حط المفتاح في ملف إعدادات الـ shell.', after: 'ويفتح لك تسجيل الدخول، والحساب المجاني يكفي. وإذا تبيه بعدين: \u2066codex mcp login shawarma\u2069.' },
  { where: 'أضف هذا في \u2066~/.cursor/mcp.json\u2069 (أو \u2066.cursor/mcp.json\u2069 داخل مشروع). و Cursor يستخدم مفتاح، لأن ما فيه تسجيل دخول لشاورما.', after: 'بعدها أضف الخادم بمفتاح، تحت: Cursor ما يقدر يسجّل الدخول في شاورما بنفسه.' },
  {
    where: 'ما فيه مفتاح تنسخه: تسجّل دخولك في شاورما.',
    steps: ['افتح Settings، بعدها Connectors.', 'اختر Add custom connector والصق العنوان اللي فوق.', 'اختر Connect، سجّل دخولك في شاورما واختر «اسمح».'],
  },
  {
    where: 'ما فيه مفتاح تنسخه: تسجّل دخولك في شاورما.',
    steps: ['افتح Settings، بعدها Apps and connectors. تحت Advanced settings، شغّل developer mode (الـ custom connectors تحتاجه).', 'اختر Create، الصق العنوان اللي فوق واختر OAuth.', 'سجّل دخولك في شاورما واختر «اسمح».'],
  },
];

export const TOOLS_AR: Words<AgentTool[]> = [
  { does: 'لحن جديد من كلامك: الستايل، الجو، الطول.' },
  { does: 'يغيّر بس اللي انطلب ويحفظ نسخة جديدة.' },
  { does: 'الاسم، الكود، النسخ والروابط.' },
  { does: 'يرجع لنسخة قديمة.' },
  { does: 'رابط عام يشتغل بدون تسجيل دخول.' },
  { does: 'ملف MP3 أو WAV للّحن.' },
  { does: 'ملفات للألعاب: تتكرر بدون فراغ، ثلاث طبقات، وأصوات قصيرة.' },
  { does: 'موسيقى القائمة والمرحلة والزعيم والفوز والخسارة، كلها على نفس المقام والسرعة.' },
  { does: 'دربوكة ورق وعود وناي، المقامات، أطقم طبول وآلات ثانية.' },
  { does: 'وكيلك يكتب كود الموسيقى، وشاورما يفحصه ويحفظه.' },
  { does: 'يلقى الأخطاء في كود الموسيقى، ودليل مختصر للوكيل.' },
  { does: 'يتابع الطلب الطويل (تلحين، صوت) لين يجهز.' },
];

export const PLAN_NOTE_AR: typeof PLAN_NOTE = {
  pro: 'شاورما يلحّن من كلامك، من نفس الاستخدام الشهري حق الشات في التطبيق، ووكيلك يقدر ينزّل كل ألحانك MP3 أو WAV.',
  free: 'وكيلك يكتب كود الموسيقى بنفسه، وشاورما يفحصه ويحفظه ويشغّله ويشاركه. لين 30 لحن في اليوم، وتنحسب من مشاريعك الـ 3. ومعك 3 تنزيلات MP3 كل شهر.',
};
