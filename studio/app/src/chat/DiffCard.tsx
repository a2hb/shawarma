// One of Shawarma's changes in the chat: what it did, whether it was kept or undone, and its lines on request. A
// finished change is kept by itself; comparing and undoing happen in the one review bar (player/ChangeStrip.tsx), so
// the card has no actions of its own. It is shown against the editor buffer as it is now (shared/merge.ts): changes
// that touch lines you edited since asking are marked as conflicts and keep your text.
import { memo, useEffect, useMemo, useState } from 'react';
import { merge3, scopeLabel, sectionAt, type Decision, type Proposal } from '@shawarma/shared';
import type { CardStatus } from './chatModel';
import { hunkRows, type Row } from './hunkView';
import { ReportProblem } from '../feedback/ReportProblem';
import { t } from '../i18n';

export interface CardFailure {
  error?: string;
}

export interface DiffCardProps {
  proposal: Proposal;
  status: CardStatus;
  decision?: Decision;
  /** The editor buffer the proposal is rebased onto. */
  currentCode: string;
  /** The reply is being written into the editor right now. */
  writing: boolean;
  /** The changes are shown in the editor or the player: the card stays one line until opened. */
  compact?: boolean;
  /** Undecided and not kept by itself (found in the stored chat: made before this release, partial, or older than the last save). */
  stays?: boolean;
  /** Why it was not kept, or what undoing it left (ChatPanel). */
  failure?: CardFailure;
  /** What the card says under the change list instead of the plain "Kept." / "Undone." (the bar is up, or it was just undone). */
  note?: string;
}

/** The changed lines; the unchanged ones around them only when asked for (`context`). */
function Rows({ rows, context }: { rows: Row[]; context: boolean }) {
  return (
    <div className="hunk-rows" role="presentation">
      {rows.filter((r) => context || r.kind !== 'ctx').map((r, i) => (
        <div key={i} className={`hunk-row r-${r.kind}`}>
          <span className="hunk-n" aria-hidden="true">{r.n ?? ''}</span>
          <span className="hunk-sign" aria-hidden="true">{r.kind === 'del' ? '−' : r.kind === 'add' ? '+' : ''}</span>
          <code className="hunk-code">
            {r.kind === 'del' && <span className="visually-hidden">{t('chat.card.removed')}</span>}
            {r.kind === 'add' && <span className="visually-hidden">{t('chat.card.added')}</span>}
            {r.segs.length === 0 ? ' ' : r.segs.map((s, k) => (s.hl ? <mark key={k}>{s.text}</mark> : <span key={k}>{s.text}</span>))}
          </code>
        </div>
      ))}
    </div>
  );
}

/** The note under a card that is no longer open (a function: words are read while rendering). */
const statusText = (s: CardStatus): string | undefined =>
  s === 'superseded' ? t('chat.card.supersededNote') : s === 'rejected' ? t('chat.card.rejectedNote') : s === 'reverted' ? t('chat.card.revertedNote') : undefined;

/** Drawn again only when its own props change: the chat re-renders on each key in the change box. */
export const DiffCard = memo(function DiffCard(props: DiffCardProps) {
  const { proposal: p, status } = props;
  // an open proposal is shown against the buffer now; a decided or superseded one as it was proposed
  const live = status === 'pending' || status === 'live';
  const against = live ? props.currentCode : p.baseCode;
  const merge = useMemo(() => merge3(p.baseCode, p.code, against), [p.baseCode, p.code, against]);
  const [open, setOpen] = useState(!props.compact && status === 'live');
  const [context, setContext] = useState(false);
  useEffect(() => { if (status !== 'live') setOpen(false); }, [status]);

  const total = merge.hunks.length;
  const scope = p.selection ? scopeLabel(p.baseCode, p.selection) : null;
  const failure = props.failure;
  const accepted = props.decision?.status === 'accepted' ? props.decision : null;
  const note = props.note
    ?? (accepted ? (accepted.total && accepted.accepted !== undefined && accepted.accepted < accepted.total ? t('chat.card.acceptedSome', { accepted: accepted.accepted, total: accepted.total }) : t('chat.card.acceptedAll'))
      : props.writing ? t('chat.card.writing')
        : status === 'pending' ? (total === 0 ? t('chat.card.alreadyIn') : failure?.error ? undefined : props.stays ? t('chat.card.rejectedNote') : t('chat.card.keeping'))
          : statusText(status));

  return (
    <section className={`diffcard status-${status}${props.writing ? ' reviewing' : ''}`} aria-label={t('chat.card.aria')}>
      <header className="diffcard-head">
        <span className="diffcard-title">{status === 'live' ? t('chat.card.editing') : t('chat.card.label')}</span>
        {p.partial && <span className="pill warn" title={t('chat.card.partialTitle')}>{t('chat.card.partial')}</span>}
        {scope && <span className="pill" title={t('chat.card.scopeTitle')}>{scope}</span>}
        {status === 'superseded' && <span className="pill dim">{t('chat.card.superseded')}</span>}
        {status === 'accepted' && <span className="pill ok">{t('chat.card.accepted')}</span>}
        {status === 'rejected' && <span className="pill dim">{t('chat.card.rejected')}</span>}
        {status === 'reverted' && <span className="pill dim">{t('chat.card.reverted')}</span>}
        {(props.compact || status !== 'live') && (
          <button className="btn btn-outline diffcard-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? t('chat.card.hideChanges') : t('chat.card.showChanges')}</button>
        )}
      </header>
      {p.summary.length > 0 && (
        <ul className="diff-summary">{p.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
      )}
      {p.check && <div className="diff-check">{p.check}</div>}

      {open && status === 'live' && total === 0 && <p className="muted">{t('chat.card.noChangesYet')}</p>}
      {open && merge.hunks.map((h, i) => {
        const section = sectionAt(against, h.offset);
        const where = `${total > 1 ? t('chat.card.changeN', { n: i + 1 }) : t('chat.card.theChange')}${section ? ` · ${section}` : ''}`;
        const conflict = h.kind === 'conflict';
        return (
          <div key={h.id} className={`hunk${conflict ? ' conflict' : ''}`}>
            <div className="hunk-head" title={t('chat.card.fromLine', { line: String(h.line) })}>
              <span className="hunk-where">{where}</span>
              {conflict && <span className="pill err">{t('chat.card.conflict')}</span>}
            </div>
            <Rows rows={hunkRows(against, h)} context={context} />
          </div>
        );
      })}
      {open && total > 0 && (
        <button className="btn btn-ghost diff-context" aria-pressed={context} onClick={() => setContext((c) => !c)}>
          {context ? t('chat.card.hideContext') : t('chat.card.showContext')}
        </button>
      )}

      {failure?.error && <div className="diff-error" role="alert">{failure.error} <ReportProblem error={failure.error} /></div>}
      {note && <p className="diff-note">{note}</p>}
    </section>
  );
});
