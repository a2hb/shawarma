// Named tunes for a villain or a hero: written by rules from the name, played over whatever scene is on, in its key
// and speed, in three forms. The pads are in the room; the sheet is where one is chosen.
import { useState } from 'react';
import { themeIdeas, TUNE_FORMS, type Theme, type ThemeKind } from '@shawarma/shared';
import { t, type MessageKey } from '../i18n';
import { track } from '../seo/track';
import { themeId } from './night/store';
import { Sheet } from './Sheet';
import { currentTable, playScene, playTune, useTable } from './store';

export function ThemePads({ themes, onEdit, onAdd }: { themes: readonly Theme[]; onEdit(t: Theme): void; onAdd(): void }) {
  const b = useTable();
  const on = b.scene !== null || b.next !== null;
  return (
    <section className="tb-panel tb-themes" data-panel="themes" aria-label={t('table.themes')}>
      <header><h3>{t('table.themes')}</h3><button type="button" className="tb-quiet" onClick={onAdd}>{t('table.themes.add')}</button></header>
      {!themes.length && <p className="tb-hint">{t('table.themes.none')}</p>}
      {themes.map((x) => (
        <div key={x.id} className={`tb-theme ${x.kind}`} role="group" aria-label={x.name}>
          <button type="button" className="tb-theme-name" onClick={() => onEdit(x)} title={t('table.themes.edit')}><strong>{x.name}</strong><small>{t(`table.theme.${x.kind}` as MessageKey)}</small></button>
          {TUNE_FORMS.map((f) => <button key={f} type="button" className="tb-pad" data-form={f} disabled={!on} aria-pressed={b.tune?.id === `${x.id}/${f}`} onClick={() => void playTune({ kind: 'theme', theme: { kind: x.kind, steps: x.steps }, form: f, id: x.id })}>{t(`table.form.${f}` as MessageKey)}</button>)}
        </div>
      ))}
    </section>
  );
}

const Shape = ({ steps }: { steps: Theme['steps'] }) => {
  const total = steps.reduce((n, [, l]) => n + l, 0);
  const lows = steps.map(([s]) => s), low = Math.min(...lows), span = Math.max(1, Math.max(...lows) - low);
  let at = 0;
  return <svg className="tb-shape" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">{steps.map(([s, l], i) => { const x = (at / total) * 100; at += l; return <rect key={i} x={x} y={24 - ((s - low) / span) * 22} width={(l / total) * 100 - 1.5} height="4" rx="2" />; })}</svg>;
};

export function ThemeSheet({ theme, onSave, onDrop, onClose }: { theme: Theme | null; onSave(t: Theme): void; onDrop?(): void; onClose(): void }) {
  const [name, setName] = useState(theme?.name ?? '');
  const [kind, setKind] = useState<ThemeKind>(theme?.kind ?? 'villain');
  const [more, setMore] = useState(0);
  const [steps, setSteps] = useState<Theme['steps'] | null>(theme?.steps ?? null);
  const b = useTable();
  const kept = theme && theme.kind === kind && !more ? [theme.steps] : [];
  const ideas = [...kept, ...themeIdeas(name || t('table.themes.name'), kind, more).filter((s) => JSON.stringify(s) !== JSON.stringify(kept[0]))].slice(0, 3);
  const same = (a: Theme['steps'] | null, c: Theme['steps']) => JSON.stringify(a) === JSON.stringify(c);
  // heard over the scene that plays; from silence the first scene starts under it
  const listen = async (s: Theme['steps'], i: number) => {
    setSteps(s);
    if (!b.scene && !b.next) { const first = currentTable()?.scenes[0]; if (first) await playScene(first.id); }
    void playTune({ kind: 'theme', theme: { kind, steps: s }, form: 'calm', id: `idea${i}` });
  };
  const save = () => { const s = steps && ideas.some((x) => same(steps, x)) ? steps : ideas[0]; track('table-theme', { which: kind }); onSave({ id: theme?.id ?? themeId(), name: name.trim() || t(`table.theme.${kind}` as MessageKey), kind, steps: s }); };
  return (
    <Sheet title={theme ? t('table.themes.edit') : t('table.themes.new')} onClose={onClose} own>
      <p>{t('table.themes.why')}</p>
      <label className="tb-field">{t('table.themes.whose')}<input value={name} maxLength={40} placeholder={t('table.themes.example')} onChange={(e) => setName(e.target.value)} /></label>
      <div className="tb-seg" role="group" aria-label={t('table.themes')}>{(['villain', 'hero'] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setMore(0); }}>{t(`table.theme.${k}` as MessageKey)}</button>)}</div>
      <div className="tb-ideas">{ideas.map((s, i) => <button key={JSON.stringify(s)} type="button" className="tb-idea" aria-pressed={same(steps, s)} aria-label={t('table.themes.listen', { n: i + 1 })} onClick={() => void listen(s, i)}><Shape steps={s} /><span>{t('table.themes.listen', { n: i + 1 })}</span></button>)}</div>
      <div className="tb-row">
        <button type="button" className="tb-go" onClick={save}>{t('table.save')}</button>
        <button type="button" className="tb-go tb-soft" onClick={() => setMore(more + 1)}>{t('table.themes.more')}</button>
        {onDrop && <button type="button" className="tb-go tb-soft" onClick={onDrop}>{t('table.delete')}</button>}
      </div>
    </Sheet>
  );
}
