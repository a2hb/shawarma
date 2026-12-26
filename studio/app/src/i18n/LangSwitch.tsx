// The language switcher: «العربية» on English pages, "English" on Arabic ones. A plain link to the same page in the
// other language, so it works on the prerendered pages too (choose.ts installLangSwitch saves the choice there; here
// the click does). In the site header, the studio's account menu and the phone app.
import { LANG_NAMES, localePath, type Lang } from '@shawarma/shared';
import { appPath, lang, t } from './index';
import { saveChoice } from './choose';

export interface LangSwitchProps {
  className?: string;
  /** The page's own path without /ar (the prerender passes it; in the browser it is read from the address). */
  path?: string;
  /** Called after the choice is saved, before the link is followed (the account menu closes itself). */
  onSwitch?: (to: Lang) => void;
}

export function LangSwitch({ className = 'lang-switch', path, onSwitch }: LangSwitchProps) {
  const to: Lang = lang() === 'ar' ? 'en' : 'ar';
  const here = path ?? appPath();
  const search = typeof location === 'undefined' ? '' : location.search;
  return (
    <a
      className={className}
      href={localePath(to, here) + search}
      hrefLang={to}
      lang={to}
      data-lang-switch={to}
      title={t(to === 'ar' ? 'common.langSwitch.toArabic' : 'common.langSwitch.toEnglish')}
      onClick={() => { saveChoice(to); onSwitch?.(to); }}
    >
      {LANG_NAMES[to]}
    </a>
  );
}
