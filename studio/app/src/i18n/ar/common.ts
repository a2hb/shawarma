// Arabic words: common (same keys as ../en/common.ts). u(…) marks an entry not translated yet (../untranslated.ts).
// scripts/i18n-sync.mjs adds new English keys here and drops removed ones.
import type { Messages } from '../index';
import { u } from '../untranslated';

export const common = {
  'common.listComma': '، ',
  'common.quoted': '«{text}»',
  'common.loading': 'جاري التحميل…',
  'common.langSwitch.label': 'اللغة',
  'common.langSwitch.toArabic': 'اقرأ الصفحة بالعربي',
  'common.langSwitch.toEnglish': 'اقرأ الصفحة بالإنجليزي',
} satisfies Partial<Messages>;
