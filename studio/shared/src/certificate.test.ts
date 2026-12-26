import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { BADGE_FILES, badgeSnippet, badgeText } from './badge';
import { certificateId, certificatePath, certificateSheet, certificateText, certificateWords, type Certificate } from './certificate';
import { CREDIT_LINE } from './embed';
import { RIGHTS_AI, RIGHTS_KEPT, RIGHTS_OWN, RIGHTS_TERMS, RIGHTS_TIERS, type RightsTier } from './rights';

const cert = (tier: RightsTier, over: Partial<Certificate> = {}): Certificate => ({ id: 'SH-7KQM-2XRT-9WPB', track: 'Tavern night', version: 12, date: '2026-12-23', tier, terms: '2026-12-23', credits: [], maker: null, ...over });

test('an id is read however a person writes it, and nothing else is an id', () => {
  for (const s of ['SH-7KQM-2XRT-9WPB', 'sh-7kqm-2xrt-9wpb', ' 7KQM 2XRT 9WPB ', 'sh7kqm2xrt9wpb']) expect(certificateId(s), s).toBe('SH-7KQM-2XRT-9WPB');
  for (const s of ['', 'SH-7KQM-2XRT', 'SH-7KQM-2XRT-9WP0', 'SH-7KQM-2XRT-9WPB-X', "' or 1=1"]) expect(certificateId(s), s).toBeNull();
  // an id may start with SH itself
  expect(certificateId('SH-SHAA-BBCC-DDEE')).toBe('SH-SHAA-BBCC-DDEE');
  expect(certificatePath('SH-7KQM-2XRT-9WPB', 'ar')).toBe('/ar/certificate/SH-7KQM-2XRT-9WPB');
});

test('every rule on it is the Terms\' own line, in both languages; the credit line only where Free needs it', () => {
  for (const tier of RIGHTS_TIERS) {
    const text = certificateText(cert(tier), 'https://shawarma.example');
    for (const l of ['en', 'ar'] as const) {
      expect(text).toContain(RIGHTS_TERMS[tier][l].text);
      expect(text).toContain(RIGHTS_TERMS.free[l].text);   // "everything Free allows" has that line beside it
      for (const s of [RIGHTS_KEPT[l], RIGHTS_OWN[l], RIGHTS_AI[l]]) expect(text).toContain(s);
      expect(certificateSheet(cert(tier), l).credit.includes(CREDIT_LINE), `${tier} ${l}`).toBe(tier === 'free');
    }
    // a plan's certificate never shows a wider plan's rule
    if (tier === 'free' || tier === 'track') { expect(text).not.toContain(RIGHTS_TERMS.pro.en.text); expect(text).not.toContain(RIGHTS_TERMS.studio.en.text); }
    if (tier === 'pro') expect(text).not.toContain(RIGHTS_TERMS.studio.en.text);
  }
});

test('it says an AI writes the notes, makes no promise the Terms do not make, and names nobody who did not ask for it', () => {
  const text = certificateText(cert('pro'), 'https://shawarma.example') + JSON.stringify(certificateWords('en')) + badgeText();
  expect(text).toContain('an AI model writes the notes');
  expect(text).toContain('We cannot promise it is original');
  expect(text).not.toMatch(/copyright[- ]free|royalty|exclusive|guarantee|cannot be claimed|content id|licen[cs]e to|\bsongs?\b|strudel/i);
  expect(certificateText(cert('pro'), 'https://x.test')).not.toContain('Made by');
  expect(certificateText(cert('pro', { maker: 'Nora' }), 'https://x.test')).toContain('Made by: Nora');
});

test('the badge: four pictures that are there, and a snippet that links to the site', () => {
  for (const f of BADGE_FILES) expect(existsSync(path.join(import.meta.dirname, '../../app/public/brand', f)), f).toBe(true);
  expect(badgeSnippet('dark')).toMatch(/^<a href="https:\/\/shawarma\.example" rel="nofollow"><img src="https:\/\/shawarma\.example\/brand\/music-made-with-shawarma-dark\.svg" alt="Music made with Shawarma"/);
  expect(badgeText()).toContain('Your game does not need it.');
});
