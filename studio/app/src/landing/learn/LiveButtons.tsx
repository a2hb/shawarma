// Edit and "add this" beside the code of the three guides with a live editor (liveCode.ts). Prerendered, so nothing moves
// when the page's script arrives; their words are attributes (drawn by live.css), so the page's text stays as it was.
import { createContext, useContext } from 'react';
import { t } from '../../i18n';
import { useSite } from '../site';

/** The guides whose examples can be edited on the page. */
export const LIVE_GUIDES: ReadonlySet<string> = new Set(['/learn/cheat-sheet', '/learn/tutorial', '/learn/drum-patterns']);
/** Set by LearnPage for those guides: Code blocks are on many other pages too. */
export const LiveGuide = createContext(false);
export const useLive = () => { const on = useContext(LiveGuide); return !useSite().comingSoon && on; };

const Pencil = () => <svg className="ld-live-icon ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 10l.5-2.3 5.6-5.6 1.8 1.8-5.6 5.6zM7 3.2L8.8 5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>;
const Plus = () => <svg className="ld-live-icon ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2 6h8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;

/** A cheat sheet row's Edit: `code` is its whole example. */
export function EditRow({ code }: { code: string }) {
  if (!useLive()) return null;
  return <button type="button" className="ld-listen ld-listen-icon-only ld-live-btn" data-live-edit="" data-live-code={code} aria-label={t('learn.live.editName', { name: code.replace(/\s*\n\s*/g, ' ') })}><Pencil /></button>;
}

/** Whether a row's code is a call that goes at the end of any track (".room(.5)"): not "...", not what shapes a signal. */
export const canAdd = (group: string, code: string) => code.startsWith('.') && !code.includes('...') && group !== 'signals';

/** A dot row's "add this": `call` goes at the end of the code in the editor; `run` opens when there is none. */
export function AddCall({ call, run }: { call: string; run: string }) {
  if (!useLive()) return null;
  return <button type="button" className="ld-listen ld-listen-icon-only ld-live-btn ld-live-add" data-live-add={call} data-live-code={run} aria-label={t('learn.live.addName', { name: call })}><Plus /></button>;
}

/** Edit under a code block: its code is the block's own text. */
export function EditBlock() {
  if (!useLive()) return null;
  return <button type="button" className="ld-listen ld-live-btn ld-live-word" data-live-edit="" data-label={t('learn.live.edit')} aria-label={t('learn.live.editThis')}><Pencil /></button>;
}
