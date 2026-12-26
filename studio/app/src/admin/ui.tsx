// The dashboard's building blocks, the same on every page: one title and one short line, stat cards first, a panel
// with one table or chart, short column names with a tooltip, row buttons, tabs, and "How this works" at the foot.
import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';

export type OnError = (e: unknown, set: (m: string) => void) => void;
export type LinkTo = (props: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => ReactNode;

/** Loads once (or when `deps` change): the answer, an error line, and a setter for an answer a change sends back. */
export function useLoad<T>(load: () => Promise<T>, onError: OnError, deps: unknown[] = []): [T | null, string | null, (v: T) => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    load().then((r) => { if (live) setData(r); }, (e) => { if (live) onError(e, setError); });
    return () => { live = false; };
  }, deps);   // eslint-disable-line react-hooks/exhaustive-deps
  return [data, error, setData];
}

export function PageHead(props: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="adm-head">
      <div>
        <h1>{props.title}</h1>
        <p className="adm-sub">{props.sub}</p>
      </div>
      {props.children && <div className="adm-head-actions">{props.children}</div>}
    </div>
  );
}

export function Stats({ children }: { children: ReactNode }) {
  return <div className="adm-stats">{children}</div>;
}

/** A stat card: a label, the number, one line under it. `tip`: what the number counts, on hover. */
export function Stat(props: { label: string; value: ReactNode; note?: ReactNode; tip?: string; testId?: string; tone?: 'goal' }) {
  return (
    <div className={`adm-stat${props.tone ? ` is-${props.tone}` : ''}`} title={props.tip} data-testid={props.testId}>
      <span className="adm-stat-label">{props.label}</span>
      <strong className="adm-stat-value">{props.value}</strong>
      {props.note !== undefined && <span className="adm-stat-note">{props.note}</span>}
    </div>
  );
}

/** A white panel with a head line (a title and a quiet note on the right) and its one table or chart. */
export function Panel(props: { title?: ReactNode; meta?: ReactNode; children: ReactNode; className?: string; label?: string }) {
  return (
    <section className={`adm-panel${props.className ? ` ${props.className}` : ''}`} aria-label={props.label}>
      {(props.title || props.meta) && <div className="adm-panel-head"><h2>{props.title}</h2>{props.meta && <span>{props.meta}</span>}</div>}
      {props.children}
    </section>
  );
}

export type Tone = 'ok' | 'warn' | 'err' | 'info' | 'muted';
export function Pill({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return <span className={`adm-pill is-${tone}`} title={title}>{children}</span>;
}

/** A column head: a short name, and the longer meaning on hover. */
export function Th({ children, tip, num }: { children: ReactNode; tip?: string; num?: boolean }) {
  return <th title={tip} className={num ? 'num' : undefined}>{children}{tip && <span className="adm-tip" aria-hidden="true">?</span>}</th>;
}

export interface TabDef<K extends string> { key: K; label: string; count?: number }
export function Tabs<K extends string>(props: { tabs: readonly TabDef<NoInfer<K>>[]; value: K; onChange(k: NoInfer<K>): void; label: string }) {
  return (
    <div className="adm-tabs" role="tablist" aria-label={props.label}>
      {props.tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={props.value === t.key} className={props.value === t.key ? 'on' : undefined} onClick={() => props.onChange(t.key)}>
          {t.label}{t.count !== undefined && <span className="adm-tab-n"> · {t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** The rules and limits behind a page, folded at its foot. */
export function How({ children, label = 'How this works' }: { children: ReactNode; label?: string }) {
  return (
    <details className="adm-how">
      <summary>{label}</summary>
      <div className="adm-how-body">{children}</div>
    </details>
  );
}

export function ErrorLine({ error }: { error: string | null }) {
  return error ? <p role="alert" className="err-text">{error}</p> : null;
}

/** A table's empty row. */
export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return <tr><td colSpan={cols} className="adm-empty">{children}</td></tr>;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "12 Nov" (UTC). */
export const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '–');
/** "today", "2 days", "3 weeks" since a time. */
export function since(iso: string | null, now = new Date()): string {
  if (!iso) return '–';
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 864e5);
  if (days < 1) return 'today';
  if (days < 14) return plural(days, 'day', 'days');
  return plural(Math.floor(days / 7), 'week', 'weeks');
}
/** Whole dollars from ten up ("$84"), cents below ("$3.31"). */
export const dollars = (n: number) => (n >= 10 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`);
/** "12 Nov, 21:14" in the admin's own time zone. */
export const dateTimeShort = (iso: string | null) => {
  if (!iso) return '–';
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
