// Game nights: the list with its folders, one night to edit, and the page where notes become scenes. Everything here
// is the game master's alone, and `own` keeps it out of the site's visit recordings: a shared board (ShareSheet.tsx)
// carries the scenes and the themes, never the notes.
import { useState } from 'react';
import { AMBIENCE_IDS, EFFECT_IDS, NIGHT_SCENES_MAX, NOTE_MAX, SCENE_FX_MAX, type AmbienceName, type EffectName, type Night, type NightScene } from '@shawarma/shared';
import { href, lang, t, type MessageKey } from '../../i18n';
import { track } from '../../seo/track';
import { readyName, readyView } from '../doc';
import { Glyph } from '../Glyph';
import { READY_IDS } from '../ready';
import { Sheet } from '../Sheet';
import { cuesFor, noteRows, scenesInNotes } from './notes';
import { useShares, useSharing } from './share';
import { copyOf, dropNight, newNight, readyScene, saveNight, useNights } from './store';

/** All ready scenes to choose from, by table. */
function SceneSelect({ value, onChange, label, taken = [] }: { value: string; onChange(id: string): void; label: string; taken?: readonly string[] }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value="">{label}</option>}
      {READY_IDS.map((r) => <optgroup key={r} label={readyName(r)}>{readyView(r).scenes.map((s) => <option key={s.id} value={s.id} disabled={s.id !== value && taken.includes(s.id)}>{s.name}</option>)}</optgroup>)}
    </select>
  );
}
const today = () => new Intl.DateTimeFormat(lang() === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short' }).format(new Date());
const count = (n: Night) => n.scenes.filter((s) => 'ready' in s.src).length;

export function NightsSheet({ onOpen, onEdit, onNotes, onShare, onClose }: { onOpen(id: string): void; onEdit(id: string): void; onNotes(): void; onShare(id: string): void; onClose(): void }) {
  const all = useNights().nights.filter((n) => !n.id.startsWith('t-'));
  const sharing = useSharing(), shares = useShares();
  const [going, setGoing] = useState('');
  const folders = [...new Set(all.map((n) => n.folder ?? ''))].sort((a, b) => Number(a === '') - Number(b === '') || a.localeCompare(b));
  const make = () => {
    const n = newNight(t('table.night.named', { day: today() }), ['tavern/tavern', 'wilderness/path', 'dungeon/fight', 'dungeon/boss', 'wilderness/camp'].map((ready) => ({ src: { ready }, ...cuesFor(ready) })));
    track('table-night');
    onEdit(n.id);
  };
  return (
    <Sheet title={t('table.nights')} onClose={onClose} own>
      <p>{t('table.nights.why')}</p>
      <div className="tb-row"><button type="button" className="tb-go" onClick={onNotes}>{t('table.notes')}</button><button type="button" className="tb-go tb-soft" onClick={make}>{t('table.nights.new')}</button></div>
      {folders.map((f) => <section key={f} className="tb-folder" aria-label={f || t('table.nights')}>{(f || folders.length > 1) && <h3>{f || t('table.nights.noFolder')}</h3>}
        <ul>{all.filter((n) => (n.folder ?? '') === f).map((n) => (
          <li key={n.id}>
            <button type="button" className="tb-night" onClick={() => onOpen(n.id)}><strong>{n.name || t('table.nights.unnamed')}</strong><small>{t('table.nights.count', { count: count(n) })}</small></button>
            <div className="tb-row">
              <button type="button" className="tb-quiet" onClick={() => onEdit(n.id)}>{t('table.edit')}</button>
              <button type="button" className="tb-quiet" onClick={() => onEdit(copyOf(n, t('table.night.named', { day: today() })).id)}>{t('table.nights.copy')}</button>
              {(sharing || shares[n.id]) && <button type="button" className="tb-quiet" onClick={() => onShare(n.id)}>{t(shares[n.id] ? 'table.board.shared' : 'table.board.share')}</button>}
              <button type="button" className="tb-quiet" onClick={() => { if (going === n.id) dropNight(n.id); else setGoing(n.id); }}>{going === n.id ? t('table.deleteSure') : t('table.delete')}</button>
            </div>
          </li>))}</ul></section>)}
    </Sheet>
  );
}

const Arrow = ({ up }: { up: boolean }) => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d={up ? 'M6 14l6-6 6 6' : 'M6 10l6 6 6-6'} /></svg>;
const Cross = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg>;

/** What is heard around a scene and which effects are at hand while it plays: there from the start, changed only by who wants to. */
function SceneSounds({ s, onChange }: { s: NightScene; onChange(x: Partial<NightScene>): void }) {
  const base = 'ready' in s.src ? readyScene(s.src.ready)?.amb ?? {} : {};
  const amb = s.amb ?? base, fx = s.fx ?? [];
  const flipAmb = (a: AmbienceName) => { const { [a]: was, ...rest } = amb; onChange({ amb: was ? rest : { ...rest, [a]: base[a] ?? 0.5 } }); };
  const flipFx = (f: EffectName) => onChange({ fx: fx.includes(f) ? fx.filter((x) => x !== f) : [...fx, f] });
  const name = (k: 'amb' | 'fx', x: string) => t(`table.${k}.${x}` as MessageKey);
  const now = [...AMBIENCE_IDS.filter((a) => amb[a]).map((a) => name('amb', a)), ...fx.map((f) => name('fx', f))];
  return (
    <details className="tb-sounds">
      <summary><b>{t('table.nights.sounds')}</b> <span>{now.length ? now.join(t('table.nights.comma')) : t('table.nights.soundsNone')}</span></summary>
      <div className="tb-chips" role="group" aria-label={t('table.ambience')}>{AMBIENCE_IDS.map((a) => <button key={a} type="button" aria-pressed={Boolean(amb[a])} onClick={() => flipAmb(a)}><Glyph id={a} />{name('amb', a)}</button>)}</div>
      <p>{t('table.nights.fxMax', { max: SCENE_FX_MAX })}</p>
      <div className="tb-chips" role="group" aria-label={t('table.effects')}>{EFFECT_IDS.map((f) => <button key={f} type="button" aria-pressed={fx.includes(f)} disabled={!fx.includes(f) && fx.length >= SCENE_FX_MAX} onClick={() => flipFx(f)}><Glyph id={f} />{name('fx', f)}</button>)}</div>
    </details>
  );
}

/** One night: its name, its folder, the scenes in order with a private note each. Kept as it is typed. */
export function NightEditor({ night, guesses = [], onDone }: { night: Night; /** Scenes the notes did not name: to look at. */ guesses?: readonly string[]; onDone(): void }) {
  const folders = [...new Set(useNights().nights.flatMap((n) => (n.folder ? [n.folder] : [])))];
  const [looked, setLooked] = useState<readonly string[]>([]);
  const unsure = guesses.filter((x) => !looked.includes(x));
  const set = (x: Partial<Night>) => saveNight({ ...night, ...x });
  const scene = (i: number, x: Partial<NightScene>) => set({ scenes: night.scenes.map((s, j) => (j === i ? { ...s, ...x } : s)) });
  const move = (i: number, by: number) => { const s = [...night.scenes]; const [x] = s.splice(i, 1); s.splice(i + by, 0, x); set({ scenes: s }); };
  const taken = night.scenes.flatMap((s) => ('ready' in s.src ? [s.src.ready] : []));
  // other music: the ambience and effects that fit it, from the same words
  const music = (i: number, id: string) => { const { amb: _, ...s } = night.scenes[i]; setLooked([...looked, s.id]); set({ scenes: night.scenes.map((o, j) => (j === i ? { ...s, src: { ready: id }, ...cuesFor(id, `${s.name ?? ''} ${s.note ?? ''}`) } : o)) }); };
  const names = night.scenes.flatMap((s) => { const n = s.name || ('ready' in s.src ? readyScene(s.src.ready)?.name : ''); return n ? [n] : []; });
  const ask = href(`/#ask=${encodeURIComponent(t('table.notes.ask', { scenes: names.slice(0, 8).join(t('table.nights.comma')) }))}`);
  const add = (id: string) => { if (id) set({ scenes: [...night.scenes, { id: `a${Date.now().toString(36)}`, src: { ready: id }, ...cuesFor(id) }] }); };
  return (
    <Sheet title={t('table.nights.edit')} onClose={onDone} own>
      <div className="tb-two">
        <label className="tb-field">{t('table.nights.name')}<input value={night.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="tb-field">{t('table.nights.folder')}<input value={night.folder ?? ''} maxLength={40} list="tb-folders" placeholder={t('table.nights.folderExample')} onChange={(e) => set({ folder: e.target.value })} /></label>
        <datalist id="tb-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
      </div>
      <ol className="tb-order">{night.scenes.map((s, i) => { const r = 'ready' in s.src ? readyScene(s.src.ready) : undefined; if (!r) return null; const name = s.name || r.name; return (
        <li key={s.id} className={unsure.includes(s.id) ? 'guess' : undefined}>
          <div className="tb-order-top">
            <input value={s.name ?? ''} placeholder={r.name} maxLength={60} aria-label={t('table.nights.sceneName', { n: i + 1 })} onChange={(e) => scene(i, { name: e.target.value })} />
            <SceneSelect value={r.id} taken={taken} label={t('table.nights.music', { name })} onChange={(id) => music(i, id)} />
            <span className="tb-order-tools">
              <button type="button" aria-label={t('table.nights.up', { name })} disabled={i === 0} onClick={() => move(i, -1)}><Arrow up /></button>
              <button type="button" aria-label={t('table.nights.down', { name })} disabled={i === night.scenes.length - 1} onClick={() => move(i, 1)}><Arrow up={false} /></button>
              <button type="button" aria-label={t('table.nights.remove', { name })} onClick={() => set({ scenes: night.scenes.filter((_, j) => j !== i) })}><Cross /></button>
            </span>
          </div>
          {unsure.includes(s.id) && <small>{t('table.notes.guess')}</small>}
          <textarea rows={noteRows(s.note)} value={s.note ?? ''} maxLength={NOTE_MAX} placeholder={t('table.nights.note')} aria-label={t('table.nights.noteFor', { name })} onChange={(e) => scene(i, { note: e.target.value })} />
          <SceneSounds s={s} onChange={(x) => scene(i, x)} />
        </li>); })}</ol>
      {night.scenes.length < NIGHT_SCENES_MAX && <label className="tb-field tb-add"><SceneSelect value="" taken={taken} label={t('table.nights.add')} onChange={add} /></label>}
      <p>{t('table.nights.private')}</p>
      <div className="tb-row"><button type="button" className="tb-go" onClick={onDone}>{t('table.done')}</button></div>
      {names.length > 1 && <p className="tb-small">{t('table.notes.ai')} <a href={ask}>{t('table.notes.aiGo')}</a></p>}
    </Sheet>
  );
}

/** Notes become a board: paste, and it is on the table. Read here, by rules (notes.ts): nothing is sent, nothing is spent. */
export function NotesSheet({ onMade, onClose }: { onMade(id: string, guesses: string[]): void; onClose(): void }) {
  const [text, setText] = useState('');
  const [nothing, setNothing] = useState(false);
  const make = () => {
    const found = scenesInNotes(text);
    track('table-notes', { scenes: String(found.length) });
    if (!found.length) { setNothing(true); return; }
    const n = newNight(t('table.night.named', { day: today() }), found.map((f) => ({ src: { ready: f.ready }, fx: f.fx, ...(f.amb ? { amb: f.amb } : {}), ...(f.name ? { name: f.name } : {}), ...(f.note ? { note: f.note } : {}) })));
    track('table-night');
    onMade(n.id, n.scenes.filter((_, i) => found[i].guess).map((x) => x.id));
  };
  return (
    <Sheet title={t('table.notes')} onClose={onClose} own>
      <p>{t('table.notes.why')}</p>
      <label className="tb-field">{t('table.notes.paste')}<textarea className="tb-long" value={text} maxLength={20000} placeholder={t('table.notes.example')} onChange={(e) => { setText(e.target.value); setNothing(false); }} /></label>
      {nothing && <p role="alert" className="tb-err">{t('table.notes.nothing')}</p>}
      <div className="tb-row"><button type="button" className="tb-go" disabled={!text.trim()} onClick={make}>{t('table.notes.make')}</button></div>
      <p className="tb-small">{t('table.notes.kept')}</p>
    </Sheet>
  );
}
