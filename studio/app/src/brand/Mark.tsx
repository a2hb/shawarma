// The Shawarma mark: three slices on a skewer, in the brand's saffron, ember and turnip (tokens --mark-*). The skewer
// takes the text colour, so the mark sits on light and dark ground alike and needs no tile behind it.
import { SKEWER, SKEWER_LINE, SLICES, SLICE_LINE } from './markPaths';

const PAINT = ['var(--mark-top)', 'var(--mark-mid)', 'var(--mark-low)'];

/** `size` is the height; the box is cropped to the drawing. */
export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={Math.round(size * 0.8)} height={size} viewBox="8 2 48 60" aria-hidden="true" strokeLinejoin="round" strokeLinecap="round">
      <path d={SKEWER} fill="none" stroke="currentColor" strokeWidth={SKEWER_LINE} />
      {SLICES.map((d, i) => <path key={d} d={d} fill={PAINT[i]} stroke={PAINT[i]} strokeWidth={SLICE_LINE} />)}
    </svg>
  );
}
