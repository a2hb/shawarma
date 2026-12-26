// Settings > Appearance: Light, Dark or the system's theme (kept in this browser; public/theme.js applies it), and the
// language (i18n/LangSwitch.tsx).
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { LangSwitch } from '../i18n/LangSwitch';

type Theme = 'light' | 'dark' | 'system';
interface ThemeApi { get(): Theme; set(t: Theme): void }
const api = () => (window as unknown as { shawarmaTheme?: ThemeApi }).shawarmaTheme;

const choices = (): { id: Theme; label: string }[] => [{ id: 'light', label: t('studio.settings.light') }, { id: 'dark', label: t('studio.settings.dark') }, { id: 'system', label: t('studio.settings.system') }];

export function AppearanceSettings() {
  const [theme, setTheme] = useState<Theme>(() => api()?.get() ?? 'system');
  useEffect(() => { api()?.set(theme); }, [theme]);
  return (
    <>
      <section className="modal-section">
        <h3 id="theme-label">{t('studio.settings.theme')}</h3>
        <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
          {choices().map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={theme === c.id} onClick={() => setTheme(c.id)}>{c.label}</button>
          ))}
        </div>
      </section>
      {/* the language (local mode has no account menu, where hosted mode also has it): the same page in the other one */}
      <section className="modal-section">
        <h3>{t('common.langSwitch.label')}</h3>
        <LangSwitch className="btn btn-outline" />
      </section>
    </>
  );
}
