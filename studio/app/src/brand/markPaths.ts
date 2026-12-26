// The Shawarma mark's one drawing, in a 64 x 64 box: three slices on a skewer, wide at the top. The site draws it from
// here (Mark.tsx, chat/Working.tsx) and scripts/brand-assets.mjs writes every icon file from here, so they cannot differ.
// Each slice's corners are rounded by a line of its own colour (SLICE_LINE).

/** Top, middle, bottom. */
export const SLICES = [
  'M10.3 13.8Q32 19.34 53.7 13.8L49.93 21.6Q32 26.18 14.07 21.6Z',
  'M15.16 28.5Q32 32.8 48.84 28.5L45.06 36.3Q32 39.64 18.94 36.3Z',
  'M20.03 43.2Q32 46.26 43.97 43.2L40.2 51Q32 53.09 23.8 51Z',
] as const;
export const SLICE_LINE = 3.6;
/** The skewer's two ends: over the top slice and under the bottom one. */
export const SKEWER = 'M32 4.5V15M32 52.8V59.3';
export const SKEWER_LINE = 5;
