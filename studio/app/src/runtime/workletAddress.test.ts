import fs from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';
import { dataUrlText, workletAddress } from './workletAddress';

const OWN = 'https://shawarma.example/assets/worklets-abc.js';
/** The data: URL superdough's published build really loads its effects worklet from. */
const superdoughDataUrl = () => {
  const dist = fs.readFileSync(createRequire(import.meta.url).resolve('superdough'), 'utf8');
  return /data:text\/javascript;base64,[A-Za-z0-9+/=]+/.exec(dist)![0];
};

test("superdough's own data: worklet is loaded from this site instead", () => {
  expect(dataUrlText(superdoughDataUrl())).toContain('registerProcessor("supersaw-oscillator"');
  expect(workletAddress(superdoughDataUrl(), OWN)).toBe(OWN);
});

test('any other data: worklet (song code) is refused; ordinary addresses pass unchanged', () => {
  expect(workletAddress('data:text/javascript,for(;;){}', OWN)).toBeNull();
  expect(workletAddress(`data:text/javascript;base64,${btoa('for(;;){}')}`, OWN)).toBeNull();
  // naming one processor is not enough to pass as superdough's module
  expect(workletAddress(`data:text/javascript,${encodeURIComponent('registerProcessor("supersaw-oscillator",class{});for(;;){}')}`, OWN)).toBeNull();
  expect(workletAddress('DATA:text/javascript,x', OWN)).toBeNull();
  expect(workletAddress('data:bad%', OWN)).toBeNull();
  expect(workletAddress('https://shawarma.example/assets/seededRandom-1.js?offset=128', OWN)).toBe('https://shawarma.example/assets/seededRandom-1.js?offset=128');
});

test("supradough's worklet (the exact data: URL it ships) is loaded from this site too; a look-alike is refused", async () => {
  const { workletUrl } = await import('supradough');
  const DOUGH = 'https://shawarma.example/assets/dough-worklet-abc.js';
  const known = new Map([[workletUrl, DOUGH]]);
  expect(workletAddress(workletUrl, OWN, known)).toBe(DOUGH);
  expect(workletAddress(`data:text/javascript,${encodeURIComponent('registerProcessor("dough-processor",class{});for(;;){}')}`, OWN, known)).toBeNull();
  expect(workletAddress(superdoughDataUrl(), OWN, known)).toBe(OWN);
});
