import { useEffect, useRef } from 'react';
import { fixRequest, leadOf, MAQAM_CLASH_SHARE, maqamOf, nextArabicIdeas, pitchName, quarterTones, rhythmOf, type ArabicCard, type ArabicPicks } from '@shawarma/shared';
import { lang, t } from '../i18n';
import { track } from '../seo/track';
import './arabic.css';

/** The check as one line in the page's language ("Every note is inside the maqam."), or null with nothing to say. */
export function checkLine(card: ArabicCard): { text: string; outside: boolean } | null {
  const c = card.check;
  if (!c || c.notes === 0) return null;
  if (c.outside.length) {
    const ar = lang() === 'ar';
    const notes = c.outside.map((pc) => pitchName(pc, ar ? 'ar' : 'en')).join(ar ? '، ' : ', ');
    return { text: t('studio.arabic.outside', { count: c.outside.length, notes }), outside: true };
  }
  // every note inside, but notes that sound together clash (a minor pad under a quarter-tone ney): fixable too
  if ((c.clash ?? 0) >= MAQAM_CLASH_SHARE) return { text: t('studio.arabic.clash', { pct: Math.round(c.clash! * 100) }), outside: true };
  return { text: c.complete ? t('studio.arabic.inside') : t('studio.arabic.partial', { count: c.notes }), outside: false };
}

/**
 * Under a reply made in Arabic mode: what the track used (the maqam, the rhythm and the lead when the code really
 * has them, and its quarter tones), the server's check of the notes (from the code, not the model's words) with "Fix
 * them" when some are outside, and the next ideas, Arabic ones from fixed lists. A tap sends a normal change with
 * the picks, so the next reply is checked too. `latest`: the newest card, the only one with taps.
 */
export function ArabicReply(props: { card: ArabicCard; latest: boolean; disabled?: boolean; fresh?: boolean; onSend(text: string, picks: ArabicPicks): void }) {
  const { card, latest, disabled } = props;
  const ar = lang() === 'ar';
  const name = (x: { en: string; ar: string } | undefined) => (x ? (ar ? x.ar : x.en) : '');
  const m = maqamOf(card.picks.maqam), r = rhythmOf(card.picks.rhythm), l = leadOf(card.picks.lead);
  const line = checkLine(card);
  // counted once, when the card arrives (not when a stored chat is read again)
  const counted = useRef(false);
  useEffect(() => {
    if (!props.fresh || counted.current || !card.check) return;
    counted.current = true;
    track('arabic-check', { result: card.check.outside.length ? 'outside' : (card.check.clash ?? 0) >= MAQAM_CLASH_SHARE ? 'clash' : card.check.complete ? 'inside' : 'partial', outside: String(card.check.outside.length) });
  }, [props.fresh, card.check]);
  const qt = m ? quarterTones(m).length : 0;
  const used = [
    m && t('studio.arabic.usedMaqam', { name: name(m) }),
    r && card.used?.rhythm !== false && t('studio.arabic.usedRhythm', { name: name(r), beats: t('studio.arabic.beats', { count: r.beats }) }),
    l && card.used?.lead !== false && t('studio.arabic.usedLead', { name: ar ? l.ar : l.en.toLowerCase() }),
    qt > 0 && t('studio.arabic.quarterCount', { count: qt }),
  ].filter((x): x is string => Boolean(x));
  const ideas = nextArabicIdeas(card.picks).map((i) => {
    const text = i.kind === 'maqam' ? t('studio.arabic.ideaMaqam', { name: name(maqamOf(i.id)) })
      : i.kind === 'rhythm' ? t('studio.arabic.ideaRhythm', { name: name(rhythmOf(i.id)) })
        : t('studio.arabic.ideaLead', { name: name(leadOf(i.id)) });
    return { ...i, text };
  });
  return (
    <div className="msg ai arabic-reply" data-arabic="">
      {used.length > 0 && (
        <ul className="arabic-used" aria-label={t('studio.arabic.used')}>
          {used.map((u) => <li key={u}>{u}</li>)}
        </ul>
      )}
      {line && (
        <p className={`arabic-check${line.outside ? ' out' : ''}`} data-check={line.outside ? 'outside' : 'inside'}>
          <span>{line.text}</span>
          {line.outside && latest && (
            <button type="button" className="btn btn-outline arabic-fix" disabled={disabled} onClick={() => props.onSend(fixRequest(card, ar ? 'ar' : 'en'), card.picks)}>{t('studio.arabic.fix')}</button>
          )}
        </p>
      )}
      {latest && (
        <div className="idea-chips arabic-ideas" role="group" aria-label={t('studio.arabic.ideas')}>
          {ideas.map((i) => (
            <button key={i.kind} type="button" className="idea-chip" disabled={disabled} onClick={() => props.onSend(i.text, i.picks)}>{i.text}</button>
          ))}
        </div>
      )}
    </div>
  );
}
