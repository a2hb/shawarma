import { expect, test } from 'vitest';
import { asksForLow, setLowLevel } from './lowLevel';

test('a new track: a kick and a bass written too loud come down to the level our own tracks use; the rest stays', () => {
  const code = `setcpm(78/4)
stack(
  s("bd ~ sd ~, hh*8").bank("808").gain(.9),
  note("<a1 f1 c2 g1>").s("sine").lpf(300).gain(0.8),
  note("<d2 g2>").s("gm_acoustic_bass").clip(1).gain(.8),
  note("<[a3,c4,e4]>").s("piano").gain(.9),
  s("~ cp").gain(.9)
)`;
  expect(setLowLevel(code)).toBe(code.replace('hh*8").bank("808").gain(.9)', 'hh*8").bank("808").gain(.4)').replace('gain(0.8)', 'gain(.35)').replace('clip(1).gain(.8)', 'clip(1).gain(.42)'));
  expect(setLowLevel(setLowLevel(code))).toBe(setLowLevel(code));
});

test('nothing is touched where the level is already right, or is not one plain number', () => {
  for (const code of [
    's("bd*4").gain(.3)', 's("bd*4")', 's("bd*4").gain("[.9 .5]*2")', 's("bd*4").gain(.9).postgain(.4)', 's("bd*4").gain(.9).gain(.5)',
    'const g = .9\nnote("c2").s("sine").gain(g)', 'n("0 2").scale("C2:minor").gain(.9)', 's("bd*4".gain(', '',
  ]) expect(setLowLevel(code), code).toBe(code);
});

test('a person who asked for the low end gets it as the model wrote it', () => {
  for (const x of ['trap with heavy 808 bass', 'a loud kick', 'bass-heavy phonk', 'set the kick gain to 0.9', 'more bass please', 'باص قوي وطبل خفيف']) expect(asksForLow(x), x).toBe(true);
  for (const x of ['calm piano', 'lofi beat with a soft bass', 'hard techno', 'لحن عود هادي']) expect(asksForLow(x), x).toBe(false);
});
