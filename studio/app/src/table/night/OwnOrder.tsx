// The order of a person's own scenes on the board and a private note for each: kept next to the track, never in its
// code, and never in a link.
import { NOTE_MAX, type NightScene } from '@shawarma/shared';
import { t } from '../../i18n';
import type { TableView } from '../doc';
import { Sheet } from '../Sheet';
import { noteRows } from './notes';

export function OwnOrder({ view, onChange, onClose }: { view: TableView; onChange(rows: NightScene[]): void; onClose(): void }) {
  const rows: NightScene[] = view.scenes.map((s, i) => ({ id: `s${i}`, src: { own: s.name }, ...(s.note ? { note: s.note } : {}) }));
  const move = (i: number, by: number) => { const r = [...rows]; const [x] = r.splice(i, 1); r.splice(i + by, 0, x); onChange(r); };
  return (
    <Sheet title={t('table.order')} onClose={onClose} own>
      <p>{t('table.nights.private')}</p>
      <ol className="tb-order">{view.scenes.map((s, i) => (
        <li key={s.id}>
          <div className="tb-order-top"><strong>{s.name}</strong><span className="tb-order-tools">
            {([-1, 1] as const).map((by) => <button key={by} type="button" aria-label={t(by < 0 ? 'table.nights.up' : 'table.nights.down', { name: s.name })} disabled={by < 0 ? i === 0 : i === rows.length - 1} onClick={() => move(i, by)}><svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d={by < 0 ? 'M6 14l6-6 6 6' : 'M6 10l6 6 6-6'} /></svg></button>)}
          </span></div>
          <textarea rows={noteRows(s.note)} defaultValue={s.note ?? ''} maxLength={NOTE_MAX} placeholder={t('table.nights.note')} aria-label={t('table.nights.noteFor', { name: s.name })} onBlur={(e) => { if (e.target.value !== (s.note ?? '')) onChange(rows.map((r, j) => (j === i ? { ...r, note: e.target.value } : r))); }} />
        </li>))}</ol>
      <div className="tb-row"><button type="button" className="tb-go" onClick={onClose}>{t('table.done')}</button></div>
    </Sheet>
  );
}
