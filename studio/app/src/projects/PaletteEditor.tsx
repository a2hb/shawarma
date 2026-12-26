// An album's sounds: describe the album once, Shawarma fills a role per part (kit, percussion, bass, lead…),
// then each role is a row: ▶ to hear the pick in the album's groove, ‹ › for its alternatives, Keep to lock
// it, a few words to ask again ("drier"), and a kit opens into its pieces so one piece can be swapped.
import { useState } from 'react';
import type { PaletteRole, SongGroup } from '@shawarma/shared';
import { addPaletteRole, paletteRoleAgain, savePalette, suggestPalette } from '../api';
import { auditionCode, kitPieces, pieceChoices } from './audition';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

export interface PaletteEditorProps {
  group: SongGroup;
  onSaved(groups: SongGroup[]): void;
  play(code: string): void;
  stop(): void;
}

type Busy = null | 'suggest' | 'add' | `again:${string}` | 'save';

export function PaletteEditor(props: PaletteEditorProps) {
  const g = props.group;
  const roles = g.palette?.roles ?? [];
  const [description, setDescription] = useState(g.palette?.description || g.memory || '');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);   // `${roleId}:${option}` or `${roleId}:piece`
  const [open, setOpen] = useState<string | null>(null);         // the kit role showing its pieces
  const [steer, setSteer] = useState<{ id: string; text: string } | null>(null);
  const [newRole, setNewRole] = useState('');

  const run = async (b: Busy, fn: () => Promise<SongGroup[]>) => {
    setBusy(b); setError(null);
    try { props.onSaved(await fn()); } catch (e) { setError(appErrorText(e)); } finally { setBusy(null); }
  };
  const edits = (change: (r: PaletteRole) => Partial<PaletteRole> | null) =>
    roles.flatMap((r) => { const c = change(r); return c === null ? [] : [{ id: r.id, chosen: r.chosen, kept: r.kept, swaps: r.swaps, ...c }]; });
  const save = (change: (r: PaletteRole) => Partial<PaletteRole> | null) => run('save', () => savePalette(g.id, edits(change)));
  const listen = (key: string, code: string | null) => {
    if (!code) return;
    if (playing === key) { props.stop(); setPlaying(null); return; }
    setPlaying(key);
    props.play(code);
  };
  const cycle = (r: PaletteRole, step: number) => {
    const chosen = (r.chosen + step + r.options.length) % r.options.length;
    void save((x) => (x.id === r.id ? { chosen, swaps: undefined } : {}));
    if (playing?.startsWith(`${r.id}:`)) listen(`${r.id}:${chosen}`, auditionCode(roles, { ...r, chosen, swaps: undefined }, chosen));
  };
  const swapPiece = (r: PaletteRole, piece: string) => {
    const now = kitPieces(r)[piece];
    const choices = pieceChoices(r, piece);
    const next = choices[(choices.indexOf(now) + 1) % choices.length];
    const swaps = { ...(r.swaps ?? {}), [piece]: next };
    void save((x) => (x.id === r.id ? { swaps } : {}));
    listen(`${r.id}:piece`, `setcpm(30)\ns(${JSON.stringify(`${next} ~ ${next} ~`)})`);
  };

  return (
    <div className="palette">
      <label className="field">
        <span>{t('studio.palette.describe')}</span>
        <textarea rows={2} value={description} maxLength={2000} placeholder={t('studio.palette.describePlaceholder')}
          onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="row">
        <button className="btn btn-primary" disabled={!description.trim() || busy !== null} aria-busy={busy === 'suggest'}
          onClick={() => void run('suggest', () => suggestPalette(g.id, description.trim()))}>
          {busy === 'suggest' ? t('studio.palette.choosing') : roles.length ? t('studio.palette.suggestAgain') : t('studio.palette.suggest')}
        </button>
        {roles.some((r) => r.kept) && roles.length > 0 && <span className="muted">{t('studio.palette.keptStay')}</span>}
      </div>
      {error && <p role="alert" className="err-text">{error}</p>}

      {roles.length > 0 && (
        <ul className="palette-roles" aria-label={t('studio.palette.byRole')}>
          {roles.map((r) => {
            const pick = r.options[r.chosen];
            const key = `${r.id}:${r.chosen}`;
            const pieces = r.kind === 'kit' ? kitPieces(r) : null;
            return (
              <li key={r.id} className={`palette-role${r.kept ? ' kept' : ''}`}>
                <div className="palette-row">
                  <span className="palette-name">{r.name}</span>
                  <button className={`palette-pick${playing === key ? ' on' : ''}`} aria-label={t(playing === key ? 'studio.palette.stopNamed' : 'studio.palette.playNamed', { name: pick?.label ?? r.name })}
                    onClick={() => listen(key, auditionCode(roles, r, r.chosen))}>
                    {playing === key
                      ? <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1" fill="currentColor" /></svg>
                      : <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2.2v7.6L10 6z" fill="currentColor" /></svg>}
                    <span>{pick?.label ?? t('studio.palette.nothingFits')}</span>
                  </button>
                  <div className="palette-cycle" role="group" aria-label={t('studio.palette.alternatives', { name: r.name })}>
                    <button aria-label={t('studio.palette.previous', { name: r.name })} disabled={r.options.length < 2 || busy !== null} onClick={() => cycle(r, -1)}>‹</button>
                    <span>{t('studio.palette.nOf', { n: r.chosen + 1, total: r.options.length })}</span>
                    <button aria-label={t('studio.palette.next', { name: r.name })} disabled={r.options.length < 2 || busy !== null} onClick={() => cycle(r, 1)}>›</button>
                  </div>
                  <button className={`btn ${r.kept ? 'btn-primary' : 'btn-outline'} palette-keep`} aria-pressed={r.kept} disabled={busy !== null}
                    onClick={() => void save((x) => (x.id === r.id ? { kept: !r.kept } : {}))}>{r.kept ? t('studio.palette.kept') : t('studio.palette.keep')}</button>
                  <button className="btn btn-ghost btn-icon palette-more" aria-label={t('studio.palette.moreFor', { name: r.name })} aria-expanded={open === r.id || steer?.id === r.id}
                    onClick={() => { setOpen(open === r.id ? null : r.id); setSteer(steer?.id === r.id ? null : { id: r.id, text: '' }); }}>
                    <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </div>
                {open === r.id && (
                  <div className="palette-detail">
                    {pieces && (
                      <div className="palette-pieces" role="group" aria-label={t('studio.palette.pieces', { name: r.name })}>
                        {Object.entries(pieces).map(([piece, name]) => (
                          <button key={piece} className={`palette-piece${r.swaps?.[piece] ? ' swapped' : ''}`} disabled={pieceChoices(r, piece).length < 2 || busy !== null}
                            title={pieceChoices(r, piece).length < 2 ? name : t('studio.palette.tapAnother', { name })} onClick={() => swapPiece(r, piece)}>
                            <strong>{piece}</strong><span>{name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <form className="palette-steer" onSubmit={(e) => { e.preventDefault(); void run(`again:${r.id}`, () => paletteRoleAgain(g.id, r.id, steer?.text.trim() || undefined)); }}>
                      <input type="text" aria-label={t('studio.palette.askAgainFor', { name: r.name })} placeholder={t('studio.palette.otherSounds', { name: r.name.toLowerCase() })} maxLength={300}
                        value={steer?.id === r.id ? steer.text : ''} onChange={(e) => setSteer({ id: r.id, text: e.target.value })} />
                      <button className="btn btn-outline" disabled={busy !== null} aria-busy={busy === `again:${r.id}`}>{busy === `again:${r.id}` ? t('studio.palette.looking') : t('studio.palette.askAgain')}</button>
                      <button type="button" className="btn btn-ghost danger" disabled={busy !== null} onClick={() => void save((x) => (x.id === r.id ? null : {}))}>{t('studio.palette.removeRole')}</button>
                    </form>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {roles.length > 0 && (
        <form className="palette-add" onSubmit={(e) => { e.preventDefault(); const n = newRole.trim(); if (n) void run('add', () => addPaletteRole(g.id, n)).then(() => setNewRole('')); }}>
          <input type="text" aria-label={t('studio.palette.addRole')} placeholder={t('studio.palette.addRolePlaceholder')} maxLength={40} value={newRole} onChange={(e) => setNewRole(e.target.value)} />
          <button className="btn btn-outline" disabled={!newRole.trim() || busy !== null} aria-busy={busy === 'add'}>{busy === 'add' ? t('studio.palette.adding') : t('studio.palette.add')}</button>
        </form>
      )}
    </div>
  );
}
