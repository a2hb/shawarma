import type { CSSProperties } from 'react';

/** A section's name over its place in the time line: cut with "…" when its place is narrow, and not drawn when not even
 *  three letters would fit (player.css .section-name). The place itself keeps the whole name as its tooltip. */
export function SectionName({ name }: { name: string }) {
  return <span className="section-name" style={{ '--letters': [...name].length } as CSSProperties}>{name}</span>;
}
