// A track's orb (TrackOrb.tsx): a ring for each part, a break where the part rests, the same track always the same orb.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { trackPicture } from './parts';
import { orbRings, TrackOrb } from './TrackOrb';

const CODE = `const drums = s("bd*4")
const bass = note("c2").s("sawtooth")
arrange(
  [2, stack(bass)],
  [2, stack(drums, bass)]
)`;

test('a ring for each part; a part that rests in the first half has no dash there', () => {
  const picture = trackPicture(CODE);
  const rings = orbRings(picture);
  expect(rings).toHaveLength(picture.lanes.length);
  expect(rings.length).toBeGreaterThan(1);
  const dashes = rings.map((r) => r.d.split('M').length - 1);
  const whole = [4, 8];
  const half = picture.lanes.findIndex((l) => !l.plays[0]);
  expect(dashes[half]).toBe(whole[half] / 2);
  expect(dashes[1 - half]).toBe(whole[1 - half]);
});

test('the rings stay inside the drawing with any number of parts, and never more than six are drawn', () => {
  for (const n of [1, 2, 3, 6, 20]) {
    const rings = orbRings({ lanes: Array.from({ length: n }, () => ({ name: '', plays: [true], mark: null })), sections: [], total: 4 });
    expect(rings).toHaveLength(Math.min(6, n));
    for (const r of rings) { expect(r.r + r.width / 2).toBeLessThanOrEqual(96); expect(r.r - r.width / 2).toBeGreaterThan(40); expect(r.d).not.toMatch(/NaN/); }
  }
});

test('a track with no parts to read is one whole ring, never an empty disc', () => {
  expect(orbRings({ lanes: [], sections: [], total: 4 })).toHaveLength(1);
});

test('the hand is drawn only while the track plays; the Play button takes the middle', () => {
  const picture = trackPicture(CODE);
  expect(renderToStaticMarkup(<TrackOrb picture={picture} />)).toContain('t-orb-core');
  const on = renderToStaticMarkup(<TrackOrb picture={picture} now={0.25}><button>Play</button></TrackOrb>);
  expect(on).toContain('rotate(90.0 100 100)');
  expect(on).not.toContain('t-orb-core');
});
