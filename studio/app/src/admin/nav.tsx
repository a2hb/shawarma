// The admin view's own links: a real href, followed with pushState (AdminPage provides `Go`); and the Users page's chips.
import { createContext, useContext, type AnchorHTMLAttributes, type MouseEvent } from 'react';

/** Moves within the admin view: a new history entry (or the current one replaced), no page load. */
export const Go = createContext<(to: string, replace?: boolean) => void>(() => {});

/** A link inside the admin view: a real href (open in a new tab works), followed without a page load. */
export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const go = useContext(Go);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={onClick} {...rest} />;
}

/** One group of filter chips: one choice (or "all"), each chip with the count it would give. */
export function ChipGroup(props: {
  label: string; chips: readonly (readonly [string, string])[]; value: string | null; counts: Record<string, number> | undefined;
  href: (value: string | null) => string; allLabel?: string;
}) {
  const chip = (value: string | null, label: string) => {
    const on = props.value === value;
    const n = props.counts?.[value ?? 'all'];
    return (
      <Link key={value ?? ''} to={props.href(value)} className={`admin-chip${on ? ' on' : ''}`} aria-current={on ? 'true' : undefined}>
        {label}{n !== undefined && <span className="admin-chip-n">{n}</span>}
      </Link>
    );
  };
  return (
    <div className="admin-chips" role="group" aria-label={props.label}>
      <span className="admin-chips-label">{props.label}</span>
      {chip(null, props.allLabel ?? 'All')}
      {props.chips.map(([v, l]) => chip(v, l))}
    </div>
  );
}
